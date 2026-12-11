import "server-only";

import { requireHR } from "@/app/lib/ai/permissions";
import { Prisma } from "../../../generated/prisma/client";
import { prisma } from "@/app/lib/prisma";
import type { ServiceContext } from "@/app/lib/ai/types";
import {
    assertDatasetColumns,
    assertReportingPeriodSelection,
} from "@/app/services/data/dataset-schema.service";

export interface CompanyDataFilter {
    column: string;
    value: string;
}

export async function queryCompanyData(
    context: ServiceContext,
    input: {
        dataSourceId: string;
        search?: string;
        reportingPeriod?: string;
        filters?: CompanyDataFilter[];
        limit: number;
        offset?: number;
    },
) {
    requireHR(context);
    const dataSource = await prisma.dataSource.findFirst({
        where: {
            id: input.dataSourceId,
            organizationId: context.organizationId,
        },
        select: { id: true, name: true },
    });

    if (!dataSource) throw new Error("Data source not found.");

    await assertReportingPeriodSelection(context, input.dataSourceId, input.reportingPeriod);
    await assertDatasetColumns(
        context,
        input.dataSourceId,
        (input.filters ?? []).map((filter) => filter.column),
    );

    let where = Prisma.sql`
        "organizationId" = ${context.organizationId}
        AND "dataSourceId" = ${input.dataSourceId}
        AND EXISTS (
            SELECT 1
            FROM "DataImport" AS import_record
            WHERE import_record.id = "DataRecord"."dataImportId"
              AND import_record.status = 'COMPLETED'
              AND import_record."isActive" = true
        )
    `;

    if (input.reportingPeriod) {
        where = Prisma.sql`${where}
            AND EXISTS (
                SELECT 1
                FROM "DataImport" AS period_import
                WHERE period_import.id = "DataRecord"."dataImportId"
                  AND period_import.status = 'COMPLETED'
                  AND period_import."isActive" = true
                  AND LOWER(BTRIM(period_import."reportingPeriod")) = LOWER(BTRIM(${input.reportingPeriod}))
            )`;
    }

    for (const filter of input.filters ?? []) {
        where = Prisma.sql`${where}
            AND LOWER(BTRIM(COALESCE(jsonb_extract_path_text("data", ${filter.column}), '')))
                = LOWER(BTRIM(${filter.value}))
        `;
    }

    const search = input.search?.trim();
    if (search) {
        where = Prisma.sql`${where} AND "data"::text ILIKE ${`%${search}%`}`;
    }

    const offset = input.offset ?? 0;
    const [rows, countRows] = await Promise.all([
        prisma.$queryRaw<
            Array<{
                rowNumber: number;
                data: Record<string, unknown>;
                dataSourceId: string;
            }>
        >(Prisma.sql`
            SELECT "rowNumber", "data", "dataSourceId"
            FROM "DataRecord"
            WHERE ${where}
            ORDER BY "dataImportId" ASC, "rowNumber" ASC
            LIMIT ${input.limit}
            OFFSET ${offset}
        `),
        prisma.$queryRaw<Array<{ total: bigint }>>(Prisma.sql`
            SELECT COUNT(*)::bigint AS total
            FROM "DataRecord"
            WHERE ${where}
        `),
    ]);

    const totalCount = Number(countRows[0]?.total ?? 0n);
    const nextOffset = offset + rows.length;
    const hasMore = nextOffset < totalCount;

    return {
        dataSource,
        count: rows.length,
        totalCount,
        rows,
        limit: input.limit,
        offset,
        hasMore,
        nextOffset: hasMore ? nextOffset : null,
    };
}

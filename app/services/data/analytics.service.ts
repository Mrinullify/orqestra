import "server-only";

import { requireHR } from "@/app/lib/ai/permissions";

import { Prisma } from "../../../generated/prisma/client";
import { prisma } from "@/app/lib/prisma";
import type { ServiceContext } from "@/app/lib/ai/types";
import {
    assertDatasetColumns,
    assertDatasetMinMaxColumns,
    assertDatasetNumericColumns,
    assertReportingPeriodSelection,
} from "@/app/services/data/dataset-schema.service";

export interface CompanyDataFilter {
    column: string;
    value: string;
}

function dateExpression(column: string) {
    // Imported CSVs can encode missing dates as SQL NULL, blanks, or the
    // literal text "null". Normalize all representations before casting.
    return Prisma.sql`NULLIF(NULLIF(LOWER(BTRIM(jsonb_extract_path_text("data", ${column}))), ''), 'null')::date`;
}

function numericExpression(column: string) {
    const cleaned = Prisma.sql`
        regexp_replace(
            BTRIM(jsonb_extract_path_text("data", ${column})),
            '[[:space:]$£€₹]',
            '',
            'g'
        )
    `;

    // Never turn arbitrary text such as "Room 101" into the number 101.
    // Invalid/non-numeric values become NULL and are excluded from aggregates.
    return Prisma.sql`
        CASE
            WHEN ${cleaned} ~ '^[+-]?(([0-9]+|[0-9]{1,3}(,[0-9]{3})+)([.][0-9]*)?|[.][0-9]+)$'
            THEN replace(${cleaned}, ',', '')::numeric
            ELSE NULL
        END
    `;
}
function buildWhere(
    context: ServiceContext,
    dataSourceId: string,
    filters: CompanyDataFilter[] = [],
    reportingPeriod?: string,
) {
    let where = Prisma.sql`
        "organizationId" = ${context.organizationId}
        AND "dataSourceId" = ${dataSourceId}
        AND EXISTS (
            SELECT 1
            FROM "DataImport" AS import_record
            WHERE import_record.id = "DataRecord"."dataImportId"
              AND import_record.status = 'COMPLETED'
              AND import_record."isActive" = true
        )
    `;

    if (reportingPeriod) {
        where = Prisma.sql`${where}
            AND EXISTS (
                SELECT 1
                FROM "DataImport" AS period_import
                WHERE period_import.id = "DataRecord"."dataImportId"
                  AND period_import.status = 'COMPLETED'
                  AND period_import."isActive" = true
                  AND LOWER(BTRIM(period_import."reportingPeriod")) = LOWER(BTRIM(${reportingPeriod}))
            )`;
    }

    for (const filter of filters) {
        where = Prisma.sql`${where}
            AND LOWER(BTRIM(COALESCE(jsonb_extract_path_text("data", ${filter.column}), '')))
                = LOWER(BTRIM(${filter.value}))
        `;
    }

    return where;
}

async function assertDataSource(
    context: ServiceContext,
    dataSourceId: string,
 ) {
    requireHR(context);
    const source = await prisma.dataSource.findFirst({
        where: {
            id: dataSourceId,
            organizationId: context.organizationId,
        },
        select: {
            id: true,
            name: true,
        },
    });

    if (!source) {
        throw new Error("Data source not found.");
    }

    return source;
}

export async function aggregateCompanyData(
    context: ServiceContext,
    input: {
        dataSourceId: string;
        operations: Array<"count" | "sum" | "average" | "min" | "max">;
        column?: string;
        filters?: CompanyDataFilter[];
        reportingPeriod?: string;
    },
) {
    const source = await assertDataSource(context, input.dataSourceId);
    await assertReportingPeriodSelection(context, input.dataSourceId, input.reportingPeriod);

    const operations = [...new Set(input.operations)];
    if (operations.length === 0) {
        throw new Error("At least one aggregate operation is required.");
    }

    const needsColumn = operations.some((operation) => operation !== "count");
    const needsNumericColumn = operations.some((operation) => operation === "sum" || operation === "average");
    const needsMinMaxColumn = operations.some((operation) => operation === "min" || operation === "max");

    await assertDatasetColumns(context, input.dataSourceId, [
        ...(needsColumn && input.column ? [input.column] : []),
        ...(input.filters ?? []).map((filter) => filter.column),
    ]);

    if (needsColumn && !input.column) {
        throw new Error("A column is required for this aggregate operation.");
    }
    if (needsNumericColumn && input.column) {
        await assertDatasetNumericColumns(context, input.dataSourceId, [input.column]);
    }

    const minMaxTypes = needsMinMaxColumn && input.column
        ? await assertDatasetMinMaxColumns(context, input.dataSourceId, [input.column])
        : {};
    const isDateColumn = input.column ? minMaxTypes[input.column] === "date" : false;

    const where = buildWhere(context, input.dataSourceId, input.filters, input.reportingPeriod);
    const expression = input.column
        ? (isDateColumn ? dateExpression(input.column) : numericExpression(input.column))
        : null;

    // Operation names are a closed enum validated by Zod, so these SQL aliases
    // cannot contain arbitrary user input. All aggregate metrics run in one query.
    const selectExpressions = operations.map((operation) => {
        const sql = operation === "count"
            ? Prisma.sql`COUNT(*)::bigint`
            : operation === "sum"
              ? Prisma.sql`SUM(${expression!})`
              : operation === "average"
                ? Prisma.sql`AVG(${expression!})`
                : operation === "min"
                  ? Prisma.sql`MIN(${expression!})`
                  : Prisma.sql`MAX(${expression!})`;
        return Prisma.sql`${sql} AS ${Prisma.raw('"' + operation + '"')}`;
    });

    const rows = await prisma.$queryRaw<Array<Record<string, unknown>>>(Prisma.sql`
        SELECT ${Prisma.join(selectExpressions)}
        FROM "DataRecord"
        WHERE ${where}
    `);

    const row = rows[0] ?? {};
    const values = Object.fromEntries(operations.map((operation) => {
        const rawValue = row[operation];
        if (rawValue === null || rawValue === undefined) {
            return [operation, operation === "count" ? 0 : null];
        }
        if (isDateColumn && (operation === "min" || operation === "max")) {
            const dateValue = rawValue instanceof Date
                ? rawValue.toISOString().slice(0, 10)
                : String(rawValue);
            return [operation, dateValue];
        }
        const value = Number(rawValue);
        return [operation, Number.isFinite(value) ? value : null];
    }));

    return {
        dataSource: source,
        column: input.column ?? null,
        operations,
        values,
        reportingPeriod: input.reportingPeriod ?? null,
    };
}

export async function compareCompanyData(
    context: ServiceContext,
    input: {
        dataSourceId: string;
        column: string;
        operator: "gt" | "gte" | "lt" | "lte" | "eq";
        value: number;
        filters?: CompanyDataFilter[];
        reportingPeriod?: string;
        limit: number;
        offset?: number;
    },
) {
    const source = await assertDataSource(context, input.dataSourceId);
    await assertReportingPeriodSelection(context, input.dataSourceId, input.reportingPeriod);
    await assertDatasetColumns(context, input.dataSourceId, [
        input.column,
        ...(input.filters ?? []).map((filter) => filter.column),
    ]);
    await assertDatasetNumericColumns(context, input.dataSourceId, [input.column]);
    const where = buildWhere(context, input.dataSourceId, input.filters, input.reportingPeriod);
    const expression = numericExpression(input.column);

    const comparison =
        input.operator === "gt"
            ? Prisma.sql`> ${input.value}`
            : input.operator === "gte"
              ? Prisma.sql`>= ${input.value}`
              : input.operator === "lt"
                ? Prisma.sql`< ${input.value}`
                : input.operator === "lte"
                  ? Prisma.sql`<= ${input.value}`
                  : Prisma.sql`= ${input.value}`;

    const offset = input.offset ?? 0;
    const [rows, countRows] = await Promise.all([
        prisma.$queryRaw<
            Array<{
                rowNumber: number;
                data: Record<string, unknown>;
            }>
        >(Prisma.sql`
            SELECT "rowNumber", "data"
            FROM "DataRecord"
            WHERE ${where}
              AND ${expression} ${comparison}
            ORDER BY "dataImportId" ASC, "rowNumber" ASC
            LIMIT ${input.limit}
            OFFSET ${offset}
        `),
        prisma.$queryRaw<Array<{ total: bigint }>>(Prisma.sql`
            SELECT COUNT(*)::bigint AS total
            FROM "DataRecord"
            WHERE ${where}
              AND ${expression} ${comparison}
        `),
    ]);

    const totalCount = Number(countRows[0]?.total ?? 0);
    const nextOffset = offset + rows.length;
    const hasMore = nextOffset < totalCount;

    return {
        dataSource: source,
        column: input.column,
        operator: input.operator,
        value: input.value,
        count: rows.length,
        totalCount,
        rows,
        limit: input.limit,
        offset,
        hasMore,
        nextOffset: hasMore ? nextOffset : null,
    };
}

export async function groupCompanyData(
    context: ServiceContext,
    input: {
        dataSourceId: string;
        groupBy: string;
        operation: "count" | "sum" | "average" | "min" | "max";
        metricColumn?: string;
        filters?: CompanyDataFilter[];
        reportingPeriod?: string;
        limit: number;
    },
) {
    const source = await assertDataSource(context, input.dataSourceId);
    await assertReportingPeriodSelection(context, input.dataSourceId, input.reportingPeriod);
    await assertDatasetColumns(context, input.dataSourceId, [
        input.groupBy,
        ...(input.operation !== "count" && input.metricColumn ? [input.metricColumn] : []),
        ...(input.filters ?? []).map((filter) => filter.column),
    ]);

    if (input.operation !== "count" && !input.metricColumn) {
        throw new Error("A numeric metric column is required for this operation.");
    }
    if (input.operation !== "count" && input.metricColumn) {
        await assertDatasetNumericColumns(context, input.dataSourceId, [input.metricColumn]);
    }
    const where = buildWhere(context, input.dataSourceId, input.filters, input.reportingPeriod);

    const groupExpression = Prisma.sql`jsonb_extract_path_text("data", ${input.groupBy})`;
    const metricExpression = input.metricColumn
        ? numericExpression(input.metricColumn)
        : null;

    const aggregateSql =
        input.operation === "count"
            ? Prisma.sql`COUNT(*)::bigint`
            : input.operation === "sum"
              ? Prisma.sql`SUM(${metricExpression!})`
              : input.operation === "average"
                ? Prisma.sql`AVG(${metricExpression!})`
                : input.operation === "min"
                  ? Prisma.sql`MIN(${metricExpression!})`
                  : Prisma.sql`MAX(${metricExpression!})`;

    const rows = await prisma.$queryRaw<
        Array<{ groupValue: string | null; value: unknown }>
    >(Prisma.sql`
        SELECT
            ${groupExpression} AS "groupValue",
            ${aggregateSql} AS value
        FROM "DataRecord"
        WHERE ${where}
        GROUP BY 1
        ORDER BY value DESC NULLS LAST
        LIMIT ${input.limit}
    `);

    return {
        dataSource: source,
        groupBy: input.groupBy,
        operation: input.operation,
        metricColumn: input.metricColumn ?? null,
        groups: rows.map((row) => ({
            groupValue: row.groupValue,
            value: Number(row.value ?? 0),
        })),
        limit: input.limit,
    };
}

import "server-only";

import { prisma } from "@/app/lib/prisma";
import type { ServiceContext } from "@/app/lib/ai/types";
import { getCopilotDataContext } from "@/app/services/data/data-sources.service";
import { buildDatasetSchemaContext, type DatasetSchemaContext } from "./schema-context";

export { buildDatasetSchemaContext } from "./schema-context";
export type { DatasetColumnContext, DatasetSchemaContext, RawDatasetContext } from "./schema-context";

/** Resolve schema only from the authenticated organization's active datasets. */
export async function getSelectedDatasetSchemaContext(
    context: ServiceContext,
    dataSourceId: string,
): Promise<DatasetSchemaContext | null> {
    if (context.role !== "HR") return null;
    const datasets = await getCopilotDataContext(context);
    const selected = datasets.find((dataset) => dataset.id === dataSourceId);
    if (!selected) return null;
    const schema = buildDatasetSchemaContext(selected);

    // Count empty values per column so the assistant can warn about gaps.
    const gaps = await prisma.$queryRaw<Array<{ key: string; missing: number }>>`
        SELECT field.key, COUNT(*)::int AS missing
        FROM "DataRecord" AS record
        JOIN "DataImport" AS import ON import.id = record."dataImportId"
        CROSS JOIN LATERAL jsonb_each_text(record."data") AS field
        WHERE record."organizationId" = ${context.organizationId}
          AND record."dataSourceId" = ${selected.id}
          AND import.status = 'COMPLETED' AND import."isActive" = true
          AND field.value IS NULL
        GROUP BY field.key`;
    for (const gap of gaps) {
        const column = schema.columns.find((item) => item.name === gap.key);
        if (column) column.missing = gap.missing;
    }
    return schema;
}

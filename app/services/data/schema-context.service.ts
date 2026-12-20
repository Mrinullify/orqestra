import "server-only";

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
    return selected ? buildDatasetSchemaContext(selected) : null;
}

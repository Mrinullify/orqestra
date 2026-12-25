export type DatasetColumnContext = {
    name: string;
    type: "number" | "date" | "boolean" | "string" | "mixed" | "unknown";
    missing?: number;
};

export type DatasetSchemaContext = {
    dataSourceId: string;
    datasetName: string;
    periodMode: "ADDITIVE" | "SNAPSHOT";
    activeImportCount: number;
    availableReportingPeriods: string[];
    columns: DatasetColumnContext[];
};

export type RawDatasetContext = {
    id: string;
    name: string;
    schema: unknown;
    periodMode: "ADDITIVE" | "SNAPSHOT";
    imports: Array<{
        reportingPeriod: string | null;
        columns: Array<{ normalizedName: string }>;
    }>;
};

const ALLOWED_COLUMN_TYPES = new Set([
    "number", "date", "boolean", "string", "mixed", "unknown",
]);

/** Pure conversion: expose schema metadata, never imported row values. */
export function buildDatasetSchemaContext(dataset: RawDatasetContext): DatasetSchemaContext {
    const schema = dataset.schema && typeof dataset.schema === "object" && !Array.isArray(dataset.schema)
        ? dataset.schema as Record<string, unknown>
        : {};
    const schemaColumns = Array.isArray(schema.columns)
        ? schema.columns.filter((column): column is string => typeof column === "string")
        : [];
    const fallbackColumns = dataset.imports.flatMap((item) =>
        item.columns.map((column) => column.normalizedName),
    );
    const names = [...new Set(schemaColumns.length ? schemaColumns : fallbackColumns)];
    const rawTypes = schema.types && typeof schema.types === "object" && !Array.isArray(schema.types)
        ? schema.types as Record<string, unknown>
        : {};

    return {
        dataSourceId: dataset.id,
        datasetName: dataset.name,
        periodMode: dataset.periodMode,
        activeImportCount: dataset.imports.length,
        availableReportingPeriods: [...new Set(
            dataset.imports
                .map((item) => item.reportingPeriod?.trim())
                .filter((period): period is string => Boolean(period)),
        )],
        columns: names.map((name) => {
            const rawType = rawTypes[name];
            const type = typeof rawType === "string" && ALLOWED_COLUMN_TYPES.has(rawType)
                ? rawType as DatasetColumnContext["type"]
                : "unknown";
            return { name, type };
        }),
    };
}

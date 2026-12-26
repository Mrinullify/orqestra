/**
 * Groq's tool-call validator may emit null for optional metadata strings.
 * Keep the runtime Zod contract strict and allow null only in this provider-facing
 * schema for the two descriptive fields where null has the same meaning as omitted.
 */
export function allowNullForOptionalAnalysisMetadata(value: unknown): unknown {
    if (!value || typeof value !== "object" || Array.isArray(value)) return value;
    const schema = structuredClone(value) as Record<string, unknown>;
    const properties = schema.properties as Record<string, unknown> | undefined;
    const analysis = properties?.analysis as Record<string, unknown> | undefined;
    const analysisProperties = analysis?.properties as Record<string, unknown> | undefined;
    if (!analysisProperties) return schema;

    for (const key of ["timeWindow", "comparisonBasis"]) {
        const field = analysisProperties[key];
        if (field && typeof field === "object" && !Array.isArray(field)) {
            analysisProperties[key] = { anyOf: [field, { type: "null" }] };
        }
    }
    return schema;
}

/** Convert provider nulls to omitted values before the original Zod validation. */
export function normalizeOptionalAnalysisMetadata(value: unknown): unknown {
    if (!value || typeof value !== "object" || Array.isArray(value)) return value;
    const root = structuredClone(value) as Record<string, unknown>;
    const analysis = root.analysis;
    if (!analysis || typeof analysis !== "object" || Array.isArray(analysis)) return root;
    const metadata = analysis as Record<string, unknown>;
    for (const key of ["timeWindow", "comparisonBasis"]) {
        if (metadata[key] === null) delete metadata[key];
    }
    return root;
}

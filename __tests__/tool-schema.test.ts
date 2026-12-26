import {
    allowNullForOptionalAnalysisMetadata,
    normalizeOptionalAnalysisMetadata,
} from "@/app/ai/llm/tool-schema";

describe("Groq tool schema compatibility", () => {
    const baseSchema = {
        type: "object",
        properties: {
            analysis: {
                type: "object",
                properties: {
                    timeWindow: { type: "string" },
                    comparisonBasis: { type: "string" },
                    objective: { type: "string" },
                },
                required: ["objective"],
            },
        },
    };

    it("allows null only for the optional analysis metadata fields in provider schema", () => {
        const schema = allowNullForOptionalAnalysisMetadata(baseSchema) as typeof baseSchema;
        const fields = schema.properties.analysis.properties;
        expect(fields.timeWindow).toEqual({ anyOf: [{ type: "string" }, { type: "null" }] });
        expect(fields.comparisonBasis).toEqual({ anyOf: [{ type: "string" }, { type: "null" }] });
        expect(fields.objective).toEqual({ type: "string" });
        expect(schema.properties.analysis.required).toEqual(["objective"]);
    });

    it("normalizes explicit null metadata to omitted values before Zod validation", () => {
        const input = {
            analysis: {
                objective: "Compare hires and exits",
                timeWindow: null,
                comparisonBasis: null,
            },
            steps: [],
        };
        expect(normalizeOptionalAnalysisMetadata(input)).toEqual({
            analysis: { objective: "Compare hires and exits" },
            steps: [],
        });
        // The caller's parsed object is not mutated.
        expect(input.analysis.timeWindow).toBeNull();
    });

    it("leaves non-null values and unrelated properties unchanged", () => {
        const input = {
            analysis: { timeWindow: "last six months", comparisonBasis: "previous period", intent: "trend" },
            steps: [],
        };
        expect(normalizeOptionalAnalysisMetadata(input)).toEqual(input);
    });
});

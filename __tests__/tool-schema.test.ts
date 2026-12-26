import { multiStepAnalyticsSchema } from "@/app/ai/tools/multi-step-analytics";
import { analyticalPlanSchema } from "@/app/ai/dynamic-sql/plan";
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


describe("planner validation boundaries", () => {
    const plan = {
        dataSourceId: "dataset-1",
        metrics: [{ operation: "count", alias: "total" }],
        filters: [],
        groupBy: [],
        orderBy: [],
    };

    it("accepts the maximum query limit and rejects values above 100", () => {
        expect(analyticalPlanSchema.safeParse({ ...plan, limit: 100 }).success).toBe(true);
        expect(analyticalPlanSchema.safeParse({ ...plan, limit: 101 }).success).toBe(false);
        expect(analyticalPlanSchema.safeParse({ ...plan, limit: 0 }).success).toBe(false);
    });

    it("normalizes null optional analysis metadata before strict multi-step validation", () => {
        const raw = {
            analysis: {
                intent: "comparison",
                objective: "Compare hires and exits",
                population: "All employees",
                timeWindow: null,
                comparisonBasis: null,
                evidenceNeeded: [],
                limitationChecks: [],
            },
            steps: [{
                id: "total_count",
                type: "query",
                description: "Count employees",
                plan: { ...plan, limit: 100 },
            }],
        };
        const normalized = normalizeOptionalAnalysisMetadata(raw);
        expect(multiStepAnalyticsSchema.safeParse(normalized).success).toBe(true);
        expect(multiStepAnalyticsSchema.safeParse(raw).success).toBe(false);
    });
});

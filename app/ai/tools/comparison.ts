import "server-only";

import { z } from "zod";

import { analyticalPlanSchema } from "@/app/ai/dynamic-sql/plan";
import { executeMultiStepAnalytics, multiStepAnalyticsSchema } from "@/app/ai/tools/multi-step-analytics";
import type { ToolDefinition } from "@/app/lib/ai/types";

/**
 * What the model has to write: just two flat queries. Step ids, types and the
 * analysis block are bookkeeping, so the server fills them in.
 */
const comparisonSchema = z.object({
    queries: z.array(analyticalPlanSchema).min(2).max(2),
    operation: z.enum(["subtract", "divide", "percentage_change"]).optional(),
    chart: z.boolean().optional(),
}).strict();

export function toMultiStepInput({ queries, operation }: z.infer<typeof comparisonSchema>) {
    const [first, second] = queries;
    const steps: object[] = queries.map((plan, index) => ({ id: `query_${index + 1}`, type: "query", description: `Query ${index + 1}`, plan }));
    const sameGroups = first.groupBy.join("|") === second.groupBy.join("|");
    if (operation && sameGroups) {
        steps.push({
            id: "comparison", description: "Comparison", operation,
            type: first.groupBy.length ? "grouped_calculation" : "calculation",
            left: { stepId: "query_1", field: first.metrics[0].alias },
            right: { stepId: "query_2", field: second.metrics[0].alias },
            ...(first.groupBy.length ? { groupBy: first.groupBy } : {}),
        });
    }
    return multiStepAnalyticsSchema.parse({
        analysis: { intent: "comparison", objective: "Compare two queries", population: "As filtered" },
        steps,
    });
}

export const comparisonTool: ToolDefinition<typeof comparisonSchema> = {
    name: "run_comparison",
    description: "Run exactly two queries together, optionally calculating query 1 versus query 2 (same groupBy needed).",
    inputSchema: comparisonSchema,
    allowedRoles: ["HR"],
    execute: async (input, context) => executeMultiStepAnalytics(context, toMultiStepInput(input)),
};

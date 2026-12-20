import "server-only";

import type { ToolDefinition } from "@/app/lib/ai/types";
import { z } from "zod";
import { analyticalPlanSchema } from "@/app/ai/dynamic-sql/plan";
import { executeDynamicAnalytics } from "@/app/services/data/dynamic-analytics.service";

type DynamicAnalyticsInput = z.infer<typeof analyticalPlanSchema>;

export const dynamicAnalyticsTool: ToolDefinition<typeof analyticalPlanSchema> = {
    name: "run_dynamic_analytics",
    description:
        "Run a complex analytical query on the one dataset selected in Copilot. Use for multi-step comparisons, grouped metrics, multiple filters, and analytical questions not covered cleanly by the standard aggregate/group/compare tools. Supply a structured plan, not SQL. Use only exact schema column names and available reporting periods from the trusted dataset context. Numeric metrics require number-typed columns. Never invent identifiers or periods. Existing simpler tools remain preferred for straightforward counts, sums, averages, grouped metrics, and threshold comparisons.",
    inputSchema: analyticalPlanSchema,
    allowedRoles: ["HR"],
    execute: async (input: DynamicAnalyticsInput, context) =>
        executeDynamicAnalytics(context, input),
};

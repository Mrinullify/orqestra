import "server-only";

import type { ToolDefinition } from "@/app/lib/ai/types";
import { z } from "zod";
import { analyticalPlanSchema } from "@/app/ai/dynamic-sql/plan";
import { executeDynamicAnalytics } from "@/app/services/data/dynamic-analytics.service";

type DynamicAnalyticsInput = z.infer<typeof analyticalPlanSchema>;

export const dynamicAnalyticsTool: ToolDefinition<typeof analyticalPlanSchema> = {
    name: "run_dynamic_analytics",
    description:
        "Run a structured analytical query on the one dataset selected in Copilot. Use for complex comparisons, grouped metrics, multiple filters, and relative date questions. Supply a structured plan, not SQL. For relative periods such as the last 6 months, express the intent with relativeDateFilters (column, amount, unit, anchor, direction) instead of calculating calendar boundaries yourself. Use anchor=dataset_max when the period should end at the latest date present in the selected dataset; use anchor=current_date only when the user explicitly means today/current date. The server resolves inclusive date boundaries and applies them as gte/lte filters. When comparing multiple date columns over the same period, set the same anchorColumn on each relativeDateFilter so all metrics use one shared reference date. Use only exact schema column names and available reporting periods from trusted dataset context. Numeric metrics require number-typed columns; relativeDateFilters require date-typed columns. Never invent identifiers or periods. Existing simpler tools remain preferred for straightforward non-relative aggregations and threshold comparisons.",
    inputSchema: analyticalPlanSchema,
    allowedRoles: ["HR"],
    execute: async (input: DynamicAnalyticsInput, context) =>
        executeDynamicAnalytics(context, input),
};

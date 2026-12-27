import "server-only";

import type { ToolDefinition } from "@/app/lib/ai/types";
import { z } from "zod";
import { analyticalPlanSchema } from "@/app/ai/dynamic-sql/plan";
import { executeDynamicAnalytics } from "@/app/services/data/dynamic-analytics.service";

// The flat plan is what small models produce naturally. "chart" is for the UI only.
const dynamicInputSchema = analyticalPlanSchema.extend({ chart: z.boolean().optional() });

export const dynamicAnalyticsTool: ToolDefinition<typeof dynamicInputSchema> = {
    name: "run_dynamic_analytics",
    description: "DEFAULT tool: one count, total, average, min, max or breakdown. Put metrics and groupBy at the top level. Set chart true if the user asked for a chart.",
    inputSchema: dynamicInputSchema,
    allowedRoles: ["HR"],
    execute: async ({ chart: _chart, ...plan }, context) =>
        executeDynamicAnalytics(context, plan),
};

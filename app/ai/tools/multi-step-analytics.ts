import "server-only";

import { z } from "zod";
import type { ToolDefinition, ToolContext } from "@/app/lib/ai/types";
import { analyticalPlanSchema } from "@/app/ai/dynamic-sql/plan";
import { executeDynamicAnalytics } from "@/app/services/data/dynamic-analytics.service";

const queryStepSchema = z.object({
    id: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/),
    type: z.literal("query"),
    description: z.string().min(1).max(200),
    plan: analyticalPlanSchema,
}).strict();

const calculationStepSchema = z.object({
    id: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/),
    type: z.literal("calculation"),
    description: z.string().min(1).max(200),
    operation: z.enum(["add", "subtract", "multiply", "divide"]),
    left: z.object({ stepId: z.string(), field: z.string() }).strict(),
    right: z.object({ stepId: z.string(), field: z.string() }).strict(),
}).strict();

export const multiStepAnalyticsSchema = z.object({
    steps: z.array(z.discriminatedUnion("type", [
        queryStepSchema,
        calculationStepSchema,
    ])).min(2).max(10),
}).strict();

type MultiStepInput = z.infer<typeof multiStepAnalyticsSchema>;

function readNumericResult(
    results: Record<string, unknown>,
    reference: { stepId: string; field: string },
): number {
    const result = results[reference.stepId];
    if (!result || typeof result !== "object") {
        throw new Error(`Step "${reference.stepId}" has no result.`);
    }
    const rows = (result as { rows?: unknown }).rows;
    if (!Array.isArray(rows) || !rows[0] || typeof rows[0] !== "object") {
        throw new Error(`Step "${reference.stepId}" did not return a scalar result row.`);
    }
    const value = (rows[0] as Record<string, unknown>)[reference.field];
    const numeric = typeof value === "number" ? value
        : typeof value === "string" ? Number(value) : Number.NaN;
    if (!Number.isFinite(numeric)) {
        throw new Error(`Step "${reference.stepId}" field "${reference.field}" is not numeric.`);
    }
    return numeric;
}

export async function executeMultiStepAnalytics(
    context: ToolContext,
    input: MultiStepInput,
) {
    const ids = input.steps.map((step) => step.id);
    if (new Set(ids).size !== ids.length) {
        throw new Error("Every execution step must have a unique ID.");
    }

    const querySteps = input.steps.filter((step) => step.type === "query");
    const calculationSteps = input.steps.filter((step) => step.type === "calculation");
    if (querySteps.length === 0 || querySteps.length > 5) {
        throw new Error("An execution plan must contain between one and five SQL query steps.");
    }
    if (input.steps.findIndex((step) => step.type === "calculation")
        < input.steps.findIndex((step) => step.type === "query" && querySteps.length > 0)
        && querySteps.length > 0) {
        throw new Error("SQL query steps must be declared before calculation steps.");
    }

    const queryIds = new Set(querySteps.map((step) => step.id));
    for (const step of calculationSteps) {
        for (const reference of [step.left, step.right]) {
            if (!queryIds.has(reference.stepId)) {
                throw new Error(`Calculation "${step.id}" references an unknown or non-query step "${reference.stepId}".`);
            }
        }
    }

    // Query steps are independent by design in this first increment. Run them
    // concurrently, but keep their results keyed by stable step IDs.
    const queryResults = await Promise.all(querySteps.map(async (step) => ({
        id: step.id,
        result: await executeDynamicAnalytics(context, step.plan),
    })));

    const results: Record<string, unknown> = {};
    for (const item of queryResults) results[item.id] = item.result;

    for (const step of calculationSteps) {
        const left = readNumericResult(results, step.left);
        const right = readNumericResult(results, step.right);
        let value: number;
        switch (step.operation) {
            case "add": value = left + right; break;
            case "subtract": value = left - right; break;
            case "multiply": value = left * right; break;
            case "divide":
                if (right === 0) throw new Error(`Calculation "${step.id}" cannot divide by zero.`);
                value = left / right;
                break;
            default:
                throw new Error(`Calculation "${step.id}" uses an unsupported operation.`);
        }
        if (!Number.isFinite(value)) throw new Error(`Calculation "${step.id}" produced a non-finite result.`);
        results[step.id] = {
            description: step.description,
            operation: step.operation,
            value,
            inputs: { left, right },
        };
    }

    return {
        stepCount: input.steps.length,
        queryCount: querySteps.length,
        results,
    };
}

export const multiStepAnalyticsTool: ToolDefinition<typeof multiStepAnalyticsSchema> = {
    name: "run_multi_step_analytics",
    description: "Answer complex business questions requiring multiple independent analytical queries and calculations. Return a named execution plan with unique step IDs. Put all query steps first; each query step contains a structured analytical plan. For relative date periods, use relativeDateFilters rather than calculating date boundaries in the model; choose dataset_max unless the user explicitly asks for the current date. For comparable metrics that use different date columns (such as hire_date and exit_date), set the same anchorColumn on each relativeDateFilter so all query steps use the same inclusive window. Query steps run concurrently. Then add calculation steps that reference numeric output aliases from query result rows by stepId and field. Supported calculations: add, subtract, multiply, divide. Do not provide SQL. Use the exact selected dataset ID, available columns, types, and reporting periods. Maximum five SQL queries and ten total steps. Use this for questions such as comparing hires and exits or combining several departmental metrics.",
    inputSchema: multiStepAnalyticsSchema,
    allowedRoles: ["HR"],
    execute: async (input, context) => executeMultiStepAnalytics(context, input),
};

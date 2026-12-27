import "server-only";

import { z } from "zod";
import type { ToolDefinition, ToolContext } from "@/app/lib/ai/types";
import { analyticalPlanSchema } from "@/app/ai/dynamic-sql/plan";
import { executeDynamicAnalytics } from "@/app/services/data/dynamic-analytics.service";
import { calculateAnalyticalValue } from "@/app/ai/analytics/calculations";
import { calculateGroupedComparison } from "@/app/ai/analytics/grouped-calculations";

const stepIdSchema = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/);
const resultReferenceSchema = z.object({
    stepId: stepIdSchema,
    field: z.string().min(1).max(80),
}).strict();

const queryStepSchema = z.object({
    id: stepIdSchema,
    type: z.literal("query"),
    description: z.string().min(1).max(200),
    plan: analyticalPlanSchema,
}).strict();

const calculationStepSchema = z.object({
    id: stepIdSchema,
    type: z.literal("calculation"),
    description: z.string().min(1).max(200),
    operation: z.enum([
        "add",
        "subtract",
        "multiply",
        "divide",
        "ratio",
        "percent_of",
        "percentage_change",
        "absolute_difference",
    ]),
    left: resultReferenceSchema,
    right: resultReferenceSchema,
}).strict();


const groupedCalculationStepSchema = z.object({
    id: stepIdSchema,
    type: z.literal("grouped_calculation"),
    description: z.string().min(1).max(200),
    operation: z.enum(["subtract", "ratio", "percentage_change", "absolute_difference"]),
    left: resultReferenceSchema,
    right: resultReferenceSchema,
    groupBy: z.array(z.string().min(1).max(80)).min(1).max(3),
}).strict();

const analyticalIntentSchema = z.enum([
    "metric_lookup",
    "comparison",
    "trend",
    "cohort",
    "workforce_flow",
    "segmentation",
    "relationship",
    "reconciliation",
    "other",
]);

export const multiStepAnalyticsSchema = z.object({
    analysis: z.object({
        intent: analyticalIntentSchema,
        objective: z.string().trim().min(1).max(300),
        population: z.string().trim().min(1).max(200),
        timeWindow: z.string().trim().max(120).optional(),
        comparisonBasis: z.string().trim().max(200).optional(),
        chart: z.boolean().optional(),
        evidenceNeeded: z.array(z.string().trim().min(1).max(160)).max(10).default([]),
        limitationChecks: z.array(z.string().trim().min(1).max(160)).max(10).default([]),
    }).strict(),
    steps: z.array(z.discriminatedUnion("type", [
        queryStepSchema,
        calculationStepSchema,
        groupedCalculationStepSchema,
    ])).min(1).max(10),
}).strict().refine(
    (input) => input.steps.filter((step) => step.type === "query").length <= 5,
    { message: "An analytical plan can contain at most five SQL query steps.", path: ["steps"] },
);

type MultiStepInput = z.infer<typeof multiStepAnalyticsSchema>;
type ResultReference = z.infer<typeof resultReferenceSchema>;

function readNumericResult(
    results: Record<string, unknown>,
    reference: ResultReference,
): number {
    const result = results[reference.stepId];
    if (!result || typeof result !== "object" || Array.isArray(result)) {
        throw new Error(`Step "${reference.stepId}" has no result.`);
    }

    const record = result as Record<string, unknown>;
    let value: unknown;
    if (Array.isArray(record.rows)) {
        if (record.rows.length !== 1) {
            throw new Error("Step \"" + reference.stepId + "\" must return exactly one row for a scalar calculation; it returned " + record.rows.length + ".");
        }
        const firstRow = record.rows[0];
        if (!firstRow || typeof firstRow !== "object" || Array.isArray(firstRow)) {
            throw new Error("Step \"" + reference.stepId + "\" did not return a scalar result row.");
        }
        const row = firstRow as Record<string, unknown>;
        if (!(reference.field in row)) {
            throw new Error("Step \"" + reference.stepId + "\" has no field \"" + reference.field + "\". Available fields: " + Object.keys(row).join(", ") + ".");
        }
        value = row[reference.field];
    } else if (reference.field === "value" && "value" in record) {
        // Calculation steps expose a single canonical numeric output.
        value = record.value;
    }

    const numeric = typeof value === "number" ? value
        : typeof value === "string" && value.trim() !== "" ? Number(value) : Number.NaN;
    if (!Number.isFinite(numeric)) {
        throw new Error(`Step "${reference.stepId}" field "${reference.field}" is missing or not numeric.`);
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

    const firstCalculationIndex = input.steps.findIndex((step) => step.type !== "query");
    const querySteps = input.steps.filter((step) => step.type === "query");
    const calculationSteps = input.steps.filter((step) => step.type === "calculation" || step.type === "grouped_calculation");

    if (querySteps.length === 0 || querySteps.length > 5) {
        throw new Error("An execution plan must contain between one and five SQL query steps.");
    }
    if (firstCalculationIndex !== -1 && input.steps.slice(firstCalculationIndex).some((step) => step.type === "query")) {
        throw new Error("All SQL query steps must be declared before calculation steps.");
    }

    const queryById = new Map(querySteps.map((step) => [step.id, step]));
    for (const step of calculationSteps) {
        if (step.type !== "grouped_calculation") continue;
        for (const reference of [step.left, step.right]) {
            const source = queryById.get(reference.stepId);
            if (!source) throw new Error("Grouped calculations can reference only grouped SQL query steps.");
            if (source.plan.groupBy.length !== step.groupBy.length
                || source.plan.groupBy.some((column, index) => column !== step.groupBy[index])) {
                throw new Error("Both grouped query steps must use the same groupBy columns in the same order as the grouped calculation.");
            }
            if (!source.plan.metrics.some((metric) => metric.alias === reference.field)) {
                throw new Error("Grouped calculation metric references must match a selected query metric alias.");
            }
        }
    }

    const queryIds = new Set(querySteps.map((step) => step.id));
    const calculatedIds = new Set<string>();
    for (const step of calculationSteps) {
        for (const reference of [step.left, step.right]) {
            if (!queryIds.has(reference.stepId) && !calculatedIds.has(reference.stepId)) {
                throw new Error(`Calculation "${step.id}" references unknown or non-query step "${reference.stepId}".`);
            }
            if (calculatedIds.has(reference.stepId) && reference.field !== "value") {
                throw new Error(`Calculation "${step.id}" must reference field "value" when using calculation step "${reference.stepId}".`);
            }
        }
        calculatedIds.add(step.id);
    }

    // Independent database reads execute concurrently; derived calculations
    // execute in declaration order and may safely depend on earlier calculations.
    const queryResults = await Promise.all(querySteps.map(async (step) => ({
        id: step.id,
        result: await executeDynamicAnalytics(context, step.plan),
    })));

    const results: Record<string, unknown> = {};
    for (const item of queryResults) results[item.id] = item.result;

    const truncationWarnings = querySteps.flatMap((step) => {
        const rows = (results[step.id] as { rows?: unknown[] }).rows ?? [];
        return step.plan.groupBy.length && rows.length >= step.plan.limit
            ? [`${step.id}: only the first ${step.plan.limit} groups are shown.`] : [];
    });

    // A result that filled its row limit may be missing groups. Calculating on
    // it would give wrong totals, so refuse instead of silently truncating.
    for (const step of calculationSteps) {
        if (step.type !== "grouped_calculation") continue;
        for (const reference of [step.left, step.right]) {
            const plan = queryById.get(reference.stepId)!.plan;
            const rows = (results[reference.stepId] as { rows?: unknown[] }).rows ?? [];
            if (rows.length >= plan.limit) {
                throw new Error(`Grouped results were cut off at ${plan.limit} rows, so no comparison was calculated. Add a filter or group by fewer columns.`);
            }
        }
    }

    const isCount = (reference: ResultReference) => {
        const plan = queryById.get(reference.stepId)?.plan;
        const rows = (results[reference.stepId] as { rows?: unknown[] }).rows ?? [];
        return Boolean(plan && rows.length < plan.limit && plan.metrics.some((m) => m.alias === reference.field && m.operation === "count"));
    };

    const warnings: string[] = [...truncationWarnings];
    for (const step of calculationSteps) {
        if (step.type === "grouped_calculation") {
            const leftResult = results[step.left.stepId] as { rows?: unknown };
            const rightResult = results[step.right.stepId] as { rows?: unknown };
            if (!Array.isArray(leftResult?.rows) || !Array.isArray(rightResult?.rows)) {
                throw new Error("Grouped calculations must reference query steps that return grouped rows.");
            }
            const grouped = calculateGroupedComparison(
                leftResult.rows as Array<Record<string, unknown>>,
                rightResult.rows as Array<Record<string, unknown>>,
                step.groupBy, step.left.field, step.right.field, step.operation,
                { left: isCount(step.left), right: isCount(step.right) },
            );
            warnings.push(...grouped.warnings.map((warning) => step.id + ": " + warning));
            results[step.id] = { description: step.description, operation: step.operation,
                rows: grouped.rows, warnings: grouped.warnings };
        } else {
            const left = readNumericResult(results, step.left);
            const right = readNumericResult(results, step.right);
            const calculated = calculateAnalyticalValue(step.operation, left, right);
            if (calculated.warning) warnings.push(step.id + ": " + calculated.warning);
            results[step.id] = { description: step.description, operation: step.operation,
                value: calculated.value, inputs: { left, right },
                ...(calculated.warning ? { warning: calculated.warning } : {}) };
        }
    }

    return {
        analysis: input.analysis,
        stepCount: input.steps.length,
        queryCount: querySteps.length,
        calculationCount: calculationSteps.length,
        results,
        warnings,
    };
}

export const multiStepAnalyticsTool: ToolDefinition<typeof multiStepAnalyticsSchema> = {
    name: "run_multi_step_analytics",
    description: "Run a structured plan of 1-5 database queries, then optional calculations (queries first). Use for any count, average, grouping, comparison or ratio. Never write SQL. Every query plan limit must be an integer from 1 to 100; do not exceed 100. For last-N-months use relativeDateFilters with anchor dataset_max, sharing one anchorColumn across compared queries. To compare groups, give both queries the same groupBy and add a grouped_calculation.",
    inputSchema: multiStepAnalyticsSchema,
    allowedRoles: ["HR"],
    execute: async (input, context) => executeMultiStepAnalytics(context, input),
};

import { z } from "zod";
import type { DatasetSchemaContext } from "@/app/services/data/schema-context.service";

const scalarValueSchema = z.union([z.string(), z.number(), z.boolean(), z.null()]);

export const analyticalPlanSchema = z.object({
    dataSourceId: z.string().min(1),
    reportingPeriod: z.string().trim().min(1).max(80).optional(),
    metrics: z.array(z.object({
        operation: z.enum(["count", "sum", "average", "min", "max"]),
        column: z.string().min(1).optional(),
        alias: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/),
    }).strict()).min(1).max(8),
    filters: z.array(z.object({
        column: z.string().min(1),
        operator: z.enum(["eq", "neq", "gt", "gte", "lt", "lte", "contains", "in"]),
        value: z.union([scalarValueSchema, z.array(scalarValueSchema).min(1).max(50)]),
    }).strict()).max(20).default([]),
    groupBy: z.array(z.string().min(1)).max(3).default([]),
    orderBy: z.array(z.object({
        field: z.string().min(1),
        direction: z.enum(["asc", "desc"]),
    }).strict()).max(5).default([]),
    limit: z.number().int().min(1).max(100).default(100),
}).strict().superRefine((plan, ctx) => {
    const aliases = plan.metrics.map((metric) => metric.alias);
    if (new Set(aliases).size !== aliases.length) {
        ctx.addIssue({
            code: "custom",
            path: ["metrics"],
            message: "Metric aliases must be unique.",
        });
    }
    for (const metric of plan.metrics) {
        if (metric.operation === "count" && metric.column) continue;
        if (metric.operation !== "count" && !metric.column) {
            ctx.addIssue({
                code: "custom",
                path: ["metrics"],
                message: `The ${metric.operation} operation requires a column.`,
            });
        }
    }
});

export type AnalyticalPlan = z.infer<typeof analyticalPlanSchema>;

const NUMERIC_OPERATIONS = new Set(["sum", "average", "min", "max"]);

/**
 * Validate model-proposed identifiers against the trusted selected dataset
 * schema. This is a semantic allowlist check, not a substitute for SQL AST
 * validation after SQL generation.
 */
export function validateAnalyticalPlanColumns(
    plan: AnalyticalPlan,
    schema: DatasetSchemaContext,
): string[] {
    const errors: string[] = [];
    if (plan.dataSourceId !== schema.dataSourceId) {
        errors.push("The plan's dataset does not match the selected dataset.");
        return errors;
    }

    const columns = new Map(schema.columns.map((column) => [column.name, column.type]));
    const assertColumn = (column: string, path: string) => {
        if (!columns.has(column)) errors.push(`${path} references an unavailable column "${column}".`);
    };

    for (const [index, metric] of plan.metrics.entries()) {
        if (metric.column) {
            assertColumn(metric.column, `metrics[${index}]`);
            if (NUMERIC_OPERATIONS.has(metric.operation) && columns.has(metric.column)) {
                const type = columns.get(metric.column);
                if (type !== "number") {
                    errors.push(`metrics[${index}] requires a numeric column; "${metric.column}" is typed ${type}.`);
                }
            }
        }
    }
    for (const [index, filter] of plan.filters.entries()) {
        assertColumn(filter.column, `filters[${index}]`);
        if (["gt", "gte", "lt", "lte"].includes(filter.operator) && columns.has(filter.column)) {
            const type = columns.get(filter.column);
            if (type !== "number" && type !== "date") {
                errors.push(`filters[${index}] requires a numeric or date column; "${filter.column}" is typed ${type}.`);
            }
        }
    }
    plan.groupBy.forEach((column, index) => assertColumn(column, `groupBy[${index}]`));
    plan.orderBy.forEach((item, index) => {
        const isMetricAlias = plan.metrics.some((metric) => metric.alias === item.field);
        if (!isMetricAlias) assertColumn(item.field, `orderBy[${index}]`);
    });

    if (plan.reportingPeriod && !schema.availableReportingPeriods.some(
        (period) => period.toLowerCase() === plan.reportingPeriod?.toLowerCase(),
    )) {
        errors.push("The requested reporting period is not available for the selected dataset.");
    }
    if (
        schema.periodMode === "SNAPSHOT"
        && schema.activeImportCount > 1
        && !plan.reportingPeriod
    ) {
        errors.push("A reporting period is required for snapshot datasets with multiple active imports.");
    }
    return errors;
}

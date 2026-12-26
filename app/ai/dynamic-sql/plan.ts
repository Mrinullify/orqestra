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
    relativeDateFilters: z.array(z.object({
        column: z.string().min(1),
        anchorColumn: z.string().min(1).optional(),
        amount: z.number().int().min(1).max(120),
        unit: z.enum(["days", "weeks", "months", "quarters", "years"]),
        anchor: z.enum(["dataset_max", "current_date"]),
        direction: z.literal("preceding").default("preceding"),
    }).strict()).max(5).optional(),
    groupBy: z.array(z.string().min(1)).max(3).default([]),
    orderBy: z.array(z.object({
        field: z.string().min(1),
        direction: z.enum(["asc", "desc"]),
    }).strict()).max(5).default([]),
    limit: z.number().int().min(1).max(100).default(100)
        .describe("Maximum rows to return. Must be an integer between 1 and 100; never exceed 100."),
}).strict();

export type AnalyticalPlan = z.infer<typeof analyticalPlanSchema>;

const NUMERIC_OPERATIONS = new Set(["sum", "average"]);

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

    const aliases = plan.metrics.map((metric) => metric.alias);
    if (new Set(aliases).size !== aliases.length) {
        errors.push("Metric aliases must be unique.");
    }
    if (aliases.some((alias) => plan.groupBy.includes(alias))) {
        errors.push("Metric aliases cannot duplicate group-by column names.");
    }
    if (new Set(plan.groupBy).size !== plan.groupBy.length) {
        errors.push("Group-by columns must be unique.");
    }
    for (const [index, metric] of plan.metrics.entries()) {
        if (metric.operation !== "count" && !metric.column) {
            errors.push(`metrics[${index}] requires a column for ${metric.operation}.`);
        }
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
    for (const [index, filter] of (plan.relativeDateFilters ?? []).entries()) {
        assertColumn(filter.column, `relativeDateFilters[${index}]`);
        const type = columns.get(filter.column);
        if (columns.has(filter.column) && type !== "date") {
            errors.push(`relativeDateFilters[${index}] requires a date column; "${filter.column}" is typed ${type}.`);
        }
        if (filter.anchorColumn) {
            assertColumn(filter.anchorColumn, `relativeDateFilters[${index}].anchorColumn`);
            const anchorType = columns.get(filter.anchorColumn);
            if (columns.has(filter.anchorColumn) && anchorType !== "date") {
                errors.push(`relativeDateFilters[${index}].anchorColumn requires a date column; "${filter.anchorColumn}" is typed ${anchorType}.`);
            }
        }
    }
    for (const [index, filter] of plan.filters.entries()) {
        assertColumn(filter.column, `filters[${index}]`);
        const type = columns.get(filter.column);
        if (Array.isArray(filter.value) !== (filter.operator === "in")) {
            errors.push(`filters[${index}] must use an array only with the in operator.`);
        }
        if (type === "number" && filter.value !== null && filter.operator !== "in" && (
            typeof filter.value !== "number"
            && (typeof filter.value !== "string" || filter.value.trim() === "" || !Number.isFinite(Number(filter.value)))
        )) {
            errors.push(`filters[${index}] requires a finite numeric value.`);
        }
        if (filter.value === null && !["eq", "neq"].includes(filter.operator)) {
            errors.push(`filters[${index}] can compare null only with eq or neq.`);
        }
        if (type === "date" && filter.value !== null) {
            const dateValues = Array.isArray(filter.value) ? filter.value : [filter.value];
            const invalidDate = dateValues.some((value) => value !== null && (
                typeof value !== "string"
                || !/^\d{4}-\d{2}-\d{2}$/.test(value)
                || !Number.isFinite(Date.parse(value + "T00:00:00Z"))
                || new Date(value + "T00:00:00Z").toISOString().slice(0, 10) !== value
            ));
            if (invalidDate) errors.push(`filters[${index}] requires ISO dates in YYYY-MM-DD format; use null with eq/neq for missing dates.`);
        }
        if (["gt", "gte", "lt", "lte"].includes(filter.operator)
            && type !== "number" && type !== "date") {
            errors.push(`filters[${index}] requires a numeric or date column; "${filter.column}" is typed ${type}.`);
        }
        if (filter.operator === "contains" && type !== "string") {
            errors.push(`filters[${index}] contains requires a string column.`);
        }
        if (filter.operator === "in" && Array.isArray(filter.value) && type === "number") {
            if (filter.value.some((value) => value !== null &&
                typeof value !== "number"
                && (typeof value !== "string" || value.trim() === "" || !Number.isFinite(Number(value)))
            )) {
                errors.push(`filters[${index}] requires finite numeric values.`);
            }
        }
    }
    plan.groupBy.forEach((column, index) => assertColumn(column, `groupBy[${index}]`));
    plan.orderBy.forEach((item, index) => {
        const isMetricAlias = plan.metrics.some((metric) => metric.alias === item.field);
        if (!isMetricAlias && !plan.groupBy.includes(item.field)) {
            errors.push(`orderBy[${index}] must reference a selected group-by column or metric alias.`);
        }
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

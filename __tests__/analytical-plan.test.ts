import {
    analyticalPlanSchema,
    validateAnalyticalPlanColumns,
} from "@/app/ai/dynamic-sql/plan";
import type { DatasetSchemaContext } from "@/app/services/data/schema-context.service";

const schema: DatasetSchemaContext = {
    dataSourceId: "dataset-1",
    datasetName: "Employee Roster",
    periodMode: "SNAPSHOT",
    activeImportCount: 1,
    availableReportingPeriods: ["Q2 2026", "Q3 2026"],
    columns: [
        { name: "department", type: "string" },
        { name: "annual_salary_inr", type: "number" },
        { name: "joining_date", type: "date" },
    ],
};

describe("analyticalPlanSchema", () => {
    it("can be exposed to the LLM as JSON Schema", () => {
        expect(() => analyticalPlanSchema.toJSONSchema()).not.toThrow();
    });

    it("accepts a valid multi-metric grouped plan", () => {
        const plan = analyticalPlanSchema.parse({
            dataSourceId: "dataset-1",
            reportingPeriod: "Q3 2026",
            metrics: [
                { operation: "count", alias: "employee_count" },
                { operation: "average", column: "annual_salary_inr", alias: "average_salary" },
            ],
            groupBy: ["department"],
            filters: [],
            orderBy: [{ field: "average_salary", direction: "desc" }],
            limit: 50,
        });
        expect(validateAnalyticalPlanColumns(plan, schema)).toEqual([]);
    });

    it("rejects duplicate metric aliases and missing metric columns", () => {
        const plan = analyticalPlanSchema.parse({
            dataSourceId: "dataset-1",
            metrics: [
                { operation: "sum", column: "annual_salary_inr", alias: "total" },
                { operation: "count", alias: "total" },
                { operation: "average", alias: "average_salary" },
            ],
        });
        expect(validateAnalyticalPlanColumns(plan, schema)).toEqual(expect.arrayContaining([
            "Metric aliases must be unique.",
            "metrics[2] requires a column for average.",
        ]));
    });

    it("rejects unknown columns and numeric operations on text columns", () => {
        const plan = analyticalPlanSchema.parse({
            dataSourceId: "dataset-1",
            metrics: [{ operation: "sum", column: "department", alias: "total" }],
            groupBy: ["not_a_column"],
        });
        expect(validateAnalyticalPlanColumns(plan, schema)).toEqual(expect.arrayContaining([
            expect.stringContaining('requires a numeric column'),
            expect.stringContaining('unavailable column "not_a_column"'),
        ]));
    });

    it("validates a shared date anchor column", () => {
        const plan = analyticalPlanSchema.parse({
            dataSourceId: "dataset-1",
            metrics: [{ operation: "count", alias: "employee_count" }],
            relativeDateFilters: [{
                column: "joining_date",
                anchorColumn: "joining_date",
                amount: 6,
                unit: "months",
                anchor: "dataset_max",
            }],
        });
        expect(validateAnalyticalPlanColumns(plan, schema)).toEqual([]);
    });

    it("allows MIN and MAX on date columns while keeping SUM and AVG numeric-only", () => {
        const datePlan = analyticalPlanSchema.parse({
            dataSourceId: "dataset-1",
            metrics: [
                { operation: "min", column: "joining_date", alias: "first_joining_date" },
                { operation: "max", column: "joining_date", alias: "latest_joining_date" },
            ],
        });
        expect(validateAnalyticalPlanColumns(datePlan, schema)).toEqual([]);

        const numericOnlyPlan = analyticalPlanSchema.parse({
            dataSourceId: "dataset-1",
            metrics: [{ operation: "average", column: "joining_date", alias: "average_joining_date" }],
        });
        expect(validateAnalyticalPlanColumns(numericOnlyPlan, schema)).toContain(
            'metrics[0] requires a numeric column; "joining_date" is typed date.',
        );
    });

    it("accepts relative date intent only for date-typed columns", () => {
        const validPlan = analyticalPlanSchema.parse({
            dataSourceId: "dataset-1",
            metrics: [{ operation: "count", alias: "employee_count" }],
            relativeDateFilters: [{
                column: "joining_date",
                amount: 6,
                unit: "months",
                anchor: "dataset_max",
            }],
        });
        expect(validateAnalyticalPlanColumns(validPlan, schema)).toEqual([]);

        const invalidPlan = analyticalPlanSchema.parse({
            dataSourceId: "dataset-1",
            metrics: [{ operation: "count", alias: "employee_count" }],
            relativeDateFilters: [{
                column: "department",
                amount: 6,
                unit: "months",
                anchor: "dataset_max",
            }],
        });
        expect(validateAnalyticalPlanColumns(invalidPlan, schema)).toContain(
            'relativeDateFilters[0] requires a date column; "department" is typed string.',
        );
    });

    it("accepts null equality filters for missing dates and rejects the literal string null", () => {
        const missingDatePlan = analyticalPlanSchema.parse({
            dataSourceId: "dataset-1",
            metrics: [{ operation: "count", alias: "employee_count" }],
            filters: [{ column: "joining_date", operator: "eq", value: null }],
        });
        expect(validateAnalyticalPlanColumns(missingDatePlan, schema)).toEqual([]);

        const invalidDatePlan = analyticalPlanSchema.parse({
            dataSourceId: "dataset-1",
            metrics: [{ operation: "count", alias: "employee_count" }],
            filters: [{ column: "joining_date", operator: "eq", value: "null" }],
        });
        expect(validateAnalyticalPlanColumns(invalidDatePlan, schema)).toContain(
            'filters[0] requires ISO dates in YYYY-MM-DD format; use null with eq/neq for missing dates.',
        );
    });

    it("rejects null with ordered comparisons and accepts null inside IN lists", () => {
        const invalidPlan = analyticalPlanSchema.parse({
            dataSourceId: "dataset-1",
            metrics: [{ operation: "count", alias: "employee_count" }],
            filters: [{ column: "joining_date", operator: "gt", value: null }],
        });
        expect(validateAnalyticalPlanColumns(invalidPlan, schema)).toContain(
            "filters[0] can compare null only with eq or neq.",
        );

        const inPlan = analyticalPlanSchema.parse({
            dataSourceId: "dataset-1",
            metrics: [{ operation: "count", alias: "employee_count" }],
            filters: [{ column: "joining_date", operator: "in", value: ["2026-01-01", null] }],
        });
        expect(validateAnalyticalPlanColumns(inPlan, schema)).toEqual([]);
    });

    it("requires a period for multi-import snapshot datasets", () => {
        const plan = analyticalPlanSchema.parse({
            dataSourceId: "dataset-1",
            metrics: [{ operation: "count", alias: "employee_count" }],
        });
        expect(validateAnalyticalPlanColumns(plan, { ...schema, activeImportCount: 2 })).toContain(
            "A reporting period is required for snapshot datasets with multiple active imports.",
        );
    });

    it("rejects a reporting period that is not in the selected dataset", () => {
        const plan = analyticalPlanSchema.parse({
            dataSourceId: "dataset-1",
            reportingPeriod: "Q4 2026",
            metrics: [{ operation: "count", alias: "employee_count" }],
        });
        expect(validateAnalyticalPlanColumns(plan, schema)).toContain(
            "The requested reporting period is not available for the selected dataset.",
        );
    });
});

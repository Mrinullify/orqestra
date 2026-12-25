jest.mock("server-only", () => ({}));
// The generated client is ESM, which Jest cannot load. Only the SQL helpers are needed.
jest.mock("../generated/prisma/client", () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const runtime = require("@prisma/client/runtime/client");
    return { Prisma: { sql: runtime.sqltag, join: runtime.join, raw: runtime.raw, empty: runtime.empty } };
});
jest.mock("@/app/lib/prisma", () => ({ prisma: {} }));
jest.mock("@/app/services/data/dataset-schema.service", () => ({
    assertDatasetColumns: jest.fn(),
    assertDatasetNumericColumns: jest.fn(),
    assertDatasetMinMaxColumns: jest.fn(),
    assertReportingPeriodSelection: jest.fn(),
}));
jest.mock("@/app/services/data/schema-context.service", () => ({
    getSelectedDatasetSchemaContext: jest.fn(),
}));
jest.mock("@/app/ai/dynamic-sql/sql-validator", () => ({
    validateAnalyticsSelect: jest.fn(),
}));
jest.mock("@/app/ai/dynamic-sql/date-range", () => ({
    resolvePrecedingDateRange: jest.fn(),
}));

import { buildDynamicAnalyticsQuery } from "@/app/services/data/dynamic-analytics.service";
import { analyticalPlanSchema } from "@/app/ai/dynamic-sql/plan";

const types = new Map([
    ["exit_date", "date"],
    ["annual_salary_inr", "number"],
    ["employment_status", "string"],
]);

function buildPlan(filter: Record<string, unknown>) {
    return analyticalPlanSchema.parse({
        dataSourceId: "dataset-1",
        metrics: [{ operation: "count", alias: "employee_count" }],
        filters: [filter],
    });
}

describe("dynamic analytics SQL filter generation", () => {
    it("generates IS NULL for a missing date filter instead of binding the text null", () => {
        const query = buildDynamicAnalyticsQuery(
            buildPlan({ column: "exit_date", operator: "eq", value: null }),
            types,
            "org-1",
        );

        expect(query.sql).toContain("IS NULL");
        expect(query.values).not.toContain(null);
        expect(query.values).not.toContain("null");
    });

    it("generates IS NOT NULL for neq null filters", () => {
        const query = buildDynamicAnalyticsQuery(
            buildPlan({ column: "exit_date", operator: "neq", value: null }),
            types,
            "org-1",
        );
        expect(query.sql).toContain("IS NOT NULL");
        expect(query.values).not.toContain("null");
    });

    it("supports IN filters containing both dates and null", () => {
        const query = buildDynamicAnalyticsQuery(
            buildPlan({ column: "exit_date", operator: "in", value: ["2026-01-01", null] }),
            types,
            "org-1",
        );
        expect(query.sql).toContain(" OR ");
        expect(query.sql).toContain("IS NULL");
        expect(query.values).toContain("2026-01-01");
        expect(query.values).not.toContain("null");
    });

    it("groups by select-list positions for parameterized JSON columns", () => {
        const plan = analyticalPlanSchema.parse({
            dataSourceId: "dataset-1",
            groupBy: ["department"],
            metrics: [{ operation: "count", alias: "employee_count" }],
            filters: [],
            orderBy: [{ field: "employee_count", direction: "desc" }],
            limit: 100,
        });
        const query = buildDynamicAnalyticsQuery(plan, types, "org-1");

        expect(query.sql).toContain("GROUP BY 1");
        expect(query.sql).not.toContain('GROUP BY jsonb_extract_path_text("data"');
    });

    it("rejects a literal null string for a date comparison", () => {
        expect(() => buildDynamicAnalyticsQuery(
            buildPlan({ column: "exit_date", operator: "eq", value: "null" }),
            types,
            "org-1",
        )).toThrow('Date filter value "null" is invalid');
    });
});

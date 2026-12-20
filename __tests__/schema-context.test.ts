import { buildDatasetSchemaContext } from "@/app/services/data/schema-context.service";

describe("buildDatasetSchemaContext", () => {
    it("returns only schema metadata and excludes imported row data", () => {
        const result = buildDatasetSchemaContext({
            id: "source-1",
            name: "Employee Roster",
            periodMode: "SNAPSHOT",
            schema: {
                columns: ["employee_id", "annual_salary_inr", "joining_date"],
                types: {
                    employee_id: "string",
                    annual_salary_inr: "number",
                    joining_date: "date",
                    unexpected: "object",
                },
                sampleRows: [{ employee_id: "private-value" }],
            },
            imports: [{
                reportingPeriod: "Q2 2026",
                columns: [{ normalizedName: "legacy_column" }],
            }],
        });

        expect(result).toEqual({
            dataSourceId: "source-1",
            datasetName: "Employee Roster",
            periodMode: "SNAPSHOT",
            activeImportCount: 1,
            availableReportingPeriods: ["Q2 2026"],
            columns: [
                { name: "employee_id", type: "string" },
                { name: "annual_salary_inr", type: "number" },
                { name: "joining_date", type: "date" },
            ],
        });
        expect(JSON.stringify(result)).not.toContain("private-value");
        expect(JSON.stringify(result)).not.toContain("sampleRows");
    });

    it("falls back to active import column mappings for legacy datasets", () => {
        const result = buildDatasetSchemaContext({
            id: "source-2",
            name: "Legacy Dataset",
            periodMode: "ADDITIVE",
            schema: null,
            imports: [
                { reportingPeriod: "January", columns: [{ normalizedName: "department" }, { normalizedName: "salary" }] },
                { reportingPeriod: "February", columns: [{ normalizedName: "department" }, { normalizedName: "salary" }] },
            ],
        });

        expect(result.columns).toEqual([
            { name: "department", type: "unknown" },
            { name: "salary", type: "unknown" },
        ]);
        expect(result.availableReportingPeriods).toEqual(["January", "February"]);
        expect(result.activeImportCount).toBe(2);
    });

    it("normalizes invalid or missing column types to unknown", () => {
        const result = buildDatasetSchemaContext({
            id: "source-3",
            name: "Dataset",
            periodMode: "ADDITIVE",
            schema: { columns: ["notes"], types: { notes: "object" } },
            imports: [],
        });
        expect(result.columns).toEqual([{ name: "notes", type: "unknown" }]);
    });
});

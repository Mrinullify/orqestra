import { buildCopilotTablePayload, collectBoundedQueryRows, formatCopilotToolResult } from "@/app/lib/ai/response-format";

describe("Copilot deterministic result formatting", () => {
    it("reports the true matching total and visible row range", () => {
        const message = formatCopilotToolResult("query_company_data", {
            dataSource: { name: "Employee Roster" },
            count: 2,
            totalCount: 7,
            rows: [
                { rowNumber: 1, data: { employee_name: "Asha", department: "Sales" } },
                { rowNumber: 2, data: { employee_name: "Ravi", department: "Sales" } },
            ],
            limit: 2,
            offset: 0,
            hasMore: true,
            nextOffset: 2,
        });

        expect(message).toContain("Found 7 matching rows");
        expect(message).toContain("Showing 1–2 of 7");
        expect(message).not.toContain("employee_name: Asha");
        expect(message).toContain("next page starts at offset 2");
    });

    it("builds structured table payloads for row queries", () => {
        const table = buildCopilotTablePayload("query_company_data", {
            dataSource: { name: "Employee Roster" },
            totalCount: 7,
            rows: [
                { rowNumber: 1, data: { employee_name: "Asha", department: "Sales" } },
                { rowNumber: 2, data: { employee_name: "Ravi", department: "Sales" } },
            ],
            offset: 0,
            hasMore: true,
            nextOffset: 2,
        });

        expect(table).toMatchObject({
            columns: ["employee_name", "department"],
            totalCount: 7,
            offset: 0,
            hasMore: true,
            nextOffset: 2,
        });
        expect(table?.rows).toEqual([
            { employee_name: "Asha", department: "Sales" },
            { employee_name: "Ravi", department: "Sales" },
        ]);
    });

    it("builds structured tables for grouped analytics", () => {
        const table = buildCopilotTablePayload("group_company_data", {
            groupBy: "department",
            operation: "count",
            groups: [
                { groupValue: "Sales", value: 12 },
                { groupValue: "Engineering", value: 8 },
            ],
        });

        expect(table?.columns).toEqual(["department", "count"]);
        expect(table?.rows).toEqual([
            { department: "Sales", count: 12 },
            { department: "Engineering", count: 8 },
        ]);
    });

    it("formats aggregate values without another model response", () => {
        const message = formatCopilotToolResult("aggregate_company_data", {
            dataSource: { name: "Employee Roster" },
            column: "salary",
            values: { average: 72000, min: 40000, max: 110000 },
        });

        expect(message).toContain("average: 72000 (salary)");
        expect(message).toContain("min: 40000 (salary)");
        expect(message).toContain("max: 110000 (salary)");
    });

    it("formats grouped values for both text and chart responses", () => {
        const message = formatCopilotToolResult("group_company_data", {
            groupBy: "department",
            operation: "count",
            groups: [
                { groupValue: "Sales", value: 12 },
                { groupValue: "Engineering", value: 8 },
            ],
        });

        expect(message).toContain("count grouped by department");
        expect(message).toContain("Sales: 12");
        expect(message).toContain("Engineering: 8");
    });
    it("preserves the validated query for a subsequent page", () => {
        const table = buildCopilotTablePayload("query_company_data", {
            dataSource: { name: "Employee Roster" },
            totalCount: 150,
            rows: [{ rowNumber: 1, data: { employee_name: "Asha" } }],
            offset: 0,
            hasMore: true,
            nextOffset: 100,
        }, {
            dataSourceId: "selected-dataset",
            search: "Asha",
            reportingPeriod: "Q3 2026",
            filters: [{ column: "department", value: "Sales" }],
            limit: 100,
            offset: 100,
        });

        expect(table?.continuation).toEqual({
            dataSourceId: "selected-dataset",
            search: "Asha",
            reportingPeriod: "Q3 2026",
            filters: [{ column: "department", value: "Sales" }],
            limit: 100,
            offset: 100,
        });
    });

});


describe("Copilot bounded pagination", () => {
    it("fetches forward pages and never exceeds the 500-row cap", async () => {
        const fetchPage = jest.fn(async (offset: number, limit: number) => ({
            rows: Array.from({ length: limit }, (_, index) => ({ id: offset + index })),
            offset,
            totalCount: 620,
            hasMore: offset + limit < 620,
            nextOffset: offset + limit < 620 ? offset + limit : null,
        }));

        const result = await collectBoundedQueryRows({
            rows: Array.from({ length: 100 }, (_, id) => ({ id })),
            offset: 0,
            totalCount: 620,
            hasMore: true,
            nextOffset: 100,
        }, fetchPage);

        expect(result.rows).toHaveLength(500);
        expect(result.count).toBe(500);
        expect(result.hasMore).toBe(true);
        expect(result.nextOffset).toBe(500);
        expect(fetchPage).toHaveBeenLastCalledWith(400, 100);
    });

    it("stops when a page does not advance and keeps the rows already fetched", async () => {
        const result = await collectBoundedQueryRows({
            rows: [{ id: 1 }],
            offset: 0,
            totalCount: 10,
            hasMore: true,
            nextOffset: 1,
        }, async () => ({
            rows: [{ id: 2 }],
            offset: 0,
            totalCount: 10,
            hasMore: true,
            nextOffset: 1,
        }));

        expect(result.rows).toEqual([{ id: 1 }]);
        expect(result.hasMore).toBe(false);
        expect(result.nextOffset).toBeNull();
    });

    it("preserves partial results and continuation when a later page fails", async () => {
        const result = await collectBoundedQueryRows({
            rows: [{ id: 1 }],
            offset: 0,
            totalCount: 3,
            hasMore: true,
            nextOffset: 1,
        }, async () => {
            throw new Error("temporary database failure");
        });

        expect(result.rows).toEqual([{ id: 1 }]);
        expect(result.hasMore).toBe(true);
        expect(result.nextOffset).toBe(1);
    });
});

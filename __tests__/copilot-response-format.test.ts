import { formatCopilotToolResult } from "@/app/lib/ai/response-format";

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
        expect(message).toContain("employee_name: Asha");
        expect(message).toContain("next page starts at offset 2");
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
});

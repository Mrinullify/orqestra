import {
    executeMultiStepAnalytics,
    multiStepAnalyticsSchema,
} from "@/app/ai/tools/multi-step-analytics";
import { executeDynamicAnalytics } from "@/app/services/data/dynamic-analytics.service";

jest.mock("@/app/services/data/dynamic-analytics.service", () => ({
    executeDynamicAnalytics: jest.fn(),
}));

const executeMock = jest.mocked(executeDynamicAnalytics);
const context = {
    userId: "user-1",
    organizationId: "org-1",
    role: "HR",
    requestId: "request-1",
    source: "AI",
} as never;

function queryPlan() {
    return {
        dataSourceId: "dataset-1",
        metrics: [{ operation: "count" as const, alias: "total" }],
        filters: [],
        groupBy: [],
        orderBy: [],
        limit: 10,
    };
}

describe("multi-step analytics orchestration", () => {
    beforeEach(() => executeMock.mockReset());

    it("exposes a JSON-Schema-compatible tool contract", () => {
        expect(() => multiStepAnalyticsSchema.toJSONSchema()).not.toThrow();
    });

    it("runs independent SQL steps and resolves calculations by step ID and output alias", async () => {
        executeMock
            .mockResolvedValueOnce({ rows: [{ total: 42 }] } as never)
            .mockResolvedValueOnce({ rows: [{ total: 57 }] } as never);

        const result = await executeMultiStepAnalytics(context, {
            analysis: { intent: "comparison", objective: "Test analytical execution", population: "Test dataset", evidenceNeeded: [], limitationChecks: [] },
            steps: [
                { id: "new_hires", type: "query", description: "Count hires", plan: queryPlan() },
                { id: "exits", type: "query", description: "Count exits", plan: queryPlan() },
                {
                    id: "net_change",
                    type: "calculation",
                    description: "Hires minus exits",
                    operation: "subtract",
                    left: { stepId: "new_hires", field: "total" },
                    right: { stepId: "exits", field: "total" },
                },
                {
                    id: "hiring_ratio",
                    type: "calculation",
                    description: "Hires divided by exits",
                    operation: "divide",
                    left: { stepId: "new_hires", field: "total" },
                    right: { stepId: "exits", field: "total" },
                },
            ],
        });

        expect(executeMock).toHaveBeenCalledTimes(2);
        expect(result.results.new_hires).toEqual({ rows: [{ total: 42 }] });
        expect(result.results.exits).toEqual({ rows: [{ total: 57 }] });
        expect(result.results.net_change).toMatchObject({ value: -15, operation: "subtract" });
        expect(result.results.hiring_ratio).toMatchObject({ value: 42 / 57, operation: "divide" });
    });

    it("rejects duplicate step IDs", async () => {
        executeMock.mockResolvedValue({ rows: [{ total: 1 }] } as never);
        await expect(executeMultiStepAnalytics(context, {
            analysis: { intent: "comparison", objective: "Test analytical execution", population: "Test dataset", evidenceNeeded: [], limitationChecks: [] },
            steps: [
                { id: "same", type: "query", description: "First", plan: queryPlan() },
                { id: "same", type: "query", description: "Second", plan: queryPlan() },
            ],
        })).rejects.toThrow("unique ID");
        expect(executeMock).not.toHaveBeenCalled();
    });

    it("rejects references to unknown steps", async () => {
        await expect(executeMultiStepAnalytics(context, {
            analysis: { intent: "comparison", objective: "Test analytical execution", population: "Test dataset", evidenceNeeded: [], limitationChecks: [] },
            steps: [
                { id: "query_one", type: "query", description: "Count hires", plan: queryPlan() },
                {
                    id: "ratio",
                    type: "calculation",
                    description: "Invalid reference",
                    operation: "divide",
                    left: { stepId: "query_one", field: "total" },
                    right: { stepId: "missing", field: "total" },
                },
            ],
        })).rejects.toThrow('unknown or non-query step "missing"');
    });

    it("rejects division by zero", async () => {
        executeMock.mockResolvedValue({ rows: [{ total: 0 }] } as never);
        await expect(executeMultiStepAnalytics(context, {
            analysis: { intent: "comparison", objective: "Test analytical execution", population: "Test dataset", evidenceNeeded: [], limitationChecks: [] },
            steps: [
                { id: "hires", type: "query", description: "Hires", plan: queryPlan() },
                { id: "exits", type: "query", description: "Exits", plan: queryPlan() },
                {
                    id: "ratio",
                    type: "calculation",
                    description: "Ratio",
                    operation: "divide",
                    left: { stepId: "hires", field: "total" },
                    right: { stepId: "exits", field: "total" },
                },
            ],
        })).rejects.toThrow("divide by zero");
    });

    it("aligns grouped query results by department for grouped calculations", async () => {
        executeMock
            .mockResolvedValueOnce({ rows: [{ department: "Sales", total: 20 }, { department: "HR", total: 8 }] } as never)
            .mockResolvedValueOnce({ rows: [{ department: "HR", total: 10 }, { department: "Sales", total: 25 }] } as never);
        const result = await executeMultiStepAnalytics(context, {
            analysis: { intent: "comparison", objective: "Test analytical execution", population: "Test dataset", evidenceNeeded: [], limitationChecks: [] },
            steps: [
                { id: "current", type: "query", description: "Current period", plan: { ...queryPlan(), groupBy: ["department"] } },
                { id: "baseline", type: "query", description: "Baseline period", plan: { ...queryPlan(), groupBy: ["department"] } },
                { id: "change", type: "grouped_calculation", description: "Department change",
                    operation: "percentage_change",
                    left: { stepId: "current", field: "total" },
                    right: { stepId: "baseline", field: "total" },
                    groupBy: ["department"] },
            ],
        });
        const rows = (result.results.change as { rows: Array<Record<string, unknown>> }).rows;
        expect(rows.find((row) => row.department === "Sales")?.value).toBe(-20);
        expect(rows.find((row) => row.department === "HR")?.value).toBe(-20);
    });

});

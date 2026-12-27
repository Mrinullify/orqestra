/** @jest-environment node */
jest.mock("server-only", () => ({}));
jest.mock("@/app/lib/ai/approvals", () => ({ ApprovalRequiredError: class extends Error {} }));
jest.mock("@/app/lib/ai/context", () => ({
    getToolContext: async () => ({ userId: "u", organizationId: "o", role: "HR", requestId: "r", source: "AI" }),
}));
jest.mock("@/app/services/data/schema-context.service", () => ({
    getSelectedDatasetSchemaContext: async () => ({
        dataSourceId: "d", datasetName: "D", periodMode: "SNAPSHOT", activeImportCount: 1,
        availableReportingPeriods: ["Current"], columns: [{ name: "department", type: "string" }],
    }),
}));
const mockRun = jest.fn();
jest.mock("@/app/services/data/dynamic-analytics.service", () => ({ executeDynamicAnalytics: mockRun }));
const mockExecuteTool = jest.fn();
jest.mock("@/app/ai/tools", () => {
    const { multiStepAnalyticsTool } = jest.requireActual("@/app/ai/tools/multi-step-analytics");
    return { toolRegistry: new Map([[multiStepAnalyticsTool.name, multiStepAnalyticsTool]]), executeTool: mockExecuteTool };
});

import { summarizeCounts } from "@/app/ai/analytics/count-summary";
import { describeGroupGap, widenSingleGroup } from "@/app/ai/analytics/group-gap";
import { toMultiStepInput } from "@/app/ai/tools/comparison";
import { analyticalPlanSchema } from "@/app/ai/dynamic-sql/plan";
import { executeMultiStepAnalytics, multiStepAnalyticsSchema } from "@/app/ai/tools/multi-step-analytics";
import { dropNullOptionals, toProviderSchema } from "@/app/ai/llm/tool-schema";

process.env.GROQ_API_KEY = "test";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { POST } = require("@/app/api/ai/chat/route") as typeof import("@/app/api/ai/chat/route");

const context = { userId: "u", organizationId: "o", role: "HR" as const, requestId: "r", source: "AI" as const };
const plan = (extra: object = {}) => ({ dataSourceId: "d", metrics: [{ operation: "count", alias: "n" }], ...extra });
const args = (analysis: object = {}, extra: object = {}) => ({
    analysis: { intent: "metric_lookup", objective: "count", population: "all", ...analysis },
    steps: [{ id: "a", type: "query", description: "count", plan: plan(extra) }],
});
const reply = (status: number, body: object) => new Response(JSON.stringify(body), { status });
const completion = (argumentsText: string, finish_reason = "tool_calls") => reply(200, {
    choices: [{ finish_reason, message: { role: "assistant", content: null, tool_calls: [
        { id: "1", type: "function", function: { name: "run_multi_step_analytics", arguments: argumentsText } },
    ] } }],
});
const invalid = () => reply(400, { error: { code: "tool_use_failed",
    message: "tool call validation failed: /steps/0/plan/limit: must be <= 100", failed_generation: "SECRET" } });
const ask = () => POST(new Request("http://x", { method: "POST",
    body: JSON.stringify({ message: "How many?", dataSourceId: "d" }) }));

let fetchMock: jest.SpyInstance;
beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, "info").mockImplementation(() => {});
    jest.spyOn(console, "warn").mockImplementation(() => {});
    jest.spyOn(console, "error").mockImplementation(() => {});
    fetchMock = jest.spyOn(global, "fetch");
});

describe("optional fields", () => {
    it.each(["timeWindow", "comparisonBasis"])("%s may be omitted or null, but Zod itself stays strict", (field) => {
        expect(multiStepAnalyticsSchema.safeParse(args()).success).toBe(true);
        const withNull = args({ [field]: null });
        expect(multiStepAnalyticsSchema.safeParse(withNull).success).toBe(false);
        expect(multiStepAnalyticsSchema.safeParse(dropNullOptionals(withNull, multiStepAnalyticsSchema)).success).toBe(true);
    });
    it("tells the provider that optional fields accept null", () => {
        const analysis = (toProviderSchema(multiStepAnalyticsSchema) as { properties: Record<string, { properties: Record<string, { type: unknown }> }> }).properties.analysis;
        expect(analysis.properties.timeWindow.type).toEqual(["string", "null"]);
        expect(analysis.properties.objective.type).toBe("string");
    });
    it("keeps null on required fields, such as an eq-null filter value", () => {
        const input = args({ objective: null }, { filters: [{ column: "department", operator: "eq", value: null }] });
        const cleaned = dropNullOptionals(input, multiStepAnalyticsSchema) as { analysis: { objective: unknown }; steps: { plan: { filters: { value: unknown }[] } }[] };
        expect(cleaned.analysis.objective).toBeNull();
        expect(cleaned.steps[0].plan.filters[0].value).toBeNull();
    });
});

describe("query limit", () => {
    it("accepts 100 and rejects 101", () => {
        expect(analyticalPlanSchema.safeParse(plan({ limit: 100 })).success).toBe(true);
        expect(analyticalPlanSchema.safeParse(plan({ limit: 101 })).success).toBe(false);
    });
    it("refuses a comparison over cut-off groups", async () => {
        mockRun.mockResolvedValue({ rows: [{ department: "A", n: 1 }] });
        const query = (id: string) => ({ id, type: "query", description: id, plan: plan({ groupBy: ["department"], limit: 1 }) });
        const input = multiStepAnalyticsSchema.parse({ ...args(), steps: [query("a"), query("b"),
            { id: "c", type: "grouped_calculation", description: "c", operation: "subtract",
                left: { stepId: "a", field: "n" }, right: { stepId: "b", field: "n" }, groupBy: ["department"] }] });
        await expect(executeMultiStepAnalytics(context, input)).rejects.toThrow("cut off");
    });
    it("still executes a valid multi-step plan", async () => {
        mockRun.mockResolvedValueOnce({ rows: [{ n: 10 }] }).mockResolvedValueOnce({ rows: [{ n: 4 }] });
        const input = multiStepAnalyticsSchema.parse({ ...args(), steps: [
            { id: "a", type: "query", description: "a", plan: plan() },
            { id: "b", type: "query", description: "b", plan: plan() },
            { id: "c", type: "calculation", description: "c", operation: "subtract",
                left: { stepId: "a", field: "n" }, right: { stepId: "b", field: "n" } }] });
        expect((await executeMultiStepAnalytics(context, input)).results.c).toMatchObject({ value: 6 });
    });
});

describe("chat route failures", () => {
    it("runs nothing when the reply hit the completion limit", async () => {
        fetchMock.mockResolvedValueOnce(completion(JSON.stringify(args()), "length"));
        const response = await ask();
        expect(response.status).toBe(422);
        expect(mockExecuteTool).not.toHaveBeenCalled();
    });
    it("runs nothing for malformed arguments", async () => {
        fetchMock.mockResolvedValueOnce(completion('{"analysis":'));
        expect((await ask()).status).toBe(200);
        expect(mockExecuteTool).not.toHaveBeenCalled();
    });
    it("strips optional nulls before executing", async () => {
        fetchMock.mockResolvedValueOnce(completion(JSON.stringify(args({ timeWindow: null }))));
        mockExecuteTool.mockResolvedValue({ results: {} });
        await ask();
        expect(mockExecuteTool.mock.calls[0][1].analysis).not.toHaveProperty("timeWindow");
    });
    it("draws a chart the user asked for before a clarification", async () => {
        fetchMock.mockResolvedValueOnce(completion(JSON.stringify(args({ chart: true }))));
        mockExecuteTool.mockResolvedValue({ results: { a: { rows: [{ department: "HR", n: 3 }] } } });
        const body = await (await ask()).json();
        expect(body.chart.points).toEqual([{ label: "HR", value: 3 }]);
    });
    it("charts a flat single query", async () => {
        const flat = plan({ groupBy: ["department"], chart: true });
        fetchMock.mockResolvedValueOnce(reply(200, { choices: [{ finish_reason: "tool_calls", message: { role: "assistant", content: null,
            tool_calls: [{ id: "1", type: "function", function: { name: "run_dynamic_analytics", arguments: JSON.stringify(flat) } }] } }] }));
        mockExecuteTool.mockResolvedValue({ rows: [{ department: "HR", n: 3 }] });
        const body = await (await ask()).json();
        expect(body.chart.points).toEqual([{ label: "HR", value: 3 }]);
    });
    it("builds the bookkeeping for a two-query comparison", () => {
        const q = plan({ groupBy: ["department"] });
        const input = toMultiStepInput({ queries: [analyticalPlanSchema.parse(q), analyticalPlanSchema.parse(q)], operation: "subtract" });
        expect(input.steps.map((step) => step.type)).toEqual(["query", "query", "grouped_calculation"]);
    });
    it("computes the highest to lowest gap in code", () => {
        const salary = { groupBy: ["department"], limit: 100, metrics: [{ operation: "average", alias: "a" }] };
        expect(describeGroupGap(salary, { rows: [{ department: "HR", a: 100 }, { department: "Eng", a: 150 }] }))
            .toBe("Highest: Eng (150). Lowest: HR (100). Difference: 50, 50% higher.");
    });
    it("does not let an average be filtered down to the one group it is grouped by", () => {
        const query = plan({ groupBy: ["department"], metrics: [{ operation: "average", alias: "a" }],
            filters: [{ column: "department", operator: "eq", value: "Eng" }, { column: "status", operator: "eq", value: "Active" }] });
        expect(widenSingleGroup(query)).toMatchObject({ limit: 100, filters: [{ column: "status" }] });
        const count = plan({ groupBy: ["department"], filters: [{ column: "department", operator: "eq", value: "Eng" }] });
        expect(widenSingleGroup(count)).toBe(count);
    });
    it("makes no second model call when code already computed the gap", async () => {
        const query = plan({ groupBy: ["department"], metrics: [{ operation: "average", alias: "a" }] });
        fetchMock.mockResolvedValueOnce(reply(200, { choices: [{ finish_reason: "tool_calls", message: { role: "assistant", content: null,
            tool_calls: [{ id: "1", type: "function", function: { name: "run_dynamic_analytics", arguments: JSON.stringify(query) } }] } }] }));
        mockExecuteTool.mockResolvedValue({ rows: [{ department: "Eng", a: 150 }, { department: "HR", a: 100 }] });
        const response = await POST(new Request("http://x", { method: "POST",
            body: JSON.stringify({ message: "Why is Eng highest compared with the others?", dataSourceId: "d" }) }));
        expect((await response.json()).message).toContain("Lowest: HR (100)");
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });
    it("ranks a count breakdown and leaves blank reasons out", () => {
        const query = { groupBy: ["reason", "department"], limit: 100, metrics: [{ operation: "count", alias: "n" }] };
        const rows = [
            { reason: null, department: "IT", n: 419 },
            { reason: "Resignation", department: "Product", n: 10 }, { reason: "Resignation", department: "IT", n: 3 },
            { reason: "Relocation", department: "IT", n: 4 },
        ];
        const text = summarizeCounts(query, { rows });
        expect(text).toContain("out of 17 records");
        expect(text).toContain("1. Resignation: 13 (76.5%), most in Product (10)");
        expect(text).toContain("419 records have no reason");
    });
    it("repairs a provider validation error once", async () => {
        fetchMock.mockResolvedValueOnce(invalid()).mockResolvedValueOnce(completion(JSON.stringify(args())));
        mockExecuteTool.mockResolvedValue({ results: {} });
        expect((await ask()).status).toBe(200);
        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(fetchMock.mock.calls[1][1].body).toContain("/steps/0/plan/limit");
    });
    it("gives a safe 422 after two failures and leaks nothing", async () => {
        fetchMock.mockImplementation(async () => invalid());
        const response = await ask();
        expect(response.status).toBe(422);
        expect(await response.text()).not.toContain("SECRET");
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });
    it.each([[413, ""], [400, "context_length_exceeded"]])("maps %s %s to a 413", async (status, code) => {
        fetchMock.mockResolvedValueOnce(reply(status, { error: { code } }));
        expect((await ask()).status).toBe(413);
    });
    it("sends low reasoning effort to gpt-oss", async () => {
        fetchMock.mockResolvedValueOnce(completion(JSON.stringify(args())));
        mockExecuteTool.mockResolvedValue({ results: {} });
        await ask();
        expect(JSON.parse(fetchMock.mock.calls[0][1].body).reasoning_effort).toBe("low");
    });
});

import { selectCopilotToolNames } from "@/app/ai/llm/tool-router";

describe("selectCopilotToolNames", () => {
    it("selects only the advanced tool for cohort, headcount and correlation questions", () => {
        expect(selectCopilotToolNames("What is the retention rate for the January cohort?"))
            .toEqual(["run_advanced_hr_analytics"]);
        expect(selectCopilotToolNames("What was historical headcount on 1 June?"))
            .toEqual(["run_advanced_hr_analytics"]);
        expect(selectCopilotToolNames("What is the correlation between overtime and engagement?"))
            .toEqual(["run_advanced_hr_analytics"]);
    });

    it("selects multi-step analytics for workforce flow comparisons", () => {
        expect(selectCopilotToolNames("Is hiring keeping pace with employee exits?"))
            .toEqual(["run_multi_step_analytics"]);
    });

    it("routes active-versus-exited status counts to one grouped query", () => {
        expect(selectCopilotToolNames("How many employees are currently active and how many have exited?"))
            .toEqual(["group_company_data"]);
    });

    it("routes counts by employment status category to grouped analytics", () => {
        expect(selectCopilotToolNames("How many total employees are in each employment_status category?"))
            .toEqual(["group_company_data"]);
        expect(selectCopilotToolNames("Count employees by employment status"))
            .toEqual(["group_company_data"]);
    });

    it("keeps hire-versus-exit event comparisons on the multi-step path", () => {
        expect(selectCopilotToolNames("Compare hires and exits over the last six months."))
            .toEqual(["run_multi_step_analytics"]);
    });

    it("selects dynamic analytics for a single relative-date metric", () => {
        expect(selectCopilotToolNames("How many employees joined in the last six months?"))
            .toEqual(["run_dynamic_analytics"]);
    });

    it("routes 'at each job level' to grouped analytics", () => {
        expect(selectCopilotToolNames("How many employees are at each job level?"))
            .toEqual(["group_company_data"]);
    });

    it("selects the smallest straightforward tool", () => {
        expect(selectCopilotToolNames("How many employees are in the dataset?"))
            .toEqual(["aggregate_company_data"]);
        expect(selectCopilotToolNames("What is the average salary by department?"))
            .toEqual(["group_company_data"]);
        expect(selectCopilotToolNames("Show employees in the Sales department"))
            .toEqual(["query_company_data"]);
        expect(selectCopilotToolNames("Who earns more than 80000?"))
            .toEqual(["compare_company_data"]);
    });

    it("never sends the full registry for an ambiguous question", () => {
        expect(selectCopilotToolNames("Can you help me understand our workforce?").length).toBeLessThanOrEqual(5);
    });
});

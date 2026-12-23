/**
 * Keep the planner request small by exposing only tools relevant to the
 * question. The selected dataset schema is already supplied by the server,
 * so discovery tools are intentionally not sent to the model.
 */
export function selectCopilotToolNames(question: string): string[] {
    const text = question.toLowerCase();

    const advanced = /\b(cohort|retention|early attrition|historical headcount|headcount at|correlation|correlate|relationship between|cross[- ]dataset|join two datasets)\b/.test(text);
    const statusBreakdown = /\b(active|exited|terminated|inactive)\b/.test(text)
        && /\b(and|versus|vs|compare|breakdown|how many|count)\b/.test(text);
    const multiStep = /\b(keeping pace|versus|\bvs\.?\b|compare|comparison|compared with|difference between|net workforce|hiring.to.exit|hire.to.exit|attrition rate|trend|over time|month.over.month|quarter.over.quarter|increase|decrease|change between|relationship|correlation)\b/.test(text)
        || (/\b(hir(e|es|ing)|exit(s|ed)?)\b/.test(text) && /\b(and|versus|vs|compare|ratio|difference)\b/.test(text));
    const relativeDate = /\b(last|past|previous|prior|year to date|ytd|this quarter|previous quarter)\b/.test(text)
        && /\b(day|week|month|quarter|year|30|60|90|six|twelve|3|6|12)\b/.test(text);
    const grouped = /\b(by|per|across each|for each|in each|at each)\s+(department|location|region|team|job title|job level|employment type|employment_status|employment status|status)\b/.test(text)
        || /\b(department|location|region|team|job title|job level|employment type|employment_status|employment status|status)\b/.test(text)
            && /\b(each|every|category|categories|breakdown|distribution|grouped|rank|ranking|highest|lowest)\b/.test(text);
    const threshold = /\b(more than|greater than|above|below|less than|at least|at most|exceed|under)\b/.test(text);
    const rowLookup = /\b(show|list|find|search|lookup|who is|details for|records for|all employees)\b/.test(text);
    const simpleAggregate = /\b(how many|count|total|sum|average|avg|minimum|maximum|min|max)\b/.test(text);

    if (advanced) return ["run_advanced_hr_analytics"];
    // A current active/exited split is a single grouped status count when the
    // selected roster exposes employment_status; avoid unnecessary multi-step plans.
    if (statusBreakdown) return ["group_company_data"];
    // Multi-step query plans already support relativeDateFilters; exposing
    // the standalone dynamic tool as well only wastes prompt tokens.
    if (multiStep) return ["run_multi_step_analytics"];
    if (relativeDate) return ["run_dynamic_analytics"];
    if (grouped) return ["group_company_data"];
    if (threshold) return ["compare_company_data"];
    if (rowLookup) return ["query_company_data"];
    if (simpleAggregate) return ["aggregate_company_data"];

    // Ambiguous questions get the compact core set, not every registered tool.
    return [
        "aggregate_company_data",
        "group_company_data",
        "query_company_data",
        "run_dynamic_analytics",
        "run_multi_step_analytics",
    ];
}

/**
 * Canonical HR metric semantics used by the analytical planner.
 *
 * These definitions intentionally describe formulas and data requirements,
 * not guessed physical column names. Physical columns are resolved against
 * the selected dataset schema before a plan is executed.
 */
export type HrMetricDefinition = {
    id: string;
    label: string;
    kind: "count" | "flow" | "ratio" | "rate" | "stock" | "average";
    description: string;
    formula: string;
    requiredSemantics: string[];
    caveats: string[];
};

export const HR_METRIC_REGISTRY: readonly HrMetricDefinition[] = [
    {
        id: "hires",
        label: "Hires",
        kind: "flow",
        description: "Employees whose hire event falls inside the reporting window.",
        formula: "COUNT(employee_id WHERE hire_date is within the reporting window)",
        requiredSemantics: ["employee_id", "hire_date"],
        caveats: ["Count distinct employees when the source can contain multiple rows per employee."],
    },
    {
        id: "exits",
        label: "Exits",
        kind: "flow",
        description: "Employees whose exit event falls inside the reporting window.",
        formula: "COUNT(employee_id WHERE exit_date is within the reporting window)",
        requiredSemantics: ["employee_id", "exit_date"],
        caveats: ["Count distinct employees when the source can contain multiple rows per employee.", "Do not treat missing exit dates as exits."],
    },
    {
        id: "net_workforce_change",
        label: "Net workforce change",
        kind: "flow",
        description: "Net change from recorded hires and exits in the same population and reporting window.",
        formula: "hires - exits",
        requiredSemantics: ["hires", "exits"],
        caveats: ["This is not closing headcount unless opening headcount and all workforce movements are reconciled."],
    },
    {
        id: "hiring_to_exit_ratio",
        label: "Hiring-to-exit ratio",
        kind: "ratio",
        description: "Number of hires for each recorded exit in the same reporting window.",
        formula: "hires / exits",
        requiredSemantics: ["hires", "exits"],
        caveats: ["Not an attrition rate.", "Undefined when exits are zero; report it as unavailable rather than infinity."],
    },
    {
        id: "attrition_rate",
        label: "Attrition rate",
        kind: "rate",
        description: "Exits during the period divided by average headcount during that period.",
        formula: "exits / average_headcount * 100",
        requiredSemantics: ["exits", "average_headcount"],
        caveats: ["Requires a defensible average-headcount denominator for the same population and period.", "A current roster alone cannot establish historical average headcount."],
    },
    {
        id: "average_headcount",
        label: "Average headcount",
        kind: "stock",
        description: "Average workforce size over the reporting period.",
        formula: "AVERAGE(daily_headcount) or (opening_headcount + closing_headcount) / 2",
        requiredSemantics: ["opening_headcount", "closing_headcount"],
        caveats: ["The endpoint average is an approximation when daily or periodic snapshots are unavailable.", "Opening and closing populations must use the same inclusion rules.", "A current roster alone cannot reconstruct historical headcount."],
    },
    {
        id: "headcount",
        label: "Headcount",
        kind: "stock",
        description: "Employees active at a clearly defined point in time.",
        formula: "COUNT(DISTINCT employee_id active at the as-of date)",
        requiredSemantics: ["employee_id", "hire_date", "employment_status"],
        caveats: ["A current roster is not automatically a historical headcount snapshot."],
    },
    {
        id: "average_salary",
        label: "Average salary",
        kind: "average",
        description: "Average of the selected salary field for a defined employee population.",
        formula: "AVG(salary)",
        requiredSemantics: ["salary"],
        caveats: ["Confirm salary period, currency, and whether the field is annualised before comparing."],
    },
    {
        id: "retention_rate",
        label: "Retention rate",
        kind: "rate",
        description: "Share of a defined starting cohort that remains employed at the end of the retention window.",
        formula: "cohort_members_still_employed / starting_cohort_size * 100",
        requiredSemantics: ["employee_id", "hire_date", "exit_date"],
        caveats: ["Requires a defined cohort start, follow-up window, and consistent employee identity."],
    },
    {
        id: "early_attrition_rate",
        label: "Early attrition rate",
        kind: "rate",
        description: "Share of a defined hire cohort that exits within a specified tenure threshold.",
        formula: "cohort_hires_exiting_within_threshold / cohort_hires * 100",
        requiredSemantics: ["employee_id", "hire_date", "exit_date"],
        caveats: ["The cohort must have enough follow-up time to observe the full threshold window."],
    },
] as const;

export function getHrMetricDefinition(metricId: string): HrMetricDefinition | undefined {
    return HR_METRIC_REGISTRY.find((metric) => metric.id === metricId);
}

export function buildHrMetricGuidance(): string {
    return HR_METRIC_REGISTRY.map((metric) =>
        [
            `- ${metric.id} (${metric.label}; ${metric.kind}): ${metric.description}`,
            `  Formula: ${metric.formula}`,
            `  Required semantics: ${metric.requiredSemantics.join(", ")}.`,
            `  Caveats: ${metric.caveats.join(" ")}`,
        ].join("\n"),
    ).join("\n");
}

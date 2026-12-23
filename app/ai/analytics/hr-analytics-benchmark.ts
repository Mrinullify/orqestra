export type HrBenchmarkCase = {
    id: string;
    category: "workforce_flow" | "grouped_comparison" | "cohort" | "headcount" | "relationship";
    expectedTool: "run_multi_step_analytics" | "run_advanced_hr_analytics";
    question: string;
    requiredEvidence: string;
    mustNotClaim: string;
};

export const HR_ANALYTICS_BENCHMARK: readonly HrBenchmarkCase[] = [
    { id: "HR-001", category: "workforce_flow", expectedTool: "run_multi_step_analytics", question: "How many employees joined in the last 90 days?", requiredEvidence: "hire_date and employee identity are available", mustNotClaim: "Do not count blank hire dates." },
    { id: "HR-002", category: "workforce_flow", expectedTool: "run_multi_step_analytics", question: "How many employees exited in the last 90 days?", requiredEvidence: "exit_date and employee identity are available", mustNotClaim: "Do not treat blank exit dates as exits." },
    { id: "HR-003", category: "workforce_flow", expectedTool: "run_multi_step_analytics", question: "What is the net workforce change this quarter?", requiredEvidence: "Comparable hires and exits in the same window", mustNotClaim: "Do not equate net change with closing headcount." },
    { id: "HR-004", category: "workforce_flow", expectedTool: "run_multi_step_analytics", question: "What is the hiring-to-exit ratio this quarter?", requiredEvidence: "Comparable hires and exits in the same window", mustNotClaim: "Do not call the ratio attrition." },
    { id: "HR-005", category: "workforce_flow", expectedTool: "run_multi_step_analytics", question: "Which month had the highest number of hires?", requiredEvidence: "Hire dates span multiple months", mustNotClaim: "Do not infer missing months as zero without coverage." },
    { id: "HR-006", category: "workforce_flow", expectedTool: "run_multi_step_analytics", question: "Which month had the highest number of exits?", requiredEvidence: "Exit dates span multiple months", mustNotClaim: "Do not infer missing months as zero without coverage." },
    { id: "HR-007", category: "workforce_flow", expectedTool: "run_multi_step_analytics", question: "Are hires keeping pace with exits?", requiredEvidence: "Comparable hire and exit event dates", mustNotClaim: "Do not compare different date windows." },
    { id: "HR-008", category: "workforce_flow", expectedTool: "run_multi_step_analytics", question: "How many employees joined and left by location?", requiredEvidence: "Hire/exit event and location semantics", mustNotClaim: "Do not label current location as historical exit location." },
    { id: "HR-009", category: "workforce_flow", expectedTool: "run_multi_step_analytics", question: "What is the monthly net hiring trend?", requiredEvidence: "Monthly hires and exits can be grouped consistently", mustNotClaim: "Do not infer closing headcount." },
    { id: "HR-010", category: "workforce_flow", expectedTool: "run_multi_step_analytics", question: "How many exits occurred by department?", requiredEvidence: "Department at exit is explicitly available", mustNotClaim: "Do not substitute current department for department at exit." },
    { id: "HR-011", category: "grouped_comparison", expectedTool: "run_multi_step_analytics", question: "Compare average salary by department across two quarters.", requiredEvidence: "Same salary currency, period and department semantics", mustNotClaim: "Do not compare incompatible salary units." },
    { id: "HR-012", category: "grouped_comparison", expectedTool: "run_multi_step_analytics", question: "Which locations grew headcount the most?", requiredEvidence: "Comparable historical headcount snapshots or intervals", mustNotClaim: "Do not use current roster as historical headcount." },
    { id: "HR-013", category: "grouped_comparison", expectedTool: "run_multi_step_analytics", question: "Compare employee counts by department between Q2 and Q3.", requiredEvidence: "Both reporting periods and stable department labels", mustNotClaim: "Do not compare mismatched populations." },
    { id: "HR-014", category: "grouped_comparison", expectedTool: "run_multi_step_analytics", question: "Which departments have the largest salary expense?", requiredEvidence: "Salary field and department available", mustNotClaim: "Do not call average salary total salary expense." },
    { id: "HR-015", category: "grouped_comparison", expectedTool: "run_multi_step_analytics", question: "Show exits by department and location.", requiredEvidence: "Exit event and historical grouping attributes", mustNotClaim: "Do not attribute exits to current department without evidence." },
    { id: "HR-016", category: "grouped_comparison", expectedTool: "run_multi_step_analytics", question: "Compare average tenure by location.", requiredEvidence: "Hire dates and as-of/exit dates available", mustNotClaim: "Do not mix active and exited tenure definitions." },
    { id: "HR-017", category: "grouped_comparison", expectedTool: "run_multi_step_analytics", question: "Which departments have the highest overtime?", requiredEvidence: "Overtime measure and department available", mustNotClaim: "Do not infer overtime where the field is absent." },
    { id: "HR-018", category: "grouped_comparison", expectedTool: "run_multi_step_analytics", question: "Compare performance ratings across departments.", requiredEvidence: "Comparable rating scale and department available", mustNotClaim: "Do not average non-comparable rating scales." },
    { id: "HR-019", category: "grouped_comparison", expectedTool: "run_multi_step_analytics", question: "Which locations have the highest employee count?", requiredEvidence: "Employee-level identity or documented row grain", mustNotClaim: "Do not assume one row per employee." },
    { id: "HR-020", category: "grouped_comparison", expectedTool: "run_multi_step_analytics", question: "Compare promotion rates by department.", requiredEvidence: "Promotion events and eligible population available", mustNotClaim: "Do not use raw promotion counts as rates." },
    { id: "HR-021", category: "cohort", expectedTool: "run_advanced_hr_analytics", question: "What is 90-day retention for the January hire cohort?", requiredEvidence: "Hire and exit dates with full 90-day observation", mustNotClaim: "Exclude immature cohort members from denominator." },
    { id: "HR-022", category: "cohort", expectedTool: "run_advanced_hr_analytics", question: "What is 6-month retention for Q1 hires?", requiredEvidence: "Hire and exit dates with full 6-month observation", mustNotClaim: "Do not count not-yet-matured hires as retained." },
    { id: "HR-023", category: "cohort", expectedTool: "run_advanced_hr_analytics", question: "What percentage of new hires leave within 90 days?", requiredEvidence: "Hire and exit dates plus 90-day follow-up", mustNotClaim: "Do not use incomplete observation windows." },
    { id: "HR-024", category: "cohort", expectedTool: "run_advanced_hr_analytics", question: "Compare first-year attrition across hire cohorts.", requiredEvidence: "Cohorts have complete one-year follow-up", mustNotClaim: "Do not compare immature cohorts." },
    { id: "HR-025", category: "cohort", expectedTool: "run_advanced_hr_analytics", question: "How many employees from last year's cohort remain?", requiredEvidence: "Stable employee IDs and exit dates", mustNotClaim: "Do not treat missing exit data as proof of employment if coverage is incomplete." },
    { id: "HR-026", category: "cohort", expectedTool: "run_advanced_hr_analytics", question: "Which hire month has the best 12-month retention?", requiredEvidence: "Mature monthly cohorts and consistent exit capture", mustNotClaim: "Do not rank cohorts with insufficient follow-up." },
    { id: "HR-027", category: "cohort", expectedTool: "run_advanced_hr_analytics", question: "What is the 30-day retention rate by location?", requiredEvidence: "Location at hire and mature 30-day cohorts", mustNotClaim: "Do not use current location as location at hire." },
    { id: "HR-028", category: "cohort", expectedTool: "run_advanced_hr_analytics", question: "What is early attrition by department?", requiredEvidence: "Department at hire and complete follow-up", mustNotClaim: "Do not substitute current department." },
    { id: "HR-029", category: "cohort", expectedTool: "run_advanced_hr_analytics", question: "How many Q2 hires exited within six months?", requiredEvidence: "Hire/exit dates and full follow-up", mustNotClaim: "Do not include hires who have not completed six months." },
    { id: "HR-030", category: "cohort", expectedTool: "run_advanced_hr_analytics", question: "What is retention after one year by role?", requiredEvidence: "Role-at-hire and one-year follow-up", mustNotClaim: "Do not use current role for historical cohort segmentation." },
    { id: "HR-031", category: "headcount", expectedTool: "run_advanced_hr_analytics", question: "What was headcount on 30 June?", requiredEvidence: "Hire/exit intervals or dated roster snapshot", mustNotClaim: "Do not infer from current roster alone." },
    { id: "HR-032", category: "headcount", expectedTool: "run_advanced_hr_analytics", question: "What was average headcount last quarter?", requiredEvidence: "Daily snapshots or defensible opening/closing counts", mustNotClaim: "Label endpoint-average approximation when used." },
    { id: "HR-033", category: "headcount", expectedTool: "run_advanced_hr_analytics", question: "Show monthly headcount for the last year.", requiredEvidence: "Hire/exit intervals or monthly snapshots", mustNotClaim: "Do not count events as workforce stock." },
    { id: "HR-034", category: "headcount", expectedTool: "run_advanced_hr_analytics", question: "How many employees were active at year end?", requiredEvidence: "Hire/exit intervals and complete exit capture", mustNotClaim: "Do not include employees exiting on/before the as-of date." },
    { id: "HR-035", category: "headcount", expectedTool: "run_advanced_hr_analytics", question: "Reconcile opening headcount, hires, exits and closing headcount.", requiredEvidence: "Opening/closing stock and all movement categories", mustNotClaim: "Do not claim reconciliation if other movements are missing." },
    { id: "HR-036", category: "headcount", expectedTool: "run_advanced_hr_analytics", question: "What was headcount growth by location?", requiredEvidence: "Historical intervals/snapshots and historical location", mustNotClaim: "Do not assign past headcount using current location." },
    { id: "HR-037", category: "headcount", expectedTool: "run_advanced_hr_analytics", question: "What is the average headcount by department?", requiredEvidence: "Historical department assignment and dated workforce data", mustNotClaim: "Do not derive average from a single current roster." },
    { id: "HR-038", category: "headcount", expectedTool: "run_advanced_hr_analytics", question: "How many employees were active at the start of Q3?", requiredEvidence: "Hire/exit intervals or start-date snapshot", mustNotClaim: "State the as-of convention for exit dates." },
    { id: "HR-039", category: "headcount", expectedTool: "run_advanced_hr_analytics", question: "What was the headcount change between two month ends?", requiredEvidence: "Comparable month-end workforce snapshots/intervals", mustNotClaim: "Do not call hire-minus-exit the full change if movements are incomplete." },
    { id: "HR-040", category: "headcount", expectedTool: "run_advanced_hr_analytics", question: "What was the quarterly average workforce size?", requiredEvidence: "Periodic snapshots or opening and closing headcount", mustNotClaim: "Disclose approximation method." },
    { id: "HR-041", category: "relationship", expectedTool: "run_advanced_hr_analytics", question: "Is overtime associated with employee exits?", requiredEvidence: "Employee-level overtime and exit outcome with aligned window", mustNotClaim: "Association is not causation." },
    { id: "HR-042", category: "relationship", expectedTool: "run_advanced_hr_analytics", question: "Does lower engagement correlate with attrition?", requiredEvidence: "Comparable employee-level engagement and exit data", mustNotClaim: "Do not infer causal effect." },
    { id: "HR-043", category: "relationship", expectedTool: "run_advanced_hr_analytics", question: "Is salary related to employee tenure?", requiredEvidence: "Salary and tenure at consistent observation date", mustNotClaim: "Do not infer causation or ignore confounders." },
    { id: "HR-044", category: "relationship", expectedTool: "run_advanced_hr_analytics", question: "Are performance ratings associated with promotion?", requiredEvidence: "Comparable performance and promotion observations", mustNotClaim: "Do not treat association as proof of merit policy." },
    { id: "HR-045", category: "relationship", expectedTool: "run_advanced_hr_analytics", question: "Does absenteeism correlate with exits?", requiredEvidence: "Aligned employee-level absence and exit data", mustNotClaim: "Do not infer causation." },
    { id: "HR-046", category: "relationship", expectedTool: "run_advanced_hr_analytics", question: "Is training participation associated with retention?", requiredEvidence: "Training participation and mature retention outcomes", mustNotClaim: "Do not claim training caused retention." },
    { id: "HR-047", category: "relationship", expectedTool: "run_advanced_hr_analytics", question: "Do longer-tenured employees have higher salary?", requiredEvidence: "Comparable salary and tenure definitions", mustNotClaim: "Do not mix salary periods or currencies." },
    { id: "HR-048", category: "relationship", expectedTool: "run_advanced_hr_analytics", question: "Is attrition higher where overtime is high?", requiredEvidence: "Department-level overtime and defensible attrition rates", mustNotClaim: "Do not compare counts to rates or infer causation." },
    { id: "HR-049", category: "relationship", expectedTool: "run_advanced_hr_analytics", question: "Does employee satisfaction vary with tenure?", requiredEvidence: "Consistent survey scores and tenure", mustNotClaim: "Disclose sample size and missingness." },
    { id: "HR-050", category: "relationship", expectedTool: "run_advanced_hr_analytics", question: "Is promotion associated with retention?", requiredEvidence: "Promotion history and follow-up retention windows", mustNotClaim: "Do not infer causality or ignore survivor bias." },
] as const;

export type HrBenchmarkRubric = {
    intent: boolean;
    schemaMapping: boolean;
    queryPlan: boolean;
    sqlExecution: boolean;
    resultAccuracy: boolean;
    explanation: boolean;
    limitations: boolean;
    contextRetention: boolean;
};

export type HrBenchmarkScore = {
    score: number;
    passedDimensions: number;
    totalDimensions: number;
    breakdown: Record<keyof HrBenchmarkRubric, { passed: boolean; points: number; possible: number }>;
};

const RUBRIC_WEIGHTS: Record<keyof HrBenchmarkRubric, number> = {
    intent: 15,
    schemaMapping: 15,
    queryPlan: 15,
    sqlExecution: 15,
    resultAccuracy: 20,
    explanation: 10,
    limitations: 5,
    contextRetention: 5,
};

/** Score observed evidence, not the model's self-reported confidence. */
export function scoreHrBenchmarkRubric(rubric: HrBenchmarkRubric): HrBenchmarkScore {
    const breakdown = Object.fromEntries(
        (Object.keys(RUBRIC_WEIGHTS) as Array<keyof HrBenchmarkRubric>).map((dimension) => [
            dimension,
            {
                passed: rubric[dimension],
                points: rubric[dimension] ? RUBRIC_WEIGHTS[dimension] : 0,
                possible: RUBRIC_WEIGHTS[dimension],
            },
        ]),
    ) as HrBenchmarkScore["breakdown"];
    const score = Object.values(breakdown).reduce((total, item) => total + item.points, 0);
    const passedDimensions = Object.values(breakdown).filter((item) => item.passed).length;
    return { score, passedDimensions, totalDimensions: Object.keys(RUBRIC_WEIGHTS).length, breakdown };
}

export function summarizeHrBenchmarkScores(scores: readonly HrBenchmarkScore[]): {
    averageScore: number;
    passedCases: number;
    totalCases: number;
} {
    if (scores.length === 0) return { averageScore: 0, passedCases: 0, totalCases: 0 };
    const total = scores.reduce((sum, item) => sum + item.score, 0);
    return {
        averageScore: Math.round((total / scores.length) * 10) / 10,
        passedCases: scores.filter((item) => item.score === 100).length,
        totalCases: scores.length,
    };
}

/**
 * The benchmark defines the evidence and safety oracle for each question.
 * Numeric expected values are intentionally dataset-specific and are supplied
 * by the fixture dataset at evaluation time, never hard-coded here.
 */

export function scoreBenchmarkToolSelection(
    item: HrBenchmarkCase,
    actualTool: string,
): { passed: boolean; expectedTool: string; actualTool: string } {
    return { passed: item.expectedTool === actualTool, expectedTool: item.expectedTool, actualTool };
}

export function validateBenchmarkCoverage(cases: readonly HrBenchmarkCase[]): string[] {
    const errors: string[] = [];
    if (cases.length !== 50) errors.push("Benchmark must contain exactly 50 cases.");
    if (new Set(cases.map((item) => item.id)).size !== cases.length) errors.push("Benchmark IDs must be unique.");
    for (const item of cases) {
        if (!item.question.trim() || !item.requiredEvidence.trim() || !item.mustNotClaim.trim()) {
            errors.push(item.id + " is missing an evaluation contract.");
        }
    }
    for (const category of ["workforce_flow", "grouped_comparison", "cohort", "headcount", "relationship"]) {
        if (!cases.some((item) => item.category === category)) errors.push("Missing category: " + category);
    }
    return errors;
}

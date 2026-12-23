import {
    HR_ANALYTICS_BENCHMARK,
    scoreBenchmarkToolSelection,
    scoreHrBenchmarkRubric,
    summarizeHrBenchmarkScores,
    validateBenchmarkCoverage,
} from "@/app/ai/analytics/hr-analytics-benchmark";

describe("HR analytical benchmark", () => {
    it("contains 50 unique evidence-backed questions across core analytical categories", () => {
        expect(HR_ANALYTICS_BENCHMARK).toHaveLength(50);
        expect(validateBenchmarkCoverage(HR_ANALYTICS_BENCHMARK)).toEqual([]);
    });
    it("defines an explicit non-invention contract for every case", () => {
        for (const item of HR_ANALYTICS_BENCHMARK) {
            expect(item.requiredEvidence.length).toBeGreaterThan(10);
            expect(item.mustNotClaim.length).toBeGreaterThan(10);
        }
    });

    it("scores eight independently observed quality dimensions with explicit weights", () => {
        const score = scoreHrBenchmarkRubric({
            intent: true,
            schemaMapping: true,
            queryPlan: true,
            sqlExecution: true,
            resultAccuracy: false,
            explanation: true,
            limitations: true,
            contextRetention: false,
        });
        expect(score.score).toBe(75);
        expect(score.passedDimensions).toBe(6);
        expect(score.totalDimensions).toBe(8);
    });

    it("summarizes benchmark runs without treating partial success as a perfect case", () => {
        const perfect = scoreHrBenchmarkRubric({
            intent: true, schemaMapping: true, queryPlan: true, sqlExecution: true,
            resultAccuracy: true, explanation: true, limitations: true, contextRetention: true,
        });
        const partial = scoreHrBenchmarkRubric({
            intent: true, schemaMapping: true, queryPlan: true, sqlExecution: false,
            resultAccuracy: false, explanation: true, limitations: true, contextRetention: false,
        });
        expect(summarizeHrBenchmarkScores([perfect, partial])).toEqual({
            averageScore: 67.5,
            passedCases: 1,
            totalCases: 2,
        });
    });

    it("scores expected Copilot tool routing for benchmark questions", () => {
        const cohort = HR_ANALYTICS_BENCHMARK.find((item) => item.category === "cohort")!;
        expect(scoreBenchmarkToolSelection(cohort, "run_advanced_hr_analytics").passed).toBe(true);
        expect(scoreBenchmarkToolSelection(cohort, "run_multi_step_analytics").passed).toBe(false);
    });

});

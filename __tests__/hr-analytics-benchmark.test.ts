import { HR_ANALYTICS_BENCHMARK, validateBenchmarkCoverage } from "@/app/ai/analytics/hr-analytics-benchmark";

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
});

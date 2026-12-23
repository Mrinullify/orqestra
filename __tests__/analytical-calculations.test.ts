import { calculateAnalyticalValue } from "@/app/ai/analytics/calculations";

describe("calculateAnalyticalValue", () => {
    it("calculates net change and hiring-to-exit ratios", () => {
        expect(calculateAnalyticalValue("subtract", 85, 60)).toEqual({ value: 25 });
        expect(calculateAnalyticalValue("ratio", 85, 60).value).toBeCloseTo(1.4166667);
    });

    it("calculates percentages and period-over-period change", () => {
        expect(calculateAnalyticalValue("percent_of", 25, 100)).toEqual({ value: 25 });
        expect(calculateAnalyticalValue("percentage_change", 110, 100)).toEqual({ value: 10 });
        expect(calculateAnalyticalValue("percentage_change", 90, 100)).toEqual({ value: -10 });
        expect(calculateAnalyticalValue("percentage_change", -50, -100)).toEqual({ value: -50 });
    });

    it("returns an explicit unavailable result for zero denominators", () => {
        expect(calculateAnalyticalValue("ratio", 10, 0)).toMatchObject({
            value: null,
            warning: expect.stringContaining("denominator is zero"),
        });
        expect(calculateAnalyticalValue("percent_of", 10, 0).value).toBeNull();
        expect(calculateAnalyticalValue("percentage_change", 10, 0).value).toBeNull();
    });

    it("rejects invalid division and non-finite results", () => {
        expect(() => calculateAnalyticalValue("divide", 10, 0)).toThrow("Division by zero");
        expect(() => calculateAnalyticalValue("multiply", Number.MAX_VALUE, 2)).toThrow("non-finite");
    });
});

import { resolvePrecedingDateRange } from "@/app/ai/dynamic-sql/date-range";

describe("resolvePrecedingDateRange", () => {
    it("resolves six calendar months before a month-end anchor inclusively", () => {
        expect(resolvePrecedingDateRange("2026-11-30", 6, "months")).toEqual({
            startDate: "2026-05-30",
            endDate: "2026-11-30",
        });
    });

    it("clamps to the last valid day when the target month is shorter", () => {
        expect(resolvePrecedingDateRange("2026-08-31", 6, "months")).toEqual({
            startDate: "2026-02-28",
            endDate: "2026-08-31",
        });
    });

    it("handles leap-year month boundaries", () => {
        expect(resolvePrecedingDateRange("2024-08-31", 6, "months")).toEqual({
            startDate: "2024-02-29",
            endDate: "2024-08-31",
        });
    });

    it("supports day, week, quarter, and year periods", () => {
        expect(resolvePrecedingDateRange("2026-12-30", 7, "days").startDate).toBe("2026-12-23");
        expect(resolvePrecedingDateRange("2026-12-30", 2, "weeks").startDate).toBe("2026-12-16");
        expect(resolvePrecedingDateRange("2026-11-30", 1, "quarters").startDate).toBe("2026-08-30");
        expect(resolvePrecedingDateRange("2026-11-30", 1, "years").startDate).toBe("2025-11-30");
    });

    it("rejects invalid dates and out-of-range amounts", () => {
        expect(() => resolvePrecedingDateRange("2026-02-30", 1, "months")).toThrow("valid calendar date");
        expect(() => resolvePrecedingDateRange("2026-11-30", 0, "months")).toThrow("between 1 and 120");
    });
});

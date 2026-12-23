import { calculateGroupedComparison } from "@/app/ai/analytics/grouped-calculations";
import { calculateCohortRetention, calculatePearsonCorrelation, joinDatasetRows, reconstructHeadcount } from "@/app/ai/analytics/advanced-analytics";

describe("grouped comparison", () => {
    it("aligns groups by key regardless of row order and reports missing groups", () => {
        const result = calculateGroupedComparison(
            [{ department: "Sales", total: 20 }, { department: "HR", total: 8 }],
            [{ department: "HR", total: 10 }, { department: "Engineering", total: 12 }],
            ["department"], "total", "total", "percentage_change",
        );
        expect(result.rows.find((r) => r.department === "HR")?.value).toBe(-20);
        expect(result.rows.find((r) => r.department === "Sales")?.value).toBeNull();
        expect(result.warnings).toHaveLength(2);
    });
    it("rejects duplicate groups and non-numeric metrics", () => {
        expect(() => calculateGroupedComparison([{ region: "N", n: 1 }, { region: "N", n: 2 }],
            [], ["region"], "n", "n", "subtract")).toThrow("duplicate group keys");
    });
});

describe("cohort and workforce analytics", () => {
    it("calculates fixed-window retention excluding immature cohorts", () => {
        const result = calculateCohortRetention([
            { employeeId: "a", hireDate: "2025-01-01", exitDate: null },
            { employeeId: "b", hireDate: "2025-01-01", exitDate: "2025-02-01" },
            { employeeId: "c", hireDate: "2025-06-01", exitDate: null },
        ], "2025-01-01", "2025-06-30", "2025-07-01", 90);
        expect(result.eligibleCohortSize).toBe(2);
        expect(result.retained).toBe(1);
        expect(result.retentionRate).toBe(50);
        expect(result.immature).toBe(1);
    });
    it("reconstructs headcount from hire and exit intervals", () => {
        const result = reconstructHeadcount([
            { employeeId: "a", hireDate: "2020-01-01" },
            { employeeId: "b", hireDate: "2020-01-01", exitDate: "2024-12-31" },
            { employeeId: "c", hireDate: "2026-01-01" },
        ], "2025-06-01");
        expect(result.headcount).toBe(1);
        expect(result.includedEmployeeIds).toEqual(["a"]);
    });
    it("computes Pearson correlation and refuses insufficient or constant samples", () => {
        expect(calculatePearsonCorrelation([{ x: 1, y: 2 }, { x: 2, y: 4 }, { x: 3, y: 6 }]).coefficient).toBeCloseTo(1);
        expect(calculatePearsonCorrelation([{ x: 1, y: 1 }, { x: 1, y: 2 }, { x: 1, y: 3 }]).coefficient).toBeNull();
    });
    it("requires unique explicit join keys across datasets", () => {
        expect(joinDatasetRows([{ id: "1" }], [{ id: "1", value: 4 }], "id")).toHaveLength(1);
        expect(() => joinDatasetRows([{ id: "1" }], [{ id: "1" }, { id: "1" }], "id")).toThrow("not unique");
    });
});

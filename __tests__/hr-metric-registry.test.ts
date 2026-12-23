import { HR_METRIC_REGISTRY, getHrMetricDefinition, buildHrMetricGuidance } from "@/app/ai/analytics/hr-metric-registry";

describe("HR metric registry", () => {
    it("keeps hiring-to-exit ratio distinct from attrition rate", () => {
        const ratio = getHrMetricDefinition("hiring_to_exit_ratio");
        const attrition = getHrMetricDefinition("attrition_rate");
        expect(ratio?.formula).toBe("hires / exits");
        expect(ratio?.caveats).toContain("Not an attrition rate.");
        expect(attrition?.formula).toBe("exits / average_headcount * 100");
        expect(attrition?.requiredSemantics).toContain("average_headcount");
    });

    it("documents historical-data requirements and all registered metrics", () => {
        expect(HR_METRIC_REGISTRY.length).toBeGreaterThanOrEqual(8);
        expect(getHrMetricDefinition("average_headcount")?.caveats.join(" ")).toContain("current roster");
        expect(buildHrMetricGuidance()).toContain("retention_rate");
        expect(getHrMetricDefinition("unknown_metric")).toBeUndefined();
    });
});

import { selectLlmModelTier } from "@/app/ai/llm/model-router";

describe("selectLlmModelTier", () => {
    it("routes straightforward analytical questions to the standard model", () => {
        expect(selectLlmModelTier("How many employees are active?")).toBe("standard");
        expect(selectLlmModelTier("What is the average salary by department?")).toBe("standard");
        expect(selectLlmModelTier("How many employees joined in the last six months?")).toBe("standard");
    });

    it("routes comparative and explanatory business questions to the complex model", () => {
        expect(selectLlmModelTier("Is hiring keeping pace with employee exits?")).toBe("complex");
        expect(selectLlmModelTier("Why is employee engagement declining?")).toBe("complex");
        expect(selectLlmModelTier("Show the hiring trend over time.")).toBe("complex");
        expect(selectLlmModelTier("What is the relationship between overtime and engagement?")).toBe("complex");
    });
});

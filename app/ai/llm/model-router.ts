export type LlmModelTier = "standard" | "complex";

const COMPLEX_ANALYTICS_PATTERNS = [
    /\bkeeping pace\b/i,
    /\b(compare|comparison|versus|vs\.?|correlation|correlate|relationship|impact|effect|driver|root cause)\b/i,
    /\b(why|explain why|what explains)\b/i,
    /\b(trend|over time|month[- ]over[- ]month|quarter[- ]over[- ]quarter)\b/i,
    /\b(more likely|higher among|associated with|contributing to)\b/i,
    /\b(which departments?|which locations?).*\b(responsible|driving|contributing)\b/i,
];

export function selectLlmModelTier(question: string): LlmModelTier {
    return COMPLEX_ANALYTICS_PATTERNS.some((pattern) => pattern.test(question))
        ? "complex"
        : "standard";
}

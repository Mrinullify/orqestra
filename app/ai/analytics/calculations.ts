export type AnalyticalCalculationOperation =
    | "add"
    | "subtract"
    | "multiply"
    | "divide"
    | "ratio"
    | "percent_of"
    | "percentage_change"
    | "absolute_difference";

export function calculateAnalyticalValue(
    operation: AnalyticalCalculationOperation,
    left: number,
    right: number,
): { value: number | null; warning?: string } {
    let value: number;
    switch (operation) {
        case "add": value = left + right; break;
        case "subtract": value = left - right; break;
        case "multiply": value = left * right; break;
        case "divide":
            if (right === 0) throw new Error("Division by zero is invalid; cannot divide by zero in an analytical calculation.");
            value = left / right;
            break;
        case "ratio":
            if (right === 0) return { value: null, warning: "Ratio is undefined because the denominator is zero." };
            value = left / right;
            break;
        case "percent_of":
            if (right === 0) return { value: null, warning: "Percentage is unavailable because the denominator is zero." };
            value = (left / right) * 100;
            break;
        case "percentage_change":
            if (right === 0) return { value: null, warning: "Percentage change is undefined because the baseline is zero." };
            value = ((left - right) / right) * 100;
            break;
        case "absolute_difference": value = Math.abs(left - right); break;
        default: {
            const exhaustive: never = operation;
            throw new Error(`Unsupported analytical calculation: ${exhaustive}`);
        }
    }
    if (!Number.isFinite(value)) throw new Error("The analytical calculation produced a non-finite result.");
    return { value };
}

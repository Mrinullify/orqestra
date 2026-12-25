import { calculateAnalyticalValue, type AnalyticalCalculationOperation } from "./calculations";

export type GroupedNumericRow = Record<string, unknown>;

export type GroupedCalculationResult = {
    rows: Array<Record<string, string | number | null>>;
    warnings: string[];
};

function groupKey(row: GroupedNumericRow, columns: string[]): string {
    const values = columns.map((column) => {
        if (!(column in row)) throw new Error('Grouped result is missing group column "' + column + '".');
        const value = row[column];
        if (value === null || value === undefined) return null;
        if (typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean") {
            throw new Error('Group column "' + column + '" contains a non-scalar value.');
        }
        return value;
    });
    return JSON.stringify(values);
}

function numericField(row: GroupedNumericRow, field: string, side: string): number {
    if (!(field in row)) throw new Error(side + ' grouped result is missing metric "' + field + '".');
    const value = row[field];
    const number = typeof value === "number" ? value
        : typeof value === "string" && value.trim() !== "" ? Number(value) : Number.NaN;
    if (!Number.isFinite(number)) throw new Error(side + ' grouped metric "' + field + '" is not numeric.');
    return number;
}

/** Align two grouped query result sets by their complete group key, not row order. */
export function calculateGroupedComparison(
    leftRows: GroupedNumericRow[],
    rightRows: GroupedNumericRow[],
    groupBy: string[],
    leftField: string,
    rightField: string,
    operation: Extract<AnalyticalCalculationOperation, "subtract" | "ratio" | "percentage_change" | "absolute_difference">,
    // A group with no matching rows is a real 0 for counts, but unknown for averages.
    zeroFill: { left?: boolean; right?: boolean } = {},
): GroupedCalculationResult {
    if (groupBy.length === 0) throw new Error("Grouped comparison requires at least one group-by column.");
    const left = new Map<string, GroupedNumericRow>();
    const right = new Map<string, GroupedNumericRow>();
    for (const row of leftRows) {
        const key = groupKey(row, groupBy);
        if (left.has(key)) throw new Error("Left grouped results contain duplicate group keys.");
        left.set(key, row);
    }
    for (const row of rightRows) {
        const key = groupKey(row, groupBy);
        if (right.has(key)) throw new Error("Right grouped results contain duplicate group keys.");
        right.set(key, row);
    }
    const keys = [...new Set([...left.keys(), ...right.keys()])];
    const warnings: string[] = [];
    const rows = keys.map((key) => {
        const representative = left.get(key) ?? right.get(key)!;
        const zeroRow = { ...representative, [leftField]: 0, [rightField]: 0 };
        const l = left.get(key) ?? (zeroFill.left ? zeroRow : undefined);
        const r = right.get(key) ?? (zeroFill.right ? zeroRow : undefined);
        const groupValues: Record<string, string | number | null> = {};
        for (const column of groupBy) {
            const value = representative[column];
            groupValues[column] = value === null || value === undefined ? null : String(value);
        }
        if (!l || !r) {
            warnings.push("A group exists only in the " + (!l ? "right" : "left") + " comparison period; its comparison value is unavailable.");
            return { ...groupValues, left: l ? numericField(l, leftField, "Left") : null,
                right: r ? numericField(r, rightField, "Right") : null, value: null,
                warning: "Missing comparison group" };
        }
        const leftValue = numericField(l, leftField, "Left");
        const rightValue = numericField(r, rightField, "Right");
        const result = calculateAnalyticalValue(operation, leftValue, rightValue);
        if (result.warning) warnings.push(result.warning);
        return { ...groupValues, left: leftValue, right: rightValue, value: result.value,
            ...(result.warning ? { warning: result.warning } : {}) };
    });
    return { rows, warnings };
}

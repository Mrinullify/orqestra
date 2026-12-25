/**
 * Cleans uploaded values ONCE, at import time, so every query sees the same
 * canonical data: real nulls, plain numbers and YYYY-MM-DD dates.
 */
type Row = Record<string, unknown>;
export type DateOrder = "DMY" | "MDY";
export type ColumnQuality = { nullCount: number; dateOrderAssumed?: boolean };

const ALWAYS_EMPTY = /^(|null|n\/a)$/i;
// Only treated as empty when the rest of the column is numbers or dates.
const EMPTY_IN_TYPED = /^(na|none|nil|-+)$/i;
// 1250000, 1,250,000 (western) or 12,50,000 (Indian)
const NUMBER = /^[+-]?(\d+|\d{1,3}(,\d{3})+|\d{1,2}(,\d{2})*,\d{3})(\.\d+)?$/;
const ISO = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(T.*)?$/;
const SLASHED = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/;

function toNumber(text: string): string | null {
    const bare = text.replace(/^(₹|\$|£|€|rs\.?|inr)\s*/i, "");
    return NUMBER.test(bare) ? bare.replace(/,/g, "") : null;
}

function isoDate(year: number, month: number, day: number): string | null {
    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
    return date.toISOString().slice(0, 10);
}

function toDate(text: string, order: DateOrder): string | null {
    const iso = text.match(ISO);
    if (iso) return isoDate(+iso[1], +iso[2], +iso[3]);
    const parts = text.match(SLASHED);
    if (!parts) return null;
    const [first, second, year] = [+parts[1], +parts[2], +parts[3]];
    return order === "DMY" ? isoDate(year, second, first) : isoDate(year, first, second);
}

/** Decide day-first or month-first from the whole column, never row by row. */
function detectOrder(values: string[], fallback: DateOrder) {
    const parts = values.map((v) => v.match(SLASHED)).filter((m) => m !== null);
    const dayFirst = parts.some((m) => +m[1] > 12);
    const monthFirst = parts.some((m) => +m[2] > 12);
    return {
        order: dayFirst ? "DMY" as const : monthFirst ? "MDY" as const : fallback,
        assumed: parts.length > 0 && !dayFirst && !monthFirst,
    };
}

export function normalizeRows(rows: Row[], headers: string[], fallbackOrder: DateOrder = "DMY") {
    const cleaned: Row[] = rows.map((row) => ({ ...row }));
    const quality: Record<string, ColumnQuality> = {};

    for (const header of headers) {
        const values = rows.map((row) => {
            const text = String(row[header] ?? "").trim();
            return ALWAYS_EMPTY.test(text) ? null : text;
        });
        const present = values.filter((v): v is string => v !== null && !EMPTY_IN_TYPED.test(v));
        const { order, assumed } = detectOrder(present, fallbackOrder);

        // Convert only if EVERY value fits. A half-converted column is worse.
        // Leading zeros mean an ID or code, so those stay as text.
        const numeric = present.length > 0 && present.every((v) => toNumber(v) !== null && !/^0\d/.test(v));
        const dated = present.length > 0 && present.every((v) => toDate(v, order) !== null);

        let nullCount = 0;
        values.forEach((value, index) => {
            const empty = value === null || ((numeric || dated) && EMPTY_IN_TYPED.test(value));
            if (empty) nullCount++;
            cleaned[index][header] = empty ? null : numeric ? toNumber(value) : dated ? toDate(value, order) : value;
        });
        quality[header] = { nullCount, ...(dated && assumed ? { dateOrderAssumed: true } : {}) };
    }
    return { rows: cleaned, quality };
}

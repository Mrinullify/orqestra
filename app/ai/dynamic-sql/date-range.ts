export type RelativeDateUnit = "days" | "weeks" | "months" | "quarters" | "years";

export type ResolvedDateRange = {
    startDate: string;
    endDate: string;
};

/** Parse a date-only value without introducing local-time or DST shifts. */
function parseDateOnly(value: string): Date {
    const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) throw new Error("Date anchor must use YYYY-MM-DD format.");

    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const parsed = new Date(Date.UTC(year, month - 1, day));

    if (
        parsed.getUTCFullYear() !== year
        || parsed.getUTCMonth() !== month - 1
        || parsed.getUTCDate() !== day
    ) {
        throw new Error("Date anchor is not a valid calendar date.");
    }

    return parsed;
}

function formatDateOnly(value: Date): string {
    return value.toISOString().slice(0, 10);
}

function subtractCalendarMonths(anchor: Date, months: number): Date {
    const targetMonthIndex = anchor.getUTCFullYear() * 12 + anchor.getUTCMonth() - months;
    const targetYear = Math.floor(targetMonthIndex / 12);
    const targetMonth = ((targetMonthIndex % 12) + 12) % 12;
    const lastDayOfTargetMonth = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
    const targetDay = Math.min(anchor.getUTCDate(), lastDayOfTargetMonth);

    return new Date(Date.UTC(targetYear, targetMonth, targetDay));
}

/**
 * Resolve a calendar period preceding an inclusive anchor date.
 * Month/quarter/year arithmetic clamps to the final valid day of the target month.
 */
export function resolvePrecedingDateRange(
    anchorDate: string,
    amount: number,
    unit: RelativeDateUnit,
): ResolvedDateRange {
    if (!Number.isInteger(amount) || amount < 1 || amount > 120) {
        throw new Error("Relative date amount must be an integer between 1 and 120.");
    }

    const anchor = parseDateOnly(anchorDate);
    let start: Date;

    switch (unit) {
        case "days":
            start = new Date(anchor);
            start.setUTCDate(start.getUTCDate() - amount);
            break;
        case "weeks":
            start = new Date(anchor);
            start.setUTCDate(start.getUTCDate() - amount * 7);
            break;
        case "months":
            start = subtractCalendarMonths(anchor, amount);
            break;
        case "quarters":
            start = subtractCalendarMonths(anchor, amount * 3);
            break;
        case "years":
            start = subtractCalendarMonths(anchor, amount * 12);
            break;
        default: {
            const exhaustive: never = unit;
            throw new Error(`Unsupported relative date unit: ${exhaustive}`);
        }
    }

    return {
        startDate: formatDateOnly(start),
        endDate: formatDateOnly(anchor),
    };
}

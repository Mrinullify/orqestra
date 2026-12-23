export type EmployeeInterval = {
    employeeId: string;
    hireDate: string;
    exitDate?: string | null;
};

function validDate(value: string, field: string): number {
    const time = Date.parse(value);
    if (!Number.isFinite(time)) throw new Error(field + " must be a valid date.");
    return time;
}

/** Reconstructs headcount from employee-level hire/exit intervals at an as-of date. */
export function reconstructHeadcount(rows: EmployeeInterval[], asOfDate: string): {
    headcount: number; includedEmployeeIds: string[]; excludedInvalidRows: number;
} {
    const asOf = validDate(asOfDate, "asOfDate");
    const seen = new Set<string>();
    const includedEmployeeIds: string[] = [];
    let excludedInvalidRows = 0;
    for (const row of rows) {
        if (!row.employeeId || seen.has(row.employeeId)) {
            excludedInvalidRows++;
            continue;
        }
        seen.add(row.employeeId);
        try {
            const hired = validDate(row.hireDate, "hireDate");
            const exited = row.exitDate ? validDate(row.exitDate, "exitDate") : Number.POSITIVE_INFINITY;
            if (exited < hired) { excludedInvalidRows++; continue; }
            if (hired <= asOf && exited > asOf) includedEmployeeIds.push(row.employeeId);
        } catch { excludedInvalidRows++; }
    }
    return { headcount: includedEmployeeIds.length, includedEmployeeIds, excludedInvalidRows };
}

export type CohortEmployee = EmployeeInterval;

/** Fixed-window retention: only fully matured cohort members enter the denominator. */
export function calculateCohortRetention(
    rows: CohortEmployee[],
    cohortStart: string,
    cohortEnd: string,
    asOfDate: string,
    followUpDays: number,
): {
    cohortSize: number; eligibleCohortSize: number; retained: number;
    retentionRate: number | null; immature: number; warnings: string[];
} {
    if (!Number.isInteger(followUpDays) || followUpDays <= 0 || followUpDays > 3650) {
        throw new Error("followUpDays must be an integer between 1 and 3650.");
    }
    const start = validDate(cohortStart, "cohortStart");
    const end = validDate(cohortEnd, "cohortEnd");
    const asOf = validDate(asOfDate, "asOfDate");
    if (start > end) throw new Error("cohortStart must not be after cohortEnd.");
    const day = 86_400_000;
    const ids = new Set<string>();
    let eligible = 0;
    let retained = 0;
    let immature = 0;
    for (const row of rows) {
        if (!row.employeeId || ids.has(row.employeeId)) continue;
        const hired = validDate(row.hireDate, "hireDate");
        if (hired < start || hired > end) continue;
        ids.add(row.employeeId);
        const maturity = hired + followUpDays * day;
        if (maturity > asOf) { immature++; continue; }
        eligible++;
        const exited = row.exitDate ? validDate(row.exitDate, "exitDate") : Number.POSITIVE_INFINITY;
        if (exited > maturity) retained++;
    }
    const warnings = immature ? [immature + " cohort members were excluded because their follow-up window has not matured."] : [];
    return { cohortSize: ids.size, eligibleCohortSize: eligible, retained,
        retentionRate: eligible ? retained / eligible * 100 : null, immature, warnings };
}

export function calculatePearsonCorrelation(pairs: Array<{ x: number; y: number }>): {
    coefficient: number | null; sampleSize: number; warning?: string;
} {
    const clean = pairs.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
    if (clean.length < 3) return { coefficient: null, sampleSize: clean.length,
        warning: "At least three complete observations are required for correlation." };
    const meanX = clean.reduce((s, p) => s + p.x, 0) / clean.length;
    const meanY = clean.reduce((s, p) => s + p.y, 0) / clean.length;
    let covariance = 0, varianceX = 0, varianceY = 0;
    for (const p of clean) {
        const dx = p.x - meanX, dy = p.y - meanY;
        covariance += dx * dy; varianceX += dx * dx; varianceY += dy * dy;
    }
    if (varianceX === 0 || varianceY === 0) return { coefficient: null, sampleSize: clean.length,
        warning: "Correlation is undefined when either variable has zero variance." };
    return { coefficient: covariance / Math.sqrt(varianceX * varianceY), sampleSize: clean.length };
}

/** Cross-dataset joins require an explicitly selected shared key and unique keys on both sides. */
export function joinDatasetRows<T extends Record<string, unknown>, U extends Record<string, unknown>>(
    leftRows: T[], rightRows: U[], joinKey: string, maxRows = 10_000,
): Array<{ left: T; right: U }> {
    if (!joinKey.trim()) throw new Error("An explicit cross-dataset join key is required.");
    if (leftRows.length + rightRows.length > maxRows) throw new Error("Cross-dataset join exceeds the configured row safety limit.");
    const index = new Map<unknown, U>();
    for (const row of rightRows) {
        if (!(joinKey in row)) throw new Error("Right dataset does not contain the requested join key column.");
        const key = row[joinKey];
        if (key === null || key === undefined || key === "") continue;
        if (index.has(key)) throw new Error("Right dataset join key is not unique; refusing an ambiguous join.");
        index.set(key, row);
    }
    const seen = new Set<unknown>();
    const joined: Array<{ left: T; right: U }> = [];
    for (const row of leftRows) {
        if (!(joinKey in row)) throw new Error("Left dataset does not contain the requested join key column.");
        const key = row[joinKey];
        if (key === null || key === undefined || key === "") continue;
        if (seen.has(key)) throw new Error("Left dataset join key is not unique; refusing an ambiguous join.");
        seen.add(key);
        const match = index.get(key);
        if (match) joined.push({ left: row, right: match });
    }
    return joined;
}

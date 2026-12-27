type Plan = { groupBy?: string[]; limit?: number; metrics?: Array<{ operation: string; alias: string }> };
type Row = Record<string, unknown>;

/** Turns a count breakdown into an answer. Totals and rankings are done in code. */
export function summarizeCounts(plan: Plan, result: unknown): string | null {
    const rows = (result as { rows?: Row[] } | null)?.rows ?? [];
    const [main, split, ...more] = plan.groupBy ?? [];
    const metric = plan.metrics?.[0];
    // Skip if rows were cut off: totals would be wrong.
    if (!main || more.length || metric?.operation !== "count" || rows.length >= (plan.limit ?? 100)) return null;

    const hasValue = (value: unknown) => value !== null && value !== undefined && value !== "";
    const count = (row: Row) => Number(row[metric.alias]) || 0;
    const sum = (list: Row[]) => list.reduce((total, row) => total + count(row), 0);
    const totals = (list: Row[], column: string) => [...new Set(list.map((row) => row[column]).filter(hasValue))]
        .map((name) => ({ name, total: sum(list.filter((row) => row[column] === name)) }))
        .sort((a, b) => b.total - a.total);

    const known = rows.filter((row) => hasValue(row[main]));
    const all = sum(known);
    if (!all) return null;
    const share = (n: number) => `${n} (${Math.round((n / all) * 1000) / 10}%)`;
    // Name every tie, so one of several equal leaders is not presented as the only one.
    const leaders = (list: ReturnType<typeof totals>) =>
        `${list.filter((item) => item.total === list[0].total).map((item) => String(item.name)).join(", ")} (${list[0].total})`;

    const lines = totals(known, main).slice(0, 3).map((item, index) => {
        const within = split ? totals(known.filter((row) => row[main] === item.name), split) : [];
        return `${index + 1}. ${String(item.name)}: ${share(item.total)}${within.length ? `, most in ${leaders(within)}` : ""}`;
    });
    const output = [`Top ${main} values, out of ${all} records that have one:`, ...lines];
    if (split) output.push(`Highest ${split} overall: ${leaders(totals(known, split))}.`);
    const blank = sum(rows) - all;
    if (blank) output.push(`${blank} records have no ${main} and are left out.`);
    return output.join("\n");
}

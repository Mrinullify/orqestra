type Plan = { groupBy?: string[]; limit?: number; metrics?: Array<{ operation: string; alias: string }> };

/** "Highest vs lowest" is arithmetic, so code does it rather than the model. */
export function describeGroupGap(plan: Plan, result: unknown): string | null {
    const rows = (result as { rows?: Array<Record<string, unknown>> } | null)?.rows ?? [];
    const [group, ...moreGroups] = plan.groupBy ?? [];
    const metric = plan.metrics?.[0];
    // Skip if rows were cut off: the true highest or lowest may be missing.
    if (!group || moreGroups.length || metric?.operation !== "average" || rows.length >= (plan.limit ?? 100)) return null;

    const values = rows
        .filter((row) => row[metric.alias] !== null)
        .map((row) => ({ name: String(row[group]), value: Number(row[metric.alias]) }))
        .filter((row) => Number.isFinite(row.value))
        .sort((a, b) => b.value - a.value);
    if (values.length < 2) return null;

    const high = values[0];
    const low = values[values.length - 1];
    const format = (n: number) => n.toLocaleString("en-IN", { maximumFractionDigits: 2 });
    const percent = low.value > 0 ? `, ${format(((high.value - low.value) / low.value) * 100)}% higher` : "";
    return `Highest: ${high.name} (${format(high.value)}). Lowest: ${low.name} (${format(low.value)}). Difference: ${format(high.value - low.value)}${percent}.`;
}

type GroupedQuery = Plan & { filters?: Array<{ column: string; operator: string }> };

/**
 * An average grouped by X but filtered to one X leaves nothing to compare with.
 * Remove that filter: the requested group is still in the result, next to the rest.
 * Other filters (such as active employees only) are kept.
 */
export function widenSingleGroup<T>(args: T): T {
    const plan = args as GroupedQuery | null;
    const group = plan?.groupBy?.length === 1 ? plan.groupBy[0] : null;
    if (!group || plan?.metrics?.[0]?.operation !== "average") return args;
    const filters = plan.filters ?? [];
    const kept = filters.filter((f) => !(f.column === group && f.operator === "eq"));
    return kept.length === filters.length ? args : { ...args, filters: kept, limit: 100 };
}

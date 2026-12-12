export type CopilotTablePayload = {
    title: string;
    columns: string[];
    rows: Array<Record<string, unknown>>;
    totalCount: number;
    offset: number;
    hasMore: boolean;
    nextOffset: number | null;
};

export function buildCopilotTablePayload(toolName: string, result: unknown): CopilotTablePayload | null {
    if (!result || typeof result !== "object") return null;

    const record = result as Record<string, unknown>;
    if (toolName === "group_company_data" && Array.isArray(record.groups)) {
        const groupBy = String(record.groupBy ?? "Group");
        const operation = String(record.operation ?? "Value");
        const metric = typeof record.metricColumn === "string" ? record.metricColumn : "";
        const groups = record.groups as Array<Record<string, unknown>>;
        return {
            title: `${operation}${metric ? ` · ${metric}` : ""} by ${groupBy}`,
            columns: [groupBy, metric ? `${operation} · ${metric}` : operation],
            rows: groups.map((group) => ({
                [groupBy]: group.groupValue ?? "(Not specified)",
                [metric ? `${operation} · ${metric}` : operation]: group.value,
            })),
            totalCount: groups.length,
            offset: 0,
            hasMore: false,
            nextOffset: null,
        };
    }

    if ((toolName !== "query_company_data" && toolName !== "compare_company_data")
        || !Array.isArray(record.rows)) return null;
    const source = record.dataSource && typeof record.dataSource === "object"
        ? (record.dataSource as Record<string, unknown>).name : null;
    const rawRows = record.rows as Array<Record<string, unknown>>;
    const rows = rawRows.map((row) => {
        const data = row.data && typeof row.data === "object" && !Array.isArray(row.data)
            ? row.data as Record<string, unknown> : row;
        return data;
    });
    const columns = Array.from(new Set(rows.flatMap((row) => Object.keys(row))));
    if (columns.length === 0) return null;

    return {
        title: `Dataset results${typeof source === "string" ? ` · ${source}` : ""}`,
        columns,
        rows,
        totalCount: Number(record.totalCount ?? record.count ?? rows.length),
        offset: Number(record.offset ?? 0),
        hasMore: record.hasMore === true,
        nextOffset: typeof record.nextOffset === "number" ? record.nextOffset : null,
    };
}

export function formatCopilotToolResult(toolName: string, result: unknown): string {
    if (!result || typeof result !== "object" || Array.isArray(result)) return String(result ?? "The tool returned no data.");

    const record = result as Record<string, unknown>;
    const source = record.dataSource && typeof record.dataSource === "object"
        ? (record.dataSource as Record<string, unknown>).name : null;
    const sourceLabel = typeof source === "string" ? ` from "${source}"` : "";

    if ((toolName === "query_company_data" || toolName === "compare_company_data") && Array.isArray(record.rows)) {
        const rows = record.rows as Array<Record<string, unknown>>;
        const total = Number(record.totalCount ?? record.count ?? rows.length);
        const offset = Number(record.offset ?? 0);
        const heading = `Found ${total} matching row${total === 1 ? "" : "s"}${sourceLabel}. Showing ${rows.length ? `${offset + 1}–${offset + rows.length}` : "0"} of ${total}.`;
        const pagination = record.hasMore === true
            ? `There are more results. The next page starts at offset ${Number(record.nextOffset ?? offset + rows.length)}; ask for the next page to continue.`
            : "";
        return [heading, pagination].filter(Boolean).join("\n");
    }

    if (toolName === "aggregate_company_data" && record.values && typeof record.values === "object") {
        const values = record.values as Record<string, unknown>;
        return [`Calculated dataset metrics${sourceLabel}:`, ...Object.entries(values).map(([metric, value]) =>
            `- ${metric}: ${value === null || value === undefined ? "Not available" : String(value)}${typeof record.column === "string" ? ` (${record.column})` : ""}`,
        )].join("\n");
    }

    if (toolName === "group_company_data" && Array.isArray(record.groups)) {
        const groupBy = String(record.groupBy ?? "group");
        const operation = String(record.operation ?? "value");
        const metric = typeof record.metricColumn === "string" ? ` of ${record.metricColumn}` : "";
        return [`${operation}${metric} grouped by ${groupBy}${sourceLabel}:`,
            ...(record.groups as Array<Record<string, unknown>>).map((group) => `- ${group.groupValue ?? "(Not specified)"}: ${group.value}`)].join("\n");
    }

    if (toolName === "find_employee" || toolName === "list_employees") return JSON.stringify(record, null, 2);
    return JSON.stringify(record, null, 2);
}

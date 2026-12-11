export function formatCopilotToolResult(toolName: string, result: unknown): string {
    if (!result || typeof result !== "object" || Array.isArray(result)) {
        return String(result ?? "The tool returned no data.");
    }

    const record = result as Record<string, unknown>;
    const source = record.dataSource && typeof record.dataSource === "object"
        ? (record.dataSource as Record<string, unknown>).name
        : null;
    const sourceLabel = typeof source === "string" ? ` from "${source}"` : "";

    if ((toolName === "query_company_data" || toolName === "compare_company_data")
        && Array.isArray(record.rows)) {
        const rows = record.rows as Array<Record<string, unknown>>;
        const total = Number(record.totalCount ?? record.count ?? rows.length);
        const offset = Number(record.offset ?? 0);
        const limit = Number(record.limit ?? rows.length);
        const lines = rows.map((row, index) => {
            const data = row.data && typeof row.data === "object"
                ? row.data as Record<string, unknown>
                : row;
            const values = Object.entries(data)
                .map(([key, value]) => `${key}: ${value === null || value === undefined || value === "" ? "—" : String(value)}`);
            return `${offset + index + 1}. ${values.join(" | ")}`;
        });
        const heading = `Found ${total} matching row${total === 1 ? "" : "s"}${sourceLabel}. Showing ${rows.length ? `${offset + 1}–${offset + rows.length}` : "0"} of ${total}.`;
        const pagination = record.hasMore === true
            ? `\nThere are more results. The next page starts at offset ${Number(record.nextOffset ?? offset + rows.length)}; ask for the next page to continue.`
            : "";
        return [heading, ...lines, pagination].filter(Boolean).join("\n");
    }

    if (toolName === "aggregate_company_data" && record.values && typeof record.values === "object") {
        const values = record.values as Record<string, unknown>;
        const lines = Object.entries(values).map(([metric, value]) =>
            `- ${metric}: ${value === null || value === undefined ? "Not available" : String(value)}${typeof record.column === "string" ? ` (${record.column})` : ""}`,
        );
        return [`Calculated dataset metrics${sourceLabel}:`, ...lines].join("\n");
    }

    if (toolName === "group_company_data" && Array.isArray(record.groups)) {
        const groups = record.groups as Array<Record<string, unknown>>;
        const groupBy = String(record.groupBy ?? "group");
        const operation = String(record.operation ?? "value");
        const metric = typeof record.metricColumn === "string" ? ` of ${record.metricColumn}` : "";
        return [
            `${operation}${metric} grouped by ${groupBy}${sourceLabel}:`,
            ...groups.map((group) => `- ${group.groupValue ?? "(Not specified)"}: ${group.value}`),
        ].join("\n");
    }

    if (toolName === "find_employee" || toolName === "list_employees") {
        return JSON.stringify(record, null, 2);
    }

    return JSON.stringify(record, null, 2);
}

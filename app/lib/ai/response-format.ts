
type QueryPage = Record<string, unknown> & {
    rows: unknown[];
    offset?: number;
    hasMore?: boolean;
    nextOffset?: number | null;
    totalCount?: number;
    count?: number;
};

export async function collectBoundedQueryRows(
    firstPage: QueryPage,
    fetchPage: (offset: number, limit: number) => Promise<QueryPage>,
    maxRows = 500,
    pageSize = 100,
): Promise<QueryPage> {
    const initialOffset = typeof firstPage.offset === "number" ? firstPage.offset : 0;
    const rows = firstPage.rows.slice(0, maxRows);
    let page = firstPage;
    let expectedOffset = initialOffset;
    let invalidContinuation = false;

    while (
        page.hasMore === true
        && rows.length < maxRows
        && typeof page.nextOffset === "number"
        && page.nextOffset > expectedOffset
    ) {
        const requestedOffset = page.nextOffset;
        let nextPage: QueryPage;
        try {
            nextPage = await fetchPage(requestedOffset, Math.min(pageSize, maxRows - rows.length));
        } catch {
            // Keep the rows already retrieved. The returned continuation still
            // points at the page that failed so the caller can report more data.
            break;
        }

        if (
            !Array.isArray(nextPage.rows)
            || nextPage.rows.length === 0
            || nextPage.offset !== requestedOffset
        ) {
            invalidContinuation = true;
            break;
        }

        rows.push(...nextPage.rows.slice(0, maxRows - rows.length));
        expectedOffset = requestedOffset;
        page = nextPage;
    }

    const totalCount = Number(firstPage.totalCount ?? firstPage.count ?? rows.length);
    const nextOffset = initialOffset + rows.length;
    const hasMore = !invalidContinuation && totalCount > nextOffset && (
        rows.length >= maxRows
        || (page.hasMore === true
            && typeof page.nextOffset === "number"
            && page.nextOffset > expectedOffset)
    );

    return {
        ...firstPage,
        rows,
        count: rows.length,
        hasMore,
        nextOffset: hasMore ? nextOffset : null,
    };
}

export type CopilotTablePayload = {
    title: string;
    columns: string[];
    rows: Array<Record<string, unknown>>;
    totalCount: number;
    offset: number;
    hasMore: boolean;
    nextOffset: number | null;
    continuation?: {
        dataSourceId: string;
        search?: string;
        reportingPeriod?: string;
        filters?: Array<{ column: string; value: string }>;
        limit: number;
        offset: number;
    };
};

export function buildCopilotTablePayload(
    toolName: string,
    result: unknown,
    continuation?: CopilotTablePayload["continuation"],
): CopilotTablePayload | null {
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

    if (toolName === "run_multi_step_analytics" && record.results && typeof record.results === "object") {
        const results = record.results as Record<string, unknown>;
        const rows = Object.entries(results).map(([stepId, value]) => {
            if (value && typeof value === "object" && "rows" in value && Array.isArray((value as { rows: unknown }).rows)) {
                return { step: stepId, result: JSON.stringify((value as { rows: unknown[] }).rows) };
            }
            const calculation = value as Record<string, unknown>;
            return { step: stepId, result: calculation && typeof calculation.value === "number" ? calculation.value : "Unavailable" };
        });
        return {
            title: "Multi-step analytical results",
            columns: ["Step", "Result"],
            rows,
            totalCount: rows.length,
            offset: 0,
            hasMore: false,
            nextOffset: null,
        };
    }


    if (toolName === "run_dynamic_analytics" && Array.isArray(record.rows)) {
        const rows = record.rows as Array<Record<string, unknown>>;
        const columns = Array.from(new Set(rows.flatMap((row) => Object.keys(row))));
        if (!columns.length) return null;
        return {
            title: `Analytical results · ${String(record.datasetName ?? "Selected dataset")}`,
            columns,
            rows,
            totalCount: Number(record.rowCount ?? rows.length),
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
        ...(record.hasMore === true && continuation ? { continuation } : {}),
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

    if (toolName === "run_multi_step_analytics" && record.results && typeof record.results === "object") {
        const results = record.results as Record<string, unknown>;
        const warnings = Array.isArray(record.warnings)
            ? record.warnings.filter((item): item is string => typeof item === "string")
            : [];
        return [
            "Completed multi-step analytics:",
            ...Object.entries(results).map(([stepId, value]) => {
                if (value && typeof value === "object" && "rows" in value && Array.isArray((value as { rows: unknown }).rows)) {
                    return `- ${stepId}: ${JSON.stringify((value as { rows: unknown[] }).rows)}`;
                }
                const calculation = value as Record<string, unknown>;
                return `- ${stepId}: ${calculation && typeof calculation.value === "number" ? calculation.value : "Unavailable"}`;
            }),
            ...warnings.map((warning) => `Warning: ${warning}`),
        ].join("\n");
    }

    if (toolName === "run_advanced_hr_analytics") {
        if (record.operation === "cohort_retention") {
            const rate = typeof record.retentionRate === "number" ? record.retentionRate.toFixed(1) + "%" : "Unavailable";
            return [
                "Cohort retention: " + rate + ".",
                "Retained: " + String(record.retained ?? "n/a") + " of " + String(record.eligibleCohortSize ?? "n/a") + " eligible cohort members.",
                "Cohort size: " + String(record.cohortSize ?? "n/a") + "; immature members excluded: " + String(record.immature ?? "n/a") + ".",
                typeof record.dataCoverageCaveat === "string" ? record.dataCoverageCaveat : "",
                ...(Array.isArray(record.warnings) ? record.warnings.map(String) : []),
            ].filter(Boolean).join("\n");
        }
        if (record.operation === "historical_headcount") {
            return [
                "Reconstructed headcount as of " + String(record.asOfDate ?? "the requested date") + ": " + String(record.headcount ?? "Unavailable") + ".",
                "Source rows: " + String(record.sourceRowCount ?? "n/a") + "; invalid rows excluded: " + String(record.excludedInvalidRows ?? "n/a") + ".",
                typeof record.dataCoverageCaveat === "string" ? record.dataCoverageCaveat : "",
            ].filter(Boolean).join("\n");
        }
        if (record.operation === "correlation") {
            return [
                "Pearson correlation: " + (typeof record.coefficient === "number" ? record.coefficient.toFixed(3) : "Unavailable") + ".",
                "Complete observations: " + String(record.sampleSize ?? "n/a") + "; incomplete pairs excluded: " + String(record.excludedIncompletePairs ?? 0) + ".",
                typeof record.warning === "string" ? record.warning : "This is an association, not evidence of causation.",
            ].join("\n");
        }
        if (record.operation === "cross_dataset_join") {
            const relationship = record.relationship && typeof record.relationship === "object"
                ? record.relationship as Record<string, unknown> : null;
            return [
                "Cross-dataset inner join completed.",
                "Matched records: " + String(record.matchedRowCount ?? 0) + "; unmatched left: " + String(record.unmatchedLeftRows ?? 0) + "; unmatched right: " + String(record.unmatchedRightRows ?? 0) + ".",
                relationship ? "Pearson correlation across matched records: " + (typeof relationship.coefficient === "number" ? relationship.coefficient.toFixed(3) : "Unavailable") + " (n=" + String(relationship.sampleSize ?? 0) + ")." : "",
                "A join match is not proof that the datasets share complete or semantically equivalent populations.",
            ].filter(Boolean).join("\n");
        }
    }

    if (toolName === "run_dynamic_analytics" && Array.isArray(record.rows)) {
        const rows = record.rows as Array<Record<string, unknown>>;
        const heading = `Calculated ${rows.length} analytical result row(s) from "${String(record.datasetName ?? "the selected dataset")}"${record.reportingPeriod ? ` for ${String(record.reportingPeriod)}` : ""}.`;
        const dateFilters = Array.isArray(record.resolvedDateFilters)
            ? record.resolvedDateFilters.map((filter) => {
                if (!filter || typeof filter !== "object") return "";
                const item = filter as Record<string, unknown>;
                return typeof item.column === "string"
                    ? `${item.column} ${String(item.operator)} ${String(item.value)}`
                    : "";
            }).filter(Boolean)
            : [];
        return [
            heading,
            dateFilters.length ? `Resolved date filters: ${dateFilters.join(" AND ")}.` : "",
            record.truncated === true ? "Results were capped at the 100-row safety limit." : "",
        ].filter(Boolean).join("\n");
    }

    if (toolName === "find_employee" || toolName === "list_employees") return JSON.stringify(record, null, 2);
    return JSON.stringify(record, null, 2);
}

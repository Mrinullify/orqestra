import "server-only";

import { parse, type Statement } from "pgsql-ast-parser";

const ALLOWED_TABLE = "DataRecord";
const ALLOWED_COLUMNS = new Set([
    "organizationId",
    "dataSourceId",
    "dataImportId",
    "rowNumber",
    "data",
]);
const ALLOWED_FUNCTIONS = new Set([
    "count",
    "sum",
    "avg",
    "min",
    "max",
    "coalesce",
    "nullif",
    "lower",
    "upper",
    "btrim",
    "jsonb_extract_path_text",
    "regexp_replace",
    "date_trunc",
]);

export type SqlValidationResult =
    | { ok: true; statement: Statement }
    | { ok: false; reason: string };

type AstNode = Record<string, unknown>;

function isRecord(value: unknown): value is AstNode {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/**
 * Parse and validate a deliberately narrow SQL subset. This is a defense-in-depth
 * gate for server-generated analytics SQL, not permission to execute arbitrary
 * model-authored SQL. The query executor must still inject tenant predicates and
 * use a read-only database transaction.
 */
export function validateAnalyticsSelect(sql: string): SqlValidationResult {
    if (!sql.trim() || sql.length > 20_000) {
        return { ok: false, reason: "SQL is empty or exceeds the maximum length." };
    }

    let statements: Statement[];
    try {
        statements = parse(sql);
    } catch {
        return { ok: false, reason: "SQL could not be parsed as PostgreSQL." };
    }

    if (statements.length !== 1) {
        return { ok: false, reason: "Exactly one SQL statement is allowed." };
    }

    const statement = statements[0] as unknown as AstNode;
    if (statement.type !== "select") {
        return { ok: false, reason: "Only a SELECT statement is allowed." };
    }

    const from = statement.from;
    if (!Array.isArray(from) || from.length !== 1 || !isRecord(from[0])) {
        return { ok: false, reason: "Query must read from exactly one approved table." };
    }

    const source = from[0];
    if (source.type !== "table" || !isRecord(source.name)) {
        return { ok: false, reason: "Subqueries, table functions, and derived tables are not allowed." };
    }
    if (source.name.name !== ALLOWED_TABLE || source.name.schema) {
        return { ok: false, reason: "Query references a table outside the analytics allowlist." };
    }
    if (source.join || source.lateral) {
        return { ok: false, reason: "Joins and lateral sources are not allowed in this query mode." };
    }

    const visited = new Set<object>();
    const stack: unknown[] = [statement];
    while (stack.length) {
        const current = stack.pop();
        if (Array.isArray(current)) {
            stack.push(...current);
            continue;
        }
        if (!isRecord(current)) continue;
        if (visited.has(current)) continue;
        visited.add(current);

        if (current.type === "with" || current.type === "with recursive"
            || current.type === "union" || current.type === "union all"
            || current.type === "statement" || current.type === "array select"
            || current.type === "values") {
            return { ok: false, reason: "CTEs, set operations, subqueries, and VALUES are not allowed." };
        }
        if (current.type === "call") {
            const fn = current.function;
            if (!isRecord(fn) || typeof fn.name !== "string" || fn.schema
                || !ALLOWED_FUNCTIONS.has(fn.name.toLowerCase())) {
                return { ok: false, reason: "Query contains a function outside the analytics allowlist." };
            }
            if (current.over || current.withinGroup || current.filter) {
                return { ok: false, reason: "Window and advanced aggregate clauses are not allowed." };
            }
        }
        if (current.type === "ref") {
            if (current.name !== "*" && (
                typeof current.name !== "string" || !ALLOWED_COLUMNS.has(current.name)
            )) {
                return { ok: false, reason: "Query references a column outside the analytics allowlist." };
            }
            if (isRecord(current.table) && current.table.name !== ALLOWED_TABLE) {
                return { ok: false, reason: "Query references an unapproved table alias." };
            }
        }
        if (current.for || current.skip || current.returning || current.into) {
            return { ok: false, reason: "Locking, mutation, and output clauses are not allowed." };
        }

        for (const [key, value] of Object.entries(current)) {
            if (key !== "_location") stack.push(value);
        }
    }

    return { ok: true, statement: statements[0] };
}

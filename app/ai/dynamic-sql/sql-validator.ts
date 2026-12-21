import "server-only";

import { parse, type Statement } from "pgsql-ast-parser";

const ALLOWED_TABLES = new Set(["DataRecord", "DataImport"]);
const DATA_RECORD_COLUMNS = new Set([
    "organizationId", "dataSourceId", "dataImportId", "rowNumber", "data",
]);
const DATA_IMPORT_COLUMNS = new Set([
    "id", "status", "isActive", "reportingPeriod",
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
    "exists",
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
export function validateAnalyticsSelect(
    sql: string,
    allowedOutputAliases: string[] = [],
): SqlValidationResult {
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

    const visited = new Set<object>();
    const stack: unknown[] = [statement];
    const tableAliases = new Map<string, string>();
    const outputAliases = new Set(allowedOutputAliases);
    let selectCount = 0;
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
            || current.type === "array select" || current.type === "values") {
            return { ok: false, reason: "CTEs, set operations, nested array queries, and VALUES are not allowed." };
        }
        if (current.type === "select") {
            selectCount++;
            if (!Array.isArray(current.from) || current.from.length !== 1 || !isRecord(current.from[0])) {
                return { ok: false, reason: "Each SELECT must read from exactly one approved table." };
            }
            const table = current.from[0];
            if (table.type !== "table" || !isRecord(table.name)
                || typeof table.name.name !== "string"
                || !ALLOWED_TABLES.has(table.name.name)
                || table.name.schema || table.join || table.lateral) {
                return { ok: false, reason: "Query references an unapproved table, join, or derived source." };
            }
            if (selectCount === 1 && table.name.name !== "DataRecord") {
                return { ok: false, reason: "The outer query must read from DataRecord." };
            }
            if (selectCount > 1 && table.name.name !== "DataImport") {
                return { ok: false, reason: "Nested queries may only scope active DataImport records." };
            }
            if (typeof table.name.alias === "string") tableAliases.set(table.name.alias, table.name.name);
            tableAliases.set(table.name.name, table.name.name);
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
            const sourceName = isRecord(current.table) && typeof current.table.name === "string"
                ? tableAliases.get(current.table.name)
                : undefined;
            const allowedColumns = sourceName === "DataImport"
                ? DATA_IMPORT_COLUMNS
                : DATA_RECORD_COLUMNS;
            if (current.name !== "*" && (
                typeof current.name !== "string"
                || (!allowedColumns.has(current.name) && !outputAliases.has(current.name))
            )) {
                return { ok: false, reason: "Query references a column outside the analytics allowlist." };
            }
            if (isRecord(current.table) && !sourceName) {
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

    if (selectCount < 1) return { ok: false, reason: "No SELECT statement was found." };
    if (selectCount > 3) return { ok: false, reason: "Query exceeds the supported import-scope subquery limit." };
    return { ok: true, statement: statements[0] };
}

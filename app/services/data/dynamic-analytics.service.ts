import "server-only";

import { Prisma } from "../../../generated/prisma/client";
import { prisma } from "@/app/lib/prisma";
import type { ServiceContext } from "@/app/lib/ai/types";
import {
    assertDatasetColumns,
    assertDatasetNumericColumns,
    assertDatasetMinMaxColumns,
    assertReportingPeriodSelection,
} from "@/app/services/data/dataset-schema.service";
import { getSelectedDatasetSchemaContext } from "@/app/services/data/schema-context.service";
import {
    validateAnalyticalPlanColumns,
    type AnalyticalPlan,
} from "@/app/ai/dynamic-sql/plan";
import { validateAnalyticsSelect } from "@/app/ai/dynamic-sql/sql-validator";
import { resolvePrecedingDateRange } from "@/app/ai/dynamic-sql/date-range";

const MAX_RESULT_ROWS = 100;
const STATEMENT_TIMEOUT_MS = 5_000;
const IDENTIFIER_PATTERN = /^[a-z][a-z0-9_]{0,62}$/;

function quoteIdentifier(identifier: string): string {
    if (!IDENTIFIER_PATTERN.test(identifier)) {
        throw new Error("Invalid SQL identifier.");
    }
    return '"' + identifier + '"';
}

function jsonText(column: string): Prisma.Sql {
    return Prisma.sql`jsonb_extract_path_text("data", ${column})`;
}

function numericColumn(column: string): Prisma.Sql {
    const cleaned = Prisma.sql`
        regexp_replace(
            NULLIF(NULLIF(LOWER(BTRIM(${jsonText(column)})), ''), 'null'),
            '[,$£€₹[:space:]]',
            '',
            'g'
        )
    `;
    return Prisma.sql`
        CASE
            WHEN ${cleaned} ~ '^[+-]?([0-9]+([.][0-9]*)?|[.][0-9]+)$'
            THEN ${cleaned}::numeric
            ELSE NULL
        END
    `;
}
function dateColumn(column: string): Prisma.Sql {
    // CSV imports can contain SQL NULL, empty strings, whitespace, or the
    // literal text "null". Normalize all of them before PostgreSQL casts.
    return Prisma.sql`NULLIF(NULLIF(LOWER(BTRIM(${jsonText(column)})), ''), 'null')::date`;
}

function buildFilter(filter: AnalyticalPlan["filters"][number], types: Map<string, string>): Prisma.Sql {
    const columnType = types.get(filter.column);
    const value = filter.value;
    const left = columnType === "number"
        ? numericColumn(filter.column)
        : columnType === "date"
            ? dateColumn(filter.column)
            : Prisma.sql`LOWER(BTRIM(COALESCE(${jsonText(filter.column)}, '')))`;

    // SQL NULL must be expressed with IS NULL / IS NOT NULL. Binding JavaScript
    // null (or the literal string "null") to a DATE comparison makes PostgreSQL
    // attempt to cast the text "null" to date, producing SQLSTATE 22007.
    if (value === null) {
        if (filter.operator === "eq") return Prisma.sql`${left} IS NULL`;
        if (filter.operator === "neq") return Prisma.sql`${left} IS NOT NULL`;
        throw new Error("Null values support only eq and neq filters.");
    }

    if (filter.operator === "contains") {
        if (typeof value !== "string") throw new Error("Contains filters require a text value.");
        return Prisma.sql`${left} ILIKE ${"%" + value + "%"}`;
    }
    if (filter.operator === "in") {
        if (!Array.isArray(value) || value.length === 0) throw new Error("IN filters require a non-empty value list.");
        const includesNull = value.some((item) => item === null);
        const nonNullValues = value.filter((item) => item !== null).map((item) =>
            columnType === "number" ? Number(item) : columnType === "date"
                ? String(item)
                : String(item).toLowerCase().trim(),
        );
        if (nonNullValues.some((item) => typeof item === "number" && !Number.isFinite(item))) {
            throw new Error("Numeric filter values must be finite numbers.");
        }
        if (nonNullValues.length === 0) return Prisma.sql`${left} IS NULL`;
        const membership = Prisma.sql`${left} IN (${Prisma.join(nonNullValues)})`;
        return includesNull
            ? Prisma.sql`(${membership} OR ${left} IS NULL)`
            : membership;
    }

    const operators = {
        eq: Prisma.raw("="),
        neq: Prisma.raw("<>"),
        gt: Prisma.raw(">"),
        gte: Prisma.raw(">="),
        lt: Prisma.raw("<"),
        lte: Prisma.raw("<="),
    } as const;
    const operator = operators[filter.operator as keyof typeof operators];
    if (!operator) throw new Error("Unsupported filter operator.");

    const normalizedValue = columnType === "number"
        ? Number(value)
        : columnType === "date"
            ? String(value)
            : String(value).toLowerCase().trim();
    if (typeof normalizedValue === "number" && !Number.isFinite(normalizedValue)) {
        throw new Error("Numeric filter values must be finite numbers.");
    }
    if (columnType === "date" && normalizedValue.toLowerCase() === "null") {
        throw new Error('Date filter value "null" is invalid; use a null value with eq or neq.');
    }
    return Prisma.sql`${left} ${operator} ${normalizedValue}`;
}

function buildMetric(
    metric: AnalyticalPlan["metrics"][number],
    columnTypes: Map<string, string>,
): Prisma.Sql {
    const alias = Prisma.raw(quoteIdentifier(metric.alias));
    if (metric.operation === "count") {
        return metric.column
            ? Prisma.sql`COUNT(${jsonText(metric.column)}) AS ${alias}`
            : Prisma.sql`COUNT(*) AS ${alias}`;
    }
    if (!metric.column) throw new Error("Aggregate metric requires a column.");
    const isDateMinMax = columnTypes.get(metric.column) === "date"
        && (metric.operation === "min" || metric.operation === "max");
    const value = isDateMinMax ? dateColumn(metric.column) : numericColumn(metric.column);
    const operation = {
        sum: Prisma.sql`SUM(${value})`,
        average: Prisma.sql`AVG(${value})`,
        min: Prisma.sql`MIN(${value})`,
        max: Prisma.sql`MAX(${value})`,
    }[metric.operation];
    return Prisma.sql`${operation} AS ${alias}`;
}

async function resolveRelativeDateFilters(
    context: ServiceContext,
    plan: AnalyticalPlan,
): Promise<AnalyticalPlan["filters"]> {
    const relativeFilters = plan.relativeDateFilters ?? [];
    if (relativeFilters.length === 0) return [];

    const resolved = await Promise.all(relativeFilters.map(async (filter) => {
        let anchorDate: string;

        if (filter.anchor === "current_date") {
            anchorDate = new Date().toISOString().slice(0, 10);
        } else {
            const reportingPeriodFilter = plan.reportingPeriod
                ? Prisma.sql`AND EXISTS (
                    SELECT 1 FROM "DataImport" AS period_import
                    WHERE period_import.id = "DataRecord"."dataImportId"
                      AND period_import.status = 'COMPLETED'
                      AND period_import."isActive" = true
                      AND LOWER(BTRIM(period_import."reportingPeriod")) = LOWER(BTRIM(${plan.reportingPeriod}))
                )`
                : Prisma.empty;

            const rows = await prisma.$queryRaw<Array<{ anchor_date: Date | string | null }>>(Prisma.sql`
                SELECT MAX(NULLIF(NULLIF(LOWER(BTRIM(jsonb_extract_path_text("data", ${filter.anchorColumn ?? filter.column}))), ''), 'null')::date) AS anchor_date
                FROM "DataRecord"
                WHERE "organizationId" = ${context.organizationId}
                  AND "dataSourceId" = ${plan.dataSourceId}
                  AND EXISTS (
                    SELECT 1 FROM "DataImport" AS active_import
                    WHERE active_import.id = "DataRecord"."dataImportId"
                      AND active_import.status = 'COMPLETED'
                      AND active_import."isActive" = true
                  )
                  ${reportingPeriodFilter}
            `);

            const rawAnchor = rows[0]?.anchor_date;
            if (!rawAnchor) {
                throw new Error(`No usable dates were found in "${filter.column}" for the selected dataset and reporting period.`);
            }
            anchorDate = rawAnchor instanceof Date
                ? rawAnchor.toISOString().slice(0, 10)
                : String(rawAnchor).slice(0, 10);
        }

        const range = resolvePrecedingDateRange(anchorDate, filter.amount, filter.unit);
        return [
            { column: filter.column, operator: "gte" as const, value: range.startDate },
            { column: filter.column, operator: "lte" as const, value: range.endDate },
        ];
    }));

    return resolved.flat();
}

/** Build parameterized SQL exclusively from validated plan identifiers. */
export function buildDynamicAnalyticsQuery(
    plan: AnalyticalPlan,
    columnTypes: Map<string, string>,
    organizationId: string,
): Prisma.Sql {
    const selectItems = [
        ...plan.groupBy.map((column) =>
            Prisma.sql`${jsonText(column)} AS ${Prisma.raw(quoteIdentifier(column))}`,
        ),
        ...plan.metrics.map((metric) => buildMetric(metric, columnTypes)),
    ];
    const whereParts: Prisma.Sql[] = [
        Prisma.sql`"organizationId" = ${organizationId}`,
        Prisma.sql`"dataSourceId" = ${plan.dataSourceId}`,
        Prisma.sql`EXISTS (
            SELECT 1 FROM "DataImport" AS active_import
            WHERE active_import.id = "DataRecord"."dataImportId"
              AND active_import.status = 'COMPLETED'
              AND active_import."isActive" = true
        )`,
    ];

    if (plan.reportingPeriod) {
        whereParts.push(Prisma.sql`EXISTS (
            SELECT 1 FROM "DataImport" AS period_import
            WHERE period_import.id = "DataRecord"."dataImportId"
              AND period_import.status = 'COMPLETED'
              AND period_import."isActive" = true
              AND LOWER(BTRIM(period_import."reportingPeriod")) = LOWER(BTRIM(${plan.reportingPeriod}))
        )`);
    }
    for (const filter of plan.filters) {
        whereParts.push(buildFilter(filter, columnTypes));
    }

    const groupBy = plan.groupBy.length
        ? Prisma.sql`GROUP BY ${Prisma.join(plan.groupBy.map(jsonText))}`
        : Prisma.empty;
    const orderBy = plan.orderBy.length
        ? Prisma.sql`ORDER BY ${Prisma.join(plan.orderBy.map((item) =>
            Prisma.sql`${Prisma.raw(quoteIdentifier(item.field))} ${Prisma.raw(item.direction.toUpperCase())}`,
        ))}`
        : Prisma.empty;

    return Prisma.sql`
        SELECT ${Prisma.join(selectItems)}
        FROM "DataRecord"
        WHERE ${Prisma.join(whereParts, " AND ")}
        ${groupBy}
        ${orderBy}
        LIMIT ${Math.min(plan.limit, MAX_RESULT_ROWS)}
    `;
}

/**
 * Execute a validated analytical plan. Tenant and dataset authorization are
 * checked again here; the organization ID comes only from the verified session.
 */
export async function executeDynamicAnalytics(
    context: ServiceContext,
    plan: AnalyticalPlan,
) {
    if (context.role !== "HR") throw new Error("You are not authorized to perform this action.");

    const schema = await getSelectedDatasetSchemaContext(context, plan.dataSourceId);
    if (!schema) throw new Error("Data source not found.");

    const planErrors = validateAnalyticalPlanColumns(plan, schema);
    if (planErrors.length) throw new Error(planErrors.join(" "));

    const requestedColumns = [
        ...plan.metrics.flatMap((metric) => metric.column ? [metric.column] : []),
        ...plan.filters.map((filter) => filter.column),
        ...(plan.relativeDateFilters ?? []).flatMap((filter) =>
            filter.anchorColumn ? [filter.column, filter.anchorColumn] : [filter.column],
        ),
        ...plan.groupBy,
    ];
    await assertDatasetColumns(context, plan.dataSourceId, requestedColumns);
    await assertDatasetNumericColumns(
        context,
        plan.dataSourceId,
        plan.metrics
            .filter((metric) => (metric.operation === "sum" || metric.operation === "average") && metric.column)
            .map((metric) => metric.column!),
    );
    await assertDatasetMinMaxColumns(
        context,
        plan.dataSourceId,
        plan.metrics
            .filter((metric) => (metric.operation === "min" || metric.operation === "max") && metric.column)
            .map((metric) => metric.column!),
    );
    await assertReportingPeriodSelection(context, plan.dataSourceId, plan.reportingPeriod);

    const resolvedRelativeFilters = await resolveRelativeDateFilters(context, plan);
    const effectivePlan: AnalyticalPlan = {
        ...plan,
        filters: [...plan.filters, ...resolvedRelativeFilters],
    };
    const columnTypes = new Map(schema.columns.map((column) => [column.name, column.type]));
    const scoped = buildDynamicAnalyticsQuery(effectivePlan, columnTypes, context.organizationId);
    const parsed = validateAnalyticsSelect(scoped.text, [
        ...plan.groupBy,
        ...plan.metrics.map((metric) => metric.alias),
    ]);
    if (!parsed.ok) throw new Error("Generated analytics query failed SQL safety validation.");

    const rows = await prisma.$transaction(async (tx) => {
        // The transaction is read-only at the PostgreSQL level; the timeout is
        // scoped to this transaction and cannot leak to pooled connections.
        await tx.$executeRaw`SET TRANSACTION READ ONLY`;
        await tx.$executeRaw`SET LOCAL statement_timeout = '5000ms'`;
        return tx.$queryRaw<Array<Record<string, unknown>>>(scoped);
    });

    const serializableRows = JSON.parse(JSON.stringify(rows, (_key, value) =>
        typeof value === "bigint" ? value.toString() : value,
    )) as Array<Record<string, unknown>>;

    return {
        dataSourceId: schema.dataSourceId,
        datasetName: schema.datasetName,
        reportingPeriod: plan.reportingPeriod ?? null,
        resolvedDateFilters: resolvedRelativeFilters,
        rowCount: serializableRows.length,
        truncated: serializableRows.length >= MAX_RESULT_ROWS,
        rows: serializableRows,
    };
}

            THEN replace(${cleaned}, ',', '')::numeric
            ELSE NULL
        END
    `;
}

function dateColumn(column: string): Prisma.Sql {
    // CSV imports can contain SQL NULL, empty strings, whitespace, or the
    // literal text "null". Normalize all of them before PostgreSQL casts.
    return Prisma.sql`NULLIF(NULLIF(LOWER(BTRIM(${jsonText(column)})), ''), 'null')::date`;
}

function buildFilter(filter: AnalyticalPlan["filters"][number], types: Map<string, string>): Prisma.Sql {
    const columnType = types.get(filter.column);
    const value = filter.value;
    const left = columnType === "number"
        ? numericColumn(filter.column)
        : columnType === "date"
            ? dateColumn(filter.column)
            : Prisma.sql`LOWER(BTRIM(COALESCE(${jsonText(filter.column)}, '')))`;

    if (filter.operator === "contains") {
        if (typeof value !== "string") throw new Error("Contains filters require a text value.");
        return Prisma.sql`${left} ILIKE ${"%" + value + "%"}`;
    }
    if (filter.operator === "in") {
        if (!Array.isArray(value) || value.length === 0) throw new Error("IN filters require a non-empty value list.");
        const values = value.map((item) =>
            columnType === "number" ? Number(item) : String(item).toLowerCase().trim(),
        );
        if (values.some((item) => typeof item === "number" && !Number.isFinite(item))) {
            throw new Error("Numeric filter values must be finite numbers.");
        }
        return Prisma.sql`${left} IN (${Prisma.join(values)})`;
    }

    const operators = {
        eq: Prisma.raw("="),
        neq: Prisma.raw("<>"),
        gt: Prisma.raw(">"),
        gte: Prisma.raw(">="),
        lt: Prisma.raw("<"),
        lte: Prisma.raw("<="),
    } as const;
    const operator = operators[filter.operator as keyof typeof operators];
    if (!operator) throw new Error("Unsupported filter operator.");

    const normalizedValue = columnType === "number"
        ? Number(value)
        : columnType === "date"
            ? String(value)
            : String(value).toLowerCase().trim();
    if (typeof normalizedValue === "number" && !Number.isFinite(normalizedValue)) {
        throw new Error("Numeric filter values must be finite numbers.");
    }
    return Prisma.sql`${left} ${operator} ${normalizedValue}`;
}

function buildMetric(
    metric: AnalyticalPlan["metrics"][number],
    columnTypes: Map<string, string>,
): Prisma.Sql {
    const alias = Prisma.raw(quoteIdentifier(metric.alias));
    if (metric.operation === "count") {
        return metric.column
            ? Prisma.sql`COUNT(${jsonText(metric.column)}) AS ${alias}`
            : Prisma.sql`COUNT(*) AS ${alias}`;
    }
    if (!metric.column) throw new Error("Aggregate metric requires a column.");
    const isDateMinMax = columnTypes.get(metric.column) === "date"
        && (metric.operation === "min" || metric.operation === "max");
    const value = isDateMinMax ? dateColumn(metric.column) : numericColumn(metric.column);
    const operation = {
        sum: Prisma.sql`SUM(${value})`,
        average: Prisma.sql`AVG(${value})`,
        min: Prisma.sql`MIN(${value})`,
        max: Prisma.sql`MAX(${value})`,
    }[metric.operation];
    return Prisma.sql`${operation} AS ${alias}`;
}

async function resolveRelativeDateFilters(
    context: ServiceContext,
    plan: AnalyticalPlan,
): Promise<AnalyticalPlan["filters"]> {
    const relativeFilters = plan.relativeDateFilters ?? [];
    if (relativeFilters.length === 0) return [];

    const resolved = await Promise.all(relativeFilters.map(async (filter) => {
        let anchorDate: string;

        if (filter.anchor === "current_date") {
            anchorDate = new Date().toISOString().slice(0, 10);
        } else {
            const reportingPeriodFilter = plan.reportingPeriod
                ? Prisma.sql`AND EXISTS (
                    SELECT 1 FROM "DataImport" AS period_import
                    WHERE period_import.id = "DataRecord"."dataImportId"
                      AND period_import.status = 'COMPLETED'
                      AND period_import."isActive" = true
                      AND LOWER(BTRIM(period_import."reportingPeriod")) = LOWER(BTRIM(${plan.reportingPeriod}))
                )`
                : Prisma.empty;

            const rows = await prisma.$queryRaw<Array<{ anchor_date: Date | string | null }>>(Prisma.sql`
                SELECT MAX(NULLIF(NULLIF(LOWER(BTRIM(jsonb_extract_path_text("data", ${filter.anchorColumn ?? filter.column}))), ''), 'null')::date) AS anchor_date
                FROM "DataRecord"
                WHERE "organizationId" = ${context.organizationId}
                  AND "dataSourceId" = ${plan.dataSourceId}
                  AND EXISTS (
                    SELECT 1 FROM "DataImport" AS active_import
                    WHERE active_import.id = "DataRecord"."dataImportId"
                      AND active_import.status = 'COMPLETED'
                      AND active_import."isActive" = true
                  )
                  ${reportingPeriodFilter}
            `);

            const rawAnchor = rows[0]?.anchor_date;
            if (!rawAnchor) {
                throw new Error(`No usable dates were found in "${filter.column}" for the selected dataset and reporting period.`);
            }
            anchorDate = rawAnchor instanceof Date
                ? rawAnchor.toISOString().slice(0, 10)
                : String(rawAnchor).slice(0, 10);
        }

        const range = resolvePrecedingDateRange(anchorDate, filter.amount, filter.unit);
        return [
            { column: filter.column, operator: "gte" as const, value: range.startDate },
            { column: filter.column, operator: "lte" as const, value: range.endDate },
        ];
    }));

    return resolved.flat();
}

/** Build parameterized SQL exclusively from validated plan identifiers. */
export function buildDynamicAnalyticsQuery(
    plan: AnalyticalPlan,
    columnTypes: Map<string, string>,
    organizationId: string,
): Prisma.Sql {
    const selectItems = [
        ...plan.groupBy.map((column) =>
            Prisma.sql`${jsonText(column)} AS ${Prisma.raw(quoteIdentifier(column))}`,
        ),
        ...plan.metrics.map((metric) => buildMetric(metric, columnTypes)),
    ];
    const whereParts: Prisma.Sql[] = [
        Prisma.sql`"organizationId" = ${organizationId}`,
        Prisma.sql`"dataSourceId" = ${plan.dataSourceId}`,
        Prisma.sql`EXISTS (
            SELECT 1 FROM "DataImport" AS active_import
            WHERE active_import.id = "DataRecord"."dataImportId"
              AND active_import.status = 'COMPLETED'
              AND active_import."isActive" = true
        )`,
    ];

    if (plan.reportingPeriod) {
        whereParts.push(Prisma.sql`EXISTS (
            SELECT 1 FROM "DataImport" AS period_import
            WHERE period_import.id = "DataRecord"."dataImportId"
              AND period_import.status = 'COMPLETED'
              AND period_import."isActive" = true
              AND LOWER(BTRIM(period_import."reportingPeriod")) = LOWER(BTRIM(${plan.reportingPeriod}))
        )`);
    }
    for (const filter of plan.filters) {
        whereParts.push(buildFilter(filter, columnTypes));
    }

    const groupBy = plan.groupBy.length
        ? Prisma.sql`GROUP BY ${Prisma.join(plan.groupBy.map(jsonText))}`
        : Prisma.empty;
    const orderBy = plan.orderBy.length
        ? Prisma.sql`ORDER BY ${Prisma.join(plan.orderBy.map((item) =>
            Prisma.sql`${Prisma.raw(quoteIdentifier(item.field))} ${Prisma.raw(item.direction.toUpperCase())}`,
        ))}`
        : Prisma.empty;

    return Prisma.sql`
        SELECT ${Prisma.join(selectItems)}
        FROM "DataRecord"
        WHERE ${Prisma.join(whereParts, " AND ")}
        ${groupBy}
        ${orderBy}
        LIMIT ${Math.min(plan.limit, MAX_RESULT_ROWS)}
    `;
}

/**
 * Execute a validated analytical plan. Tenant and dataset authorization are
 * checked again here; the organization ID comes only from the verified session.
 */
export async function executeDynamicAnalytics(
    context: ServiceContext,
    plan: AnalyticalPlan,
) {
    if (context.role !== "HR") throw new Error("You are not authorized to perform this action.");

    const schema = await getSelectedDatasetSchemaContext(context, plan.dataSourceId);
    if (!schema) throw new Error("Data source not found.");

    const planErrors = validateAnalyticalPlanColumns(plan, schema);
    if (planErrors.length) throw new Error(planErrors.join(" "));

    const requestedColumns = [
        ...plan.metrics.flatMap((metric) => metric.column ? [metric.column] : []),
        ...plan.filters.map((filter) => filter.column),
        ...(plan.relativeDateFilters ?? []).flatMap((filter) =>
            filter.anchorColumn ? [filter.column, filter.anchorColumn] : [filter.column],
        ),
        ...plan.groupBy,
    ];
    await assertDatasetColumns(context, plan.dataSourceId, requestedColumns);
    await assertDatasetNumericColumns(
        context,
        plan.dataSourceId,
        plan.metrics
            .filter((metric) => (metric.operation === "sum" || metric.operation === "average") && metric.column)
            .map((metric) => metric.column!),
    );
    await assertDatasetMinMaxColumns(
        context,
        plan.dataSourceId,
        plan.metrics
            .filter((metric) => (metric.operation === "min" || metric.operation === "max") && metric.column)
            .map((metric) => metric.column!),
    );
    await assertReportingPeriodSelection(context, plan.dataSourceId, plan.reportingPeriod);

    const resolvedRelativeFilters = await resolveRelativeDateFilters(context, plan);
    const effectivePlan: AnalyticalPlan = {
        ...plan,
        filters: [...plan.filters, ...resolvedRelativeFilters],
    };
    const columnTypes = new Map(schema.columns.map((column) => [column.name, column.type]));
    const scoped = buildDynamicAnalyticsQuery(effectivePlan, columnTypes, context.organizationId);
    const parsed = validateAnalyticsSelect(scoped.text, [
        ...plan.groupBy,
        ...plan.metrics.map((metric) => metric.alias),
    ]);
    if (!parsed.ok) throw new Error("Generated analytics query failed SQL safety validation.");

    const rows = await prisma.$transaction(async (tx) => {
        // The transaction is read-only at the PostgreSQL level; the timeout is
        // scoped to this transaction and cannot leak to pooled connections.
        await tx.$executeRaw`SET TRANSACTION READ ONLY`;
        await tx.$executeRaw`SET LOCAL statement_timeout = '5000ms'`;
        return tx.$queryRaw<Array<Record<string, unknown>>>(scoped);
    });

    const serializableRows = JSON.parse(JSON.stringify(rows, (_key, value) =>
        typeof value === "bigint" ? value.toString() : value,
    )) as Array<Record<string, unknown>>;

    return {
        dataSourceId: schema.dataSourceId,
        datasetName: schema.datasetName,
        reportingPeriod: plan.reportingPeriod ?? null,
        resolvedDateFilters: resolvedRelativeFilters,
        rowCount: serializableRows.length,
        truncated: serializableRows.length >= MAX_RESULT_ROWS,
        rows: serializableRows,
    };
}

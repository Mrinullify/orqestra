import "server-only";

import { z } from "zod";
import type { ToolDefinition, ToolContext } from "@/app/lib/ai/types";
import { queryCompanyData } from "@/app/services/data/query-data.service";
import {
    calculateCohortRetention,
    calculatePearsonCorrelation,
    joinDatasetRows,
    reconstructHeadcount,
} from "@/app/ai/analytics/advanced-analytics";

const baseSchema = z.object({
    dataSourceId: z.string().min(1),
    reportingPeriod: z.string().trim().min(1).max(80).optional(),
});
const schema = z.discriminatedUnion("operation", [
    baseSchema.extend({
        operation: z.literal("cohort_retention"),
        employeeIdColumn: z.string().min(1),
        hireDateColumn: z.string().min(1),
        exitDateColumn: z.string().min(1),
        cohortStart: z.string().date(),
        cohortEnd: z.string().date(),
        asOfDate: z.string().date(),
        followUpDays: z.number().int().min(1).max(3650),
    }).strict(),
    baseSchema.extend({
        operation: z.literal("historical_headcount"),
        employeeIdColumn: z.string().min(1),
        hireDateColumn: z.string().min(1),
        exitDateColumn: z.string().min(1),
        asOfDate: z.string().date(),
    }).strict(),
    baseSchema.extend({
        operation: z.literal("correlation"),
        xColumn: z.string().min(1),
        yColumn: z.string().min(1),
    }).strict(),
    baseSchema.extend({
        operation: z.literal("cross_dataset_join"),
        rightDataSourceId: z.string().min(1),
        rightReportingPeriod: z.string().trim().min(1).max(80).optional(),
        joinKey: z.string().min(1),
        leftValueColumn: z.string().min(1).optional(),
        rightValueColumn: z.string().min(1).optional(),
    }).strict(),
]);

type AdvancedInput = z.infer<typeof schema>;
const MAX_ROWS = 10_000;

async function readDatasetRows(context: ToolContext, dataSourceId: string, reportingPeriod?: string) {
    const rows: Array<Record<string, unknown>> = [];
    let offset = 0;
    let totalCount = 0;
    while (true) {
        const page = await queryCompanyData(context, {
            dataSourceId, reportingPeriod, limit: 100, offset,
        });
        totalCount = page.totalCount;
        for (const item of page.rows) {
            if (item.data && typeof item.data === "object" && !Array.isArray(item.data)) {
                rows.push(item.data as Record<string, unknown>);
            }
        }
        if (!page.hasMore) break;
        if (rows.length >= MAX_ROWS) {
            throw new Error("Advanced analysis is limited to 10,000 rows per dataset. Narrow the reporting period or filters.");
        }
        offset = page.nextOffset ?? offset + page.rows.length;
    }
    if (totalCount > MAX_ROWS) {
        throw new Error("Advanced analysis is limited to 10,000 rows per dataset. Narrow the reporting period or filters.");
    }
    return rows;
}

function requireField(row: Record<string, unknown>, field: string): unknown {
    if (!(field in row)) throw new Error('Selected dataset does not contain column "' + field + '".');
    return row[field];
}

function isMissingDateValue(value: unknown): boolean {
    return value === null || value === undefined
        || (typeof value === "string" && ["", "null", "none", "n/a"].includes(value.trim().toLowerCase()));
}

function asDate(value: unknown, field: string): string {
    if (typeof value !== "string" || isMissingDateValue(value)) {
        throw new Error('Column "' + field + '" contains a missing or non-text date.');
    }
    const normalized = value.trim();
    const parsed = Date.parse(normalized);
    if (!Number.isFinite(parsed)) throw new Error('Column "' + field + '" contains an invalid date.');
    return normalized;
}

function asOptionalNumber(value: unknown): number {
    const parsed = typeof value === "number" ? value
        : typeof value === "string" && value.trim() ? Number(value) : Number.NaN;
    return Number.isFinite(parsed) ? parsed : Number.NaN;
}

export async function executeAdvanced(context: ToolContext, input: AdvancedInput) {
    if (input.operation === "cross_dataset_join" && input.rightDataSourceId === input.dataSourceId) {
        throw new Error("Cross-dataset analysis requires two different datasets.");
    }
    const left = await readDatasetRows(context, input.dataSourceId, input.reportingPeriod);

    if (input.operation === "cohort_retention" || input.operation === "historical_headcount") {
        const intervals = left.map((row) => ({
            employeeId: String(requireField(row, input.employeeIdColumn) ?? ""),
            hireDate: asDate(requireField(row, input.hireDateColumn), input.hireDateColumn),
            exitDate: isMissingDateValue(row[input.exitDateColumn])
                ? null
                : asDate(row[input.exitDateColumn], input.exitDateColumn),
        }));
        const nullExitDateCount = intervals.filter((row) => !row.exitDate).length;
        if (input.operation === "cohort_retention") {
            const result = calculateCohortRetention(intervals, input.cohortStart, input.cohortEnd, input.asOfDate, input.followUpDays);
            return {
                operation: input.operation,
                ...result,
                sourceRowCount: left.length,
                cohortStart: input.cohortStart,
                cohortEnd: input.cohortEnd,
                asOfDate: input.asOfDate,
                followUpDays: input.followUpDays,
                nullExitDateCount,
                dataCoverageCaveat: "Null exit dates are treated as still employed; verify that exit events are completely captured.",
            };
        }
        const result = reconstructHeadcount(intervals, input.asOfDate);
        return { operation: input.operation, headcount: result.headcount,
            asOfDate: input.asOfDate, excludedInvalidRows: result.excludedInvalidRows, sourceRowCount: left.length,
            nullExitDateCount,
            dataCoverageCaveat: "Null exit dates are treated as active employees; historical accuracy depends on complete exit capture." };
    }

    if (input.operation === "correlation") {
        const pairs = left.map((row) => ({
            x: asOptionalNumber(requireField(row, input.xColumn)),
            y: asOptionalNumber(requireField(row, input.yColumn)),
        }));
        const result = calculatePearsonCorrelation(pairs);
        return { operation: input.operation, ...result, excludedIncompletePairs: pairs.length - result.sampleSize };
    }

    const right = await readDatasetRows(context, input.rightDataSourceId, input.rightReportingPeriod);
    const joined = joinDatasetRows(left, right, input.joinKey, MAX_ROWS);
    if (Boolean(input.leftValueColumn) !== Boolean(input.rightValueColumn)) {
        throw new Error("Cross-dataset relationship analysis requires both leftValueColumn and rightValueColumn.");
    }
    const relationship = input.leftValueColumn && input.rightValueColumn
        ? calculatePearsonCorrelation(joined.map(({ left: leftRow, right: rightRow }) => ({
            x: asOptionalNumber(requireField(leftRow, input.leftValueColumn!)),
            y: asOptionalNumber(requireField(rightRow, input.rightValueColumn!)),
        })))
        : undefined;
    return {
        operation: input.operation,
        leftDatasetId: input.dataSourceId,
        rightDatasetId: input.rightDataSourceId,
        joinKey: input.joinKey,
        matchedRowCount: joined.length,
        unmatchedLeftRows: left.length - joined.length,
        unmatchedRightRows: right.length - joined.length,
        joinType: "inner",
        ...(relationship ? { relationship: { ...relationship, method: "Pearson correlation" } } : {}),
    };
}

export const advancedAnalyticsTool: ToolDefinition<typeof schema> = {
    name: "run_advanced_hr_analytics",
    description: [
        "Execute bounded advanced HR analytics over tenant-scoped uploaded datasets. Use cohort_retention for a fixed hire cohort and fully matured follow-up window; historical_headcount for point-in-time stock reconstructed from hire/exit intervals; correlation for Pearson association between two numeric employee-level fields; cross_dataset_join for an inner join between two different datasets on an explicit unique key.",
        "Specify exact physical column names from trusted dataset schema context. Dataset reads are paginated and capped at 10,000 rows per dataset. Cross-dataset joins reject duplicate keys rather than producing ambiguous many-to-many matches.",
        "Do not claim causation from correlation. Retention excludes immature hires from its denominator. Historical headcount assumes one employee interval per employee and complete hire/exit capture; disclose that assumption. Cross-dataset join requires compatible key semantics; never join on names unless the user explicitly confirms they are stable identifiers.",
    ].join(" "),
    inputSchema: schema,
    allowedRoles: ["HR"],
    execute: async (input, context) => executeAdvanced(context, input),
};

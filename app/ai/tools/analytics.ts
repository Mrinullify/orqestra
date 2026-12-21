import "server-only";

import { z } from "zod";
import type { ToolDefinition } from "@/app/lib/ai/types";
import {
    aggregateCompanyData,
    compareCompanyData,
    groupCompanyData,
} from "@/app/services/data/analytics.service";

const filterSchema = z.object({
    column: z.string().min(1),
    value: z.string(),
}).strict();

export const aggregateCompanyDataSchema = z.object({
    dataSourceId: z.string().min(1),
    operations: z.array(z.enum(["count", "sum", "average", "min", "max"])).min(1).max(5).describe(
        "All aggregate operations needed for the same column. Request multiple operations together when the user asks for multiple metrics, e.g. [\"average\", \"min\", \"max\"].",
    ),
    column: z.string().min(1).optional(),
    filters: z.array(filterSchema).max(10).optional(),
    reportingPeriod: z.string().trim().min(1).max(80).optional(),
}).strict();

type AggregateCompanyDataInput = z.infer<typeof aggregateCompanyDataSchema>;

export const aggregateCompanyDataTool: ToolDefinition<typeof aggregateCompanyDataSchema> = {
    name: "aggregate_company_data",
    description:
        "Run one database-side aggregate query on one uploaded company dataset. Put EVERY requested metric in operations (for example, [\"average\", \"min\", \"max\"] for average, minimum, and maximum salary) so PostgreSQL computes all metrics in one query. Use count for record counts, or sum/average/min/max for a numeric column. Use filters for exact column values and reportingPeriod to limit calculations to one imported period. Do not call this tool repeatedly for each operation when one call can return them all.",
    inputSchema: aggregateCompanyDataSchema,
    allowedRoles: ["HR"],
    execute: async (input: AggregateCompanyDataInput, context) =>
        aggregateCompanyData(context, input),
};

export const compareCompanyDataSchema = z.object({
    dataSourceId: z.string().min(1),
    column: z.string().min(1),
    operator: z.enum(["gt", "gte", "lt", "lte", "eq"]),
    value: z.number(),
    filters: z.array(filterSchema).max(10).optional(),
    reportingPeriod: z.string().trim().min(1).max(80).optional(),
    limit: z.number().int().min(1).max(100).default(100),
    offset: z.number().int().min(0).max(100000).default(0),
}).strict();

type CompareCompanyDataInput = z.infer<typeof compareCompanyDataSchema>;

export const compareCompanyDataTool: ToolDefinition<typeof compareCompanyDataSchema> = {
    name: "compare_company_data",
    description:
        "Find uploaded company-data rows whose numeric column matches a comparison such as salary greater than 80000. Use gt/gte/lt/lte/eq. The comparison is executed in PostgreSQL. Use reportingPeriod when the user asks about a specific import period. Use this when the user asks who earns above/below a threshold or similar numeric conditions.",
    inputSchema: compareCompanyDataSchema,
    allowedRoles: ["HR"],
    execute: async (input: CompareCompanyDataInput, context) =>
        compareCompanyData(context, input),
};

export const groupCompanyDataSchema = z.object({
    dataSourceId: z.string().min(1),
    groupBy: z.string().min(1),
    operation: z.enum(["count", "sum", "average", "min", "max"]),
    metricColumn: z.string().min(1).nullable().optional(),
    filters: z.array(filterSchema).max(10).optional(),
    reportingPeriod: z.string().trim().min(1).max(80).optional(),
    limit: z.number().int().min(1).max(100).default(100),
}).strict();

type GroupCompanyDataInput = z.infer<typeof groupCompanyDataSchema>;

export const groupCompanyDataTool: ToolDefinition<typeof groupCompanyDataSchema> = {
    name: "group_company_data",
    description:
        "Group one uploaded company dataset by a column such as department and calculate count, sum, average, min, or max. For count, omit metricColumn or pass null; it is not needed. For other operations, provide a numeric metricColumn such as salary. Use reportingPeriod to scope results to a particular uploaded period. Results are calculated in PostgreSQL and ordered by the aggregate descending.",
    inputSchema: groupCompanyDataSchema,
    allowedRoles: ["HR"],
    execute: async (input: GroupCompanyDataInput, context) =>
        groupCompanyData(context, {
            ...input,
            metricColumn: input.metricColumn ?? undefined,
        }),
};

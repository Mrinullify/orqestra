import "server-only";

import { z } from "zod";
import type { ToolDefinition } from "@/app/lib/ai/types";
import { queryCompanyData } from "@/app/services/data/query-data.service";

export const queryCompanyDataSchema = z.object({
    dataSourceId: z.string().min(1),
    search: z.string().min(1).optional(),
    reportingPeriod: z.string().trim().min(1).max(80).optional(),
    filters: z
        .array(
            z.object({
                column: z.string().min(1),
                value: z.string(),
            }),
        )
        .max(10)
        .optional(),
    limit: z.number().int().min(1).max(100).default(100),
    offset: z.number().int().min(0).max(100000).default(0),
}).strict();

type QueryCompanyDataInput = z.infer<typeof queryCompanyDataSchema>;

export const queryCompanyDataTool: ToolDefinition<typeof queryCompanyDataSchema> = {
    name: "query_company_data",
    description:
        "Read rows from one named dataset in the authenticated user's organization. Always choose dataSourceId from trusted selected-dataset context. Use search for a lookup, filters for exact column values, and reportingPeriod to limit results to a specific import period. Returns up to 100 rows per page plus the exact totalCount. For the next page, pass offset equal to nextOffset from the previous result. Never access another organization's data.",
    inputSchema: queryCompanyDataSchema,
    allowedRoles: ["HR"],
    execute: async (input: QueryCompanyDataInput, context) =>
        queryCompanyData(context, input),
};

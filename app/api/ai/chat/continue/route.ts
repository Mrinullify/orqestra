import "server-only";

import { NextResponse } from "next/server";
import { z } from "zod";

import { executeTool } from "@/app/ai/tools";
import { queryCompanyDataSchema } from "@/app/ai/tools/company-data";
import { getToolContext } from "@/app/lib/ai/context";
import { getCopilotDataContext } from "@/app/services/data/data-sources.service";

const continuationSchema = z.object({
    dataSourceId: z.string().trim().min(1),
    search: z.string().min(1).optional(),
    reportingPeriod: z.string().trim().min(1).max(80).optional(),
    filters: z.array(z.object({
        column: z.string().min(1),
        value: z.string(),
    }).strict()).max(10).optional(),
    limit: z.number().int().min(1).max(100),
    offset: z.number().int().min(0).max(100000),
}).strict();

export async function POST(request: Request) {
    let body: unknown;
    try {
        body = await request.json();
    } catch {
        return NextResponse.json({ error: "Invalid JSON request body." }, { status: 400 });
    }

    const parsed = continuationSchema.safeParse(body);
    if (!parsed.success) {
        return NextResponse.json({ error: "Invalid continuation request." }, { status: 400 });
    }

    try {
        const context = await getToolContext("AI");
        if (context.role !== "HR") {
            return NextResponse.json({ error: "You are not authorized to query company data." }, { status: 403 });
        }

        const datasets = await getCopilotDataContext(context);
        if (!datasets.some((dataset) => dataset.id === parsed.data.dataSourceId)) {
            return NextResponse.json({ error: "The selected dataset is unavailable." }, { status: 404 });
        }

        const result = await executeTool("query_company_data", parsed.data, context) as {
            rows: unknown[];
            totalCount: number;
            offset: number;
            hasMore: boolean;
            nextOffset: number | null;
        };

        return NextResponse.json({
            rows: result.rows,
            totalCount: result.totalCount,
            offset: result.offset,
            hasMore: result.hasMore,
            nextOffset: result.nextOffset,
        });
    } catch (error) {
        console.error("Copilot continuation failed:", error);
        return NextResponse.json({ error: "Unable to load the next page of dataset results." }, { status: 500 });
    }
}

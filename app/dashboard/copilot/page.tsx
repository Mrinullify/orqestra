import type { Metadata } from "next";
import CopilotClient from "./CopilotClient";
import { requireHRRole } from "@/app/lib/auth";
import { getCopilotDataContext } from "@/app/services/data/data-sources.service";

export const metadata: Metadata = {
    title: "Copilot — Orqestra",
};

export default async function CopilotPage() {
    const session = await requireHRRole();
    const availableDatasets = await getCopilotDataContext({
        ...session,
        requestId: "copilot-page",
    });

    const datasets = availableDatasets.map((dataset) => ({
        id: dataset.id,
        name: dataset.name,
        periodMode: dataset.periodMode,
        reportingPeriods: Array.from(
            new Set(
                dataset.imports
                    .map((dataImport) => dataImport.reportingPeriod)
                    .filter((period): period is string => Boolean(period)),
            ),
        ),
    }));

    return (
        <div className="mx-auto max-w-5xl">
            <div className="mb-6">
                <h1 className="text-2xl font-bold text-zinc-900">Orqestra Copilot</h1>
                <p className="mt-1 text-sm text-zinc-500">
                    Ask questions about your uploaded company datasets using natural language.
                </p>
            </div>

            <CopilotClient datasets={datasets} />
        </div>
    );
}

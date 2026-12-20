import "server-only";

import { NextResponse } from "next/server";

import { getVerifiedAuthSession } from "@/app/lib/auth";
import { prisma } from "@/app/lib/prisma";
import { deleteStoredObject } from "@/app/lib/storage";

export const runtime = "nodejs";

/**
 * Permanently clear all datasets belonging to the authenticated HR user's
 * organization. File keys are read from the scoped database records; clients
 * cannot supply organization IDs or storage keys.
 */
export async function DELETE() {
    try {
        const session = await getVerifiedAuthSession();

        if (session.role !== "HR") {
            return NextResponse.json(
                { error: "Only HR users can delete company datasets." },
                { status: 403 },
            );
        }

        const sources = await prisma.dataSource.findMany({
            where: { organizationId: session.organizationId },
            select: {
                id: true,
                storageKey: true,
                imports: {
                    select: { storageKey: true },
                },
            },
        });

        const storageKeys = Array.from(new Set(
            sources.flatMap((source) => [
                source.storageKey,
                ...source.imports.map((dataImport) => dataImport.storageKey),
            ]).filter((key): key is string => Boolean(key)),
        ));

        // Cascades remove each source's imports, column mappings and records.
        const deletion = await prisma.dataSource.deleteMany({
            where: { organizationId: session.organizationId },
        });

        // Database cleanup is authoritative. A storage outage must not restore
        // queryable rows; report any orphaned objects for later cleanup.
        const cleanupResults = await Promise.allSettled(
            storageKeys.map((key) => deleteStoredObject(key)),
        );
        const storageCleanupPending = cleanupResults.filter(
            (result) => result.status === "rejected",
        ).length;

        return NextResponse.json({
            success: true,
            deletedDatasets: deletion.count,
            deletedImports: sources.reduce((total, source) => total + source.imports.length, 0),
            storageCleanupPending,
        });
    } catch (error) {
        console.error("Organization dataset cleanup failed:", error);
        return NextResponse.json(
            { error: "Unable to delete the organization's uploaded datasets." },
            { status: 500 },
        );
    }
}

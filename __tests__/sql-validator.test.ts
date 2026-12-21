import { validateAnalyticsSelect } from "@/app/ai/dynamic-sql/sql-validator";

describe("validateAnalyticsSelect", () => {
    it("accepts a simple SELECT over the approved DataRecord table", () => {
        const result = validateAnalyticsSelect(
            'SELECT COUNT(*) AS total FROM "DataRecord" WHERE "organizationId" = \'org-1\' LIMIT 10',
        );
        expect(result.ok).toBe(true);
    });

    it("allows only explicitly supplied output aliases in ordering", () => {
        const sql = 'SELECT COUNT(*) AS employee_count FROM "DataRecord" ORDER BY employee_count DESC';
        expect(validateAnalyticsSelect(sql, ["employee_count"]).ok).toBe(true);
        expect(validateAnalyticsSelect(sql).ok).toBe(false);
    });

    it("rejects multiple statements", () => {
        const result = validateAnalyticsSelect(
            'SELECT COUNT(*) FROM "DataRecord"; DELETE FROM "DataRecord"',
        );
        expect(result).toEqual({
            ok: false,
            reason: "Exactly one SQL statement is allowed.",
        });
    });

    it("rejects writes and DDL", () => {
        expect(validateAnalyticsSelect('DELETE FROM "DataRecord"').ok).toBe(false);
        expect(validateAnalyticsSelect('DROP TABLE "DataRecord"').ok).toBe(false);
        expect(validateAnalyticsSelect('UPDATE "DataRecord" SET "rowNumber" = 1').ok).toBe(false);
    });

    it("rejects unapproved tables, joins, and subqueries", () => {
        expect(validateAnalyticsSelect('SELECT * FROM "User"').ok).toBe(false);
        expect(validateAnalyticsSelect('SELECT * FROM "DataRecord" d JOIN "User" u ON true').ok).toBe(false);
        expect(validateAnalyticsSelect('SELECT * FROM (SELECT * FROM "DataRecord") x').ok).toBe(false);
    });

    it("rejects unapproved columns and functions", () => {
        expect(validateAnalyticsSelect('SELECT "passwordHash" FROM "DataRecord"').ok).toBe(false);
        expect(validateAnalyticsSelect('SELECT pg_sleep(10) FROM "DataRecord"').ok).toBe(false);
    });

    it("rejects CTEs and locking clauses", () => {
        expect(validateAnalyticsSelect('WITH x AS (SELECT 1) SELECT * FROM "DataRecord"').ok).toBe(false);
        expect(validateAnalyticsSelect('SELECT * FROM "DataRecord" FOR UPDATE').ok).toBe(false);
    });
});

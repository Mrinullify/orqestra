import { readFileSync } from "node:fs";
import Papa from "papaparse";
import { normalizeRows } from "@/app/services/data/normalize";
import { inferDatasetColumnTypes } from "@/app/services/data/schema-contract";
import { calculateGroupedComparison } from "@/app/ai/analytics/grouped-calculations";

const one = (values: string[]) => normalizeRows(values.map((v) => ({ c: v })), ["c"]).rows.map((r) => r.c);

describe("normalizeRows", () => {
    it("reads western and Indian number formats", () => {
        expect(one(["12,50,000", "1,250,000", "₹ 8,000", "N/A"])).toEqual(["1250000", "1250000", "8000", null]);
    });
    it("reads slashed dates day-first, unless the column proves otherwise", () => {
        expect(one(["03/04/2026"])).toEqual(["2026-04-03"]);
        expect(one(["03/04/2026", "03/25/2026"])).toEqual(["2026-03-04", "2026-03-25"]);
    });
    it("turns blank and null text into real nulls", () => {
        expect(one(["31/03/2026", "", "null", "-"])).toEqual(["2026-03-31", null, null, null]);
    });
    it("leaves IDs and mixed columns alone", () => {
        expect(one(["00123"])).toEqual(["00123"]);
        expect(one(["12,000", "twelve"])).toEqual(["12,000", "twelve"]);
    });
    it("gives the known answers for the synthetic dataset", () => {
        const [header, ...body] = Papa.parse<string[]>(readFileSync("scripts/synthetic-hr.csv", "utf8").trim()).data;
        const raw = body.map((r) => Object.fromEntries(header.map((h, i) => [h, r[i]])));
        const expected = JSON.parse(readFileSync("scripts/synthetic-hr.expected.json", "utf8"));
        const { rows, quality } = normalizeRows(raw, header);
        expect(inferDatasetColumnTypes(rows, header, header)).toMatchObject({ hire_date: "date", exit_date: "date", annual_salary: "number" });
        expect(rows.filter((r) => r.exit_date !== null)).toHaveLength(expected.exits);
        expect(quality.annual_salary.nullCount).toBe(expected.missingSalary);
        expect(rows.reduce((sum, r) => sum + Number(r.annual_salary ?? 0), 0)).toBe(expected.salaryTotal);
    });
});

describe("grouped counts", () => {
    it("treats a department with no exits as zero", () => {
        const { rows } = calculateGroupedComparison([{ d: "HR", n: 2 }], [], ["d"], "n", "n", "subtract", { right: true });
        expect(rows[0]).toMatchObject({ left: 2, right: 0, value: 2 });
    });
});

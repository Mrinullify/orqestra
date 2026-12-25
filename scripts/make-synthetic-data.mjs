// Deterministic messy HR data + the answers a correct engine must give.
// Run: node scripts/make-synthetic-data.mjs
import { writeFileSync } from "node:fs";

let seed = 42;
const rand = (n) => (seed = (seed * 48271) % 2147483647) % n;
const departments = ["Sales", "Engineering", "HR", "Finance"];
const locations = ["Delhi", "Bengaluru", "Pune"];
const dmy = (d) => d.toISOString().slice(0, 10).split("-").reverse().join("/");
const lakh = (n) => n.toLocaleString("en-IN");

const rows = [];
const truth = { headcount: 200, exits: 0, missingSalary: 0, salaryTotal: 0, byDepartment: {} };
for (let i = 1; i <= 200; i++) {
    const department = departments[rand(4)];
    const hired = new Date(Date.UTC(2023, rand(36), 1 + rand(28)));
    const left = rand(5) === 0 ? new Date(hired.getTime() + (30 + rand(300)) * 86400000) : null;
    const salary = rand(12) === 0 ? null : 300000 + rand(200) * 10000;
    truth.byDepartment[department] = (truth.byDepartment[department] ?? 0) + 1;
    if (left) truth.exits++;
    if (salary === null) truth.missingSalary++;
    else truth.salaryTotal += salary;
    rows.push([
        `E${String(i).padStart(4, "0")}`, department, locations[rand(3)], dmy(hired),
        left ? dmy(left) : ["", "null", "N/A"][rand(3)],
        salary === null ? "" : rand(2) ? lakh(salary) : String(salary),
    ]);
}
truth.averageSalary = truth.salaryTotal / (200 - truth.missingSalary);

const header = ["employee_id", "department", "location", "hire_date", "exit_date", "annual_salary"];
const csv = [header, ...rows].map((r) => r.map((v) => (v.includes(",") ? `"${v}"` : v)).join(",")).join("\n");
writeFileSync("scripts/synthetic-hr.csv", csv + "\n");
writeFileSync("scripts/synthetic-hr.expected.json", JSON.stringify(truth, null, 2) + "\n");

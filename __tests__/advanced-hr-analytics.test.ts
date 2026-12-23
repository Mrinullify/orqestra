import { executeAdvanced } from "@/app/ai/tools/advanced-hr-analytics";
import { queryCompanyData } from "@/app/services/data/query-data.service";

jest.mock("@/app/services/data/query-data.service", () => ({ queryCompanyData: jest.fn() }));
const queryMock = jest.mocked(queryCompanyData);
const context = { userId: "u", organizationId: "o", role: "HR", requestId: "r", source: "AI" } as never;

describe("advanced HR analytics execution", () => {
    beforeEach(() => queryMock.mockReset());
    it("executes a fixed-window cohort retention query using tenant-scoped row retrieval", async () => {
        queryMock.mockResolvedValue({
            rows: [
                { data: { employee_id: "a", hire_date: "2025-01-01", exit_date: null } },
                { data: { employee_id: "b", hire_date: "2025-01-01", exit_date: "2025-02-01" } },
            ],
            totalCount: 2, hasMore: false, nextOffset: null,
        } as never);
        const result = await executeAdvanced(context, {
            operation: "cohort_retention", dataSourceId: "ds", employeeIdColumn: "employee_id",
            hireDateColumn: "hire_date", exitDateColumn: "exit_date",
            cohortStart: "2025-01-01", cohortEnd: "2025-01-31", asOfDate: "2025-05-01", followUpDays: 90,
        });
        expect(result).toMatchObject({ cohortSize: 2, eligibleCohortSize: 2, retained: 1, retentionRate: 50 });
        expect(queryMock).toHaveBeenCalledWith(context, { dataSourceId: "ds", reportingPeriod: undefined, limit: 100, offset: 0 });
    });
    it("treats the literal text null as a missing exit date", async () => {
        queryMock.mockResolvedValue({
            rows: [
                { data: { employee_id: "a", hire_date: "2025-01-01", exit_date: "null" } },
                { data: { employee_id: "b", hire_date: "2025-01-01", exit_date: "  NULL  " } },
            ],
            totalCount: 2, hasMore: false, nextOffset: null,
        } as never);
        const result = await executeAdvanced(context, {
            operation: "cohort_retention", dataSourceId: "ds", employeeIdColumn: "employee_id",
            hireDateColumn: "hire_date", exitDateColumn: "exit_date",
            cohortStart: "2025-01-01", cohortEnd: "2025-01-31", asOfDate: "2025-05-01", followUpDays: 90,
        });
        expect(result).toMatchObject({ cohortSize: 2, eligibleCohortSize: 2, retained: 2, retentionRate: 100 });
    });

    it("rejects ambiguous cross-dataset keys before returning a join result", async () => {
        queryMock.mockResolvedValueOnce({ rows: [{ data: { employee_id: "a" } }], totalCount: 1, hasMore: false } as never)
            .mockResolvedValueOnce({ rows: [{ data: { employee_id: "a" } }, { data: { employee_id: "a" } }], totalCount: 2, hasMore: false } as never);
        await expect(executeAdvanced(context, {
            operation: "cross_dataset_join", dataSourceId: "left", rightDataSourceId: "right", joinKey: "employee_id",
        })).rejects.toThrow("not unique");
    });

    it("computes a relationship after a validated cross-dataset join", async () => {
        queryMock.mockResolvedValueOnce({
            rows: [{ data: { employee_id: "a", salary: 10 } }, { data: { employee_id: "b", salary: 20 } }, { data: { employee_id: "c", salary: 30 } }],
            totalCount: 3, hasMore: false,
        } as never).mockResolvedValueOnce({
            rows: [{ data: { employee_id: "a", rating: 1 } }, { data: { employee_id: "b", rating: 2 } }, { data: { employee_id: "c", rating: 3 } }],
            totalCount: 3, hasMore: false,
        } as never);
        const result = await executeAdvanced(context, {
            operation: "cross_dataset_join", dataSourceId: "left", rightDataSourceId: "right",
            joinKey: "employee_id", leftValueColumn: "salary", rightValueColumn: "rating",
        });
        expect(result).toMatchObject({ matchedRowCount: 3, relationship: { coefficient: 1, sampleSize: 3 } });
    });

});

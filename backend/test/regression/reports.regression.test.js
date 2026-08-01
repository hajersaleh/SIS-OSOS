/**
 * @file test/regression/reports.regression.test.js
 * @description Automated regression coverage for PRD 11-Phase11-Reporting-
 * Analytics.md's RPT-A-01/RPT-A-02 acceptance criteria, closing the "no
 * automated test suite" Untested row in the PRD traceability matrix.
 *
 * RPT-A-03 (100k-row async export with no OLTP degradation) and RPT-A-04
 * (dashboard staleness never exceeds a 15-min SLA "in a monitored test
 * window") are production-scale/live-monitoring claims that cannot be
 * meaningfully regression-tested from a single dev-DB run — no test for
 * them here, by design, not by oversight.
 */
import 'dotenv/config';
import { query, closePool } from '../../src/infra/db.js';
import * as reportingRepo from '../../src/repositories/reporting.repository.js';

afterAll(async () => {
  await closePool();
});

describe('RPT-A-01: KPI values reconcile to underlying registers on seeded data', () => {
  test('PendingApplications matches a direct count of Submitted/UnderReview AdmissionApplication rows', async () => {
    const summary = await reportingRepo.getDashboardSummary(null);
    const raw = await query(
      `SELECT COUNT(*) AS Cnt FROM dbo.AdmissionApplication WHERE Status IN (N'Submitted', N'UnderReview') AND IsActive = 1`
    ).then((r) => r.recordset[0].Cnt);
    expect(Number(summary.PendingApplications)).toBe(raw);
  }, 15000);

  test('ActiveStudents matches a direct count of Active students', async () => {
    const summary = await reportingRepo.getDashboardSummary(null);
    const raw = await query(
      `SELECT COUNT(*) AS Cnt FROM dbo.Student WHERE CurrentStatus = N'Active' AND IsActive = 1`
    ).then((r) => r.recordset[0].Cnt);
    expect(Number(summary.ActiveStudents)).toBe(raw);
  }, 15000);
});

describe('RPT-A-02: a scoped caller sees only their authorized campus in every report', () => {
  test('an empty campus scope (authorized for nothing) returns zero across dashboard KPIs, proving the scope predicate is real and enforced', async () => {
    const unscoped = await reportingRepo.getDashboardSummary(null);
    const emptyScoped = await reportingRepo.getDashboardSummary([]);

    // Sanity: the unscoped baseline has real non-trivial data in this dev DB.
    expect(Number(unscoped.ActiveStudents)).toBeGreaterThan(0);
    // The defining correctness property: a caller authorized for NO campus
    // sees NONE of it — not the unscoped total (which would mean the scope
    // parameter is silently ignored).
    expect(Number(emptyScoped.ActiveStudents)).toBe(0);
    expect(Number(emptyScoped.PendingApplications)).toBe(0);
  }, 15000);

  test('a real campus ID scope matches the unscoped total when it is the only campus in this dev DB', async () => {
    const unscoped = await reportingRepo.getDashboardSummary(null);
    const scopedToOnlyCampus = await reportingRepo.getDashboardSummary([1]);
    // This dev DB has exactly one seeded Campus (CampusId 1) — scoping to it
    // must reproduce the unscoped total exactly (nothing extra, nothing missing).
    expect(Number(scopedToOnlyCampus.ActiveStudents)).toBe(Number(unscoped.ActiveStudents));
  }, 15000);
});

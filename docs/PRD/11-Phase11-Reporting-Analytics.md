# Phase 11 — Reporting & Analytics

## 1. Purpose

Single governed reporting layer over all modules: operational registers, official SSRS documents, management reports, and executive/KPI dashboards — permission-controlled, export-audited, and isolated from OLTP.

## 2. Architecture Recap (from Phase 2 §9)

Operational lists = server-paginated DataTables with Excel/PDF export; official documents = SSRS (RDL); dashboards = aggregate API over `agg_*` tables refreshed 15-min incremental + nightly full; heavy analytics on readable secondary. Every report registered in `ReportCatalog(Code, Name, Module, RequiredPermission, Parameters, Type: Register/SSRS/Dashboard)`; personal-data exports audited (`ReportExportLog`).

## 3. Report Catalog by Category

### 3.1 Operational Reports (day-to-day work queues & registers)

| Code | Report | Primary users |
|------|--------|---------------|
| OPR-ADM-01 | Applications register (status/program/funding/SLA age) | Admission |
| OPR-ADM-02 | Document verification workload | Admission |
| OPR-ADM-03 | Offer expiry & waitlist monitor | Admission |
| OPR-REG-01 | Registration progress live (per program, fill rates) | Registrar |
| OPR-REG-02 | Add/drop activity log | Registrar |
| OPR-REG-03 | Holds register | Registrar/Finance |
| OPR-TTB-01 | Unassigned sections / unmarked sessions | Departments |
| OPR-ATT-01 | Section attendance register (signed export) | Faculty |
| OPR-ATT-02 | Warning/denial register | Faculty/Registrar |
| OPR-FIN-01 | Daily collection (method/cashier/campus) | Finance |
| OPR-FIN-02 | Invoice register / open items | Finance |
| OPR-FIN-03 | Gateway & ERP exception queues | Finance |
| OPR-SRV-01 | Service request SLA queue | Student services |
| OPR-WFL-01 | Pending approvals aging (all modules, `vw_WorkflowPendingApprovals`) | All approvers |

### 3.2 Academic Reports

Grade distribution (section/course/department); pass-rate trends; GPA distribution per cohort; academic standing summary; probation/dismissal list; degree-audit completion cohort view; graduation list & honors; course demand vs capacity; teaching load (incl. overload for payroll); attendance-vs-performance correlation; transcript issue register.

### 3.3 Financial Reports

AR aging (student & sponsor, bucketed 30/60/90+); revenue by program/term/fee category; collection vs billed (realization %); discount & scholarship cost; sponsor statements & contract utilization; refund register; payment plan performance/default; dunning effectiveness; ERP posting reconciliation; period close pack (trial summaries by GL code).

### 3.4 Executive Dashboards

- **Enrollment funnel:** applications → offers → acceptances → enrolled, YoY overlay, per program/campus.
- **Institutional health cards:** total active students, retention rate, avg CGPA trend, attendance rate, revenue MTD vs target, AR outstanding, registration completion %.
- **Trends:** intake growth (5-year), attrition/cohort survival curves, program profitability (revenue vs teaching cost proxy).

### 3.5 KPI Dashboard (definitions — each with target, formula, owner, refresh)

| KPI | Formula | Target (default) | Owner |
|-----|---------|------------------|-------|
| Admission conversion | Enrolled / Applications | ≥ 35% | Admissions |
| Offer acceptance rate | Accepted / Issued offers | ≥ 60% | Admissions |
| Admission SLA compliance | Apps decided ≤ 5 days / total | ≥ 90% | Admissions |
| Registration completion | Registered active students / eligible | ≥ 95% by add/drop close | Registrar |
| Retention (Y1→Y2) | Cohort re-enrolled / cohort size | ≥ 85% | Provost |
| Graduation on-time | Graduates within normal duration / cohort | ≥ 70% | Provost |
| Average class fill rate | Enrolled / capacity | 75–90% band | Departments |
| Faculty load compliance | Lecturers within load rules / total | 100% | Deans |
| Attendance rate | Present hours / conducted hours | ≥ 90% | Deans |
| Collection rate | Collected / billed (term) | ≥ 95% | CFO |
| Sponsor AR > 90d | Amount overdue > 90d | ≤ 5% of sponsor AR | CFO |
| System uptime / p95 response | Monitoring feeds | 99.9% / < 3 s | IT |

## 4. Reporting Matrix (report type × role access)

| Category | Super Admin | Administrator | Faculty | Student | Notes |
|----------|:---:|:---:|:---:|:---:|-------|
| Operational registers | ✔ all | ✔ scoped (campus/module) | Own sections/advisees only | — | Row-level scoping enforced in API |
| Official documents (SSRS) | ✔ | ✔ scoped | Own-section registers | Own transcript/invoices/receipts/timetable | Watermark unofficial copies |
| Academic reports | ✔ | ✔ scoped | Own courses + advisees | Own progress only | |
| Financial reports | ✔ | Finance roles | — | Own statement | Finance data never in faculty scope |
| Executive/KPI dashboards | ✔ | Management roles | Dept KPIs (HOD) | — | |
| Audit/compliance reports | ✔ | Audit role only | — | — | Export itself audited |

## 5. Functional Requirements

- RPT-F-01 Standard parameter set on all reports: AcademicYear, Semester, Campus, Faculty/Program (as applicable) — validated against user scope.
- RPT-F-02 Exports: Excel (data-faithful), PDF (formatted); large exports run async with notification + download center.
- RPT-F-03 Scheduled report subscriptions (e.g., daily collection to Finance Manager email) via scheduler + notification engine.
- RPT-F-04 Dashboard drill-down: every KPI card links to its underlying register.
- RPT-F-05 All aggregate refresh jobs monitored; staleness indicator ("data as of hh:mm") on every dashboard.
- RPT-F-06 Report access changes are audited; personal-data exports logged with row counts.

## 6. Acceptance Criteria

RPT-A-01 KPI values reconcile to underlying registers on seeded data; RPT-A-02 a scoped administrator sees only their campus in every report; RPT-A-03 100k-row export completes async without OLTP degradation; RPT-A-04 dashboard staleness never exceeds refresh SLA (15 min) in monitored test window.

## 7. Future Enhancements

Self-service BI semantic layer (Power BI dataset), predictive analytics (enrollment forecast, at-risk ML), accreditation return generators (per-country ministry formats), data warehouse star schema.

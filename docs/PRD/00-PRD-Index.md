# Enterprise Student Information System (SIS) — Product Requirements Document

**Version:** 1.0 Draft for Review
**Date:** 2026-07-06
**Status:** Complete draft — all 12 phases produced; pending stakeholder review and amendment cycle
**Owner:** Product / Architecture Office

---

## Document Set

| # | Phase | File | Contents |
|---|-------|------|----------|
| 1 | Vision & Scope | [01-Phase1-Vision-Scope.md](01-Phase1-Vision-Scope.md) | Executive summary, objectives, personas, scope, risks, high-level architecture |
| 2 | Core System Architecture | [02-Phase2-Architecture.md](02-Phase2-Architecture.md) | Layered architecture, database, security, multi-campus, workflow & notification engines, integration |
| 3 | Master Data & Foundation | [03-Phase3-Master-Data.md](03-Phase3-Master-Data.md) | 20 foundation modules: academic structure, lookups, users/roles/permissions, workflow setup |
| 4 | Admission Management | [04-Phase4-Admissions.md](04-Phase4-Admissions.md) | Online application, sponsorship variants, offer letters, admission workflow |
| 5 | Student Management | [05-Phase5-Student-Management.md](05-Phase5-Student-Management.md) | Enrollment, registration, add/drop, profile, status, progress, transcript |
| 6 | Finance & Sponsorship | [06-Phase6-Finance-Sponsorship.md](06-Phase6-Finance-Sponsorship.md) | Fees, billing, payments, discounts, sponsorship, scholarships, ERP posting |
| 7 | Course Registration & Timetable | [07-Phase7-Registration-Timetable.md](07-Phase7-Registration-Timetable.md) | Offering planning, teaching load, timetable generation, conflict detection |
| 8 | Attendance | [08-Phase8-Attendance.md](08-Phase8-Attendance.md) | QR / automated / ad-hoc / exam attendance, warnings, analytics |
| 9 | Advisory & Appointments | [09-Phase9-Advisory-Appointments.md](09-Phase9-Advisory-Appointments.md) | Committees, advisor assignment, recommendations, appointment slots |
| 10 | Assessment & Academic Records | [10-Phase10-Assessment-Academic-Records.md](10-Phase10-Assessment-Academic-Records.md) | Assessment setup, grade entry, GPA/CGPA, academic standing, transcripts |
| 11 | Reporting & Analytics | [11-Phase11-Reporting-Analytics.md](11-Phase11-Reporting-Analytics.md) | Report catalog, dashboards, KPI definitions, reporting matrix |
| 12 | Technical Design Package | [12-Phase12-Technical-Design.md](12-Phase12-Technical-Design.md) | ERD, key tables & procedures, API standards, deployment, DR, performance |

## Reading Conventions

- **Diagrams** are expressed in Mermaid (rendered by GitHub/VS Code) with ASCII fallbacks where clearer.
- **Database tables** use PascalCase singular names. Every table implicitly carries the audit columns `CreatedBy, CreatedDate, ModifiedBy, ModifiedDate, IsActive` — these are not repeated in each table definition. Financial tables additionally carry `PostingStatus, ERPIntegrationStatus, ERPReferenceNumber`.
- **Workflow states** follow the universal lifecycle: `Draft → Submitted → Under Review → Approved / Rejected / Cancelled`. Module sections describe only deviations and additional states.
- **RBAC actors**: SUPER ADMIN, ADMINISTRATOR, FACULTY, STUDENT (plus system actors: WORKFLOW ENGINE, SCHEDULER, INTEGRATION SERVICE).
- **Requirement IDs**: `<MODULE>-F-###` functional, `<MODULE>-B-###` business rule, `<MODULE>-N-###` non-functional, `<MODULE>-A-###` acceptance criterion.

## Standing Assumptions (apply to every module)

1. Source swim lanes / mind maps referenced in the brief were not supplied in the repository; flows are designed from international higher-education practice (AACRAO, EUNIS, and common practice at Banner/PeopleSoft/Campus Solutions institutions) and must be validated against institutional process maps during review.
2. Target stack: **React 18 + Bootstrap 5 + Tailwind CSS + SweetAlert2** frontend; **Node.js (Express) REST API** backend; **Microsoft SQL Server** (dev instance `AHMED-SPECTRE`, Windows Authentication); **SSRS** for pixel-perfect reports.
3. All dropdown data is master-table driven — no hardcoded enumerations in UI or API.
4. Soft delete only (`IsActive = 0`); no physical deletes outside GDPR erasure procedures.
5. All numbering (student, application, invoice, receipt, offer letter) is driven by the `NumberingScheme` configuration table.
6. Every state-changing operation writes to the audit subsystem.

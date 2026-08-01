# Phase 1 — Project Vision and Scope

## 1. Executive Summary

The Enterprise Student Information System (SIS) is a web-based platform that manages the complete student lifecycle — from online application and admission, through registration, attendance, assessment, finance, and advising, to graduation and transcript issuance — for universities, colleges, and training institutes operating one or more campuses.

The system replaces fragmented spreadsheets, paper approvals, and disconnected point solutions with a single source of truth built on a configurable workflow engine, a template-driven notification engine, and a data-driven academic structure. It is designed for **100,000+ students**, with registration-period concurrency as the primary sizing scenario, and is cloud-ready while initially deployable on-premises (SQL Server on `AHMED-SPECTRE` for development).

Key differentiators:

- **Everything configurable, nothing hardcoded**: numbering formats, workflows, approval hierarchies, fee structures, grading scales, attendance thresholds, and notification templates are all data-driven.
- **Sponsorship-aware finance**: self-funded, fully sponsored, and partially sponsored students are first-class citizens with split billing and sponsor invoicing.
- **Auditable by construction**: every create/update/delete/approval/financial action is logged.

## 2. Business Objectives

| ID | Objective | Measure |
|----|-----------|---------|
| BO-1 | Digitize 100% of the admission-to-graduation lifecycle | Zero paper-based approvals within 2 semesters of go-live |
| BO-2 | Survive peak registration load | 10,000 concurrent users; p95 page response < 3s during add/drop week |
| BO-3 | Reduce admission processing time | Application-to-offer turnaround ≤ 5 working days (from typical 15+) |
| BO-4 | Improve fee collection | ≥ 95% invoice settlement within due dates; automated dunning |
| BO-5 | Enable sponsor/organization billing | Sponsor invoices generated automatically at registration confirmation |
| BO-6 | Provide real-time institutional intelligence | Executive dashboards refreshed ≤ 15 minutes latency |
| BO-7 | Achieve compliance readiness | GDPR-ready data handling; full audit trail; accreditation reporting (retention, progression, completion rates) |

## 3. Problem Statement

Institutions currently operate with:

1. **Fragmented systems** — admissions in one tool, finance in another, grades in spreadsheets — causing re-keying errors and reconciliation overhead.
2. **Manual approvals** — paper or email-based approval chains with no SLA visibility, causing multi-week admission and registration delays.
3. **No sponsorship handling** — sponsored students (government scholarships, employer-funded) require manual invoice splitting, which is error-prone and delays revenue recognition.
4. **Registration meltdown** — legacy systems fail under first-day registration load, forcing staggered manual registration.
5. **No self-service** — students queue physically for transcripts, timetables, and payment receipts.
6. **Poor auditability** — grade changes and fee waivers cannot be traced to an actor, exposing the institution to compliance and fraud risk.

## 4. Stakeholders

| Stakeholder | Interest | Influence |
|-------------|----------|-----------|
| University Executive (President/Provost) | KPIs, enrollment growth, compliance | Sponsor |
| Registrar's Office | Records integrity, registration, transcripts | Primary business owner |
| Admissions Office | Applicant pipeline, conversion | Primary business owner |
| Finance Department | Billing accuracy, collections, ERP reconciliation | Primary business owner |
| Deans / Department Heads | Course offerings, teaching load, approvals | Approvers |
| Faculty Members | Grade entry, attendance, advising | Daily users |
| Students & Applicants | Self-service, transparency | Largest user population |
| Sponsors / Organizations | Invoices, sponsored-student performance | External party |
| IT Department | Operability, security, integration | Delivery partner |
| Government / Accreditation Bodies | Statistical returns, compliance | Regulator |

## 5. User Personas

1. **Sara — Applicant (17–24)**. Applies from her phone. Needs: simple multi-step application, document upload, status tracking, offer acceptance, online payment. Frustration tolerance: minutes, not days.
2. **Omar — Continuing Student (20)**. Registers for 6 courses in the first 10 minutes of registration opening. Needs: real-time seat availability, conflict warnings, instant confirmation, invoice visibility.
3. **Dr. Layla — Faculty Advisor**. Teaches 3 sections, advises 40 students. Needs: one-screen grade entry, QR attendance from her phone, advisee GPA alerts, appointment calendar.
4. **Hassan — Admissions Officer**. Processes 200 applications/week. Needs: work queue sorted by SLA, document verification checklist, one-click offer generation, bulk actions.
5. **Mona — Finance Officer**. Reconciles daily receipts to ERP. Needs: invoice/receipt registers, sponsor billing runs, posting-status dashboard, exception queue.
6. **Khalid — Registrar**. Owns academic calendar and records. Needs: registration control (open/close windows), grade-change approval queue, transcript issuance with verification.
7. **Aisha — Super Admin (IT)**. Configures workflows, roles, numbering, integrations. Needs: zero-code configuration screens, audit search, environment health dashboard.
8. **Sponsor Liaison (external)** — receives sponsor invoices and sponsored-student attendance/GPA reports (via portal in a later release; via email/report in R1).

## 6. Success Metrics

| Metric | Target | Measured by |
|--------|--------|-------------|
| Peak concurrent sessions handled | 10,000 without degradation | Load test + production APM |
| p95 API response (read) / (write) | < 800 ms / < 2 s | APM |
| Registration transaction throughput | ≥ 100 enrollments/sec sustained | Load test |
| Application-to-offer cycle time | ≤ 5 working days | Workflow SLA report |
| Self-service adoption | ≥ 90% of payments online by semester 2 | Finance reports |
| Uptime | 99.9% monthly | Monitoring |
| Audit coverage | 100% of C/U/D + approvals + financial txns | Audit log completeness test |
| Defect escape rate | < 2 critical defects/quarter post-stabilization | QA tracker |

## 7. Scope Definition (In Scope — Release 1)

1. System Administration (users, roles, permissions, policies, numbering, audit)
2. Master Data & Academic Structure (campus → faculty → department → program → major → study plan → batch)
3. Admission Management (online application, self/fully/partially sponsored, offers, workflow)
4. Student Management (enrollment, registration, add/drop, profile, status, progress, transcript)
5. Finance & Billing (fee setup, invoicing, online payment, receipts, refunds)
6. Sponsorship & Scholarship Management (sponsor contracts, coverage rules, sponsor invoices, scholarships, discounts)
7. Course Registration & Timetable (offerings, sections, lecturer assignment, teaching load, timetable, conflicts)
8. Attendance (QR, automated, ad-hoc, exam attendance, warnings)
9. Examination & Grading (assessment setup, grade entry, GPA/CGPA, academic standing)
10. Academic Records & Graduation (transcript, degree audit, graduation tracking)
11. Advisory & Appointments (committees, advisor assignment, recommendations, slot booking)
12. Workflow Engine (configurable, data-driven approvals)
13. Notification Center (email, SMS, in-system; template-driven)
14. Reporting & Analytics (operational reports, SSRS, KPI dashboards)
15. Credit Transfer Management (evaluation, articulation, approval)
16. Integrations: payment gateway, SMS gateway, SMTP email, ERP posting (file/API), SSO-ready authentication

## 8. Out of Scope (Release 1)

- Learning Management System features (content delivery, online quizzes) — integrate with external LMS instead
- HR/payroll (integration point only)
- Dormitory/housing, library, transport management
- Alumni CRM and fundraising (basic alumni status flag only)
- Native mobile apps (responsive web instead; QR attendance works via mobile browser)
- Sponsor self-service portal (reports emailed in R1)
- AI-based enrollment prediction (dashboard KPIs only)
- Multi-language UI beyond English + one RTL language placeholder (architecture is i18n-ready)

## 9. Assumptions

1. Institution provides SMTP relay, SMS gateway account, and payment gateway merchant account with API credentials.
2. Academic policies (grading scale, probation rules, attendance thresholds) are provided by the Registrar before UAT and configured — not coded.
3. Source swim lanes/mind maps referenced in the brief will be supplied during review; interim flows follow international practice (see Standing Assumptions in the index).
4. SQL Server Standard/Enterprise edition is licensed for production (partitioning and online index rebuild used where Enterprise is available; graceful fallback otherwise).
5. Development uses SQL Server on `AHMED-SPECTRE` with Windows Authentication; production will use a dedicated service account / managed identity.
6. Single legal-entity finance in R1 (multi-entity consolidation via ERP).
7. English is the system language of record; bilingual name fields (e.g., Arabic) are captured on person and lookup tables.

## 10. Risks

| # | Risk | Likelihood | Impact | Mitigation |
|---|------|-----------|--------|------------|
| R1 | Registration peak overwhelms DB | Medium | Critical | Queue-based enrollment commits, seat-count caching, load testing at 2× target, read replicas |
| R2 | Workflow over-configuration causes deadlocked approvals | Medium | High | Workflow validation (no orphan steps), escalation/timeout rules, super-admin override with audit |
| R3 | Payment gateway reconciliation gaps | Medium | High | Idempotent payment callbacks, daily settlement reconciliation job, exception queue |
| R4 | Scope creep from "configurable everything" | High | Medium | Configuration matrix frozen at design sign-off; change control board |
| R5 | Data migration quality from legacy sources | High | High | Migration dry-runs, validation rules, reconciliation reports, cutover rehearsal |
| R6 | Sponsor billing rule complexity (partial %, caps, exclusions) | Medium | High | Rule engine for coverage (percentage/amount/category caps) with test matrix per sponsor contract |
| R7 | GDPR/data-privacy non-compliance | Low | Critical | Data classification, consent capture, erasure procedure, DPO review |
| R8 | Single-instance SQL Server availability | Medium | High | Always On availability groups in production; documented backup/restore RTO/RPO |

## 11. High-Level Architecture Overview

```mermaid
flowchart LR
    subgraph Clients
        W[React SPA<br/>Bootstrap 5 + Tailwind + SweetAlert2]
        M[Mobile Browser<br/>QR Attendance]
    end
    subgraph Edge
        LB[Load Balancer / Reverse Proxy<br/>TLS termination, WAF]
    end
    subgraph AppTier[Node.js Application Tier - stateless, horizontally scaled]
        API[REST API<br/>Express + Controllers]
        SVC[Service Layer<br/>Business Rules]
        REPO[Repository Layer<br/>Parameterized SQL]
        WF[Workflow Engine]
        NOTIF[Notification Engine]
        JOBS[Job Scheduler<br/>billing runs, dunning, GPA batch]
    end
    subgraph Data
        SQL[(SQL Server<br/>OLTP)]
        RPT[(Reporting Replica / SSRS)]
        CACHE[(Redis Cache<br/>sessions, seats, lookups)]
        Q[(Queue<br/>enrollment commits, notifications)]
    end
    subgraph External
        PG[Payment Gateway]
        SMS[SMS Gateway]
        SMTP[Email Service]
        ERP[ERP System]
        SSO[SSO / Identity Provider]
        LMS[LMS]
    end
    W --> LB --> API
    M --> LB
    API --> SVC --> REPO --> SQL
    SVC --> WF
    SVC --> NOTIF --> SMS & SMTP
    SVC --> CACHE
    SVC --> Q
    JOBS --> SVC
    REPO --> RPT
    SVC <--> PG
    SVC --> ERP
    API <--> SSO
    SVC --> LMS
```

**Principles:** stateless app tier behind a load balancer; all writes through the service layer (validation, workflow, audit); cache for hot reads (lookups, seat counts, sessions); queue for burst absorption (registration commits, notification fan-out); reporting isolated from OLTP. Detailed architecture in Phase 2.

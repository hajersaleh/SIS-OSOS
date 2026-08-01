# Phase 12 — Technical Design Package

## 1. ERD (high-level, core entities)

```mermaid
erDiagram
    Campus ||--o{ Faculty : hosts
    Faculty ||--o{ Department : contains
    Department ||--o{ Program : offers
    Program ||--o{ Major : specializes
    Program ||--o{ StudyPlan : "versioned curriculum"
    StudyPlan ||--o{ StudyPlanCategory : groups
    StudyPlanCategory ||--o{ StudyPlanCourse : maps
    Course ||--o{ StudyPlanCourse : "appears in"
    Course ||--o{ CoursePrerequisite : requires
    Program ||--o{ Batch : intakes
    Batch }o--|| StudyPlan : binds
    Batch }o--|| FeeStructure : prices

    Applicant ||--o{ AdmissionApplication : submits
    AdmissionApplication ||--o{ ApplicationProgramChoice : ranks
    AdmissionApplication ||--o| ApplicationSponsorship : "funding link"
    ApplicationSponsorship }o--|| SponsorContract : against
    Sponsor ||--o{ SponsorContract : signs
    AdmissionApplication ||--o| OfferLetter : receives
    AdmissionApplication ||--o| Student : "converts to"

    Student }o--|| Batch : "belongs to"
    Student ||--o{ StudentCourseEnrollment : enrolls
    Student ||--o{ StudentStatusHistory : transitions
    Student ||--o{ StudentHold : "may carry"
    Student ||--o{ StudentAdvisorAssignment : advised
    Student ||--o{ StudentSponsorship : funded
    Student ||--o{ StudentDiscount : discounted
    Student ||--o{ Invoice : billed

    Semester ||--o{ CourseOffering : schedules
    CourseOffering ||--o{ CourseSection : sections
    CourseSection ||--o{ TimetableSlot : meets
    CourseSection ||--o{ StudentCourseEnrollment : seats
    CourseSection ||--o{ AttendanceSession : conducts
    AttendanceSession ||--o{ AttendanceRecord : records
    CourseSection ||--o| AssessmentPlan : assessed
    AssessmentPlan ||--o{ AssessmentComponent : weighted
    AssessmentComponent ||--o{ StudentAssessmentMark : marks

    Invoice ||--o{ InvoiceLine : lines
    Receipt ||--o{ ReceiptAllocation : settles
    ReceiptAllocation }o--|| Invoice : against
    Sponsor ||--o{ SponsorInvoice : billed
    StudentSponsorship ||--o{ SponsorBillingItem : accrues

    AppUser ||--o{ UserRole : holds
    Role ||--o{ RolePermission : grants
    WorkflowDefinition ||--o{ WorkflowStep : steps
    WorkflowDefinition ||--o{ WorkflowInstance : runs
    WorkflowInstance ||--o{ WorkflowAction : acts
```

Full column-level definitions live in the per-phase Database Design sections; physical schema delivered as ordered migration scripts `Database/Schema/00…22` (per module), tracked in `SchemaVersion` (memory.md decision — script set to be regenerated in the build phase).

## 2. Database Table Inventory (by script/module)

| Script | Module | Representative tables |
|--------|--------|----------------------|
| 00 | Core/config | `SchemaVersion, NumberingScheme, SystemPolicy, Country, City` + shared lookups |
| 01 | Security | `AppUser, Role, Permission, RolePermission, UserRole, UserCampusScope, RefreshToken, LoginAudit, MenuItem, SecurityPolicy` |
| 02 | Org structure | `Campus, Building, Room, Faculty, FacultyCampus, Department, OrgPosition` |
| 03 | Academic structure | `Program, Major, Course, CoursePrerequisite, StudyPlan*, Batch, AcademicYear, Semester, SemesterCalendarEvent` |
| 04 | Admission | `Applicant, AdmissionApplication, Application* children, OfferLetter` |
| 05 | Student | `Student, StudentStatusHistory, StudentHold, StudentTermRecord, StudentCourseEnrollment, RegistrationRequest*, ServiceRequest, TranscriptIssueLog, GraduationCandidate` |
| 06–07 | Offering/Timetable | `CourseOffering, CourseSection, SectionCrossList, TimetableVersion, TimetableSlot, MeetingPatternTemplate, Lecturer*, TeachingLoadRecord, PreRegistrationIntent` |
| 08 | Attendance | `AttendanceSession, AttendanceRecord (partitioned), AttendanceExcuse, AttendanceWarning, StudentCourseAttendanceSummary` |
| 09–10 | Assessment | `AssessmentPlan, AssessmentComponent, StudentAssessmentMark, SectionGradeSheet, GradeChangeRequest, GradingScale*, Exam*, StudentStandingHistory` |
| 11–14 | Finance | `FeeCategory, FeeStructure*, Invoice*, CreditNote/DebitNote, PaymentTransaction, Receipt*, Refund, PaymentPlan*, DunningAction, FinancialPeriod, ERPPostingBatch*` |
| 15–16 | Sponsorship/Scholarship | `Sponsor, SponsorContract, StudentSponsorship*, SponsorBillingItem, SponsorInvoice*, SponsorPayment, Organization*, Discount, StudentDiscount, Scholarship, StudentScholarship` |
| 17–18 | Advisory/Appointments | `AdvisoryCommittee*, StudentAdvisorAssignment, AdvisingSession, AdvisorRecommendation, AppointmentSchedule, AppointmentSlot, Appointment` |
| 19 | Workflow | `WorkflowDefinition, WorkflowStep, WorkflowStepApprover, WorkflowInstance, WorkflowAction, WorkflowDelegation` |
| 20 | Notification | `NotificationTemplate, NotificationRule, NotificationLog, UserNotification, UserNotificationPreference` |
| 21 | Audit | `AuditLog (partitioned ps_ByDate), ReportExportLog, IntegrationLog` |
| 22 | Reporting | `ReportCatalog, agg_* aggregate tables, views vw_*` |

## 3. Stored Procedures (critical-path set; naming `usp_<Module>_<Action>`)

| Procedure | Purpose / notes |
|-----------|-----------------|
| `usp_Numbering_GetNext` | Atomic number allocation: `NEXT VALUE FOR` sequence per scheme + format compose; used by all documents |
| `usp_Registration_EnrollStudent` | Transactional enrollment: hold check, prereq check, clash check, seat check-and-decrement (rowversion), enrollment insert, billing event emit — single TX, returns structured failure codes |
| `usp_Registration_DropCourse` | Window-aware drop/withdraw + seat release + billing delta event |
| `usp_Billing_GenerateForRegistration` | Fee resolution + discount engine + sponsorship split → invoice + sponsor items |
| `usp_Payment_ApplyReceipt` | Idempotent receipt creation + allocation (oldest-first) under lock |
| `usp_Sponsor_RunInvoiceBatch` | Aggregate billing items → sponsor invoices per contract frequency |
| `usp_Attendance_RecalcSummary` | Set-based recompute of `StudentCourseAttendanceSummary` for a section/student |
| `usp_Attendance_PostBatch` | Bulk roster posting (memory.md open task) |
| `usp_Scholarship_ApplyCredits` | Term scholarship credit application (memory.md open task) |
| `usp_GPA_RecalcStudent` / `usp_GPA_TermBatch` | GPA/CGPA engine honoring repeat policy; batch = set-based per term |
| `usp_Standing_EvaluateTerm` | Standing evaluation with rule snapshot |
| `usp_Workflow_Advance` | Step transition + approver resolution + SLA stamps (single TX with action log) |
| `usp_ERP_BuildPostingBatch` | Select unposted docs by cutoff → batch + lines |
| `usp_Audit_Write` | Central audit writer (called via app; direct-grant execute only) |
| `usp_Integrity_NightlyChecks` | Balance equations, orphan advisors, seat-count reconciliation → exception report |

Data access rule: hot-path writes via stored procedures; reads via parameterized queries/views. No dynamic SQL without `sp_executesql` + parameters.

## 4. API Standards & Surface

- REST, base `/api/v1`; JSON; JWT bearer + permission guard per route; `Idempotency-Key` honored on all financial/enrollment POSTs; standard envelope `{ data, error{code,message,details[]}, meta{page,size,total} }`; problem-details error codes catalogued per module (`ADM-E-001…`).
- Pagination/filter/sort conventions: `?page=&size=&sort=field:asc&filter[field]=`; max size 200.
- Versioning: URI major version; additive changes only within v1.
- Rate limits: per-user and per-IP tiers; registration endpoints get burst allowances + queue depth signaling (`202 Accepted + status URL` under extreme load).
- OpenAPI 3 spec generated from route schemas (Zod → OpenAPI); contract tests in CI.
- Module route groups: `/auth, /admin (users/roles/policies/numbering/workflows), /masters, /admissions, /students, /registration, /timetable, /attendance, /assessments, /grades, /finance, /sponsorship, /advisory, /appointments, /notifications, /reports, /audit`. Representative endpoint lists appear in each phase (e.g., Phase 5 §15).

## 5. Integration Points (contract summary)

| System | Direction | Mechanism | Key contract points |
|--------|-----------|-----------|--------------------|
| Payment gateway | Out (checkout) / In (callback) | REST + signed webhook | Idempotent by gateway txn id; signature verify; settlement file daily |
| SMS gateway | Out | REST adapter | Template render upstream; delivery status callback → NotificationLog |
| Email | Out | SMTP/API adapter | DKIM/SPF configured; bounce handling to log |
| ERP | Out (postings, sponsor AR) / In (payment confirmations optional) | Batch API or staging tables | Document-level `ERPReferenceNumber`; reversal-only corrections |
| SSO (IdP) | In | OIDC (code+PKCE), SAML optional | JIT user mapping by email/employee id; role mapping table |
| LMS | Out (roster/section sync) / In (grades optional, future) | REST/LTI | Section + enrollment delta sync nightly + on-change |
| HR | In (staff master sync) | REST/file | StaffMember upsert; drives lecturer records |
| Government/ministry | Out | File/API per country spec | Generated from reporting layer; format adapters |

All via Integration Hub adapters + `IntegrationLog` (Phase 2 §10).

## 6. Security Controls (technical checklist)

Argon2id hashing; JWT 15-min + rotating refresh (HttpOnly/Secure/SameSite=Strict); CSRF double-submit; CSP + HSTS + X-Content-Type-Options + frame-ancestors none; input validation at API boundary (Zod) + service revalidation; parameterized SQL only; RBAC middleware + row-level scoping helpers; TDE + column encryption for IDs/bank data; secrets in vault/env; dependency scanning (npm audit/Snyk) + SAST in CI; WAF at edge; admin actions step-up (re-auth) for: permission grants, workflow overrides, period close, impersonation; full audit per Phase 2 §4; annual pen-test gate before major releases.

## 7. Deployment Architecture

```mermaid
flowchart TB
    subgraph Prod["Production (cloud-ready; initially on-prem capable)"]
        LB[Load balancer + WAF + TLS]
        subgraph App["App tier (N ≥ 2, stateless, autoscale on CPU/queue depth)"]
            N1[Node instance 1] 
            N2[Node instance 2]
            NW[Worker instances<br/>queues + scheduled jobs]
        end
        REDIS[(Redis cluster<br/>cache + sessions + BullMQ)]
        subgraph SQL["SQL Server Always On AG"]
            P[(Primary)] --> S1[(Sync secondary<br/>auto-failover)]
            P --> S2[(Async readable secondary<br/>reporting/SSRS)]
        end
        SSRS[SSRS server] --> S2
        OBJ[(Document store)]
    end
    DEV[Dev: local Node + SQL Server AHMED-SPECTRE<br/>Windows Auth, DB SIS_V1] -.CI/CD pipeline: build → test → migrate → deploy.-> Prod
    STG[Staging: prod-mirror, masked data] -.-> Prod
```

- Environments: Dev (local, Windows Auth) → Test/CI → Staging (masked production clone) → Production. Config via environment variables; same artifact promoted.
- CI/CD: lint + unit + integration (testcontainer SQL) + migration dry-run + contract tests → blue/green or rolling deploy; DB migrations forward-only with rollback scripts for schema-safe steps.
- Observability: structured logs (correlation id end-to-end), metrics (p95 latency, queue depth, DB waits), health endpoints (`/health/live`, `/health/ready`), alerting on NFR thresholds.

## 8. Backup Strategy

| Item | Policy |
|------|--------|
| Full DB backup | Nightly, retained 30 days |
| Differential | Every 6 h |
| Transaction log | Every 15 min (⇒ RPO ≤ 15 min; AG sync replica ⇒ near-zero for HA failover) |
| Document store | Versioned replication + nightly snapshot |
| Config/secrets | Vault backup, IaC repo |
| Verification | Weekly automated restore test to isolated instance + checksum; quarterly full DR rehearsal |
| Retention/archival | Partition sliding-window archive for `AttendanceRecord`/`AuditLog` > 2 years to archive filegroup; financial + academic records per statutory retention (policy table) |

## 9. Disaster Recovery

- **Targets:** RTO ≤ 4 h (full region loss), RPO ≤ 15 min; HA failover (in-region AG) RTO ≤ 2 min automatic.
- DR site: async AG replica (or restored-from-backup warm standby at lower tier); DNS/LB switchover runbook; app tier redeployable from artifacts + IaC in < 1 h.
- Runbooks: failover, failback, partial outages (Redis loss → degraded mode: sessions re-auth, seat counts fall back to DB; queue loss → registration enters synchronous throttled mode).
- Semester-critical calendar freeze: no releases during registration/exam windows except emergency with CAB approval.

## 10. Performance Optimization

| Concern | Design response |
|---------|-----------------|
| Registration burst (10k concurrent) | Queue-buffered enrollment commits; Redis atomic seat pre-check; RCSI; rowversion optimistic concurrency; `usp_Registration_EnrollStudent` single-round-trip TX; horizontal app scale on queue depth |
| Hot lookups/dropdowns | Redis cache with change-driven invalidation; ETag on lookup APIs |
| Heavy lists | Server-side pagination everywhere; covering indexes per register query; no `SELECT *` |
| Dashboards | `agg_*` pre-aggregation; readable secondary; 15-min incremental refresh |
| Attendance/audit volume | Date partitioning + filtered/aligned indexes + sliding-window archival |
| GPA/standing batch | Set-based procedures per term (no row-by-row); off-peak scheduling |
| N+1 avoidance | Repository composes joined reads; API returns shaped aggregates |
| Frontend | Route-level code splitting, React Query caching, debounced search, virtualized tables |
| Verification | Load test suite (k6): registration scenario 2× peak, soak test 8 h, before each major release; performance budgets in CI |

## 11. Development Phasing (suggested build order)

1. **Sprint block A (foundation):** schema 00–03, auth/RBAC, policies, numbering, workflow + notification engines, master data screens.
2. **B (admission→enrollment):** Phase 4 + student creation + portal shell.
3. **C (supply + registration):** offerings, timetable, registration/add-drop + billing events.
4. **D (finance):** invoicing, payments, sponsorship/discounts, dunning, ERP posting.
5. **E (academic delivery):** attendance, assessment, grades, GPA/standing.
6. **F (services):** advisory, appointments, transcripts, graduation.
7. **G (intelligence & hardening):** reporting/dashboards, SSRS pack, load testing, security testing, DR rehearsal, UAT, cutover.

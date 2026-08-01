# Phase 2 — Core System Architecture

## 1. System Architecture Diagram

```mermaid
flowchart TB
    subgraph Presentation["Presentation Layer (React SPA)"]
        PAGES[Feature Pages<br/>Admissions, Registration, Finance...]
        COMP[Shared Components<br/>DataTable, FormBuilder, WorkflowBar, FileUpload]
        STATE[State: React Query + Context<br/>AJAX via Axios]
    end
    subgraph APIGW["API Layer (Node.js / Express)"]
        MW[Middleware Pipeline<br/>auth JWT, RBAC guard, validation, rate limit, CSRF, audit context]
        CTRL[Controllers - thin, per module]
    end
    subgraph Business["Service Layer"]
        BS[Module Services<br/>AdmissionService, RegistrationService, BillingService...]
        WFE[Workflow Engine Service]
        NE[Notification Engine Service]
        RULE[Policy/Rule Evaluator<br/>data-driven rules]
        NUM[Numbering Service]
    end
    subgraph DataAccess["Repository Layer"]
        REPOS[Repositories - parameterized SQL / mssql pool]
        UOW[Unit of Work - transaction scope]
    end
    subgraph Infra["Infrastructure"]
        DB[(SQL Server)]
        REDIS[(Redis)]
        QUEUE[(Job/Message Queue - BullMQ on Redis)]
        FILES[(Document Store - DB filestream or object storage)]
        SSRSR[SSRS Report Server]
    end
    PAGES --> STATE --> MW --> CTRL --> BS
    BS --> WFE & NE & RULE & NUM
    BS --> UOW --> REPOS --> DB
    BS --> REDIS
    BS --> QUEUE
    NE --> QUEUE
    BS --> FILES
    SSRSR --> DB
```

## 2. Application Layers

| Layer | Responsibility | Must NOT |
|-------|---------------|----------|
| **Presentation (React)** | Rendering, client-side validation (UX only), routing, calling REST APIs, SweetAlert2 confirmations | Contain business rules; trust its own validation |
| **API/Controller** | HTTP concerns: parse/validate request (Joi/Zod schemas), authn/authz guards, map service results to HTTP codes | Contain business logic or SQL |
| **Service** | Business rules, orchestration, transactions, workflow triggers, notification triggers, audit emission | Build SQL strings; touch HTTP objects |
| **Repository** | Data access with parameterized queries/stored procedures; mapping rows ↔ domain objects | Contain business decisions |
| **Infrastructure** | DB, cache, queue, file storage, external gateways behind adapter interfaces | Leak vendor specifics upward |

**Cross-cutting** (middleware/injected services): AuthN (JWT + refresh, MFA-ready), AuthZ (permission checks), Validation, Audit Context (correlation ID, actor, IP), Error Handling (problem+json envelope), Logging (structured), Caching, Rate Limiting.

**Dependency rule:** dependencies point downward only; services depend on repository *interfaces* (constructor injection) enabling unit testing with fakes.

### Project structure (backend)

```
src/
  api/                # routes + controllers + request schemas per module
  services/           # business services per module
  repositories/       # data access per module
  domain/             # entities, enums-from-lookups, errors
  engine/workflow/    # workflow engine
  engine/notification/# notification engine
  infra/              # db pool, redis, queue, mailer, sms, payment, erp adapters
  jobs/               # scheduled jobs (billing, dunning, GPA batch, attendance warnings)
  shared/             # auth, rbac, audit, validation, pagination, errors
```

## 3. Database Architecture

- **Engine:** SQL Server. Dev: `AHMED-SPECTRE`, Windows Authentication, DB `SIS_V1`. Prod: dedicated instance/AG listener, service account or managed identity.
- **Isolation:** `READ_COMMITTED_SNAPSHOT ON` — readers don't block writers during registration peaks; optimistic concurrency via `RowVersion` (rowversion column) on contended tables (CourseSection seats, Invoice).
- **Table classes per module:** Master, Transaction, Audit, Lookup. All carry the standard audit columns; financial tables add `PostingStatus, ERPIntegrationStatus, ERPReferenceNumber`.
- **Partitioning:** partition scheme `ps_ByDate` (quarterly) on `AttendanceRecord` and `AuditLog`; sliding-window archival.
- **Numbering:** `NumberingScheme` table + `SEQUENCE` objects per scheme; allocation via `NEXT VALUE FOR` inside the issuing transaction (gap-tolerant, contention-free).
- **Indexes:** clustered PK (int/bigint identity or sequence); nonclustered covering indexes for hot paths (seat availability, invoice by student, attendance by section+date); filtered indexes on `IsActive = 1` where selective.
- **Views:** `vw_StudentProfile`, `vw_CourseEnrollmentDetail`, `vw_StudentFinancialSummary`, `vw_SectionAttendanceSummary`, `vw_WorkflowPendingApprovals` (used by dashboards and pending-work queues).
- **Migrations:** ordered idempotent scripts `00…22` per module; applied versions tracked in `SchemaVersion`.
- **Reporting separation:** SSRS and dashboards read from a readable secondary (AG) or nightly-refreshed reporting schema; heavy analytics never touch OLTP.

## 4. Security Architecture

```mermaid
flowchart LR
    U[User] -->|HTTPS only| WAF --> API
    API --> AUTH[Auth Service<br/>bcrypt/argon2 hashing, lockout,<br/>JWT access 15m + rotating refresh,<br/>MFA hook TOTP-ready, SSO OIDC/SAML-ready]
    API --> RBAC[RBAC Guard<br/>Role -> Permission -> Resource+Action<br/>menu/page/API all enforced server-side]
    API --> AUD[Audit Pipeline<br/>who, what, when, before/after JSON, IP, correlationId]
```

| Domain | Requirement |
|--------|-------------|
| Authentication | Argon2id password hashing; configurable password policy (length, complexity, history, expiry) from `SecurityPolicy` table; account lockout after N failures; forced change on first login; MFA-ready (TOTP secret column + verification step behind a policy flag); SSO-ready via OIDC (authorization code + PKCE) |
| Session | Short-lived JWT (≤15 min) + rotating refresh token stored as `HttpOnly; Secure; SameSite=Strict` cookie; server-side refresh-token revocation list; idle and absolute timeouts from policy |
| Authorization | RBAC: `AppUser → UserRole → Role → RolePermission → Permission(Resource, Action)`; permission checks in middleware per endpoint AND row-level scoping (faculty sees own sections; student sees own records; campus scoping for administrators) |
| Menu/Page security | Menu tree stored in DB with required permission per node; API is the enforcement point — UI hiding is convenience only |
| SQL Injection | 100% parameterized queries / stored procedures; no string-concatenated SQL; repository code review gate |
| XSS | React auto-escaping; CSP headers (`default-src 'self'`); sanitize rich-text (DOMPurify) server-side; encode all user content in reports |
| CSRF | SameSite=Strict cookies + double-submit CSRF token on state-changing requests |
| Transport & data | TLS 1.2+; TDE at rest; column-level encryption (`ALWAYS ENCRYPTED` or AES-256 app-layer) for national ID, bank details; secrets in vault/environment — never in code |
| Privacy (GDPR-ready) | Data classification register; consent capture at application; subject access export; erasure procedure (pseudonymization preserving statistical records); retention schedule per record class |
| Audit | Log login/logout/failed login, all C/U/D with before/after images, approval actions, financial transactions, permission changes, report exports of personal data |

## 5. Multi-Campus Support

- `Campus` is a first-class master entity; `Faculty`, `Building/Room`, `CourseSection`, `AcademicCalendar` events, and fee structures can be campus-scoped.
- Users hold **campus scope** assignments (`UserCampusScope`): an Administrator may be scoped to one campus or all; queries automatically filter by the actor's scope (enforced in the service layer, not the UI).
- Students belong to a home campus but may register in cross-campus sections where policy allows (policy flag per program).
- Numbering schemes, calendars, and timetable resources are campus-aware; reports support campus as a standard filter dimension.

## 6. Multi-Faculty Support

- Hierarchy: `Campus → Faculty (College) → Department → Program → Major → StudyPlan (versioned) → Batch (cohort)`.
- Approval routing can resolve approvers **by position within the hierarchy** (e.g., "Dean of the applicant's faculty") — the workflow engine resolves `ApproverType = Position` against `OrgPosition` assignments at runtime.
- Course ownership sits at department level; programs consume courses cross-department (service courses) via study-plan mapping.
- Faculty-level configuration: grading scale overrides, admission requirements, attendance thresholds — all resolved by a policy cascade: Institution → Campus → Faculty → Program (most specific wins).

## 7. Workflow Engine Design

Fully data-driven; no hardcoded approval chains.

```mermaid
erDiagram
    WorkflowDefinition ||--|{ WorkflowStep : has
    WorkflowDefinition ||--o{ WorkflowInstance : instantiates
    WorkflowStep ||--o{ WorkflowStepApprover : "resolved by"
    WorkflowInstance ||--|{ WorkflowAction : records
    WorkflowInstance }o--|| EntityRef : "targets (EntityType + EntityId)"
```

- **WorkflowDefinition**: code, name, module, entity type, active version, SLA defaults.
- **WorkflowStep**: sequence, name, approver resolution (`Role | Position | SpecificUser | Dynamic-rule`), quorum (any/all/N-of-M), allowed actions (Approve/Reject/Return/Delegate), SLA hours, escalation target, conditional-skip expression (e.g., skip Finance step when `TotalDiscount = 0`).
- **WorkflowInstance**: entity type + id, current step, status (`Draft, Submitted, UnderReview, Approved, Rejected, Cancelled, Returned`), initiated by/at.
- **WorkflowAction**: actor, action, comment (mandatory on Reject/Return), timestamp, step snapshot.
- **Engine behaviors**: parallel or sequential steps; return-to-initiator loops; delegation with date range; timeout escalation job; version pinning (in-flight instances complete on the version they started); definition validation (no unreachable steps, terminal state reachable); Super Admin override action (logged with reason).
- **Integration contract**: services call `workflow.submit(entityType, entityId, definitionCode, context)`; the engine emits domain events (`workflow.approved`, `workflow.rejected`, `workflow.step.changed`) consumed by module services (e.g., on `AdmissionApplication approved` → generate offer) and the notification engine.

## 8. Notification Engine Design

- **Channels:** Email (SMTP adapter), SMS (gateway adapter), In-System (notification inbox table + unread badge; optional WebSocket push).
- **Template-driven:** `NotificationTemplate(Code, Channel, Language, Subject, Body)` with `{{Placeholder}}` merge fields (`{{StudentName}}, {{ApplicationNumber}}, {{InvoiceNumber}}, {{DueDate}}, {{OTP}}` …). Templates versioned; test-send function.
- **Event subscription:** `NotificationRule(EventCode → TemplateCode, Channel(s), RecipientResolver)` — recipients resolved as entity owner, role members, position holder, or explicit list.
- **Delivery pipeline:** services emit events → queue (BullMQ) → channel workers render template + send → `NotificationLog` records status (`Queued, Sent, Failed, Retried`) with retry/backoff and dead-letter review screen.
- **User preferences:** per-user channel opt-in where policy allows (mandatory notices — e.g., fee due, disciplinary — cannot be opted out).
- **Digest & throttling:** batchable events (e.g., attendance warnings) support daily digest; per-user rate caps prevent SMS flooding.

## 9. Reporting Architecture

| Tier | Technology | Use |
|------|-----------|-----|
| Operational registers | React DataTables + server-side pagination + Excel/PDF export | Screen-level lists and registers |
| Pixel-perfect documents | SSRS (RDL) rendered via API proxy | Transcripts, offer letters, invoices, receipts, official statistics |
| Dashboards | React chart components over aggregate API endpoints | KPI cards, trend charts |
| Data layer | Readable secondary / reporting schema; nightly aggregate tables (`agg_*`) + 15-min incremental refresh for live KPIs | Isolate analytics from OLTP |

- Every report definition registered in `ReportCatalog` (code, name, module, required permission, parameters) — report access is itself RBAC-controlled and export of personal data is audited.

## 10. Integration Architecture

```mermaid
flowchart LR
    SIS[SIS Service Layer] --> IH[Integration Hub<br/>adapter per system + IntegrationLog]
    IH -->|REST/webhook, idempotent callbacks| PG[Payment Gateway]
    IH -->|REST| SMSG[SMS Gateway]
    IH -->|SMTP/API| MAIL[Email Service]
    IH -->|batch API / staging tables| ERP[ERP - GL postings, sponsor AR]
    IH -->|OIDC/SAML| SSO[Identity Provider]
    IH -->|LTI/REST roster sync| LMS[LMS]
    IH -->|files/API per spec| GOV[Government / Ministry Returns]
    IH -->|API| HR[HR System - staff sync]
```

**Standards for every integration:**

1. Adapter pattern — vendor specifics isolated behind an interface; swappable per deployment.
2. `IntegrationLog` for every outbound/inbound message: payload hash, status, retries, correlation ID.
3. Idempotency — inbound callbacks (payment confirmations) keyed by gateway transaction ID; duplicate-safe.
4. Financial posting — invoices/receipts/refunds marked `PostingStatus (Unposted/Posted/Failed)` + `ERPIntegrationStatus`; posting job batches by cut-off; failed postings surface in an exception work queue; nothing is re-posted without reversal logic.
5. Secrets per environment in configuration vault; certificate/key rotation procedure documented.
6. Contract tests per adapter; sandbox credentials for non-production.

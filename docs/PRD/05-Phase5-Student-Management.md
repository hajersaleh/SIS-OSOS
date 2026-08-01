# Phase 5 — Student Management Module

> Brief instructs "STOP and ask for approval" after this phase. Since the full PRD was requested in one pass, all phases are produced; **Phase 5 is explicitly flagged as the first review checkpoint** — please review this phase first during the amendment cycle.

## 1. Purpose

Own the student record from enrollment to graduation: master profile, status lifecycle, term registration and add/drop, academic progress and degree audit, graduation tracking, transcripts, and student services requests.

## 2. Business Objectives

- Single authoritative student record consumed by all modules.
- Registration self-service that survives peak load (see NFRs) with advisor/finance gates enforced automatically.
- Accurate real-time academic progress against the study plan (degree audit).

## 3. Actors

Student, Advisor (Faculty), Registrar, Administrator, Finance (holds), Workflow Engine, Scheduler (deadline jobs).

## 4. User Stories

| ID | Story |
|----|-------|
| STU-US-01 | As a registrar, I enroll confirmed admits into their batch so they become active students. |
| STU-US-02 | As a student, I register for offered sections in my study plan with live seat counts and conflict checks. |
| STU-US-03 | As a student, I add/drop within the add/drop window without penalty, and withdraw with a "W" until the withdrawal deadline. |
| STU-US-04 | As an advisor, I review and approve my advisees' registrations (where policy requires) and lift advising holds. |
| STU-US-05 | As a student, I view my degree audit: completed, in-progress, and remaining requirements per category. |
| STU-US-06 | As a registrar, I process status changes (leave, suspension, withdrawal, dismissal, reinstatement) through approvals. |
| STU-US-07 | As a student, I request official documents (transcript, enrollment letter) and track/pay for them online. |
| STU-US-08 | As a registrar, I run graduation tracking to identify and clear potential graduates. |

## 5. Enrollment (admit → active student)

**Workflow:** Admission hand-off → create `Student` (number from `NumberingScheme`, e.g., `STU-2026-000001`) → bind to `Batch` (program, study-plan version, fee structure) → provision `AppUser` → initial term registration eligibility opens.

**Rules:** enrollment only from `Seat Confirmed` admissions; national ID uniqueness across students; deferred enrollment allowed ≤ policy `enrollment.maxDeferralTerms` (seat + offer preserved); no enrollment into a batch whose study plan is not Approved.

## 6. Registration & Add/Drop (swim lane)

```mermaid
flowchart TD
    A[Registration window opens<br/>per Semester + cohort priority] --> B{Holds check<br/>finance, advising, disciplinary, medical}
    B -->|Hold exists| H[Blocked: show hold type + resolution path]
    B -->|Clear| C[Student builds schedule<br/>from CourseOffering catalog]
    C --> D{Real-time checks per section}
    D --> D1[Prerequisites met incl. in-progress policy]
    D --> D2[No timetable clash]
    D --> D3[Seat available - cached count + DB verify]
    D --> D4[Credit load within min/max for standing]
    D --> D5[Course in student's study plan or approved elective]
    D1 & D2 & D3 & D4 & D5 --> E[Submit registration]
    E --> F{Advisor approval required?<br/>policy: first-years, probation students}
    F -->|Yes| G[Advisor approves / adjusts / returns]
    F -->|No| I[Committed]
    G --> I
    I --> J[Enrollment records created ATOMICALLY<br/>seat decrement + tuition billing event → Phase 6]
    J --> K[Confirmation + timetable + invoice notification]
    K --> L{Add/Drop window}
    L -->|Add| D
    L -->|Drop| M[Drop: seat released, billing adjustment,<br/>no transcript record]
    L -->|After add/drop, before deadline| N[Withdraw: grade W on transcript,<br/>refund per refund schedule]
```

**Concurrency design (peak load):** seat counts cached in Redis with atomic decrement; final commit re-verifies in SQL with `UPDATE CourseSection SET EnrolledCount += 1 WHERE EnrolledCount < Capacity` (rowversion-checked); enrollment commits are queued (BullMQ) and processed FIFO at sustained ≥100/sec; student sees "confirmed" only after DB commit.

**Rules:**
- Credit limits by standing (policy): regular 12–18; probation ≤ 12; graduating-term overload +3 with approval **[WF]**.
- Repeat rules: failed course repeatable; passed course repeat per policy (`repeat.maxAttempts`, grade replacement policy in Phase 10).
- Drop below minimum load requires Registrar approval (status implication: part-time/leave).
- Late registration within `registration.lateDays` incurs late fee (auto-billed).
- Section closure/cancellation by department → auto-notification + guided re-registration.

## 7. Student Profile

Composite view (single screen, tabbed): identity & contacts (student-editable fields limited to contacts/address with verification), guardian, documents, academic (program/major/plan/batch/advisor/standing), registration history, finance summary (`vw_StudentFinancialSummary`), attendance summary, advising notes (permission-gated), audit.

**Rules:** name/DOB/national-ID changes require Registrar approval + document evidence **[WF]**; photo per policy; all profile edits audited with before/after.

## 8. Student Status Lifecycle

```
Applicant → Admitted → Enrolled(Active) ⇄ OnLeave
Active → Suspended → Reinstated(Active)
Active → Withdrawn | Dismissed
Active → GraduationPending → Graduated → Alumni
```

| Transition | Trigger | Workflow |
|-----------|---------|----------|
| Leave of absence | Student request, ≤ `leave.maxConsecutiveTerms` | WF-STU-STATUS (Advisor → Registrar) |
| Suspension | Disciplinary/academic decision | Registrar-initiated, **[WF]**, blocks registration + portal restrictions |
| Withdrawal (institution) | Student request | Advisor → Registrar → Finance (refund/clearance) |
| Dismissal | Standing engine (Phase 10) after N probation terms | Auto-flag → Registrar confirms **[WF]** |
| Reinstatement | Petition | Registrar → Dean |
| Graduation | Degree audit complete | Phase-5 §10 clearance workflow |

Every status change: effective date, reason (lookup + text), snapshot in `StudentStatusHistory`, downstream effects executed by service (registration block, hold creation, notification).

## 9. Academic Progress & Degree Audit

- Engine compares `StudentCourseEnrollment` results against the student's `StudyPlan` version: per category — required vs earned vs in-progress vs remaining credits; unmet prerequisites highlighted; transfer credits (Phase 12/credit-transfer) included as earned with `TR` source.
- Outputs: student-facing progress screen (% complete ring, category bars, remaining-course list), advisor view (same + risk flags: low CGPA, repeated failures, stalled progress), what-if analysis (change of major simulation — R1: read-only report).
- Progress recalculated on grade publication, transfer approval, and plan reassignment; cached per student-term.

## 10. Graduation Tracking

**Flow:** candidate identification job (students within `graduation.candidateCreditThreshold` of completion) → Registrar review list → student applies for graduation (or auto-application per policy) → degree audit final check → clearance workflow **WF-GRD-CLEAR** (parallel: Finance no-dues, Library, Department final-plan check, Registrar records check) → Dean approval → conferral batch (graduation date, honors calculation per Phase 10) → status `Graduated`, transcript sealed, alumni flag.

**Rules:** all clearances must pass; unresolved incomplete (`I`) grades block conferral; honors from CGPA bands (policy); certificate number from `NumberingScheme`.

## 11. Transcript

- Official transcript: SSRS document — institution header, student identity, per-term course/grade/GPA blocks, cumulative summary, transfer credits, honors, status remarks (probation/dean's list per policy visibility), signature block + **verification QR/code** resolvable at a public verification endpoint (`/verify/{code}`) showing issue metadata only.
- Unofficial transcript: student self-service view/PDF anytime, watermarked.
- Official issuance: request → fee invoice (per `FeeCategory: Transcript`) → payment → Registrar release → `TranscriptIssueLog` (number, copy count, delivery mode). Grades on sealed transcripts immutable; post-graduation grade changes require Provost-level workflow and re-issue with new verification code.

## 12. Student Services

Request catalogue (data-driven `ServiceType`: enrollment letter, GPA certificate, name-change, ID replacement…): each with fee flag, required documents, fulfillment SLA, and workflow route. Student submits → pays if fee → assigned queue → fulfilled with generated document → closed. All tracked in `ServiceRequest` with status timeline.

## 13. Screens

| Screen | Actor | Notes |
|--------|-------|-------|
| Student register | Admin/Registrar | Filters: program, batch, status, campus; export |
| Student profile (tabbed) | All (scoped) | §7 |
| Registration cart | Student | Catalog search, live seats, conflict banner, credit meter, submit |
| Advisor approval queue | Advisor | Advisee registrations pending; approve/adjust/return |
| Add/Drop screen | Student | Current schedule + drop buttons + add search; deadline countdown |
| Status change console | Registrar | Initiate/track transitions, effective dates, reason codes |
| Degree audit | Student/Advisor | Category progress, remaining list, print |
| Graduation dashboard | Registrar | Candidates, clearance status matrix, conferral batch actions |
| Document requests | Student | Catalog, request, pay, track, download |
| Holds manager | Admin/Finance/Registrar | Create/release holds (type, reason, blocking effects), audit |

## 14. Database Design

| Table | Key columns |
|-------|------------|
| `Student` | StudentNo, ApplicantId?, PersonalNameEn/Local, DOB, GenderId, NationalityId, NationalId, ContactJSON-normalized child tables, CampusId, BatchId, ProgramId, MajorId?, StudyPlanId, AdvisorUserId?, StatusId, AdmitTermId |
| `StudentStatusHistory` | StudentId, FromStatusId, ToStatusId, EffectiveDate, ReasonId, ReasonText, WorkflowInstanceId |
| `StudentHold` | StudentId, HoldTypeId (Finance/Advising/Disciplinary/Medical/Library), Reason, BlocksRegistration/Transcript/Graduation flags, ReleasedBy/At |
| `StudentTermRecord` | StudentId, SemesterId, EnrollmentStatus (Registered/Leave/NotRegistered), TermGPA, TermCredits (written by Phase 10 batch) |
| `StudentCourseEnrollment` | StudentId, CourseSectionId, SemesterId, Status (`Enrolled/Dropped/Withdrawn/Completed`), EnrolledAt, DroppedAt, GradeId?, GradePoints?, AttemptNo, IsRepeat, RowVersion |
| `RegistrationRequest` + `RegistrationRequestLine` | Batch header for advisor-approval flows and audit of attempted adds/drops with rejection reasons |
| `ServiceRequest` | ServiceTypeId, StudentId, Status, FeeInvoiceId?, FulfilledDocumentRef, SLADueAt |
| `TranscriptIssueLog` | StudentId, TranscriptNo, VerificationCode, IssuedBy/At, DeliveryMode, CopyCount |
| `GraduationCandidate` | StudentId, TargetTermId, AuditResultJSON, ClearanceStatus per WF, ConferralDate, CertificateNo, HonorsId |
| Lookups | `StudentStatus`, `HoldType`, `ServiceType`, `EnrollmentStatus`, `StatusChangeReason` |

## 15. APIs (representative; full standards in Phase 12)

```
POST   /api/v1/students                              (enroll from admission)   perm: student.create
GET    /api/v1/students?filters&page&size            perm: student.view (scoped)
GET    /api/v1/students/{id}/profile
PATCH  /api/v1/students/{id}/contacts                (student self, verified)
POST   /api/v1/students/{id}/status-changes          (starts WF-STU-STATUS)
GET    /api/v1/registration/offerings?semesterId&programId&q      (catalog + live seats)
POST   /api/v1/registration/cart/validate            (all checks, no commit)
POST   /api/v1/registration/enroll                   (queued atomic commit; idempotency-key)
POST   /api/v1/registration/drop                     (window-aware: drop vs withdraw)
GET    /api/v1/students/{id}/degree-audit
GET    /api/v1/students/{id}/transcript?official=false
POST   /api/v1/students/{id}/service-requests
GET    /api/v1/advising/approval-queue               perm: registration.approve
POST   /api/v1/holds / DELETE /api/v1/holds/{id}     perm: hold.manage
GET    /api/v1/graduation/candidates?termId          perm: graduation.manage
```

All endpoints: JWT + permission guard + row-level scoping; write endpoints accept `Idempotency-Key`; list endpoints paginated (`page,size,sort`) with server-side filtering.

## 16. Business Rules Summary (numbered for test coverage)

- STU-B-01 Registration blocked by any active blocking hold; hold type shown.
- STU-B-02 Enrollment commit is atomic: seat decrement + enrollment row + billing event succeed or roll back together.
- STU-B-03 Drop within add/drop = no transcript trace + full tuition reversal; withdraw after = `W` + refund schedule.
- STU-B-04 Credit load 12–18 (policy) with standing-based overrides; overload approval required.
- STU-B-05 Prerequisite enforcement uses best-attempt grade; in-progress prerequisites allowed only if policy flag set (then auto-drop job on prerequisite failure).
- STU-B-06 Student number immutable once issued; never recycled.
- STU-B-07 Status transitions only via the defined state machine; all others rejected.
- STU-B-08 Transcript verification codes are single-issue, non-sequential (UUID-based), publicly checkable without exposing grades.

## 17. Notifications, Reports, Audit, Acceptance

- **Notifications:** registration confirmed (+timetable), add/drop confirmations, withdrawal processed, hold placed/released, status change decisions, graduation clearance progress, document ready. All template-driven.
- **Reports:** enrollment statistics (per program/term/campus), registration progress live dashboard during peak, retention/attrition, status-change register, graduation list, holds register, service-request SLA report.
- **Audit:** every enrollment/drop/withdraw with actor (student self vs staff-assisted), every hold action, every status change, every transcript issuance.
- **Acceptance (selection):** STU-A-01 100 concurrent enrollments into a 30-seat section never oversell; STU-A-02 degree audit matches manual calculation for 20 seeded scenarios; STU-A-03 withdraw after deadline is impossible via API (not just UI); STU-A-04 transcript QR verification round-trips.

## 18. Future Enhancements

Waitlist auto-enroll for sections, schedule planner/optimizer, mobile push notifications, alumni portal.

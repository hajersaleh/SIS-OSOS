# Phase 9 — Advisory & Appointment Modules

## A. Advisory Management

### A1. Purpose
Structure academic advising: advisory committees, advisor–advisee assignment, advising sessions and notes, actionable recommendations, and intervention for at-risk students (fed by attendance warnings and academic standing).

### A2. Actors
Advisor (Faculty), Advisory Committee (per department/program), Student, HOD/Dean (oversight), Registrar (assignment policies), System (risk flags).

### A3. Advisory Committees
- `AdvisoryCommittee(DepartmentId/ProgramId, Name, TermScope)` with `CommitteeMember(UserId, RoleInCommittee: Chair/Member/Secretary)`.
- Mandates (configurable): approve advising policies, review escalated cases (dismissal-risk students, appeal recommendations), distribute advisee load.
- Committee case review: cases opened from risk flags or advisor escalation → agenda → decision recorded (`CommitteeDecision`, with workflow when the decision changes student status — hands off to WF-STU-STATUS).

### A4. Advisor Assignment
- Modes: **bulk auto-assign** (by program/batch with load-balancing cap `advising.maxAdviseesPerAdvisor`), **manual assign/transfer**, **self-selection window** (policy-enabled).
- Rules: every active student must have exactly one active advisor (integrity job reports orphans); transfer keeps note history (visibility per policy: full history vs summary); advisor leaving (deactivation) triggers bulk-reassignment wizard.
- `StudentAdvisorAssignment(StudentId, AdvisorUserId, StartDate, EndDate, AssignmentMode)` — history preserved.

### A5. Advising Sessions & Recommendations
- Session log: `AdvisingSession(StudentId, AdvisorUserId, SessionDate, Mode: InPerson/Online/Phone, Summary, PrivateNotes)` — private notes visible to advisors/committee only, never to students (permission-split fields).
- **Recommendations**: structured, trackable items `AdvisorRecommendation(SessionId?, StudentId, TypeId: CourseLoad/Repeat/Withdraw/Tutoring/Counseling/RegistrationPlan, Detail, DueTermId, Status: Open/AcknowledgedByStudent/Completed/Expired)` — student acknowledges in portal; completion auto-detected where possible (e.g., "repeat MATH101" completes when enrollment exists).
- Registration-approval tie-in: where policy requires advisor sign-off (Phase 5), the approval screen shows open recommendations inline.
- Risk dashboard for advisors: advisees with attendance warnings, probation standing, GPA drops > policy delta, stalled degree progress.

### A6. Advisory Screens / Tables / Notifications
- **Screens:** advisee roster (risk-flag chips), student 360 view (progress + attendance + finance holds + notes), session logger, recommendation tracker, committee workspace (cases, agendas, decisions), assignment console (load balance view).
- **Tables:** `AdvisoryCommittee`, `CommitteeMember`, `CommitteeCase`, `CommitteeDecision`, `StudentAdvisorAssignment`, `AdvisingSession`, `AdvisorRecommendation`, lookups `RecommendationType`, `SessionMode`, `CaseType`.
- **Notifications:** advisor assigned (student+advisor), session summary (optional to student), new recommendation (+acknowledge reminder), risk-flag digest to advisor, committee decision to stakeholders.
- **Business rules:** ADV-B-01 one active advisor per student; ADV-B-02 private notes never exposed via any student-scope API (tested); ADV-B-03 recommendations require type + detail; ADV-B-04 committee decisions affecting status route through the status workflow — the committee record alone changes nothing.

---

## B. Appointment Management

### B1. Purpose
Slot-based appointment booking between students and staff (advisors, lecturers' office hours, admission interviews, service desks): open/closed slots, approval where required, reminders, and no-show tracking.

### B2. Slot Model
- Staff (or admin on their behalf) publish **availability schedules**: `AppointmentSchedule(OwnerUserId, PurposeTypeId, Location/OnlineLink, SlotDurationMin, BufferMin, RecurrenceRule weekly pattern, DateRange, RequiresApproval, MaxPerStudentPerTerm)` → system expands to `AppointmentSlot(ScheduleId, Date, StartTime, EndTime, Status: Open/Booked/Closed/Blocked)`.
- **Open slots**: bookable instantly (auto-confirm). **Closed slots**: exist but not bookable (owner blocked time, admin closure, or `RequiresApproval` slots that need owner confirmation → status `PendingApproval`).
- Slot generation respects the owner's timetable (no slots over teaching sessions — conflict check against Phase 7) and campus working calendar (holidays).

### B3. Booking Workflow

```mermaid
flowchart TD
    A[Student browses staff availability<br/>by purpose: advising / office hours / service] --> B[Select open slot + reason note]
    B --> C{Slot RequiresApproval?}
    C -->|No| D[Booked - instant confirm<br/>both parties notified + calendar entry]
    C -->|Yes| E[PendingApproval → owner Approve/Decline/Propose new time]
    E -->|Approve| D
    E -->|Decline with reason| F[Slot reopened, student notified]
    E -->|Propose| G[Student accepts/declines proposal]
    D --> H{Lifecycle}
    H -->|Student cancels ≥ cancel.minHours before| I[Cancelled, slot reopens]
    H -->|Owner cancels| J[Cancelled + apology template + rebook link]
    H -->|Reminder job T-24h and T-1h| K[Email/SMS/in-system reminders]
    H -->|Held| L[Owner marks outcome: Completed / NoShow]
    L -->|NoShow| M[No-show counter → booking restriction after noshow.maxPerTerm]
    L -->|Completed & purpose=Advising| N[Optional: convert to AdvisingSession record]
```

### B4. Business Rules
- APT-B-01 One student booking per slot; double-booking impossible (unique constraint + transactional booking).
- APT-B-02 Student concurrent-booking cap per purpose (`appointment.maxOpenBookings`).
- APT-B-03 Late cancellations (< `cancel.minHours`) count as no-show per policy.
- APT-B-04 Slot changes/cancellations by owner require reason; bulk cancellation (e.g., sick day) triggers bulk rebooking assistance.
- APT-B-05 Booking data visible only to the two parties + oversight roles.
- APT-B-06 All appointment actions audited; reminder delivery logged in `NotificationLog`.

### B5. Screens / Tables / Notifications / Acceptance
- **Screens:** availability designer (recurrence + exceptions preview), student booking wizard (purpose → person → calendar grid of open slots), my-appointments (both roles, with actions), approval queue (owners), no-show report, department appointment analytics (volume, utilization, no-show rate).
- **Tables:** `AppointmentSchedule`, `AppointmentSlot`, `Appointment(SlotId, StudentId, PurposeTypeId, ReasonNote, Status: Requested/Booked/Cancelled/Completed/NoShow, OutcomeNote)`, lookups `AppointmentPurposeType`, `AppointmentStatus`.
- **Notifications (template-driven):** booking confirmed, approval requested/decided, proposal, reminders (T-24h, T-1h), cancellation, no-show recorded.
- **Acceptance:** APT-A-01 two students racing for the last slot → exactly one succeeds; APT-A-02 slots never generate over teaching timetable or holidays; APT-A-03 reminder jobs fire once per appointment per checkpoint; APT-A-04 approval-type slot cannot self-confirm.

### B6. Future Enhancements
Video-conference link auto-provisioning, group appointments (workshops), walk-in queue mode, two-way calendar sync (Exchange/Google).

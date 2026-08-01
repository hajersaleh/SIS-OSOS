# Phase 8 — Attendance Module

## 1. Purpose

Capture, calculate, and act on student attendance across lectures, labs, and exams — via QR self-check-in, lecturer-marked automated rosters, and ad-hoc sessions — with policy-driven warning escalation up to exam denial, plus analytics.

## 2. Actors

Student (QR check-in, viewing), Lecturer (session control, marking, excuse review), Registrar/Admin (policy, overrides, exam attendance), Scheduler (session generation, warning evaluation), Notification Engine.

## 3. Capture Modes

### 3.1 QR Attendance
- Lecturer opens the session on screen → system renders a **rotating QR** (TOTP-style token refresh every `qr.refreshSeconds`, default 20s) → students scan via mobile browser (portal login required) → check-in recorded.
- Anti-abuse: token single-use per student; expired-token rejection; optional geofence (GPS radius policy per campus) and device-fingerprint duplicate detection (one device = one student per session, flag on violation); check-in window limited to session time ± `qr.graceMinutes`.
- Late arrival auto-marked `Late` if check-in after `late.thresholdMinutes` (policy).

### 3.2 Automated (roster) attendance
- Sessions auto-generated from published `TimetableSlot`s for the whole term (`AttendanceSession` per meeting).
- Default state policy per institution: `PresentByDefault` (lecturer marks absentees) or `AbsentByDefault` (lecturer/QR marks presence).
- Lecturer roster screen: one-tap toggle per student (Present/Absent/Late/Excused), bulk actions, offline-tolerant (client queues and syncs).
- Unmarked-session escalation: sessions not closed within `session.markDeadlineHours` flagged to HOD dashboard.

### 3.3 Ad-hoc attendance
- Lecturer/admin creates an unscheduled session (make-up class, seminar, field trip): pick section (or custom attendee list), date/time, counts-toward-percentage flag. Same capture tools as above. Requires reason; ad-hoc sessions of type "make-up" can be linked to a cancelled scheduled session.

### 3.4 Exam attendance
- Exam sessions come from the exam schedule (Phase 10); invigilator marks presence (QR or roster).
- Absence in final exam → auto-flag to grading (`Absent` exam status → grade policy `examAbsence.grade` e.g., F or Incomplete pending excuse).
- Eligibility gate: students denied entry (attendance denial list, §5) appear pre-flagged `Barred` on the invigilator roster.

## 4. Calculations

```
AbsencePct(student, course) =
  UnexcusedAbsentHours / TotalConductedCountableHours × 100
```

- Basis = **contact hours** of conducted, countable sessions (cancelled sessions excluded; ad-hoc counts if flagged).
- `Excused` absences excluded from numerator per policy flag (`excused.countsAgainstPct = false` default), always tracked separately.
- `Late × n = 1 absence` conversion policy optional (`late.toAbsenceRatio`, default off).
- Thresholds (policy cascade per faculty/program): First Warning 10%, Second Warning 20%, **Denial 25%** (barred from final exam; grade per denial policy, e.g., `DN/FA`).
- Recalculated on every attendance write; materialized in `StudentCourseAttendanceSummary` for fast reads (`vw_SectionAttendanceSummary` for staff views).

## 5. Warnings & Escalation Workflow

```mermaid
flowchart TD
    A[Attendance write] --> B[Recalculate AbsencePct]
    B --> C{Crossed threshold?}
    C -->|10%| W1[Issue First Warning<br/>notify student + advisor]
    C -->|20%| W2[Second Warning<br/>notify student + advisor + guardian flag per policy]
    C -->|25%| D[Denial Candidate]
    D --> E[Lecturer/HOD review - WF-ATT-DENIAL<br/>verify records, pending excuses]
    E -->|Confirm| F[Denial issued: exam bar + grade flag<br/>student + registrar notified]
    E -->|Overturn with reason| G[Records corrected, recalculation]
    F --> H{Student appeal within appeal.days}
    H -->|Appeal| I[Appeal workflow: HOD → Dean]
    I -->|Accepted| G
    I -->|Rejected| F2[Denial final]
```

- Warnings are idempotent per level per course per term (never duplicated by recalculation).
- **Excuse submission:** student uploads excuse (medical/official, document required) within `excuse.submitDays` of session → lecturer or designated officer reviews → `Excused` conversion recalculates and can retro-lift warnings (logged).

## 6. Screens

Lecturer session board (today's sessions, open/close, QR display, roster marking); student attendance view (per course %, session log, warning banners, excuse submission); excuse review queue; denial management console (candidates, workflow actions, appeal tracking); admin session monitor (unmarked sessions, ad-hoc creation); analytics dashboard (§8).

## 7. Database Design

| Table | Key columns |
|-------|------------|
| `AttendanceSession` | SectionId, TimetableSlotId?, SessionDate, StartTime, EndTime, SessionType (`Scheduled/AdHoc/MakeUp/Exam`), CountsTowardPct, Status (`Planned/Open/Closed/Cancelled`), OpenedBy |
| `AttendanceRecord` (partitioned `ps_ByDate`) | SessionId, StudentId, Status (`Present/Absent/Late/Excused/Barred`), CaptureMode (`QR/Roster/Import/Manual`), CapturedAt, DeviceFingerprint?, GeoLat/Long?, MarkedBy |
| `AttendanceExcuse` | StudentId, ExcuseTypeId, FromDate, ToDate, DocumentRef, Status (`Submitted/Approved/Rejected`), ReviewedBy, coverage join to sessions |
| `AttendanceWarning` | StudentId, SectionId, SemesterId, WarningLevel (1/2/Denial), IssuedAt, PctAtIssue, Status (`Active/Lifted/Appealed/Final`), WorkflowInstanceId? |
| `StudentCourseAttendanceSummary` | StudentId, SectionId, ConductedHours, AbsentHours, ExcusedHours, LateCount, AbsencePct (maintained by service) |
| `QRSessionToken` | SessionId, Token, ValidFrom/To (or derive TOTP — no storage) |
| Lookups | `AttendanceStatus`, `ExcuseType`, `SessionType` |

## 8. Analytics

Section heatmap (absence by week), at-risk student list (cross-course composite absence), correlation view (attendance vs midterm grade, advisory input), lecturer marking compliance, campus/faculty attendance KPIs, exam-attendance reconciliation report.

## 9. Business Rules (numbered)

- ATT-B-01 Attendance can be recorded only for `Open` sessions by the assigned lecturer (or delegated/admin override, audited).
- ATT-B-02 Corrections after session close allowed within `attendance.correctionDays`, else require HOD approval **[WF]**; every correction keeps prior value in audit.
- ATT-B-03 QR check-in requires authenticated student enrolled in that section; all rejections logged with reason (analytics on abuse attempts).
- ATT-B-04 Denial cannot be issued while an excuse covering threshold-crossing sessions is pending review.
- ATT-B-05 Cancelled sessions never count in the denominator; make-up sessions count when flagged.
- ATT-B-06 Warning notifications go to student + advisor (and guardian at level 2 if policy) via Email/SMS/in-system, template-driven.

## 10. Notifications / Reports / Audit / Acceptance

- **Notifications:** session opened (optional), warning L1/L2, denial issued, excuse decision, appeal decision, unmarked-session reminder (lecturer), daily advisor digest of new warnings.
- **Reports:** section attendance register (exportable, signed), student attendance certificate, warning/denial register, excuse register, marking-compliance report, sponsor attendance report (for sponsored students — feeds Phase 6 sponsor reporting).
- **Audit:** every record write/correction with capture mode and actor; warning issue/lift; denial workflow actions; excuse decisions.
- **Acceptance:** ATT-A-01 QR token replay rejected; ATT-A-02 percentage calculation matches manual on 10 seeded scenarios incl. excuses/late/ad-hoc; ATT-A-03 warnings idempotent under recalculation storms; ATT-A-04 denial blocks exam roster and drives grade flag end-to-end.

## 11. Future Enhancements

Biometric/NFC capture adapters, LMS activity-based attendance for online sections, predictive at-risk model, guardian portal visibility.

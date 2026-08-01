# Phase 7 — Course Registration Planning & Timetable Module

> Covers the *institutional supply side*: what Phase 5 (student demand side) registers into. Timetable swim lane not supplied in-repo; flow follows standard term-preparation practice.

## 1. Purpose

Plan each term's course supply: which courses are offered, how many sections, who teaches them (within load rules), when and where they meet — published as a conflict-free timetable before registration opens.

## 2. Actors

Department Head (offering plan, lecturer assignment), Dean (approval), Registrar/Timetable Officer (scheduling, publication), Faculty (availability preferences), System (conflict detection, capacity analytics).

## 3. Term Preparation Swim Lane

```mermaid
flowchart TD
    A[Registrar opens Term Planning window] --> B[Demand Forecast<br/>study-plan cohort projection + historical uptake + failed-course repeaters]
    B --> C[Department: Course Offering plan<br/>courses + section counts + capacities]
    C --> D[Dean approval - WF-TTB-OFFER]
    D --> E[Lecturer Assignment<br/>load rules + qualifications]
    E --> F[Teaching Load validation]
    F --> G[Timetable construction<br/>manual grid + assisted auto-placement]
    G --> H[Conflict Detection - continuous]
    H -->|Conflicts| G
    H -->|Clean| I[Registrar review]
    I --> J[Timetable Publication - versioned]
    J --> K[Registration opens - Phase 5]
    J --> L[Post-publication changes:<br/>controlled change requests WF-TTB-CHANGE<br/>with student-impact analysis]
```

## 4. Registration Planning & Pre-registration

- **Demand forecast** per course: `expected = cohort-on-plan(level/semester template) + repeaters(failed/withdrawn last attempts) + historical elective uptake %`. Displayed against planned capacity; shortfall/surplus flags.
- **Pre-registration (intent capture)**: optional policy-enabled window where students select intended courses (no seat commitment); results feed section-count decisions. Pre-registration selections auto-load into the student's cart when real registration opens.
- **Enrollment planning dashboard:** fill-rate projections, bottleneck courses (prerequisite chokepoints), room-capacity utilization.

## 5. Course Offering

- `CourseOffering(SemesterId, CourseId, Status: Planned/Approved/Published/Cancelled)` → `CourseSection(OfferingId, SectionCode, CampusId, Capacity, MinEnrollment, LecturerUserId, DeliveryMode: OnCampus/Online/Hybrid, EnrolledCount, RowVersion)`.
- Rules: offering only for active courses in ≥1 active study plan (override with justification **[WF]**); capacity ≤ assigned room capacity; `MinEnrollment` drives under-enrollment review at add/drop close (cancel/merge flow with guided student re-registration); cross-listed sections share seat pools via `SectionCrossList`.

## 6. Lecturer Assignment & Teaching Load

- Assignment checks: lecturer qualification map (`LecturerCourseQualification`), availability blocks (`LecturerAvailability`), and load policy.
- **Teaching load rules (policy-driven):** standard load per rank (e.g., Professor 9 cr, Lecturer 15 cr per term — `SystemPolicy` scoped per faculty); administrative-position remissions (Dean −6, HOD −3); overload allowed to `load.maxOverloadCredits` with Dean approval **[WF]** and feeds overload-pay report (HR integration point).
- Load dashboard: per-lecturer assigned vs standard vs remission vs overload, department roll-up; blocking validation on assignment exceeding max without approval.
- `TeachingLoadRecord(SemesterId, LecturerUserId, StandardLoad, RemissionCredits, AssignedCredits, OverloadApprovedCredits)` snapshot at publication (audit + payroll evidence).

## 7. Timetable Generation

- **Scheduling model:** `TimetableSlot(SectionId, DayOfWeek, StartTime, EndTime, RoomId, WeekPattern: All/Odd/Even, EffectiveFrom/To)`; meeting patterns templated (e.g., Sun/Tue/Thu 1h, Mon/Wed 1.5h) from `MeetingPatternTemplate`.
- **Construction modes:** (1) manual drag-grid per room/lecturer/cohort views; (2) assisted auto-placement — greedy + constraint-checking placement honoring hard constraints and scoring soft constraints; officer accepts/adjusts. (Full optimization solver = future enhancement.)
- **Hard constraints (block save):** lecturer double-booking; room double-booking; room capacity < section capacity; room type mismatch (lab course → lab room); lecturer availability block violation; campus travel impossibility (same lecturer, consecutive slots, different campuses within `travel.minGapMinutes`).
- **Soft constraints (scored warnings):** cohort compactness (minimize gaps for same batch-level student group), lecturer preference windows, lunch-window protection, max consecutive teaching hours, exam-slot proximity.
- **Cohort clash protection:** sections of mandatory same-level courses of the same batch must not overlap (hard); electives overlap allowed with warning.

## 8. Conflict Detection

Continuous validation service used by both timetable construction (supply) and student registration (demand):

```
checkConflicts(context) →
  [lecturerClash, roomClash, capacityViolation, availabilityViolation,
   cohortMandatoryClash, studentScheduleClash (Phase 5), examClash (Phase 10)]
```

Every violation returns structured reason (entities, times) for actionable UI messages. Conflict matrix report exportable per department before publication.

## 9. Timetable Publication

- Publication is **versioned** (`TimetableVersion: v1, v2…` per semester): publish action snapshots all slots, notifies affected parties, and exposes read APIs (student timetable in Phase 5 UI, lecturer timetable, room schedule).
- Post-publication changes only via change request **WF-TTB-CHANGE** (HOD → Registrar) with automatic **student-impact analysis** (list of enrolled students whose schedules break) and mandatory re-notification; changes create version v+1 with diff log.
- Exports: personal timetable (student/lecturer) PDF + iCal feed; room utilization grid; master timetable per department.

## 10. Capacity & Resource Planning

Room utilization report (hours used / available per room type & campus); peak-hour heatmap; section fill-rate live during registration (drives capacity increase / extra-section decisions via quick-add flow **[WF]**); lecturer load distribution equity report.

## 11. Screens

Term planning console; demand forecast grid; offering plan editor (course × sections matrix); lecturer assignment board (load meters inline); timetable grid (room / lecturer / cohort views, drag-drop, conflict badges); publication console (validation report + publish); change request queue; utilization dashboards.

## 12. Database Design

`CourseOffering`, `CourseSection`, `SectionCrossList`, `TimetableVersion`, `TimetableSlot`, `MeetingPatternTemplate`, `LecturerAvailability`, `LecturerCourseQualification`, `TeachingLoadRecord`, `TimetableChangeRequest`, `PreRegistrationIntent(StudentId, SemesterId, CourseId)`, lookups `DeliveryMode`, `WeekPattern`. (Room/Building under Phase 3.3.)

## 13. Business Rules (numbered)

- TTB-B-01 No section publishable without lecturer, room (unless online), and ≥1 timetable slot.
- TTB-B-02 Hard constraints can never be saved-over; soft constraints require explicit acknowledge.
- TTB-B-03 Section capacity changes after publication: increase allowed (room permitting); decrease never below `EnrolledCount`.
- TTB-B-04 Under-enrolled sections auto-flagged at add/drop close; cancellation requires student re-placement plan.
- TTB-B-05 Teaching load overload requires approval before assignment takes effect.
- TTB-B-06 All published versions retained; diffs auditable.

## 14. Notifications / Reports / Acceptance

- **Notifications:** offering approved, assignment issued (lecturer), timetable published (all cohorts), slot changed (only affected students + lecturer), section cancelled (guided re-registration link).
- **Reports:** offering plan vs demand, load report (per lecturer/department, incl. overload for payroll), utilization, conflict matrix, publication diff.
- **Acceptance:** TTB-A-01 double-booking a room/lecturer is impossible via API; TTB-A-02 publication notifies exactly the affected population; TTB-A-03 demand forecast reproduces the documented formula on seeded data; TTB-A-04 cohort mandatory-course clash blocked on seeded batch scenario.

## 15. Future Enhancements

Constraint-solver optimization (CP-SAT), exam timetabling reuse of engine, room-booking self-service for events, waitlist-driven auto section creation.

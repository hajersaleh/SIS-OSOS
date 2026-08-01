# Phase 10 — Assessment, Grading & Academic Records

## 1. Purpose

Define assessment structures per course, manage exams, capture and approve grades, compute GPA/CGPA under configurable scales, evaluate academic standing, and produce authoritative academic records (transcript engine already specified in Phase 5 §11 — this phase owns the data feeding it).

## 2. Actors

Lecturer (assessment setup, marks entry), HOD (moderation/approval), Registrar (publication, grade changes, standing runs), Exam Committee (scheduling, incident handling), Student (results view, appeals), Scheduler (GPA batch).

## 3. Assessment Setup

- Per section (template-able per course): `AssessmentPlan(SectionId, Status Draft/Approved/Locked)` with `AssessmentComponent(Name, TypeId: Quiz/Midterm/Assignment/Lab/Project/Final, WeightPct, MaxMark, DueDate?, IsFinalExam)`.
- Rules: weights must total 100%; final-exam weight within policy band (`assessment.finalWeightMin/Max`, e.g., 40–60%); plan approved by HOD before marks entry **[WF]**; approved plans lock structure — changes after marks exist require HOD approval with re-validation of entered marks.
- Component visibility to students configurable (continuous transparency of earned marks).

## 4. Exam Management

- Exam scheduling (midterm/final periods from semester calendar): `ExamSchedule(SemesterId, ExamTypeId)` → `ExamSession(CourseId/SectionId, Date, Start/End, RoomIds multi, SeatingCapacity, InvigilatorAssignments)`.
- Conflict detection reuses Phase 7 engine: no student sits two exams simultaneously (student-enrollment overlap check); max exams/day per student (policy) soft warning; room capacity & invigilator load checks.
- Seating plans (optional): auto-distribute students across rooms, printable invigilator lists; exam attendance per Phase 8 §3.4.
- Incident register: cheating/irregularity reports `ExamIncident(SessionId, StudentId, TypeId, Description, Status)` → disciplinary workflow **[WF]** with grade-hold flag until resolution.
- Make-up exams: eligibility via approved excuse (Phase 8 excuse engine) → make-up session scheduling → marks flow into the same component.

## 5. Grade Entry & Approval

```mermaid
flowchart TD
    A[Lecturer enters component marks<br/>grid or Excel-template import with validation] --> B[Auto-compute totals & letter grades<br/>per grading scale]
    B --> C[Lecturer submits section grade sheet]
    C --> D[HOD moderation - WF-ACA-GRADES<br/>distribution review, outlier flags]
    D -->|Return| A
    D -->|Approve| E[Registrar publication run<br/>per program/term batch]
    E --> F[Grades visible to students + GPA batch triggered]
    F --> G{Post-publication change?}
    G -->|Yes| H[Grade Change WF-ACA-GRADECHG<br/>Lecturer → HOD → Registrar, reason + evidence]
    H --> I[Republish + GPA recalc + audit + student notification]
```

- Entry validations: mark ∈ [0, MaxMark]; missing marks flagged (cannot submit incomplete sheet unless component excused/absent-coded); absent-in-final coding per Phase 8 policy (`F`/`I`).
- Distribution analytics at moderation: mean/median/σ, grade histogram vs department norms, flag rules (e.g., > x% A's) — advisory, not blocking (policy can make blocking).
- `Incomplete (I)` grade: allowed with justification + completion deadline (`incomplete.resolveWeeks`); auto-convert to F on expiry job unless resolved.

## 6. Grading Scales

- Configurable `GradingScale(Code, Name, ScopeLevel Institution/Faculty/Program)` with `GradingScaleBand(LetterGrade, MinPct, MaxPct, GradePoints, IsPassing, CountsInGPA, TranscriptRemark)`.
- Default seed (4.0 scale): A 90–100=4.0, A− 87–89.99=3.7, B+ 84–86.99=3.3, B 80–83.99=3.0, B− 77–79.99=2.7, C+ 74–76.99=2.3, C 70–73.99=2.0, C− 67–69.99=1.7, D+ 64–66.99=1.3, D 60–63.99=1.0, F <60=0.0. Administrative grades: `W` (withdrawn, no GPA), `I` (incomplete, no GPA until resolved), `TR` (transfer, credits only, no GPA per default policy), `AU` (audit), `DN` (attendance denial = 0.0), `P/NP` (pass/fail courses, credits only).
- Scale bound to student cohort at admission (scale changes never retroactive).

## 7. GPA / CGPA Calculation

```
TermGPA  = Σ(GradePoints_i × CreditHours_i) / Σ(CreditHours_i)      for CountsInGPA courses in term
CGPA     = Σ(GradePoints × CreditHours) over all counted attempts / Σ(CreditHours counted)
```

- **Repeat policy (configurable per institution):** `repeat.gpaPolicy = ReplaceHighest | ReplaceLatest | AverageAll` — default ReplaceHighest: only the best attempt counts in CGPA; all attempts remain on transcript flagged `R`. Earned credits counted once.
- Transfer credits: add to earned credits; excluded from CGPA (default; policy flag to include).
- Rounding: GPA to 2 decimals, round-half-up, applied only at final display (internal full precision).
- **GPA batch** runs at publication and term close, writing `StudentTermRecord(TermGPA, TermCredits)` and student cumulative fields; any grade change triggers targeted recalculation for that student (term + cumulative + standing re-evaluation).

## 8. Academic Standing

Evaluated at term close per policy cascade:

| Standing | Default rule |
|----------|-------------|
| Good Standing | CGPA ≥ 2.00 |
| Honors List (term) | TermGPA ≥ 3.7 and load ≥ policy min credits, no grade < B |
| Probation | CGPA < 2.00 → registration cap (≤ 12 cr), mandatory advisor approval |
| Continued Probation | 2nd consecutive term < 2.00 → committee review case (Phase 9) |
| Dismissal Candidate | `probation.maxConsecutiveTerms` (default 3) → WF dismissal confirmation (Phase 5 §8) |
| Reinstated | Post-petition; conditions recorded and monitored |

`StudentStandingHistory(StudentId, SemesterId, StandingId, CGPAAtEval, RuleSnapshot)`; standing drives Phase 5 registration rules and Phase 9 risk flags; all standing rules are policy data, not code.

## 9. Transcript Generation (data contract)

Transcript engine (Phase 5 §11) consumes: per-term enrollment+grade rows (incl. repeats flagged), term/cumulative GPA rows from `StudentTermRecord`, transfer credit block, standing/honors remarks per band visibility policy, conferral data. This phase guarantees: published grades only; sealed after conferral; every transcript-affecting change flows through audited workflows.

## 10. Screens

Assessment plan designer; marks entry grid (per component, keyboard-first, autosave, import/export); grade sheet submission & moderation console (distribution charts); publication console (batch by program/term, dry-run preview); grade change queue; exam scheduler (conflict badges); incident register; student results view (component-level where enabled, term cards, GPA trend chart); standing dashboard (registrar).

## 11. Database Design

`AssessmentPlan`, `AssessmentComponent`, `StudentAssessmentMark(ComponentId, StudentEnrollmentId, Mark, Status: Entered/Excused/Absent)`, `SectionGradeSheet(SectionId, Status: Open/Submitted/Approved/Published)`, `StudentCourseEnrollment` grade fields (Phase 5) + `GradeChangeRequest(EnrollmentId, FromGradeId, ToGradeId, Reason, EvidenceRef, WorkflowInstanceId)`, `GradingScale`, `GradingScaleBand`, `ExamSchedule`, `ExamSession`, `ExamSessionRoom`, `InvigilatorAssignment`, `ExamIncident`, `StudentStandingHistory`, lookups `AssessmentType`, `ExamType`, `IncidentType`, `AcademicStanding`.

## 12. Business Rules (numbered)

- ACA-B-01 Marks entry only within grade-entry window by the section lecturer (delegation audited).
- ACA-B-02 No grade visible to students before Registrar publication.
- ACA-B-03 Every post-publication change requires WF-ACA-GRADECHG with reason + evidence; before/after audited; student notified.
- ACA-B-04 Weights = 100% enforced; grade computed only from approved plans.
- ACA-B-05 GPA/CGPA are recomputed, never manually editable; manual override does not exist (corrections only through component marks or grade change).
- ACA-B-06 `I` grades auto-expire to F on deadline (job) with prior T-7d warning notification.
- ACA-B-07 Standing evaluation uses the policy snapshot of that term (rule changes not retroactive).

## 13. Notifications / Reports / Audit / Acceptance

- **Notifications:** grade sheet returned (lecturer), grades published (students), grade changed, incomplete deadline warning, standing letters (probation/honors — template per standing), dismissal-candidate alerts (student, advisor, registrar).
- **Reports:** grade distribution per section/course/department, pass-rate trends, GPA distribution per cohort, standing summary per term, grade change register (audit-sensitive), exam schedule & invigilation load, incident register.
- **Audit:** every mark write (bulk imports itemized), sheet submission/approval/publication, grade change chain, scale/plan changes, standing runs (rule snapshot stored).
- **Acceptance:** ACA-A-01 GPA engine matches hand-computed results across 25 seeded scenarios (repeats under all three policies, transfers, I/W/DN grades, P/NP); ACA-A-02 unpublished grades unreachable by any student-scope API; ACA-A-03 weight ≠ 100% blocks approval; ACA-A-04 grade change recomputes term + CGPA + standing and notifies within 1 min.

## 14. Future Enhancements

Rubric-based marking, LMS gradebook sync, outcome-based assessment (CLO/PLO attainment mapping for accreditation), online exam integration, moderation sampling workflows.

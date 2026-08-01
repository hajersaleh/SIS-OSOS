# Phase 3 — Master Data & Foundation Modules

**Common conventions for every module in this phase**

- **Screens:** each module gets the standard trio — *Register* (searchable, filterable, paginated data table with Excel/PDF export), *Detail/Edit form* (SweetAlert2 confirm on save/deactivate), *Audit view* (change history). Only deviations are documented per module.
- **Standard validations:** required fields enforced server-side; unique code per entity; no deactivation while active dependents exist (blocked with explanatory message); all FKs must reference `IsActive = 1` rows at creation time.
- **Standard workflow:** master data defaults to *direct save with audit* (no approval). Modules flagged **[WF]** route through the workflow engine (`Draft → Submitted → Under Review → Approved/Rejected/Cancelled`).
- **Standard tables:** every table has PK `<Name>Id INT IDENTITY`, standard audit columns, and `IsActive`. Lookup tables additionally have `Code (unique), NameEn, NameLocal, DisplayOrder`.
- **Access:** Super Admin — all; Administrator — all except security policies, integrations, and workflow definitions (view only unless delegated); Faculty/Student — read-only reference via dropdowns.

---

## 3.1 Academic Year

- **Purpose:** Defines the institutional academic cycle (e.g., 2026-2027) that anchors semesters, admissions, fee structures, and statistics.
- **Business rules:** Only one academic year flagged `IsCurrent`; years cannot overlap; cannot close a year with open semesters; closing a year is workflow-approved **[WF]** and locks all child transactions.
- **Fields:** Code (e.g., `AY2026`), NameEn/NameLocal, StartDate, EndDate, IsCurrent, Status (`Planned/Active/Closed`).
- **Validation:** StartDate < EndDate; no date-range overlap with existing years; Code unique.
- **Tables:** `AcademicYear`.

## 3.2 Semester

- **Purpose:** Terms within a year (Fall/Spring/Summer) carrying the operational calendar: registration windows, add/drop, withdrawal deadline, exams, grade publication.
- **Business rules:** Semester dates inside parent year; only one `IsCurrent` per campus; registration/add-drop/withdrawal windows validated in sequence (RegStart < RegEnd ≤ AddDropEnd < WithdrawDeadline < ExamStart); date changes after registration opens require approval **[WF]**; semester close runs end-of-term jobs (GPA batch, standing evaluation) and locks grade entry.
- **Fields:** AcademicYearId, Code (`2026FA`), NameEn/NameLocal, TermType (lookup: Fall/Spring/Summer/Intersession), StartDate, EndDate, RegistrationStart/End, AddDropEnd, WithdrawDeadline, ExamStart/End, GradeEntryDeadline, Status (`Planned/RegistrationOpen/InProgress/Exams/GradeEntry/Closed`).
- **Tables:** `Semester`, `SemesterCalendarEvent` (extensible key dates), lookup `TermType`.

## 3.3 Campus

- **Purpose:** Physical/virtual locations; scoping dimension for resources, sections, users, and reports.
- **Fields:** Code, NameEn/NameLocal, Address, City, CountryId, Phone, Email, TimeZone, IsMain.
- **Business rules:** Exactly one main campus; deactivation blocked while active sections/rooms/students reference it.
- **Tables:** `Campus`, `Building(CampusId, Code, Name)`, `Room(BuildingId, Code, Capacity, RoomTypeId, HasProjector…)`, lookup `RoomType`.

## 3.4 Faculty (College)

- **Purpose:** Top academic unit (e.g., Faculty of Engineering) owning departments and deanship positions.
- **Fields:** Code, NameEn/NameLocal, CampusId (nullable = multi-campus), DeanUserId, Email, Phone, EstablishedDate.
- **Business rules:** Dean must hold an active staff account; a faculty may operate on multiple campuses via `FacultyCampus` mapping; deactivation blocked with active departments.
- **Tables:** `Faculty`, `FacultyCampus`.

## 3.5 Department

- **Purpose:** Academic unit owning courses, programs, and teaching staff.
- **Fields:** FacultyId, Code, NameEn/NameLocal, HeadUserId, Email, Phone.
- **Business rules:** Course ownership at department level; head resolves as approver ("HOD") in workflows.
- **Tables:** `Department`.

## 3.6 Program

- **Purpose:** Credential offered (BSc Computer Science, MBA); anchor for study plans, admission requirements, and fee structures.
- **Fields:** DepartmentId, Code, NameEn/NameLocal, DegreeLevelId (lookup: Diploma/Bachelor/Master/PhD/Certificate), TotalCreditHours, NormalDurationSemesters, MaxDurationSemesters, ModeOfStudy (lookup: FullTime/PartTime/Evening/Online), AccreditationRef, CoordinatorUserId.
- **Business rules:** New program / program change requires approval **[WF]**; TotalCreditHours must equal the sum of its active study-plan requirements at plan approval time; admission requirements defined per program per intake (`ProgramAdmissionRequirement`: min GPA, certificate type, English score, interview flag).
- **Tables:** `Program`, `ProgramAdmissionRequirement`, lookups `DegreeLevel`, `ModeOfStudy`.

## 3.7 Major

- **Purpose:** Specialization within a program (e.g., CS → AI track); optional per program.
- **Fields:** ProgramId, Code, NameEn/NameLocal, MinCreditsBeforeDeclaration, IsDefault.
- **Business rules:** Student declares/changes major via workflow **[WF]**; declaration allowed only after MinCredits earned; change of major re-maps the student to the target study plan with credit re-evaluation.
- **Tables:** `Major`.

## 3.8 Study Plan

- **Purpose:** Versioned curriculum: the courses, categories, and rules a cohort must complete to graduate. The contract used by degree audit.
- **Structure:** Plan → Requirement Categories (University Req / College Req / Major Core / Major Elective / Free Elective) → Course mappings, plus level/semester template (suggested sequence).
- **Fields (plan):** ProgramId, MajorId (nullable), VersionCode (`CS-2026v1`), EffectiveFromYearId, TotalCredits, MinCGPA, Status (`Draft/Approved/Archived`).
- **Fields (category):** StudyPlanId, CategoryType (lookup), NameEn, RequiredCredits, MinCourses.
- **Fields (course map):** CategoryId, CourseId, IsMandatory, LevelNo, SemesterNo (template placement).
- **Business rules:** Approval required before assignment to batches **[WF]**; approved plans are immutable — changes create a new version; a student is bound to one plan version (via batch or individual assignment); sum of category credits = plan TotalCredits; prerequisites validated to be schedulable (no cycles, prerequisite appears in an earlier level).
- **Tables:** `StudyPlan`, `StudyPlanCategory`, `StudyPlanCourse`, lookup `RequirementCategoryType`. (Course master itself: `Course(DepartmentId, Code, NameEn/NameLocal, CreditHours, ContactHours, CourseLevelId, Description)`, `CoursePrerequisite(CourseId, PrerequisiteCourseId, MinGrade, IsCorequisite)`.)

## 3.9 Batch

- **Purpose:** Admission cohort (e.g., CS Fall-2026 intake) binding students to a study-plan version and default fee structure.
- **Fields:** ProgramId, MajorId?, CampusId, AcademicYearId, SemesterId (intake term), Code, StudyPlanId, FeeStructureId, MaxIntake.
- **Business rules:** Batch's study plan must be Approved; intake cap warns (not blocks) admissions; batch cannot change study plan after first enrollment (individual student plan changes go through credit-transfer evaluation instead).
- **Tables:** `Batch`.

## 3.10 Nationality (and shared demographic lookups)

- **Purpose:** ISO-based country/nationality master for applicants, students, sponsors, and statistical returns.
- **Fields:** Code (ISO-3166 alpha-3), NameEn/NameLocal, NationalityNameEn/Local, DisplayOrder.
- **Business rules:** Seeded from ISO; codes immutable; used by government reporting — deactivation only, never delete.
- **Tables:** `Country` (single table serving both country and nationality). Related demographic lookups defined here once: `Gender`, `MaritalStatus`, `Religion` (optional per deployment policy), `IdentificationType` (National ID/Passport/Iqama), `HighSchoolCertificateType`, `EnglishTestType`, `Relationship` (guardian), `City`.

## 3.11 Sponsor

- **Purpose:** External funding parties (government body, employer, foundation) that pay all or part of student fees.
- **Fields:** Code, NameEn/NameLocal, SponsorTypeId (lookup: Government/Corporate/NGO/Individual), ContactPerson, Email, Phone, Address, CountryId, TaxRegistrationNo, BillingAddress, PaymentTermsDays, CreditLimit, Status.
- **Business rules:** Sponsor creation approved by Finance **[WF]**; a sponsor must have ≥1 active contract before students can be linked; credit-limit breach flags new sponsorships for review; sponsors are financial parties → sponsor-facing tables carry ERP posting columns.
- **Tables:** `Sponsor`, `SponsorContract(SponsorId, ContractNo, StartDate, EndDate, MaxStudents, MaxAmount, CoverageRuleset, Status)`, lookup `SponsorType`. (Coverage rules detailed in Phase 6.)

## 3.12 Organization

- **Purpose:** Partner organizations whose affiliation grants employees/members admission discounts (distinct from sponsors: organizations *entitle discounts*; sponsors *pay bills*).
- **Fields:** Code, NameEn/NameLocal, OrganizationTypeId, ContactPerson, Email, Phone, AgreementRefNo, AgreementStart/End.
- **Business rules:** Discount entitlement requires an active agreement window; applicant claims affiliation with proof document → verified during admission; one organization discount per student per term (no stacking unless policy allows).
- **Tables:** `Organization`, `OrganizationDiscountAgreement(OrganizationId, DiscountId, StartDate, EndDate, MaxBeneficiaries)`, lookup `OrganizationType`.

## 3.13 Fee Categories

- **Purpose:** Classification of every billable item (Tuition, Registration, Lab, Exam, Transcript, Late Fine…) — the chart-of-accounts bridge to ERP.
- **Fields:** Code, NameEn/NameLocal, FeeNature (`Recurring/OneTime/PerService/Penalty`), GLAccountCode, TaxCode, IsRefundable, IsDiscountable, IsSponsorCoverable.
- **Business rules:** GL account mandatory (ERP posting depends on it); flags drive downstream behavior (discount engine skips `IsDiscountable=0`; sponsor engine skips `IsSponsorCoverable=0`); changes to GL mapping approved by Finance **[WF]**.
- **Tables:** `FeeCategory`. (Fee structures/items priced per program/term in Phase 6: `FeeStructure`, `FeeStructureItem`.)

## 3.14 Discounts

- **Purpose:** Master of all price reductions: sibling, staff, early-bird, organization, merit.
- **Fields:** Code, NameEn/NameLocal, DiscountTypeId (lookup: Percentage/FixedAmount), Value, AppliesToFeeCategoryId (nullable = all discountable), MaxAmountPerTerm, RequiresProofDocument, RequiresApproval, ValidFrom/To, IsStackable.
- **Business rules:** Percentage 0–100; application of a `RequiresApproval` discount to a student routes **[WF]** to Finance; non-stackable discounts conflict-checked at billing time (highest single discount wins by default policy); every applied discount snapshots value at time of application (later master changes don't retro-apply).
- **Tables:** `Discount`, `StudentDiscount(StudentId, DiscountId, SemesterId, SnapshotValue, ProofDocumentId, Status)`, lookup `DiscountType`.

## 3.15 Payment Plans

- **Purpose:** Installment templates letting students pay invoices across scheduled dates.
- **Fields:** Code, NameEn, InstallmentCount, schedule lines (`SeqNo, PercentOrAmount, OffsetDaysFromTermStart`), DownPaymentPercent, LateFeePolicyId, EligibilityRule (min CGPA / no prior default), RequiresApproval.
- **Business rules:** Installment percentages must total 100%; granting a plan to a student **[WF]** (Finance approval when RequiresApproval); default on an installment triggers dunning + registration hold per policy; plan cannot be granted on invoices already overdue.
- **Tables:** `PaymentPlan`, `PaymentPlanInstallmentTemplate`, `StudentPaymentPlan`, `StudentPaymentPlanInstallment(DueDate, Amount, Status: Pending/Paid/Overdue/Waived)`.

## 3.16 Users

- **Purpose:** Account management for all actor types; `AppUser` is the identity record, linked to a person record (`Student` or `StaffMember`) via `LinkedEntityId + UserType`.
- **Fields:** Username, Email, MobileNo, PasswordHash, UserType (`SuperAdmin/Administrator/Faculty/Student/System`), LinkedEntityId, MustChangePassword, MFAEnabled, MFASecret (encrypted), LastLoginAt, FailedLoginCount, LockedUntil, PreferredLanguage.
- **Business rules:** Student accounts auto-provisioned on enrollment (username = student number); staff accounts created by admins or HR sync; email + username unique; self-deactivation blocked; deactivating a user cancels their pending workflow tasks (reassigned by escalation rule); password policy and lockout from `SecurityPolicy`.
- **Screens:** user register, create/edit, role assignment, campus-scope assignment, reset password (forces change), unlock, impersonation (Super Admin only, fully audited, no financial actions while impersonating).
- **Tables:** `AppUser`, `UserRole`, `UserCampusScope`, `RefreshToken`, `LoginAudit(UserId, Result, IP, UserAgent, At)`.

## 3.17 Roles

- **Purpose:** Named permission bundles (Registrar, Admission Officer, Cashier, Dean, Advisor…). Seeded with the four system archetypes; unlimited custom roles.
- **Fields:** Code, NameEn, Description, IsSystemRole.
- **Business rules:** System roles cannot be deleted or stripped of core permissions; role changes take effect on next token refresh (≤15 min); role deletion blocked while users assigned; every role membership change audited.
- **Tables:** `Role`, `RolePermission`.

## 3.18 Permissions

- **Purpose:** Atomic capability catalogue: `Resource × Action` (e.g., `admission.application: approve`). Enforced at API middleware and re-checked in services for sensitive actions.
- **Fields:** Code (`module.resource.action`), Module, Resource, Action (`view/create/update/deactivate/approve/export/post/override`), Description.
- **Business rules:** Permission catalogue is seeded by developers per release (migration-managed) — not user-editable; UI menu nodes map to permissions (`MenuItem.RequiredPermissionCode`); a **permission matrix report** (role × permission grid, exportable) is a mandatory deliverable screen.
- **Tables:** `Permission`, `MenuItem(ParentId, Title, Route, Icon, RequiredPermissionCode, DisplayOrder)`.

## 3.19 Policies

- **Purpose:** Central store for tunable institutional rules read by services at runtime — no policy in code.
- **Categories & example keys:** Security (`password.minLength`, `session.idleTimeoutMin`, `mfa.required`), Academic (`gpa.scale=4.0`, `probation.cgpaThreshold=2.0`, `maxCreditsPerTerm.regular=18`, `attendance.denialThresholdPct=25`), Financial (`lateFee.graceDays`, `refund.scheduleCode`), Admission (`offer.expiryDays=14`), Registration (`addDrop.maxDrops`).
- **Fields:** PolicyKey, Category, ValueType (`int/decimal/bool/string/json`), Value, ScopeLevel (`Institution/Campus/Faculty/Program`), ScopeRefId, EffectiveFrom/To.
- **Business rules:** Cascade resolution most-specific-scope-wins; changes to Academic/Financial policies **[WF]**; every read is cached (Redis) with change invalidation; policy history retained (effective-dated rows, never overwritten).
- **Tables:** `SystemPolicy`.

## 3.20 Workflow Setup

- **Purpose:** Administration screens for the Phase-2 workflow engine: define workflows, steps, approver resolution, SLAs, and monitor instances.
- **Screens:** workflow definition register; step designer (ordered list editor with approver-type picker, quorum, SLA hours, escalation, conditional-skip expression builder); version activation (with validation report); instance monitor (filter by module/status/overdue, with Super Admin override); delegation manager (user delegates approvals for a date range); SLA dashboard (aging buckets per step).
- **Business rules:** Definition must validate before activation (≥1 step, terminal reachability, resolvable approvers); activating version N+1 leaves in-flight instances on version N; deleting definitions is prohibited — deactivate only; delegation cannot chain (a delegate cannot re-delegate); override requires reason text and notifies original approvers.
- **Tables:** `WorkflowDefinition`, `WorkflowStep`, `WorkflowStepApprover`, `WorkflowInstance`, `WorkflowAction`, `WorkflowDelegation(FromUserId, ToUserId, StartDate, EndDate, Module?)`.

---

## Seeded Workflow Definitions (initial catalogue)

| Code | Entity | Default steps |
|------|--------|---------------|
| WF-ADM-APP | AdmissionApplication | Admission Officer → (conditional: Sponsorship Verification) → Admission Manager |
| WF-ADM-OFFER | OfferLetter | Admission Manager |
| WF-STU-REG | RegistrationApprovalBatch | Advisor → (conditional: Finance hold check) |
| WF-STU-STATUS | StudentStatusChange (withdrawal, leave) | Advisor → Registrar → (Finance if refund) |
| WF-FIN-DISC | StudentDiscount | Finance Officer → Finance Manager |
| WF-FIN-REFUND | RefundRequest | Finance Officer → Finance Manager → (CFO if > threshold) |
| WF-FIN-SPON | SponsorshipLink | Sponsorship Officer → Finance Manager |
| WF-ACA-GRADECHG | GradeChange | Course Lecturer → HOD → Registrar |
| WF-ACA-PLAN | StudyPlan | HOD → Dean → Academic Council |
| WF-GRD-CLEAR | GraduationClearance | Department → Library/Finance/Registrar (parallel) → Dean |
| WF-CRT-TRANSFER | CreditTransfer | Course Dept Evaluator → HOD → Registrar |

All routable, editable, and extensible via Workflow Setup — this table is seed data, not code.

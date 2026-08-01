# Phase 4 — Admission Management Module

> The admission mind maps / swim lanes referenced in the brief were not present in the repository. The flows below follow standard international admission practice and the funding variants named in the brief (self-funded, fully sponsored, partially sponsored, organization discounts). **Validate each swim lane against institutional process maps during review.**

## 1. Purpose

Manage the applicant journey end-to-end: account creation, online application, document submission, eligibility review, funding verification (self/sponsor/organization), offer issuance and acceptance, admission fee payment, and hand-off to Student Management for enrollment.

## 2. Business Objectives

- Application-to-offer ≤ 5 working days; zero paper.
- Configurable intake requirements per program/term; no code change per admission cycle.
- Correct funding classification at admission time so billing is right from the first invoice.

## 3. Actors

Applicant (pre-student, self-registered account), Admission Officer, Admission Manager, Sponsorship/Finance Officer (funding verification), Registrar (final admit), Workflow Engine, Notification Engine.

## 4. User Stories (selection)

| ID | Story |
|----|-------|
| ADM-US-01 | As an applicant, I create an account with email/mobile OTP verification so I can apply online. |
| ADM-US-02 | As an applicant, I complete a multi-step application (personal, education, program choices, funding, documents) with save-as-draft. |
| ADM-US-03 | As an applicant, I track my application status and respond to "return for correction" requests. |
| ADM-US-04 | As an admission officer, I work a queue sorted by SLA, verify documents against a checklist, and approve/reject/return with comments. |
| ADM-US-05 | As a sponsorship officer, I verify sponsor letters and link the application to an active sponsor contract before admission is finalized. |
| ADM-US-06 | As an admission manager, I issue offer letters (with expiry) in bulk and monitor acceptance rates. |
| ADM-US-07 | As an applicant, I accept my offer and pay the admission/seat fee online to confirm my seat. |
| ADM-US-08 | As a registrar, I convert confirmed admits into enrolled students with auto-generated student numbers. |

## 5. Functional Requirements

| ID | Requirement |
|----|-------------|
| ADM-F-01 | Applicant self-registration with email + mobile OTP verification; CAPTCHA; duplicate detection on national ID/passport + email. |
| ADM-F-02 | Multi-step application wizard: (1) Personal & contact (2) Guardian (3) Education history + certificates (4) Program choices — up to 3 ranked (5) Funding type declaration (6) Document upload (7) Declaration & submit. Save-as-draft at every step; resume later. |
| ADM-F-03 | Application number auto-generated from `NumberingScheme` (e.g., `APP-2026-000123`) at submission. |
| ADM-F-04 | Program-specific requirement evaluation: min GPA / certificate type / English score / interview flag pulled from `ProgramAdmissionRequirement`; auto-flag "Meets / Does not meet / Needs review". |
| ADM-F-05 | Document checklist per program + funding type; per-document verification status (`Pending/Verified/Rejected`) with reviewer + timestamp. |
| ADM-F-06 | Funding classification: `SelfFunded`, `FullySponsored`, `PartiallySponsored` (+ optional `OrganizationDiscount` claim orthogonal to funding). Each variant adds required documents and a verification step (see §7). |
| ADM-F-07 | Workflow-driven review (WF-ADM-APP) with return-for-correction loop back to the applicant (max N return cycles, policy). |
| ADM-F-08 | Conditional offers supported (`Offer Type: Unconditional/Conditional`, with condition text, e.g., "final transcript required"). |
| ADM-F-09 | Offer letter generation (SSRS template, numbered `OFR-…`), expiry from policy `offer.expiryDays`; auto-expire job; extend-expiry action **[WF]**. |
| ADM-F-10 | Offer acceptance online + admission fee invoice generation + payment gateway checkout; seat confirmed only on payment success (policy can waive fee for fully sponsored). |
| ADM-F-11 | Conversion to student: creates `Student` (number from scheme), links batch, provisions portal account, carries funding/discount links to Finance. |
| ADM-F-12 | Waitlist per program intake with ranked auto-promotion when seats free. |
| ADM-F-13 | Bulk actions: bulk offer issue, bulk reject with reason, bulk notification. |
| ADM-F-14 | Full applicant communication log (every email/SMS visible on the application record). |

## 6. Admission Workflow (master swim lane)

```mermaid
flowchart TD
    A[Applicant: Create account + verify OTP] --> B[Fill application - draft]
    B --> C{Submit}
    C --> D[System: assign APP number,<br/>auto-evaluate requirements,<br/>start WF-ADM-APP]
    D --> E[Admission Officer: document & eligibility review]
    E -->|Return for correction| B
    E -->|Reject| X1[Rejected + notification with reason]
    E -->|Approve| F{Funding type?}
    F -->|Self-funded| H[Admission Manager review]
    F -->|Fully/Partially sponsored| G[Sponsorship Officer:<br/>verify sponsor letter,<br/>link SponsorContract, set coverage]
    G -->|Verification failed| E2[Return: reclassify as self-funded<br/>or return to applicant]
    G -->|Verified| H
    F -->|Organization discount claimed| G2[Verify org affiliation proof<br/>+ active agreement] --> H
    H -->|Reject| X1
    H -->|Approve| I[Generate Offer Letter<br/>OFR number + expiry]
    I --> J{Applicant response}
    J -->|Expire| X2[Offer Expired → waitlist promotion]
    J -->|Decline| X3[Declined]
    J -->|Accept| K[Admission fee invoice<br/>+ online payment]
    K -->|Paid / waived| L[Seat Confirmed]
    L --> M[Registrar: convert to Student<br/>student number + portal account]
    M --> N[Hand-off: Enrollment - Phase 5<br/>+ funding links to Finance - Phase 6]
```

## 7. Funding Variants — rules and edge cases

### 7.1 Self-Funded
- Default path; applicant (or guardian) is the bill-to party.
- Edge cases: guardian as payer requires guardian ID document; payment plan requests deferred to post-enrollment.

### 7.2 Fully Sponsored
- Required: sponsor letter (document type `SponsorLetter`) naming the applicant, program, and coverage period.
- Sponsorship Officer links application → active `SponsorContract`; checks `MaxStudents`/`MaxAmount` headroom; sets coverage = 100% of `IsSponsorCoverable` fee categories.
- Business rules: expired/over-limit contract blocks linking (escalate to Finance Manager); admission fee handling per contract (`SponsorPaysAdmissionFee` flag); if sponsor withdraws before enrollment → application reverts to self-funded with applicant consent, else cancelled.
- Edge cases: sponsor letter covers a different program than applied → return; letter validity shorter than program duration → conditional sponsorship flagged for annual renewal.

### 7.3 Partially Sponsored
- Same verification as fully sponsored plus explicit **coverage definition**: percentage split (e.g., 60/40), fixed amount per term, or per-fee-category matrix — stored on the sponsorship link, consumed by billing (Phase 6).
- Rules: student remains liable for the uncovered remainder; both parties invoiced at billing time; coverage change mid-program is workflow-approved and forward-effective only.

### 7.4 Organization Discounts
- Orthogonal claim: applicant declares affiliation (employee/dependent/member) + proof document.
- Verified against `OrganizationDiscountAgreement` (active window, `MaxBeneficiaries` headroom).
- Rules: discount is recorded as `StudentDiscount` at conversion, applied at billing; **no stacking** with sponsorship on the same fee portion — discount applies only to the student-liable share; one org discount per student.

## 8. Screen Specifications

| Screen | Actor | Key elements |
|--------|-------|--------------|
| Applicant registration | Applicant | Email, mobile, password, OTP verify; SweetAlert2 success |
| Application wizard (7 steps) | Applicant | Stepper UI, per-step validation, autosave, document dropzone (PDF/JPG/PNG ≤ 5 MB each, configurable), review-before-submit summary |
| Applicant status tracker | Applicant | Timeline of workflow states, outstanding actions, offer panel with Accept/Decline, payment button |
| Admission work queue | Officer | Data table: APP no, name, program, funding type, status, SLA age (color-coded), assigned-to; filters + bulk select |
| Application review | Officer | Tabbed detail (personal/education/funding/documents/comm-log/audit); per-document Verify/Reject; requirement auto-check panel; workflow action bar (Approve/Reject/Return with mandatory comment on Reject/Return) |
| Sponsorship verification | Sponsorship Officer | Sponsor picker (active contracts with headroom shown), coverage editor (%, amount, category matrix), letter viewer |
| Offer management | Manager | Offer register, bulk issue, expiry monitor, extend action, acceptance-rate KPI cards |
| Intake dashboard | Manager | Funnel (Applied→Reviewed→Offered→Accepted→Confirmed→Enrolled), per program/campus, export |

## 9. Validation Rules (selection)

- National ID/passport: format per `IdentificationType`; uniqueness across applications in the same intake (duplicate → merge/reject flow).
- DOB: age between policy bounds (`admission.minAge`/`maxAge`).
- Education: graduation year ≤ current year; GPA within scale of certificate type.
- Program choices: 1–3 distinct programs, applicant must meet at least the "needs review" band for choice 1.
- Documents: mandatory set complete before submit; file type/size enforced server-side; virus scan hook.
- Funding: sponsored applications cannot be approved until sponsorship verification step completes.

## 10. Database Design

| Table | Key columns (beyond standard audit) |
|-------|------------------------------------|
| `Applicant` | ApplicantId, Email, MobileNo, NationalId, IdentificationTypeId, PasswordHash (pre-student account), OTP fields |
| `AdmissionApplication` | ApplicationNo, ApplicantId, AcademicYearId, SemesterId, CampusId, Status, FundingTypeId, SubmittedAt, DecisionAt, WaitlistRank |
| `ApplicationProgramChoice` | ApplicationId, ProgramId, MajorId?, Rank, RequirementEvalResult |
| `ApplicationEducation` | ApplicationId, CertificateTypeId, Institution, CountryId, GraduationYear, GPA, GPAScale |
| `ApplicationGuardian` | ApplicationId, Name, RelationshipId, Phone, Email, IsFinanciallyResponsible |
| `ApplicationDocument` | ApplicationId, DocumentTypeId, FileRef, VerificationStatus, VerifiedBy, VerifiedAt, RejectReason |
| `ApplicationSponsorship` | ApplicationId, SponsorContractId, CoverageMode (`Full/Percent/Amount/Matrix`), CoveragePercent?, CoverageAmount?, Status |
| `ApplicationSponsorshipCoverageItem` | ApplicationSponsorshipId, FeeCategoryId, Percent/Amount |
| `ApplicationOrganizationClaim` | ApplicationId, OrganizationId, AffiliationType, ProofDocumentId, VerificationStatus |
| `OfferLetter` | OfferNo, ApplicationId, OfferTypeId (Cond/Uncond), ConditionText, IssueDate, ExpiryDate, Status (`Issued/Accepted/Declined/Expired/Withdrawn`), AcceptedAt |
| Lookups | `FundingType`, `DocumentType`, `OfferType`, `ApplicationStatus` |
| Audit | `AdmissionAuditLog` (or module rows in central `AuditLog`) |

## 11. Notifications (template-driven; Email + SMS + in-system)

| Event | Template placeholders |
|-------|----------------------|
| Account verified / OTP | `{{OTP}}` |
| Application submitted | `{{ApplicantName}} {{ApplicationNumber}}` |
| Returned for correction | `{{ApplicationNumber}} {{ReturnReason}} {{Deadline}}` |
| Decision (offer/reject/waitlist) | `{{ApplicationNumber}} {{Decision}}` |
| Offer issued | `{{OfferNumber}} {{ExpiryDate}} {{AcceptUrl}}` |
| Offer expiry reminder (T-3 days, job) | `{{OfferNumber}} {{ExpiryDate}}` |
| Payment received / seat confirmed | `{{ReceiptNumber}} {{ProgramName}}` |
| Student account created | `{{StudentNumber}} {{PortalUrl}}` |
| Sponsor link confirmed (to sponsor contact) | `{{SponsorName}} {{StudentName}} {{CoverageSummary}}` |

## 12. Approval Flows & Setup

- `WF-ADM-APP`: Officer → (conditional step `FundingType != SelfFunded` → Sponsorship Verification) → Admission Manager. Quorum: single approver per step; SLA 2 working days/step; escalation to Manager.
- `WF-ADM-OFFER`: Manager approval for out-of-band offers (requirement overrides) with mandatory justification; standard offers auto-issue on application approval.
- All steps reconfigurable in Workflow Setup (Phase 3.20); nothing hardcoded.

## 13. Edge Cases

1. Duplicate applicant (same national ID, new email) → duplicate-merge queue; block dual offers.
2. Applicant edits after submission → blocked; only via return-for-correction.
3. Offer accepted but payment fails/abandoned → seat held for `payment.holdHours`, then offer reverts to Issued until expiry.
4. Intake cap reached mid-approval → approvals proceed to waitlist with rank; auto-promotion on declines/expiries.
5. Program closed after applications received → bulk redirect to alternate choice or refund path, with notification.
6. Sponsor contract exhausts `MaxAmount` between verification and enrollment → re-verification gate at conversion.
7. Under-18 applicant → guardian consent document mandatory.
8. Returned application not corrected within deadline → auto-cancel job with notification.

## 14. Reports & Audit

- Applications register (by status/program/funding/campus/date), funnel conversion, SLA aging, document verification workload, offer acceptance rate, waitlist report, sponsor-verification register.
- Audit: every status transition, document verification decision, requirement override, offer issue/extend/withdraw, and conversion event logged with actor + before/after.

## 15. Acceptance Criteria (selection)

- ADM-A-01: Applicant completes application on mobile browser in ≤ 15 min with all validations client- and server-side.
- ADM-A-02: Submission generates APP number per configured scheme and starts WF-ADM-APP; visible in officer queue ≤ 5 s.
- ADM-A-03: Sponsored application cannot reach Manager step without completed sponsorship verification (tested for both sponsor variants).
- ADM-A-04: Offer expiry job expires offers at midnight of expiry and promotes waitlist rank 1.
- ADM-A-05: Conversion creates student number matching `NumberingScheme` format and provisions login; funding links visible in Finance.

## 16. Future Enhancements

Agent/recruiter portal, application fee variants per program, AI document pre-checks, interview scheduling integration (uses Phase 9 appointment engine), multi-intake rolling admissions.

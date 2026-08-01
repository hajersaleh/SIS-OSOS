# Phase 6 — Finance & Sponsorship Module

> Sponsorship/discount swim lanes were not supplied in-repo; flows follow the funding model established in Phase 4 (§7) and standard AR practice. All financial tables carry `PostingStatus, ERPIntegrationStatus, ERPReferenceNumber` in addition to standard audit columns.

## 1. Purpose

Complete student receivables cycle: fee configuration, automatic billing at registration, invoicing (student + sponsor), online payments and receipting, discounts, sponsorships, scholarships, refunds, dunning, and ERP posting — with full auditability and accounting integrity.

## 2. Business Objectives

- Zero manual invoice computation: billing derives entirely from fee structures + funding links.
- Correct split billing for partially sponsored students on day one.
- Daily reconciliation to payment gateway and ERP with an exception queue, not spreadsheets.

## 3. Actors

Student/Guardian, Finance Officer, Cashier, Finance Manager, CFO (thresholds), Sponsorship Officer, Sponsor (external bill-to), Payment Gateway (system), ERP (system), Scheduler.

## 4. Fee Setup

- **FeeStructure**: priced catalogue per (Program × AcademicYear × Campus × StudentCategory[Domestic/International]) with lines `FeeStructureItem(FeeCategoryId, Amount, Basis: PerTerm/PerCreditHour/OneTime/PerService, TriggerEvent: Enrollment/Registration/ServiceRequest)`.
- Versioned and effective-dated; changes **[WF]** (Finance Manager); a batch binds to one structure — existing students keep their admitted structure (grandfathering) unless policy says current-year pricing.
- Per-credit tuition computed at registration commit: `Σ(enrolled credit hours) × rate`; recalculated by add/drop adjustments (delta invoicing/credit notes, never in-place edits).

## 5. Billing & Invoices

```mermaid
flowchart TD
    A[Registration commit - Phase 5] --> B[Billing Event queued]
    B --> C[Billing Service: resolve fee structure items<br/>for trigger = Registration]
    C --> D[Apply Discount Engine<br/>StudentDiscount snapshots, stacking policy]
    D --> E[Apply Sponsorship Split<br/>coverage mode: Full / Percent / Amount / Matrix]
    E --> F1[Student Invoice - liable share]
    E --> F2[Sponsor Billing Item - sponsor share<br/>accumulates to periodic Sponsor Invoice]
    F1 --> G[Notification: invoice issued + due date]
    F1 --> H{Payment plan?}
    H -->|Yes| I[Installment schedule generated]
    F2 --> J[Sponsor Invoice run - monthly/term batch<br/>per contract billing frequency]
```

**Invoice rules:**
- Invoice number from `NumberingScheme` (`INV-2026-000001`); immutable once issued — corrections via `CreditNote`/`DebitNote` only.
- Lines carry FeeCategory, quantity, unit amount, discount amount (with source discount ref), sponsor-covered amount, tax, net.
- Due date = issue + `invoice.dueDays` (policy) or installment schedule.
- Statuses: `Draft → Issued → PartiallyPaid → Paid | Overdue | Cancelled(Credit-noted)`.
- Add/drop adjustments produce delta documents referencing the original invoice.

## 6. Online Payments & Payment Gateway

- Checkout from portal: select open invoices/installments → gateway hosted page (redirect or iframe per gateway adapter) → callback.
- **Idempotent callback handling** keyed by gateway transaction ID; signature verification; out-of-order and duplicate callbacks safe.
- `PaymentTransaction` states: `Initiated → Pending → Success | Failed | Abandoned | Reversed`; success generates `Receipt` (numbered) and allocates to invoices (oldest-due-first or user-selected).
- Cashier module for on-campus payments (cash/card/cheque/bank transfer) with shift open/close and cash reconciliation report.
- Daily settlement reconciliation job: gateway settlement file vs `PaymentTransaction`; mismatches → exception queue.
- Refunds: request **WF-FIN-REFUND** (Officer → Manager → CFO if > threshold) → gateway refund API or bank transfer → `Refund` doc linked to receipt; refund amount per refund schedule (policy table by withdrawal week).

## 7. Discounts (operational flow)

Entitlement recorded (`StudentDiscount`, from admission org-claims or later application with proof) → approval if required **WF-FIN-DISC** → discount engine applies at each billing event to `IsDiscountable` categories → applied amounts snapshotted on invoice lines. Stacking per `IsStackable` matrix; default policy: best single discount. Expiry via `ValidTo`; revocation is forward-only (issued invoices unaffected; claw-back via debit note requires Manager approval).

## 8. Sponsorship (operational flow)

- `StudentSponsorship(StudentId, SponsorContractId, CoverageMode, %, Amount, CategoryMatrix, StartTermId, EndTermId, Status)` — created from admission link or new request **WF-FIN-SPON**.
- At billing: sponsor share computed per coverage mode against `IsSponsorCoverable` categories, capped by contract `MaxAmount` headroom (headroom check atomic; shortfall spills to student share with notification).
- **Sponsor invoices**: batch run per contract frequency (monthly/term) aggregating `SponsorBillingItem`s per sponsor → `SponsorInvoice` (numbered, SSRS document, student roster annex) → dispatched (email R1) → sponsor payment recorded and allocated → aging tracked; overdue sponsor balance can trigger contract review flag (never blocks student mid-term per default policy — configurable).
- Mid-term sponsor withdrawal: coverage terminated forward-effective; remaining term liability policy: institution decision flag (`transferToStudent | absorb`) captured on termination action **[WF]**.
- Renewal management: contracts nearing `EndDate` surfaced on Sponsorship dashboard; sponsored students of expiring contracts listed for re-verification.

## 9. Scholarships

Distinct from discounts (funded awards with obligations): `Scholarship(Code, Name, FundingSourceId [internal/sponsor], CoverageMode, Criteria: minCGPA, credit-load, renewal rules)` → award **[WF]** (`StudentScholarship`) → applied as billing credit like sponsorship (funding source drives GL) → **renewal evaluation job** each term end (CGPA check) → auto-suspend with notification + appeal workflow. Scholarship register + disbursement report per funding source.

## 10. Accounting Impact & ERP Integration

| SIS document | Accounting effect (posted to ERP) |
|---|---|
| Student invoice | DR Student AR / CR Revenue (per FeeCategory GL) + tax |
| Sponsor billing split | DR Sponsor AR / CR Revenue (sponsor share at invoice time) |
| Discount / scholarship (internal) | DR Discount/Scholarship expense (contra-revenue per policy) / CR Student AR |
| Receipt | DR Bank-Gateway clearing / CR Student or Sponsor AR |
| Credit note | Reverse of invoice lines |
| Refund | DR Student AR (or refund clearing) / CR Bank |

- Posting job: batches `Unposted` documents past cut-off → ERP adapter (API or staging table) → sets `PostingStatus=Posted` + `ERPReferenceNumber`, or `Failed` → exception work queue with retry; **no document is editable after posting**; reversals only via contra-documents.
- Period close: Finance Manager closes SIS financial period → blocks back-dated documents; unposted-document checklist must be empty.

## 11. Approval Workflows (seeded, reconfigurable)

| Flow | Route | Notes |
|------|-------|-------|
| WF-FIN-DISC | Officer → Manager | Mandatory for `RequiresApproval` discounts |
| WF-FIN-SPON | Sponsorship Officer → Finance Manager | Coverage creation/change/termination |
| WF-FIN-REFUND | Officer → Manager → CFO (> threshold policy) | Reason + evidence required |
| WF-FIN-WAIVER | Officer → Manager | Late-fee/charge waivers, amount-capped per role |
| WF-FIN-PLAN | Officer (→ Manager if custom schedule) | Payment plan grants |
| WF-FIN-FEESTRUCT | Manager → CFO | Fee structure publication |

## 12. Screens

Student account statement (ledger view: invoices, receipts, credits, running balance); invoice register + detail; checkout/payment; cashier till; discount management; sponsorship console (contracts, headroom gauges, linked students, invoice runs); scholarship management; refund queue; dunning monitor (aging buckets, hold triggers, reminder history); ERP posting monitor (status funnel + exception queue); period close console.

## 13. Database Design (core tables)

`FeeStructure`, `FeeStructureItem`, `Invoice`, `InvoiceLine`, `CreditNote`/`DebitNote` (+lines), `PaymentTransaction`, `Receipt`, `ReceiptAllocation(ReceiptId, InvoiceId, Amount)`, `Refund`, `StudentDiscount`, `StudentSponsorship`, `StudentSponsorshipCoverageItem`, `SponsorBillingItem`, `SponsorInvoice`(+lines), `SponsorPayment`, `Scholarship`, `StudentScholarship`, `StudentPaymentPlan`(+installments, Phase 3.15), `DunningAction`, `FinancialPeriod`, `ERPPostingBatch`(+lines). Lookups: `PaymentMethod`, `RefundReason`, `WaiverReason`, `FundingSource`, `DunningLevel`.

Integrity rules: `Receipt.Amount = Σ ReceiptAllocation.Amount`; `Invoice.Balance = Total − allocations − credits` maintained by service (verified by nightly integrity job); all money `DECIMAL(18,2)`; currency single-tenant R1 (multi-currency out of scope).

## 14. Audit Requirements

Every financial document creation/cancellation, every allocation, every waiver/discount/sponsorship decision (with approver chain), every posting batch, every period close — logged immutably with actor, timestamp, before/after. Financial audit log rows are WORM (no update/delete grants; enforced by permissions + trigger guard). Cashier shift reports signed (user + timestamp) and retained.

## 15. Reports

Daily collection (by method/cashier/campus), AR aging (student & sponsor), revenue by program/term/category, discount & scholarship cost report, sponsor statement, refund register, dunning effectiveness, gateway reconciliation, ERP posting status, period close pack.

## 16. Acceptance Criteria (selection)

- FIN-A-01 Partially sponsored (60/40) registration of 15 credits produces one student invoice and one sponsor billing item whose sum equals the gross fee minus discounts, verified across the category matrix mode.
- FIN-A-02 Duplicate gateway callback creates exactly one receipt.
- FIN-A-03 Posted invoice rejects all mutation APIs; credit note path works and re-posts correctly.
- FIN-A-04 Add/drop mid-window generates correct delta documents; student balance matches manual computation in 12 seeded scenarios.
- FIN-A-05 Sponsor contract headroom exhaustion mid-billing spills residual to student invoice and notifies both parties.

## 17. Future Enhancements

Sponsor self-service portal, multi-currency, direct-debit mandates, installment auto-charge, revenue recognition schedules (deferred revenue by term progress).

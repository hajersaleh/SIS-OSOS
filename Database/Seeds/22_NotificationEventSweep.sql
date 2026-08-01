/*==============================================================================
  File      : Seeds/22_NotificationEventSweep.sql
  Purpose   : Close the notification-engine silent-delivery gap found by PRD
              audit round 2. notify(eventCode, ...) is a no-op when no
              NotificationRule row matches the code - no error, no log, nothing
              delivered. A sweep of every notify() call site in backend/src
              against dbo.NotificationRule found 8 emitted-but-unseeded events:

                ATT_DENIAL_CONFIRMED           attendance.service.js
                ATT_DENIAL_OVERTURNED          attendance.service.js
                COMMITTEE_CASE_OPENED          advisory.service.js
                DISCOUNT_APPROVED              discount.service.js
                DISCOUNT_REJECTED              discount.service.js
                FIN_DEBIT_NOTE_CANCELLED       debit-note.service.js
                PAYMENT_PLAN_GRANTED           payment-plan.service.js
                PAYMENT_PLAN_INSTALLMENT_PAID  payment-plan.service.js

              All 8 populate an explicit recipients array (the two payment-plan
              call sites were fixed in the same change to do so), so every rule
              below uses the EntityOwner resolver.

  Notes     : Idempotent (MERGE), follows Seeds/18_AcademicStandingNotifications
              exactly. Placeholders match the data keys each call site actually
              passes - case-sensitive. ASCII punctuation only (bug-039: sqlcmd
              reads BOM-less files as ANSI, mangling em-dashes into mojibake).
==============================================================================*/
USE SIS_V1;
GO
SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

MERGE dbo.NotificationTemplate AS tgt
USING (VALUES
    (N'ATT-DENIAL-CONFIRMED', N'Attendance Denial Confirmed', N'InSystem',
     N'You have been barred from the exam for low attendance',
     N'Your attendance in section {{SectionId}} is {{AttendancePercent}}%, below the required minimum, and an exam denial has been confirmed. You may appeal until {{AppealDeadline}}.'),
    (N'ATT-DENIAL-CONFIRMED', N'Attendance Denial Confirmed', N'Email',
     N'You have been barred from the exam for low attendance',
     N'<p>Your attendance in section <strong>{{SectionId}}</strong> is <strong>{{AttendancePercent}}%</strong>, below the required minimum, and an exam denial has been confirmed.</p><p>You may submit an appeal until <strong>{{AppealDeadline}}</strong>.</p>'),

    (N'ATT-DENIAL-OVERTURNED', N'Attendance Denial Overturned', N'InSystem',
     N'Your attendance denial has been lifted',
     N'The attendance denial for section {{SectionId}} has been overturned. Your exam eligibility is restored.'),
    (N'ATT-DENIAL-OVERTURNED', N'Attendance Denial Overturned', N'Email',
     N'Your attendance denial has been lifted',
     N'<p>The attendance denial for section <strong>{{SectionId}}</strong> has been overturned. Your exam eligibility is restored.</p>'),

    (N'ADV-COMMITTEE-CASE-OPENED', N'Committee Case Opened', N'InSystem',
     N'An advisory committee case has been opened',
     N'Case {{CaseNumber}} ({{CaseType}}) has been opened for you by the {{CommitteeName}}. Your advisor will contact you with next steps.'),
    (N'ADV-COMMITTEE-CASE-OPENED', N'Committee Case Opened', N'Email',
     N'An advisory committee case has been opened',
     N'<p>Case <strong>{{CaseNumber}}</strong> ({{CaseType}}) has been opened for you by the <strong>{{CommitteeName}}</strong>.</p><p>Your advisor will contact you with the next steps.</p>'),

    (N'FIN-DISCOUNT-APPROVED', N'Discount Approved', N'InSystem',
     N'Your discount request was approved',
     N'Your request for the {{DiscountName}} discount has been approved and will be applied to your future billing.'),
    (N'FIN-DISCOUNT-APPROVED', N'Discount Approved', N'Email',
     N'Your discount request was approved',
     N'<p>Your request for the <strong>{{DiscountName}}</strong> discount has been approved and will be applied to your future billing.</p>'),

    (N'FIN-DISCOUNT-REJECTED', N'Discount Rejected', N'InSystem',
     N'Your discount request was declined',
     N'Your request for the {{DiscountName}} discount was declined. Reason: {{Reason}}'),
    (N'FIN-DISCOUNT-REJECTED', N'Discount Rejected', N'Email',
     N'Your discount request was declined',
     N'<p>Your request for the <strong>{{DiscountName}}</strong> discount was declined.</p><p>Reason: {{Reason}}</p>'),

    (N'FIN-DEBIT-NOTE-CANCELLED', N'Debit Note Cancelled', N'InSystem',
     N'A charge on your account was cancelled',
     N'Debit note {{DebitNoteNumber}} for {{Amount}} has been cancelled and reversed from your invoice.'),
    (N'FIN-DEBIT-NOTE-CANCELLED', N'Debit Note Cancelled', N'Email',
     N'A charge on your account was cancelled',
     N'<p>Debit note <strong>{{DebitNoteNumber}}</strong> for <strong>{{Amount}}</strong> has been cancelled and reversed from your invoice.</p>'),

    (N'FIN-PAYMENT-PLAN-GRANTED', N'Payment Plan Granted', N'InSystem',
     N'Your payment plan is active',
     N'The {{PlanName}} payment plan has been applied to invoice {{InvoiceNumber}}, split into {{InstallmentCount}} installments. Check your billing page for the due dates.'),
    (N'FIN-PAYMENT-PLAN-GRANTED', N'Payment Plan Granted', N'Email',
     N'Your payment plan is active',
     N'<p>The <strong>{{PlanName}}</strong> payment plan has been applied to invoice <strong>{{InvoiceNumber}}</strong>, split into <strong>{{InstallmentCount}}</strong> installments.</p><p>Log in to the student portal to see each due date.</p>'),

    (N'FIN-INSTALLMENT-PAID', N'Installment Paid', N'InSystem',
     N'Installment payment received',
     N'Installment {{SeqNo}} of {{Amount}} has been received. Receipt {{ReceiptNumber}}.'),
    (N'FIN-INSTALLMENT-PAID', N'Installment Paid', N'Email',
     N'Installment payment received',
     N'<p>Installment <strong>{{SeqNo}}</strong> of <strong>{{Amount}}</strong> has been received.</p><p>Receipt number: <strong>{{ReceiptNumber}}</strong></p>')
) AS src (TemplateCode, TemplateName, Channel, Subject, Body)
ON tgt.TemplateCode = src.TemplateCode AND tgt.Channel = src.Channel AND tgt.Language = N'en'
WHEN NOT MATCHED BY TARGET THEN
    INSERT (TemplateCode, TemplateName, Channel, Language, Subject, Body, CreatedBy)
    VALUES (src.TemplateCode, src.TemplateName, src.Channel, N'en', src.Subject, src.Body, N'seed');
GO

MERGE dbo.NotificationRule AS tgt
USING (VALUES
    (N'ATT_DENIAL_CONFIRMED',          N'ATT-DENIAL-CONFIRMED',      N'["InSystem","Email"]', N'EntityOwner', N'Academic'),
    (N'ATT_DENIAL_OVERTURNED',         N'ATT-DENIAL-OVERTURNED',     N'["InSystem","Email"]', N'EntityOwner', N'Academic'),
    (N'COMMITTEE_CASE_OPENED',         N'ADV-COMMITTEE-CASE-OPENED', N'["InSystem","Email"]', N'EntityOwner', N'Advisory'),
    (N'DISCOUNT_APPROVED',             N'FIN-DISCOUNT-APPROVED',     N'["InSystem","Email"]', N'EntityOwner', N'Financial'),
    (N'DISCOUNT_REJECTED',             N'FIN-DISCOUNT-REJECTED',     N'["InSystem","Email"]', N'EntityOwner', N'Financial'),
    (N'FIN_DEBIT_NOTE_CANCELLED',      N'FIN-DEBIT-NOTE-CANCELLED',  N'["InSystem","Email"]', N'EntityOwner', N'Financial'),
    (N'PAYMENT_PLAN_GRANTED',          N'FIN-PAYMENT-PLAN-GRANTED',  N'["InSystem","Email"]', N'EntityOwner', N'Financial'),
    (N'PAYMENT_PLAN_INSTALLMENT_PAID', N'FIN-INSTALLMENT-PAID',      N'["InSystem","Email"]', N'EntityOwner', N'Financial')
) AS src (EventCode, TemplateCode, Channels, RecipientResolver, Category)
ON tgt.EventCode = src.EventCode AND tgt.TemplateCode = src.TemplateCode
WHEN NOT MATCHED BY TARGET THEN
    INSERT (EventCode, TemplateCode, Channels, RecipientResolver, Category, CreatedBy)
    VALUES (src.EventCode, src.TemplateCode, src.Channels, src.RecipientResolver, src.Category, N'seed');
GO

PRINT N'[Seeds/22] Notification event sweep: 8 previously-silent events seeded.';
GO

/*==============================================================================
  File      : Seeds/02_AdmissionNotifications.sql
  Purpose   : Template-driven notifications for the admission lifecycle
              (PRD Phase 4 §11). Data-only: the engine resolves EventCode →
              rule → template at runtime; no notification is hardcoded.
  Notes     : Idempotent (MERGE). Email channel; recipients resolved as
              EntityOwner (the applicant's email supplied by the caller).
==============================================================================*/
USE SIS_V1;
GO

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

MERGE dbo.NotificationTemplate AS tgt
USING (VALUES
    (N'ADM-SUBMITTED', N'Application Submitted', N'Email', N'Application {{ApplicationNumber}} received',
     N'<p>Dear {{ApplicantName}},</p><p>Your application <strong>{{ApplicationNumber}}</strong> has been received and is under review. You will be notified of the decision.</p>'),
    (N'ADM-DECIDED', N'Application Decision', N'Email', N'Application {{ApplicationNumber}}: {{Decision}}',
     N'<p>Dear {{ApplicantName}},</p><p>A decision has been recorded on application <strong>{{ApplicationNumber}}</strong>: <strong>{{Decision}}</strong>.</p>'),
    (N'ADM-OFFER', N'Offer Issued', N'Email', N'Admission offer {{OfferNumber}}',
     N'<p>Dear {{ApplicantName}},</p><p>Congratulations! Offer <strong>{{OfferNumber}}</strong> has been issued for application {{ApplicationNumber}}. Please respond before <strong>{{ExpiryDate}}</strong>.</p>'),
    (N'ADM-OFFER-RESP', N'Offer Response Recorded', N'Email', N'Offer {{OfferNumber}}: {{Decision}}',
     N'<p>Dear {{ApplicantName}},</p><p>Your response to offer <strong>{{OfferNumber}}</strong> has been recorded: <strong>{{Decision}}</strong>.</p>'),
    (N'ADM-ENROLLED', N'Enrollment Confirmed', N'Email', N'Welcome: your student number is {{StudentNumber}}',
     N'<p>Dear {{ApplicantName}},</p><p>Welcome! Your enrollment is confirmed. Your student number is <strong>{{StudentNumber}}</strong>. Portal credentials follow separately.</p>')
) AS src (TemplateCode, TemplateName, Channel, Subject, Body)
ON tgt.TemplateCode = src.TemplateCode AND tgt.Channel = src.Channel AND tgt.Language = N'en'
WHEN NOT MATCHED BY TARGET THEN
    INSERT (TemplateCode, TemplateName, Channel, Language, Subject, Body, CreatedBy)
    VALUES (src.TemplateCode, src.TemplateName, src.Channel, N'en', src.Subject, src.Body, N'seed');
GO

MERGE dbo.NotificationRule AS tgt
USING (VALUES
    (N'ADM_APPLICATION_SUBMITTED', N'ADM-SUBMITTED',  N'["Email"]', N'EntityOwner', N'Admissions'),
    (N'ADM_APPLICATION_DECIDED',   N'ADM-DECIDED',    N'["Email"]', N'EntityOwner', N'Admissions'),
    (N'ADM_OFFER_ISSUED',          N'ADM-OFFER',      N'["Email"]', N'EntityOwner', N'Admissions'),
    (N'ADM_OFFER_RESPONDED',       N'ADM-OFFER-RESP', N'["Email"]', N'EntityOwner', N'Admissions'),
    (N'ADM_ENROLLED',              N'ADM-ENROLLED',   N'["Email"]', N'EntityOwner', N'Admissions')
) AS src (EventCode, TemplateCode, Channels, RecipientResolver, Category)
ON tgt.EventCode = src.EventCode AND tgt.TemplateCode = src.TemplateCode
WHEN NOT MATCHED BY TARGET THEN
    INSERT (EventCode, TemplateCode, Channels, RecipientResolver, Category, CreatedBy)
    VALUES (src.EventCode, src.TemplateCode, src.Channels, src.RecipientResolver, src.Category, N'seed');
GO

PRINT N'[Seeds/02] Admission notification templates + rules seeded.';
GO

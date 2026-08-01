/*==============================================================================
  File      : Seeds/17_OfferIncompleteExpiryNotifications.sql
  Purpose   : Template-driven notifications for WP-3.6 (Offer + Incomplete-Grade
              Auto-Expiry Jobs). Data-only: the engine resolves EventCode →
              rule → template at runtime; no notification is hardcoded.
  Notes     : Idempotent (MERGE). Email channel; recipients resolved as
              EntityOwner (the applicant's/student's email supplied by the
              job's own SELECT, same convention as Seeds/02 and Seeds/08).
==============================================================================*/
USE SIS_V1;
GO

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

MERGE dbo.NotificationTemplate AS tgt
USING (VALUES
    (N'ADM-OFFER-EXPIRED', N'Offer Expired', N'Email', N'Admission offer {{OfferNumber}} has expired',
     N'<p>Dear {{ApplicantName}},</p><p>Offer <strong>{{OfferNumber}}</strong> for {{ProgramName}} expired on <strong>{{ExpiryDate}}</strong> without a response and has been closed. Please contact Admissions if you still wish to enroll.</p>'),
    (N'ACA-INCOMPLETE-WARN', N'Incomplete Grade Deadline Warning', N'Email', N'Action needed: Incomplete grade for {{CourseName}} due {{IncompleteDeadline}}',
     N'<p>Dear {{StudentName}},</p><p>Your Incomplete (I) grade in <strong>{{CourseCode}} — {{CourseName}}</strong> must be resolved by <strong>{{IncompleteDeadline}}</strong>. If not resolved by then, this course will automatically become a failing grade (F).</p>'),
    (N'ACA-INCOMPLETE-EXP', N'Incomplete Grade Expired', N'Email', N'Incomplete grade for {{CourseName}} has become F',
     N'<p>Dear {{StudentName}},</p><p>Your Incomplete (I) grade in <strong>{{CourseCode}} — {{CourseName}}</strong> was not resolved by the deadline (<strong>{{IncompleteDeadline}}</strong>) and has automatically been recorded as <strong>F</strong>. Your GPA has been recalculated. Please contact your Academic Advisor if you have questions.</p>')
) AS src (TemplateCode, TemplateName, Channel, Subject, Body)
ON tgt.TemplateCode = src.TemplateCode AND tgt.Channel = src.Channel AND tgt.Language = N'en'
WHEN NOT MATCHED BY TARGET THEN
    INSERT (TemplateCode, TemplateName, Channel, Language, Subject, Body, CreatedBy)
    VALUES (src.TemplateCode, src.TemplateName, src.Channel, N'en', src.Subject, src.Body, N'seed');
GO

MERGE dbo.NotificationRule AS tgt
USING (VALUES
    (N'ADM_OFFER_EXPIRED',        N'ADM-OFFER-EXPIRED',   N'["Email"]', N'EntityOwner', N'Admissions'),
    (N'ACA_INCOMPLETE_WARNING',   N'ACA-INCOMPLETE-WARN', N'["Email"]', N'EntityOwner', N'Academics'),
    (N'ACA_INCOMPLETE_EXPIRED',   N'ACA-INCOMPLETE-EXP',  N'["Email"]', N'EntityOwner', N'Academics')
) AS src (EventCode, TemplateCode, Channels, RecipientResolver, Category)
ON tgt.EventCode = src.EventCode AND tgt.TemplateCode = src.TemplateCode
WHEN NOT MATCHED BY TARGET THEN
    INSERT (EventCode, TemplateCode, Channels, RecipientResolver, Category, CreatedBy)
    VALUES (src.EventCode, src.TemplateCode, src.Channels, src.RecipientResolver, src.Category, N'seed');
GO

PRINT N'[Seeds/17] Offer + Incomplete-Grade expiry notification templates/rules seeded.';
GO

/*==============================================================================
  File      : Seeds/21_AdmissionsWaitlistNotifications.sql
  Purpose   : Template-driven notifications for the admission waitlist events
              (PRD Phase 4 ADM-F-12): ADM_APPLICATION_WAITLISTED when a staff
              decision moves a reviewed application onto the program waitlist,
              and ADM_WAITLIST_PROMOTED when it is promoted back into the
              review/offer path. Recipients are the applicant's email supplied
              by the caller (EntityOwner), matching Seeds/02's admission events.
  Notes     : Idempotent (MERGE). Follows the exact pattern used by
              Seeds/18_AcademicStandingNotifications.sql. ASCII-only literals.
==============================================================================*/
USE SIS_V1;
GO
SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

MERGE dbo.NotificationTemplate AS tgt
USING (VALUES
    (N'ADM-WAITLISTED', N'Application Waitlisted', N'Email', N'Application {{ApplicationNumber}}: waitlisted',
     N'<p>Dear {{ApplicantName}},</p><p>Your application <strong>{{ApplicationNumber}}</strong> for <strong>{{ProgramName}}</strong> has been placed on the waitlist at position <strong>{{Position}}</strong>. You will be notified as soon as a seat becomes available.</p>'),
    (N'ADM-WAITLIST-PROMOTED', N'Waitlist Promotion', N'Email', N'Application {{ApplicationNumber}}: promoted from waitlist',
     N'<p>Dear {{ApplicantName}},</p><p>Good news! Your application <strong>{{ApplicationNumber}}</strong> for <strong>{{ProgramName}}</strong> has been promoted from the waitlist and returned to active review. You will be notified of the admission decision.</p>')
) AS src (TemplateCode, TemplateName, Channel, Subject, Body)
ON tgt.TemplateCode = src.TemplateCode AND tgt.Channel = src.Channel AND tgt.Language = N'en'
WHEN NOT MATCHED BY TARGET THEN
    INSERT (TemplateCode, TemplateName, Channel, Language, Subject, Body, CreatedBy)
    VALUES (src.TemplateCode, src.TemplateName, src.Channel, N'en', src.Subject, src.Body, N'seed');
GO

MERGE dbo.NotificationRule AS tgt
USING (VALUES
    (N'ADM_APPLICATION_WAITLISTED', N'ADM-WAITLISTED',        N'["Email"]', N'EntityOwner', N'Admissions'),
    (N'ADM_WAITLIST_PROMOTED',      N'ADM-WAITLIST-PROMOTED', N'["Email"]', N'EntityOwner', N'Admissions')
) AS src (EventCode, TemplateCode, Channels, RecipientResolver, Category)
ON tgt.EventCode = src.EventCode AND tgt.TemplateCode = src.TemplateCode
WHEN NOT MATCHED BY TARGET THEN
    INSERT (EventCode, TemplateCode, Channels, RecipientResolver, Category, CreatedBy)
    VALUES (src.EventCode, src.TemplateCode, src.Channels, src.RecipientResolver, src.Category, N'seed');
GO

PRINT N'[Seeds/21] Admission waitlist notification templates + rules seeded.';
GO

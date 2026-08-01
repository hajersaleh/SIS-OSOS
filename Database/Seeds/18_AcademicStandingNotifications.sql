/*==============================================================================
  File      : Seeds/18_AcademicStandingNotifications.sql
  Purpose   : Template-driven notification for the new ACADEMIC_STANDING_IMPROVED
              event, fired by grading.service.js's evaluateAcademicStanding()
              when a student's standing improves to Honors (newly earned) or
              Reinstated (climbed back out of Probation/Suspension/Dismissal).
              The pre-existing ACADEMIC_STANDING_CHANGED event/rule (seeded
              elsewhere) continues to cover WORSENING transitions only; this is
              a distinct event so a Probation -> Reinstated transition (an
              improvement) never fires the worsening-notification path.
  Notes     : Idempotent (MERGE). Follows the exact pattern used by
              Seeds/08_ScholarshipNotifications.sql.
==============================================================================*/
USE SIS_V1;
GO
SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

MERGE dbo.NotificationTemplate AS tgt
USING (VALUES
    (N'ACAD-STANDING-IMPROVED', N'Academic Standing Improved', N'InSystem', N'Your academic standing has improved',
     N'Congratulations! Your academic standing for {{SemesterName}} is now {{NewStanding}}.'),
    (N'ACAD-STANDING-IMPROVED', N'Academic Standing Improved', N'Email', N'Your academic standing has improved',
     N'<p>Congratulations! Your academic standing for <strong>{{SemesterName}}</strong> is now <strong>{{NewStanding}}</strong>.</p>')
) AS src (TemplateCode, TemplateName, Channel, Subject, Body)
ON tgt.TemplateCode = src.TemplateCode AND tgt.Channel = src.Channel AND tgt.Language = N'en'
WHEN NOT MATCHED BY TARGET THEN
    INSERT (TemplateCode, TemplateName, Channel, Language, Subject, Body, CreatedBy)
    VALUES (src.TemplateCode, src.TemplateName, src.Channel, N'en', src.Subject, src.Body, N'seed');
GO

MERGE dbo.NotificationRule AS tgt
USING (VALUES
    (N'ACADEMIC_STANDING_IMPROVED', N'ACAD-STANDING-IMPROVED', N'["InSystem","Email"]', N'EntityOwner', N'Academic')
) AS src (EventCode, TemplateCode, Channels, RecipientResolver, Category)
ON tgt.EventCode = src.EventCode AND tgt.TemplateCode = src.TemplateCode
WHEN NOT MATCHED BY TARGET THEN
    INSERT (EventCode, TemplateCode, Channels, RecipientResolver, Category, CreatedBy)
    VALUES (src.EventCode, src.TemplateCode, src.Channels, src.RecipientResolver, src.Category, N'seed');
GO

PRINT N'[Seeds/18] Academic standing improvement notification template/rule seeded.';
GO

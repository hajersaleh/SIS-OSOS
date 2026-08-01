/*==============================================================================
  File      : Seeds/42_TimetablePublishedNotification.sql
  Purpose   : Template-driven notification for Timetable Publication
              (PRD TTB-A-02 — fired by services/timetable.service.js#publishVersion
              to every student enrolled in, and every lecturer assigned to, a
              section under the published version's semester/campus).
  Notes     : Idempotent (MERGE). Pattern copied from
              Seeds/17_AppointmentReminderNotifications.sql.
==============================================================================*/
USE SIS_V1;
GO
SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

MERGE dbo.NotificationTemplate AS tgt
USING (VALUES
    (N'TTB-PUBLISHED', N'Timetable Published', N'InSystem', N'Your timetable is now available',
     N'The official timetable ({{VersionName}}) has been published. Check your schedule for your classes.'),
    (N'TTB-PUBLISHED', N'Timetable Published', N'Email', N'Timetable Published',
     N'The official timetable ({{VersionName}}) has been published and is now available in the Student Information System. Please review your schedule.')
) AS src (TemplateCode, TemplateName, Channel, Subject, Body)
ON tgt.TemplateCode = src.TemplateCode AND tgt.Channel = src.Channel AND tgt.Language = N'en'
WHEN NOT MATCHED BY TARGET THEN
    INSERT (TemplateCode, TemplateName, Channel, Language, Subject, Body, CreatedBy)
    VALUES (src.TemplateCode, src.TemplateName, src.Channel, N'en', src.Subject, src.Body, N'seed');
GO

MERGE dbo.NotificationRule AS tgt
USING (VALUES
    (N'TTB_PUBLISHED', N'TTB-PUBLISHED', N'["InSystem","Email"]', N'ExplicitList', N'Timetable')
) AS src (EventCode, TemplateCode, Channels, RecipientResolver, Category)
ON tgt.EventCode = src.EventCode AND tgt.TemplateCode = src.TemplateCode
WHEN NOT MATCHED BY TARGET THEN
    INSERT (EventCode, TemplateCode, Channels, RecipientResolver, Category, CreatedBy)
    VALUES (src.EventCode, src.TemplateCode, src.Channels, src.RecipientResolver, src.Category, N'seed');
GO

PRINT N'[Seeds/42] Timetable-published notification template/rule seeded.';
GO

/*==============================================================================
  File      : Seeds/28_AttendanceJobNotifications.sql
  Purpose   : Templates + rules for the two new W6-5 scheduled-job events, and
              the grace-period policy the unmarked-session reminder resolves
              through the WP-4.3 scope cascade.

  Notes     : Idempotent MERGE, following Seeds/22's pattern exactly. Both
              events pass an explicit recipients array (staff, not students),
              so both rules use the EntityOwner resolver. ASCII punctuation
              only (bug-039 — sqlcmd reads BOM-less files as ANSI).
==============================================================================*/
USE SIS_V1;
GO
SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

MERGE dbo.SystemPolicy AS tgt
USING (VALUES
    (N'attendance.unmarkedReminderGraceHours', N'24', N'Int', N'Attendance',
     N'Hours after a session ends before its lecturer(s) are reminded that it is still unposted.')
) AS src (PolicyKey, PolicyValue, DataType, Module, Description)
ON tgt.PolicyKey = src.PolicyKey
WHEN NOT MATCHED BY TARGET THEN
    INSERT (PolicyKey, PolicyValue, DataType, Module, Description, CreatedBy)
    VALUES (src.PolicyKey, src.PolicyValue, src.DataType, src.Module, src.Description, N'seed');
GO

MERGE dbo.NotificationTemplate AS tgt
USING (VALUES
    (N'ATT-UNMARKED-SESSION', N'Unmarked Session Reminder', N'InSystem',
     N'A session still needs to be posted',
     N'{{CourseCode}} {{SectionCode}} on {{SessionDate}} (ended {{EndTime}}) has not been posted yet. Please review and post attendance.'),
    (N'ATT-UNMARKED-SESSION', N'Unmarked Session Reminder', N'Email',
     N'A session still needs to be posted',
     N'<p><strong>{{CourseCode}} {{SectionCode}}</strong> on <strong>{{SessionDate}}</strong> (ended {{EndTime}}) has not been posted yet.</p><p>Please review and post attendance for this session.</p>'),

    (N'ATT-ADVISOR-DIGEST', N'Advisor Attendance Digest', N'InSystem',
     N'Attendance warnings for your advisees',
     N'{{WarningCount}} new attendance warning(s) among your advisees: {{Summary}}'),
    (N'ATT-ADVISOR-DIGEST', N'Advisor Attendance Digest', N'Email',
     N'Attendance warnings for your advisees',
     N'<p><strong>{{WarningCount}}</strong> new attendance warning(s) among your advisees:</p><p>{{Summary}}</p>')
) AS src (TemplateCode, TemplateName, Channel, Subject, Body)
ON tgt.TemplateCode = src.TemplateCode AND tgt.Channel = src.Channel AND tgt.Language = N'en'
WHEN NOT MATCHED BY TARGET THEN
    INSERT (TemplateCode, TemplateName, Channel, Language, Subject, Body, CreatedBy)
    VALUES (src.TemplateCode, src.TemplateName, src.Channel, N'en', src.Subject, src.Body, N'seed');
GO

MERGE dbo.NotificationRule AS tgt
USING (VALUES
    (N'ATT_UNMARKED_SESSION_REMINDER', N'ATT-UNMARKED-SESSION', N'["InSystem","Email"]', N'EntityOwner', N'Academic'),
    (N'ATT_ADVISOR_DIGEST',            N'ATT-ADVISOR-DIGEST',   N'["InSystem","Email"]', N'EntityOwner', N'Academic')
) AS src (EventCode, TemplateCode, Channels, RecipientResolver, Category)
ON tgt.EventCode = src.EventCode AND tgt.TemplateCode = src.TemplateCode
WHEN NOT MATCHED BY TARGET THEN
    INSERT (EventCode, TemplateCode, Channels, RecipientResolver, Category, CreatedBy)
    VALUES (src.EventCode, src.TemplateCode, src.Channels, src.RecipientResolver, src.Category, N'seed');
GO

PRINT N'[Seeds/28] Attendance job notifications + grace-period policy seeded.';
GO

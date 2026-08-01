/*==============================================================================
  File      : Seeds/05_AttendanceNotifications.sql
  Purpose   : Template-driven notifications for the Attendance module (Phase 7) -
              mirrors the registration/finance notification seed pattern (Seeds/04).
  Notes     : Idempotent (MERGE). Data-only: no code change is needed to retune
              channels/copy later, per CLAUDE.md's "no hardcoded" notification rule.
==============================================================================*/
USE SIS_V1;
GO
SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

MERGE dbo.NotificationTemplate AS tgt
USING (VALUES
    (N'ATT-WARNING', N'Attendance Warning', N'InSystem', N'Attendance warning: Level {{WarningLevel}}',
     N'Your attendance for this course has fallen to {{AttendancePercent}}%, triggering a Level {{WarningLevel}} warning.'),
    (N'ATT-WARNING', N'Attendance Warning', N'Email', N'Attendance warning: Level {{WarningLevel}}',
     N'<p>Your attendance for this course has fallen to <strong>{{AttendancePercent}}%</strong>, triggering a <strong>Level {{WarningLevel}}</strong> warning.</p>'),
    (N'ATT-EXCUSE-SUBMITTED', N'Excuse Submitted', N'InSystem', N'Excuse request received',
     N'Your {{ExcuseType}} excuse request has been submitted and is pending review.'),
    (N'ATT-EXCUSE-DECISION', N'Excuse Decision', N'InSystem', N'Excuse {{Decision}}',
     N'Your excuse request has been {{Decision}}.'),
    (N'ATT-EXCUSE-DECISION', N'Excuse Decision', N'Email', N'Excuse request {{Decision}}',
     N'<p>Your attendance excuse request has been <strong>{{Decision}}</strong>.</p>')
) AS src (TemplateCode, TemplateName, Channel, Subject, Body)
ON tgt.TemplateCode = src.TemplateCode AND tgt.Channel = src.Channel AND tgt.Language = N'en'
WHEN NOT MATCHED BY TARGET THEN
    INSERT (TemplateCode, TemplateName, Channel, Language, Subject, Body, CreatedBy)
    VALUES (src.TemplateCode, src.TemplateName, src.Channel, N'en', src.Subject, src.Body, N'seed');
GO

MERGE dbo.NotificationRule AS tgt
USING (VALUES
    (N'ATT_WARNING',          N'ATT-WARNING',          N'["InSystem","Email"]', N'EntityOwner', N'Attendance'),
    (N'ATT_EXCUSE_SUBMITTED', N'ATT-EXCUSE-SUBMITTED', N'["InSystem"]',         N'EntityOwner', N'Attendance'),
    (N'ATT_EXCUSE_DECISION',  N'ATT-EXCUSE-DECISION',  N'["InSystem","Email"]', N'EntityOwner', N'Attendance')
) AS src (EventCode, TemplateCode, Channels, RecipientResolver, Category)
ON tgt.EventCode = src.EventCode AND tgt.TemplateCode = src.TemplateCode
WHEN NOT MATCHED BY TARGET THEN
    INSERT (EventCode, TemplateCode, Channels, RecipientResolver, Category, CreatedBy)
    VALUES (src.EventCode, src.TemplateCode, src.Channels, src.RecipientResolver, src.Category, N'seed');
GO

PRINT N'[Seeds/05] Attendance notification templates/rules seeded.';
GO

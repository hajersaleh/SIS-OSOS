/*==============================================================================
  File      : Seeds/07_GraduationNotifications.sql
  Purpose   : Template-driven notifications for the Graduation module (Phase 9) —
              mirrors the attendance/registration notification seed pattern.
  Notes     : Idempotent (MERGE).
==============================================================================*/
USE SIS_V1;
GO
SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

MERGE dbo.NotificationTemplate AS tgt
USING (VALUES
    (N'GRAD-DECISION', N'Graduation Decision', N'InSystem', N'Graduation application {{Decision}}',
     N'Your graduation application {{ApplicationNumber}} has been {{Decision}}.'),
    (N'GRAD-DECISION', N'Graduation Decision', N'Email', N'Graduation application {{ApplicationNumber}}: {{Decision}}',
     N'<p>Your graduation application <strong>{{ApplicationNumber}}</strong> has been <strong>{{Decision}}</strong>.</p>'),
    (N'GRAD-CONFERRED', N'Degree Conferred', N'InSystem', N'Congratulations, your degree has been conferred',
     N'Your {{DegreeAwarded}} has been conferred. Certificate number: {{CertificateNumber}}.'),
    (N'GRAD-CONFERRED', N'Degree Conferred', N'Email', N'Congratulations, {{DegreeAwarded}} conferred',
     N'<p>Congratulations! Your <strong>{{DegreeAwarded}}</strong> has been conferred.</p><p>Certificate number: <strong>{{CertificateNumber}}</strong>.</p>')
) AS src (TemplateCode, TemplateName, Channel, Subject, Body)
ON tgt.TemplateCode = src.TemplateCode AND tgt.Channel = src.Channel AND tgt.Language = N'en'
WHEN NOT MATCHED BY TARGET THEN
    INSERT (TemplateCode, TemplateName, Channel, Language, Subject, Body, CreatedBy)
    VALUES (src.TemplateCode, src.TemplateName, src.Channel, N'en', src.Subject, src.Body, N'seed');
GO

MERGE dbo.NotificationRule AS tgt
USING (VALUES
    (N'GRADUATION_DECISION',  N'GRAD-DECISION',  N'["InSystem","Email"]', N'EntityOwner', N'Graduation'),
    (N'GRADUATION_CONFERRED', N'GRAD-CONFERRED', N'["InSystem","Email"]', N'EntityOwner', N'Graduation')
) AS src (EventCode, TemplateCode, Channels, RecipientResolver, Category)
ON tgt.EventCode = src.EventCode AND tgt.TemplateCode = src.TemplateCode
WHEN NOT MATCHED BY TARGET THEN
    INSERT (EventCode, TemplateCode, Channels, RecipientResolver, Category, CreatedBy)
    VALUES (src.EventCode, src.TemplateCode, src.Channels, src.RecipientResolver, src.Category, N'seed');
GO

PRINT N'[Seeds/07] Graduation notification templates/rules seeded.';
GO

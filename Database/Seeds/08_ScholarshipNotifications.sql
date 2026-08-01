/*==============================================================================
  File      : Seeds/08_ScholarshipNotifications.sql
  Purpose   : Template-driven notifications for the Scholarship module.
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
    (N'SCHOL-AWARDED', N'Scholarship Awarded', N'InSystem', N'Scholarship awarded',
     N'Congratulations! You have been awarded the {{ScholarshipName}} scholarship.'),
    (N'SCHOL-AWARDED', N'Scholarship Awarded', N'Email', N'Congratulations: {{ScholarshipName}} scholarship awarded',
     N'<p>Congratulations! You have been awarded the <strong>{{ScholarshipName}}</strong> scholarship.</p>'),
    (N'SCHOL-TERMINATED', N'Scholarship Terminated', N'InSystem', N'Scholarship terminated',
     N'Your {{ScholarshipName}} scholarship has been terminated.')
) AS src (TemplateCode, TemplateName, Channel, Subject, Body)
ON tgt.TemplateCode = src.TemplateCode AND tgt.Channel = src.Channel AND tgt.Language = N'en'
WHEN NOT MATCHED BY TARGET THEN
    INSERT (TemplateCode, TemplateName, Channel, Language, Subject, Body, CreatedBy)
    VALUES (src.TemplateCode, src.TemplateName, src.Channel, N'en', src.Subject, src.Body, N'seed');
GO

MERGE dbo.NotificationRule AS tgt
USING (VALUES
    (N'SCHOLARSHIP_AWARDED',    N'SCHOL-AWARDED',    N'["InSystem","Email"]', N'EntityOwner', N'Scholarship'),
    (N'SCHOLARSHIP_TERMINATED', N'SCHOL-TERMINATED', N'["InSystem"]',         N'EntityOwner', N'Scholarship')
) AS src (EventCode, TemplateCode, Channels, RecipientResolver, Category)
ON tgt.EventCode = src.EventCode AND tgt.TemplateCode = src.TemplateCode
WHEN NOT MATCHED BY TARGET THEN
    INSERT (EventCode, TemplateCode, Channels, RecipientResolver, Category, CreatedBy)
    VALUES (src.EventCode, src.TemplateCode, src.Channels, src.RecipientResolver, src.Category, N'seed');
GO

PRINT N'[Seeds/08] Scholarship notification templates/rules seeded.';
GO

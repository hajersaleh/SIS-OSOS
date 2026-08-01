/*==============================================================================
  File      : Seeds/33_ReportSubscriptionNotification.sql
  Purpose   : W8-2 — notifies a user when their scheduled report subscription
              has generated a fresh export, ready in the Download Center.
              Idempotent MERGE, following Seeds/32's pattern.
==============================================================================*/
USE SIS_V1;
GO
SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

MERGE dbo.NotificationTemplate AS tgt
USING (VALUES
    (N'REPORT-SUBSCRIPTION-READY', N'Report Subscription Ready', N'InSystem',
     N'Your scheduled report is ready',
     N'Your subscribed report "{{DatasetLabel}}" ({{Format}}) has been generated - visit the Download Center to get it.')
) AS src (TemplateCode, TemplateName, Channel, Subject, Body)
ON tgt.TemplateCode = src.TemplateCode AND tgt.Channel = src.Channel AND tgt.Language = N'en'
WHEN NOT MATCHED BY TARGET THEN
    INSERT (TemplateCode, TemplateName, Channel, Language, Subject, Body, CreatedBy)
    VALUES (src.TemplateCode, src.TemplateName, src.Channel, N'en', src.Subject, src.Body, N'seed');
GO

MERGE dbo.NotificationRule AS tgt
USING (VALUES
    (N'REPORT_SUBSCRIPTION_READY', N'REPORT-SUBSCRIPTION-READY', N'["InSystem"]', N'EntityOwner', N'Reports')
) AS src (EventCode, TemplateCode, Channels, RecipientResolver, Category)
ON tgt.EventCode = src.EventCode AND tgt.TemplateCode = src.TemplateCode
WHEN NOT MATCHED BY TARGET THEN
    INSERT (EventCode, TemplateCode, Channels, RecipientResolver, Category, CreatedBy)
    VALUES (src.EventCode, src.TemplateCode, src.Channels, src.RecipientResolver, src.Category, N'seed');
GO

PRINT N'[Seeds/33] REPORT_SUBSCRIPTION_READY notification seeded.';
GO

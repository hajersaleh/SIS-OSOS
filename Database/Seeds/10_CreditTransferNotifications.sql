/*==============================================================================
  File      : Seeds/10_CreditTransferNotifications.sql
  Purpose   : Template-driven notifications for the Credit Transfer module.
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
    (N'XFER-APPROVED', N'Credit Transfer Approved', N'InSystem', N'Credit transfer approved',
     N'Your transfer request for {{SourceCourseName}} was approved for {{EquivalentCredits}} credit(s).'),
    (N'XFER-REJECTED', N'Credit Transfer Rejected', N'InSystem', N'Credit transfer rejected',
     N'Your transfer request for {{SourceCourseName}} was rejected.')
) AS src (TemplateCode, TemplateName, Channel, Subject, Body)
ON tgt.TemplateCode = src.TemplateCode AND tgt.Channel = src.Channel AND tgt.Language = N'en'
WHEN NOT MATCHED BY TARGET THEN
    INSERT (TemplateCode, TemplateName, Channel, Language, Subject, Body, CreatedBy)
    VALUES (src.TemplateCode, src.TemplateName, src.Channel, N'en', src.Subject, src.Body, N'seed');
GO

MERGE dbo.NotificationRule AS tgt
USING (VALUES
    (N'CREDIT_TRANSFER_APPROVED', N'XFER-APPROVED', N'["InSystem"]', N'EntityOwner', N'CreditTransfer'),
    (N'CREDIT_TRANSFER_REJECTED', N'XFER-REJECTED', N'["InSystem"]', N'EntityOwner', N'CreditTransfer')
) AS src (EventCode, TemplateCode, Channels, RecipientResolver, Category)
ON tgt.EventCode = src.EventCode AND tgt.TemplateCode = src.TemplateCode
WHEN NOT MATCHED BY TARGET THEN
    INSERT (EventCode, TemplateCode, Channels, RecipientResolver, Category, CreatedBy)
    VALUES (src.EventCode, src.TemplateCode, src.Channels, src.RecipientResolver, src.Category, N'seed');
GO

PRINT N'[Seeds/10] Credit Transfer notification templates/rules seeded.';
GO

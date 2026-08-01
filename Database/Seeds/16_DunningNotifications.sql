/*==============================================================================
  File      : Seeds/16_DunningNotifications.sql
  Purpose   : Template-driven notifications for the Refunds + Dunning module
              (WP-2.3) — the overdue-invoice reminder fired by
              jobs/handlers/dunning.job.js, plus the refund processed/rejected
              notifications fired by services/refund.service.js.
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
    (N'FIN-DUNNING-REMINDER', N'Overdue Invoice Reminder', N'InSystem', N'Payment overdue: {{InvoiceNumber}}',
     N'Your invoice {{InvoiceNumber}} of {{Balance}} is now {{DaysOverdue}} day(s) overdue (due {{DueDate}}). Please make payment as soon as possible to avoid further action.'),
    (N'FIN-DUNNING-REMINDER', N'Overdue Invoice Reminder', N'Email', N'Payment overdue: Invoice {{InvoiceNumber}}',
     N'<p>Dear {{StudentName}},</p><p>Your invoice <strong>{{InvoiceNumber}}</strong> with an outstanding balance of <strong>{{Balance}}</strong> is now <strong>{{DaysOverdue}} day(s)</strong> overdue (due {{DueDate}}).</p><p>Please make payment as soon as possible to avoid further action{{HoldWarning}}.</p>'),
    (N'FIN-DUNNING-REMINDER', N'Overdue Invoice Reminder', N'SMS', NULL,
     N'SIS: Invoice {{InvoiceNumber}} balance {{Balance}} is {{DaysOverdue}} day(s) overdue. Please pay to avoid further action.')
) AS src (TemplateCode, TemplateName, Channel, Subject, Body)
ON tgt.TemplateCode = src.TemplateCode AND tgt.Channel = src.Channel AND tgt.Language = N'en'
WHEN NOT MATCHED BY TARGET THEN
    INSERT (TemplateCode, TemplateName, Channel, Language, Subject, Body, CreatedBy)
    VALUES (src.TemplateCode, src.TemplateName, src.Channel, N'en', src.Subject, src.Body, N'seed');
GO

MERGE dbo.NotificationRule AS tgt
USING (VALUES
    (N'FIN_DUNNING_REMINDER', N'FIN-DUNNING-REMINDER', N'["InSystem","Email"]', N'EntityOwner', N'Finance')
) AS src (EventCode, TemplateCode, Channels, RecipientResolver, Category)
ON tgt.EventCode = src.EventCode AND tgt.TemplateCode = src.TemplateCode
WHEN NOT MATCHED BY TARGET THEN
    INSERT (EventCode, TemplateCode, Channels, RecipientResolver, Category, CreatedBy)
    VALUES (src.EventCode, src.TemplateCode, src.Channels, src.RecipientResolver, src.Category, N'seed');
GO

MERGE dbo.NotificationTemplate AS tgt
USING (VALUES
    (N'FIN-REFUND-PROCESSED', N'Refund Processed', N'InSystem', N'Refund processed: {{RefundNumber}}',
     N'Your refund {{RefundNumber}} of {{Amount}} has been processed.'),
    (N'FIN-REFUND-PROCESSED', N'Refund Processed', N'Email', N'Your refund {{RefundNumber}} has been processed',
     N'<p>Your refund <strong>{{RefundNumber}}</strong> of <strong>{{Amount}}</strong> has been processed.</p>'),
    (N'FIN-REFUND-REJECTED', N'Refund Rejected', N'InSystem', N'Refund rejected: {{RefundNumber}}',
     N'Your refund request {{RefundNumber}} was rejected. Reason: {{Reason}}')
) AS src (TemplateCode, TemplateName, Channel, Subject, Body)
ON tgt.TemplateCode = src.TemplateCode AND tgt.Channel = src.Channel AND tgt.Language = N'en'
WHEN NOT MATCHED BY TARGET THEN
    INSERT (TemplateCode, TemplateName, Channel, Language, Subject, Body, CreatedBy)
    VALUES (src.TemplateCode, src.TemplateName, src.Channel, N'en', src.Subject, src.Body, N'seed');
GO

MERGE dbo.NotificationRule AS tgt
USING (VALUES
    (N'FIN_REFUND_PROCESSED', N'FIN-REFUND-PROCESSED', N'["InSystem","Email"]', N'ExplicitList', N'Finance'),
    (N'FIN_REFUND_REJECTED',  N'FIN-REFUND-REJECTED',  N'["InSystem"]',         N'ExplicitList', N'Finance')
) AS src (EventCode, TemplateCode, Channels, RecipientResolver, Category)
ON tgt.EventCode = src.EventCode AND tgt.TemplateCode = src.TemplateCode
WHEN NOT MATCHED BY TARGET THEN
    INSERT (EventCode, TemplateCode, Channels, RecipientResolver, Category, CreatedBy)
    VALUES (src.EventCode, src.TemplateCode, src.Channels, src.RecipientResolver, src.Category, N'seed');
GO

PRINT N'[Seeds/16] Refund + Dunning notification templates/rules seeded.';
GO

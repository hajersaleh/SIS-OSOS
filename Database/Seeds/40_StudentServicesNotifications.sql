/*==============================================================================
  File      : Seeds/40_StudentServicesNotifications.sql
  Purpose   : Template-driven notifications for the Student Services module.
  Notes     : Idempotent (MERGE). Depends on 39_StudentServicesDefaults.sql.
==============================================================================*/
USE SIS_V1;
GO
SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

MERGE dbo.NotificationTemplate AS tgt
USING (VALUES
    (N'SVCREQ-SUBMITTED', N'Service Request Submitted', N'InSystem', N'Request received',
     N'Your request {{RequestNumber}} for {{ServiceTypeName}} has been received.'),
    (N'SVCREQ-IN-PROGRESS', N'Service Request In Progress', N'InSystem', N'Request in progress',
     N'Your request {{RequestNumber}} for {{ServiceTypeName}} is now being processed.'),
    (N'SVCREQ-COMPLETED', N'Service Request Completed', N'InSystem', N'Request completed',
     N'Your request {{RequestNumber}} for {{ServiceTypeName}} is complete — the document is ready for download.'),
    (N'SVCREQ-CANCELLED', N'Service Request Cancelled', N'InSystem', N'Request cancelled',
     N'Your request {{RequestNumber}} for {{ServiceTypeName}} has been cancelled.')
) AS src (TemplateCode, TemplateName, Channel, Subject, Body)
ON tgt.TemplateCode = src.TemplateCode AND tgt.Channel = src.Channel AND tgt.Language = N'en'
WHEN NOT MATCHED BY TARGET THEN
    INSERT (TemplateCode, TemplateName, Channel, Language, Subject, Body, CreatedBy)
    VALUES (src.TemplateCode, src.TemplateName, src.Channel, N'en', src.Subject, src.Body, N'seed');
GO

MERGE dbo.NotificationRule AS tgt
USING (VALUES
    (N'SERVICE_REQUEST_SUBMITTED',  N'SVCREQ-SUBMITTED',   N'["InSystem"]', N'EntityOwner', N'StudentServices'),
    (N'SERVICE_REQUEST_IN_PROGRESS', N'SVCREQ-IN-PROGRESS', N'["InSystem"]', N'EntityOwner', N'StudentServices'),
    (N'SERVICE_REQUEST_COMPLETED',  N'SVCREQ-COMPLETED',   N'["InSystem"]', N'EntityOwner', N'StudentServices'),
    (N'SERVICE_REQUEST_CANCELLED',  N'SVCREQ-CANCELLED',   N'["InSystem"]', N'EntityOwner', N'StudentServices')
) AS src (EventCode, TemplateCode, Channels, RecipientResolver, Category)
ON tgt.EventCode = src.EventCode AND tgt.TemplateCode = src.TemplateCode
WHEN NOT MATCHED BY TARGET THEN
    INSERT (EventCode, TemplateCode, Channels, RecipientResolver, Category, CreatedBy)
    VALUES (src.EventCode, src.TemplateCode, src.Channels, src.RecipientResolver, src.Category, N'seed');
GO

PRINT N'[Seeds/40] Student Services notification templates/rules seeded.';
GO

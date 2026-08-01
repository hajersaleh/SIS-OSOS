/*==============================================================================
  File      : Seeds/04_RegistrationFinanceNotifications.sql
  Purpose   : Template-driven notifications for course registration (Phase 5)
              and billing/payment events (Phase 6). Data-only: mirrors the
              admission notification seed pattern (Seeds/02).
==============================================================================*/
USE SIS_V1;
GO
SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

MERGE dbo.NotificationTemplate AS tgt
USING (VALUES
    (N'REG-ENROLLED', N'Course Registration Confirmed', N'Email', N'Registered: {{CourseCode}}',
     N'<p>You are now registered in <strong>{{CourseCode}}: {{CourseName}}</strong> ({{SectionCode}}).</p>'),
    (N'FIN-INVOICE-LINE', N'Invoice Updated', N'Email', N'Invoice {{InvoiceNumber}} updated',
     N'<p>A charge for <strong>{{CourseCode}}</strong> of <strong>{{NetAmount}}</strong> was added to invoice <strong>{{InvoiceNumber}}</strong>.</p>'),
    (N'FIN-PAYMENT', N'Payment Received', N'Email', N'Receipt {{ReceiptNumber}}',
     N'<p>We received your payment of <strong>{{Amount}}</strong> against invoice <strong>{{InvoiceNumber}}</strong>. Receipt: <strong>{{ReceiptNumber}}</strong>.</p>')
) AS src (TemplateCode, TemplateName, Channel, Subject, Body)
ON tgt.TemplateCode = src.TemplateCode AND tgt.Channel = src.Channel AND tgt.Language = N'en'
WHEN NOT MATCHED BY TARGET THEN
    INSERT (TemplateCode, TemplateName, Channel, Language, Subject, Body, CreatedBy)
    VALUES (src.TemplateCode, src.TemplateName, src.Channel, N'en', src.Subject, src.Body, N'seed');
GO

MERGE dbo.NotificationRule AS tgt
USING (VALUES
    (N'REG_ENROLLED',          N'REG-ENROLLED',    N'["Email"]', N'EntityOwner', N'Registration'),
    (N'FIN_INVOICE_LINE_ADDED', N'FIN-INVOICE-LINE', N'["Email"]', N'EntityOwner', N'Finance'),
    (N'FIN_PAYMENT_RECEIVED',   N'FIN-PAYMENT',      N'["Email"]', N'EntityOwner', N'Finance')
) AS src (EventCode, TemplateCode, Channels, RecipientResolver, Category)
ON tgt.EventCode = src.EventCode AND tgt.TemplateCode = src.TemplateCode
WHEN NOT MATCHED BY TARGET THEN
    INSERT (EventCode, TemplateCode, Channels, RecipientResolver, Category, CreatedBy)
    VALUES (src.EventCode, src.TemplateCode, src.Channels, src.RecipientResolver, src.Category, N'seed');
GO

PRINT N'[Seeds/04] Registration + Finance notification templates/rules seeded.';
GO

/*==============================================================================
  File      : 31_PaymentCheckout.sql
  Module    : Payment Gateway Checkout + Webhook Wiring (WP-2.4)
  Database  : SIS_V1  (Microsoft SQL Server)
  Purpose   : Links dbo.PaymentTransaction (scaffolded in 26_PaymentGateway.sql)
              to the Student/Invoice it was raised for, and completes the
              ReceiptId linkage that 26's header explicitly deferred ("Receipt
              table ownership belongs to Finance & Billing (11_Finance_
              Billing.sql), wired later"). This script is that later wiring:
                - PaymentTransaction.StudentId  -> dbo.Student  (who is paying)
                - PaymentTransaction.InvoiceId  -> dbo.Invoice  (what is being paid)
                - PaymentTransaction.ReceiptId  -> dbo.Receipt  (the receipt the
                  checkout webhook produces via financeService.recordPayment,
                  once the gateway confirms payment)
  Notes     : Idempotent (IF NOT EXISTS guards throughout). Depends on 05
              (Student), 11 (Finance_Billing — Invoice/Receipt), 26
              (PaymentGateway — PaymentTransaction/PaymentWebhookEvent).
              No changes to PaymentWebhookEvent: its UNIQUE constraint on
              ProviderEventId (from 26) is the idempotency guard the checkout
              webhook handler relies on to make replayed gateway deliveries a
              no-op.
==============================================================================*/
USE SIS_V1;
GO

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

/*------------------------------------------------------------------------------
  PaymentTransaction : add StudentId/InvoiceId so a checkout attempt can be
  traced back to who initiated it and which invoice it settles.
------------------------------------------------------------------------------*/
IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.PaymentTransaction') AND name = N'StudentId')
    ALTER TABLE dbo.PaymentTransaction ADD StudentId INT NULL;
GO

IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.PaymentTransaction') AND name = N'InvoiceId')
    ALTER TABLE dbo.PaymentTransaction ADD InvoiceId INT NULL;
GO

IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_PaymentTransaction_Student')
    ALTER TABLE dbo.PaymentTransaction ADD CONSTRAINT FK_PaymentTransaction_Student
        FOREIGN KEY (StudentId) REFERENCES dbo.Student (StudentId);
GO

IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_PaymentTransaction_Invoice')
    ALTER TABLE dbo.PaymentTransaction ADD CONSTRAINT FK_PaymentTransaction_Invoice
        FOREIGN KEY (InvoiceId) REFERENCES dbo.Invoice (InvoiceId);
GO

-- 26_PaymentGateway.sql's header confirms ReceiptId -> dbo.Receipt was
-- deliberately left as a plain column ("wired later"). This is that wiring.
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_PaymentTransaction_Receipt')
    ALTER TABLE dbo.PaymentTransaction ADD CONSTRAINT FK_PaymentTransaction_Receipt
        FOREIGN KEY (ReceiptId) REFERENCES dbo.Receipt (ReceiptId);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_PaymentTransaction_Student' AND object_id = OBJECT_ID(N'dbo.PaymentTransaction'))
    CREATE NONCLUSTERED INDEX IX_PaymentTransaction_Student
        ON dbo.PaymentTransaction (StudentId, CreatedDate DESC)
        WHERE StudentId IS NOT NULL;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_PaymentTransaction_Invoice' AND object_id = OBJECT_ID(N'dbo.PaymentTransaction'))
    CREATE NONCLUSTERED INDEX IX_PaymentTransaction_Invoice
        ON dbo.PaymentTransaction (InvoiceId)
        WHERE InvoiceId IS NOT NULL;
GO

/*==============================================================================
  VERSION STAMP
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM dbo.SchemaVersion WHERE ScriptNumber = 31)
    INSERT INTO dbo.SchemaVersion (ScriptNumber, ScriptName, AppliedDate, AppliedBy, CreatedBy)
    VALUES (31, N'31_PaymentCheckout', GETUTCDATE(), N'orchestrator', N'orchestrator');
GO

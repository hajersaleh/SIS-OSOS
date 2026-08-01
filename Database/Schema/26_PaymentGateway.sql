/*==============================================================================
  File      : 26_PaymentGateway.sql
  Module    : Payment Gateway Integration (WP-1.2 External Adapter Scaffolding)
  Database  : SIS_V1  (Microsoft SQL Server)
  Purpose   : PaymentTransaction (checkout/capture lifecycle) and
              PaymentWebhookEvent (idempotent inbound webhook ledger) for the
              dev-mode payment gateway adapter (backend/src/infra/paymentGateway.js).
  Notes     : Idempotent. This script only scaffolds the tables — the full
              payment/checkout business flow (routes, service, Receipt linkage)
              is a separate future work package. ReceiptId is a plain column
              with no FK yet: Receipt table ownership belongs to Finance &
              Billing (11_Finance_Billing.sql), wired later.
==============================================================================*/
USE SIS_V1;
GO

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

/*------------------------------------------------------------------------------
  PaymentTransaction : One row per checkout attempt against an external
  payment gateway. CheckoutToken is the opaque handle handed to the client;
  ProviderReference is the gateway's own transaction id once known.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.PaymentTransaction', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.PaymentTransaction
    (
        PaymentTransactionId INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_PaymentTransaction PRIMARY KEY,
        Status                NVARCHAR(20)     NOT NULL
                              CONSTRAINT DF_PaymentTransaction_Status DEFAULT N'Initiated'
                              CONSTRAINT CK_PaymentTransaction_Status
                              CHECK (Status IN (N'Initiated', N'Pending', N'Success', N'Failed', N'Abandoned', N'Reversed')),
        Provider              NVARCHAR(50)     NOT NULL,
        ProviderReference     NVARCHAR(200)    NULL,
        CheckoutToken         NVARCHAR(100)    NOT NULL CONSTRAINT UQ_PaymentTransaction_CheckoutToken UNIQUE,
        Amount                DECIMAL(18,2)    NOT NULL,
        Currency              NVARCHAR(10)     NOT NULL,
        ReceiptId             INT              NULL,
        RawPayload            NVARCHAR(MAX)    NULL,
        PostingStatus         NVARCHAR(20)     NOT NULL CONSTRAINT DF_PaymentTransaction_PostingStatus DEFAULT N'Unposted',
        ERPIntegrationStatus  NVARCHAR(20)     NULL,
        ERPReferenceNumber    NVARCHAR(100)    NULL,
        CreatedBy             NVARCHAR(100)    NOT NULL,
        CreatedDate           DATETIME2        NOT NULL CONSTRAINT DF_PaymentTransaction_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy             NVARCHAR(100)   NULL,
        ModifiedDate           DATETIME2       NULL,
        IsActive               BIT             NOT NULL CONSTRAINT DF_PaymentTransaction_IsActive DEFAULT 1
    );
END
GO

-- Idempotency guard: once a provider assigns a reference, it must be unique;
-- multiple rows may still have NULL (not yet assigned by the gateway).
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UQ_PaymentTransaction_ProviderReference' AND object_id = OBJECT_ID(N'dbo.PaymentTransaction'))
    CREATE UNIQUE NONCLUSTERED INDEX UQ_PaymentTransaction_ProviderReference
        ON dbo.PaymentTransaction (ProviderReference)
        WHERE ProviderReference IS NOT NULL;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_PaymentTransaction_Status' AND object_id = OBJECT_ID(N'dbo.PaymentTransaction'))
    CREATE NONCLUSTERED INDEX IX_PaymentTransaction_Status
        ON dbo.PaymentTransaction (Status, CreatedDate DESC);
GO

/*------------------------------------------------------------------------------
  PaymentWebhookEvent : Inbound webhook ledger. ProviderEventId is the
  idempotency guard against replayed webhook deliveries.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.PaymentWebhookEvent', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.PaymentWebhookEvent
    (
        PaymentWebhookEventId INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_PaymentWebhookEvent PRIMARY KEY,
        ProviderEventId        NVARCHAR(200)    NOT NULL CONSTRAINT UQ_PaymentWebhookEvent_ProviderEventId UNIQUE,
        PaymentTransactionId   INT              NULL,
        Payload                NVARCHAR(MAX)    NULL,
        ProcessedDate          DATETIME2        NULL,
        CreatedBy              NVARCHAR(100)    NOT NULL,
        CreatedDate            DATETIME2        NOT NULL CONSTRAINT DF_PaymentWebhookEvent_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy             NVARCHAR(100)    NULL,
        ModifiedDate           DATETIME2        NULL,
        IsActive                BIT             NOT NULL CONSTRAINT DF_PaymentWebhookEvent_IsActive DEFAULT 1
    );

    CREATE NONCLUSTERED INDEX IX_PaymentWebhookEvent_Transaction
        ON dbo.PaymentWebhookEvent (PaymentTransactionId);
END
GO

/*==============================================================================
  VERSION STAMP
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM dbo.SchemaVersion WHERE ScriptNumber = 26)
    INSERT INTO dbo.SchemaVersion (ScriptNumber, ScriptName, AppliedDate, AppliedBy, CreatedBy)
    VALUES (26, N'26_PaymentGateway', GETUTCDATE(), N'orchestrator', N'orchestrator');
GO

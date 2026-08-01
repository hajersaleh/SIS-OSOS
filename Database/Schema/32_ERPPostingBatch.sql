/*==============================================================================
  File      : 32_ERPPostingBatch.sql
  Module    : Finance & Billing — ERP Posting + Period Close (WP-2.5)
  Database  : SIS_V1  (Microsoft SQL Server)
  Purpose   : Batch-run tracking for outbound ERP posting (infra/erp.js) plus
              the per-document line detail (success/failure/error) for each
              run. Builds on the FinancialPeriod table (script 27, WP-1.2
              scaffolding) to support the period-close workflow: a period
              cannot be closed while Unposted Invoice/Receipt documents exist
              dated on/before its EndDate.
  Notes     : Idempotent (matches project convention). Confirmed against
              11_Finance_Billing.sql that dbo.Invoice, dbo.Receipt and
              dbo.CreditNote ALREADY carry PostingStatus ('Unposted'|'Posted'
              |'Failed'), ERPIntegrationStatus and ERPReferenceNumber columns
              (added by the WP-1.2 ERP scaffolding pass) — no ALTER TABLE is
              needed here. This script only adds the batch-run audit trail.
              Depends on 11 (Invoice, Receipt) and 27 (FinancialPeriod).
==============================================================================*/
USE SIS_V1;
GO

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

/*------------------------------------------------------------------------------
  Defensive guard (documented as a no-op by design — see Notes above): adds
  PostingStatus/ERPReferenceNumber to Invoice/Receipt ONLY if a future schema
  drift ever removes WP-1.2's columns. Confirmed present as of this script.
------------------------------------------------------------------------------*/
IF COL_LENGTH(N'dbo.Invoice', N'PostingStatus') IS NULL
BEGIN
    ALTER TABLE dbo.Invoice ADD PostingStatus NVARCHAR(20) NOT NULL
        CONSTRAINT DF_Invoice_PostingStatus_32 DEFAULT N'Unposted';
END
GO
IF COL_LENGTH(N'dbo.Invoice', N'ERPReferenceNumber') IS NULL
BEGIN
    ALTER TABLE dbo.Invoice ADD ERPReferenceNumber NVARCHAR(100) NULL;
END
GO
IF COL_LENGTH(N'dbo.Receipt', N'PostingStatus') IS NULL
BEGIN
    ALTER TABLE dbo.Receipt ADD PostingStatus NVARCHAR(20) NOT NULL
        CONSTRAINT DF_Receipt_PostingStatus_32 DEFAULT N'Unposted';
END
GO
IF COL_LENGTH(N'dbo.Receipt', N'ERPReferenceNumber') IS NULL
BEGIN
    ALTER TABLE dbo.Receipt ADD ERPReferenceNumber NVARCHAR(100) NULL;
END
GO

/*------------------------------------------------------------------------------
  ERPPostingBatch : One row per POST /erp/postings/run invocation.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.ERPPostingBatch', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.ERPPostingBatch
    (
        ERPPostingBatchId  INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_ERPPostingBatch PRIMARY KEY,
        RunDate            DATETIME2        NOT NULL CONSTRAINT DF_ERPPostingBatch_RunDate DEFAULT GETUTCDATE(),
        DocumentCount      INT              NOT NULL CONSTRAINT DF_ERPPostingBatch_DocCount DEFAULT 0,
        SuccessCount       INT              NOT NULL CONSTRAINT DF_ERPPostingBatch_SuccessCount DEFAULT 0,
        FailedCount        INT              NOT NULL CONSTRAINT DF_ERPPostingBatch_FailedCount DEFAULT 0,
        Status             NVARCHAR(20)     NOT NULL
                           CONSTRAINT DF_ERPPostingBatch_Status DEFAULT N'Running'
                           CONSTRAINT CK_ERPPostingBatch_Status CHECK (Status IN (N'Running',N'Completed',N'CompletedWithErrors')),
        CreatedBy          NVARCHAR(100)    NOT NULL,
        CreatedDate        DATETIME2        NOT NULL CONSTRAINT DF_ERPPostingBatch_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy         NVARCHAR(100)    NULL,
        ModifiedDate       DATETIME2        NULL,
        IsActive           BIT              NOT NULL CONSTRAINT DF_ERPPostingBatch_IsActive DEFAULT 1
    );

    CREATE NONCLUSTERED INDEX IX_ERPPostingBatch_RunDate
        ON dbo.ERPPostingBatch (RunDate DESC);
END
GO

/*------------------------------------------------------------------------------
  ERPPostingBatchLine : One row per document attempted within a batch.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.ERPPostingBatchLine', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.ERPPostingBatchLine
    (
        ERPPostingBatchLineId INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_ERPPostingBatchLine PRIMARY KEY,
        ERPPostingBatchId     INT             NOT NULL,
        DocumentType          NVARCHAR(20)    NOT NULL
                              CONSTRAINT CK_ERPPostingBatchLine_DocType CHECK (DocumentType IN (N'Invoice',N'Receipt')),
        DocumentId             INT            NOT NULL,
        Status                 NVARCHAR(20)   NOT NULL
                              CONSTRAINT CK_ERPPostingBatchLine_Status CHECK (Status IN (N'Posted',N'Failed')),
        ErrorMessage            NVARCHAR(500) NULL,
        CreatedBy               NVARCHAR(100) NOT NULL,
        CreatedDate              DATETIME2    NOT NULL CONSTRAINT DF_ERPPostingBatchLine_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy                NVARCHAR(100) NULL,
        ModifiedDate               DATETIME2  NULL,
        IsActive                    BIT       NOT NULL CONSTRAINT DF_ERPPostingBatchLine_IsActive DEFAULT 1
    );

    CREATE NONCLUSTERED INDEX IX_ERPPostingBatchLine_Batch
        ON dbo.ERPPostingBatchLine (ERPPostingBatchId);
    CREATE NONCLUSTERED INDEX IX_ERPPostingBatchLine_Document
        ON dbo.ERPPostingBatchLine (DocumentType, DocumentId);
END
GO

/*==============================================================================
  FOREIGN KEYS
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_ERPPostingBatchLine_Batch')
    ALTER TABLE dbo.ERPPostingBatchLine ADD CONSTRAINT FK_ERPPostingBatchLine_Batch
        FOREIGN KEY (ERPPostingBatchId) REFERENCES dbo.ERPPostingBatch (ERPPostingBatchId);
GO

/*==============================================================================
  VERSION STAMP
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM dbo.SchemaVersion WHERE ScriptNumber = 32)
    INSERT INTO dbo.SchemaVersion (ScriptNumber, ScriptName, AppliedDate, AppliedBy, CreatedBy)
    VALUES (32, N'32_ERPPostingBatch', GETUTCDATE(), N'wp2.5-agent', N'wp2.5-agent');
GO

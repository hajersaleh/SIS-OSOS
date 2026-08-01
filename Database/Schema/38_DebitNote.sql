/*==============================================================================
  File      : 38_DebitNote.sql
  Module    : Finance & Billing — WP-4.2 CreditNote auto-generation + DebitNote
  Database  : SIS_V1  (Microsoft SQL Server)
  Purpose   : Introduces dbo.DebitNote (manual staff-issued charge against a
              student, optionally against an existing Invoice). Complements
              dbo.CreditNote (created in 11_Finance_Billing.sql, previously
              unwired) which WP-4.2 now wires up for automatic generation on
              a refundable-fee course drop.
  Notes     : Idempotent. Depends on 05 (Student), 11 (Invoice, CreditNote).
              Every financial table carries PostingStatus/ERPIntegrationStatus/
              ERPReferenceNumber per project convention (see SCHEMA_NOTES.md).
==============================================================================*/
USE SIS_V1;
GO

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

/*------------------------------------------------------------------------------
  DebitNote : Manual staff-issued charge against a student (e.g. a penalty or
  an ad-hoc fee not captured by the standard fee structure), optionally
  referencing an existing Invoice so the charge is reflected in TotalAmount.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.DebitNote', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.DebitNote
    (
        DebitNoteId          INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_DebitNote PRIMARY KEY,
        DebitNoteNumber      NVARCHAR(50)    NOT NULL CONSTRAINT UQ_DebitNote_Number UNIQUE,
        StudentId            INT             NOT NULL,
        InvoiceId            INT             NULL,
        Amount               DECIMAL(18,2)   NOT NULL,
        Reason               NVARCHAR(200)   NOT NULL,
        Description          NVARCHAR(500)   NULL,
        Status               NVARCHAR(20)    NOT NULL
                            CONSTRAINT DF_DebitNote_Status DEFAULT N'Draft'
                            CONSTRAINT CK_DebitNote_Status CHECK (Status IN (N'Draft', N'Issued', N'Cancelled')),
        PostingStatus        NVARCHAR(20)    NOT NULL
                            CONSTRAINT DF_DebitNote_PostingStatus DEFAULT N'Unposted'
                            CONSTRAINT CK_DebitNote_PostingStatus CHECK (PostingStatus IN (N'Unposted', N'Posted', N'Failed')),
        ERPIntegrationStatus NVARCHAR(20)    NOT NULL CONSTRAINT DF_DebitNote_ERPStatus DEFAULT N'Pending',
        ERPReferenceNumber   NVARCHAR(100)   NULL,
        CreatedBy            NVARCHAR(100)   NOT NULL,
        CreatedDate          DATETIME2       NOT NULL CONSTRAINT DF_DebitNote_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy           NVARCHAR(100)   NULL,
        ModifiedDate         DATETIME2       NULL,
        IsActive             BIT             NOT NULL CONSTRAINT DF_DebitNote_IsActive DEFAULT 1
    );
END
GO

/*==============================================================================
  FOREIGN KEYS
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_DebitNote_Student')
    ALTER TABLE dbo.DebitNote ADD CONSTRAINT FK_DebitNote_Student FOREIGN KEY (StudentId) REFERENCES dbo.Student (StudentId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_DebitNote_Invoice')
    ALTER TABLE dbo.DebitNote ADD CONSTRAINT FK_DebitNote_Invoice FOREIGN KEY (InvoiceId) REFERENCES dbo.Invoice (InvoiceId);
GO

/*==============================================================================
  INDEXES
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_DebitNote_Student' AND object_id = OBJECT_ID(N'dbo.DebitNote'))
    CREATE NONCLUSTERED INDEX IX_DebitNote_Student ON dbo.DebitNote (StudentId, Status) WHERE IsActive = 1;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_DebitNote_Invoice' AND object_id = OBJECT_ID(N'dbo.DebitNote'))
    CREATE NONCLUSTERED INDEX IX_DebitNote_Invoice ON dbo.DebitNote (InvoiceId) WHERE IsActive = 1 AND InvoiceId IS NOT NULL;
GO

/*==============================================================================
  VERSION STAMP
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM dbo.SchemaVersion WHERE ScriptNumber = 38)
    INSERT INTO dbo.SchemaVersion (ScriptNumber, ScriptName, AppliedDate, AppliedBy, CreatedBy)
    VALUES (38, N'38_DebitNote', GETUTCDATE(), N'wp4-2', N'wp4-2');
GO

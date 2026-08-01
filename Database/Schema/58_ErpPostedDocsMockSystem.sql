/*==============================================================================
  File      : 58_ErpPostedDocsMockSystem.sql
  Module    : Finance & Billing — ERP integration test harness
  Database  : ERP_Posted_Docs  (Microsoft SQL Server, SEPARATE database on the
              same server instance as SIS_V1 — this script creates it)
  Purpose   : infra/erp.js#postDocument() in ERP_MODE=dev previously only
              fabricated a random reference number and logged a SHA-256 hash
              of the payload to SIS_V1.dbo.IntegrationLog (IntegrationLog
              deliberately never stores raw payloads — see its header comment
              in 21_Audit.sql). That proved nothing about whether the data SIS
              WOULD send an ERP is actually well-formed, and gave no way to
              inspect a "received" document afterwards.

              This script stands up a second database that plays the role of
              the receiving ERP system: every document the SIS successfully
              "posts" in dev mode is now genuinely persisted here, exactly as
              an external system's own inbox table would receive it — full
              payload included, plus an ERP-issued reference number generated
              from THIS database's own identity sequence (not a client-side
              UUID), so it behaves like a real external system assigning its
              own document number on receipt.

              Deliberately generic: DocumentType carries no restrictive CHECK
              constraint, so this same table receives Invoices, Receipts,
              Credit Notes, Debit Notes, or any future outbound document type
              with zero schema changes — reusable across the whole app, not
              just the current ERP posting batch flow.
  Notes     : Idempotent. ASCII-only string literals (sqlcmd codepage rule).
              CREATE DATABASE and USE must each be their own batch (GO).
              This is a standalone mock-external-system database, not part of
              the SIS_V1 schema-versioning system, so it does not write to
              dbo.SchemaVersion (that table lives in SIS_V1 only).
              Received rows are treated as immutable (mirrors how a real ERP
              inbox works — you reverse a posting with a new transaction, you
              don't edit or soft-delete history), so this table intentionally
              does NOT carry the project's standard CreatedBy/ModifiedBy/
              IsActive columns; ReceivedDate is its equivalent audit trail.
==============================================================================*/
IF NOT EXISTS (SELECT * FROM sys.databases WHERE name = N'ERP_Posted_Docs')
BEGIN
    CREATE DATABASE ERP_Posted_Docs;
END
GO

USE ERP_Posted_Docs;
GO

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

/*------------------------------------------------------------------------------
  ERPPostedTransaction : One row per document the mock ERP "received" —
  generic across every outbound document type the SIS ever posts.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.ERPPostedTransaction', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.ERPPostedTransaction
    (
        ERPPostedTransactionId BIGINT        IDENTITY(1,1) NOT NULL CONSTRAINT PK_ERPPostedTransaction PRIMARY KEY,
        SourceSystem            NVARCHAR(50)  NOT NULL CONSTRAINT DF_ERPPostedTransaction_SourceSystem DEFAULT N'SIS',
        DocumentType             NVARCHAR(50) NOT NULL,   -- Invoice / Receipt / CreditNote / DebitNote / ... (open-ended by design)
        DocumentId                INT         NOT NULL,   -- SIS-side row id for that document type
        DocumentNumber              NVARCHAR(100) NOT NULL, -- SIS-side human number, e.g. INV-2026-000001
        Amount                       DECIMAL(18,2) NOT NULL,
        GLLines                       NVARCHAR(MAX) NULL, -- JSON array of the GL distribution lines, as sent
        RawPayload                     NVARCHAR(MAX) NOT NULL, -- full JSON snapshot of every attribute postDocument() received
        ERPReferenceNumber               NVARCHAR(100) NULL
                                          CONSTRAINT UQ_ERPPostedTransaction_ERPRef UNIQUE, -- issued by THIS table (ERP-<year>-<seq>), not client-supplied
        CorrelationId                     NVARCHAR(200) NULL, -- cross-references the matching SIS_V1.dbo.IntegrationLog row
        PostedByUser                       NVARCHAR(100) NULL, -- SIS actor who triggered the posting batch
        ReceivedDate                        DATETIME2    NOT NULL CONSTRAINT DF_ERPPostedTransaction_ReceivedDate DEFAULT GETUTCDATE()
    );

    CREATE NONCLUSTERED INDEX IX_ERPPostedTransaction_Document
        ON dbo.ERPPostedTransaction (DocumentType, DocumentId);
    CREATE NONCLUSTERED INDEX IX_ERPPostedTransaction_DocumentNumber
        ON dbo.ERPPostedTransaction (DocumentNumber);
    CREATE NONCLUSTERED INDEX IX_ERPPostedTransaction_ReceivedDate
        ON dbo.ERPPostedTransaction (ReceivedDate DESC);
END
GO

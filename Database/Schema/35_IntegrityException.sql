/*==============================================================================
  File      : 35_IntegrityException.sql
  Module    : System Administration — Nightly Integrity Checks Job (WP-3.8)
  Database  : SIS_V1  (Microsoft SQL Server)
  Purpose   : IntegrityExceptionLog — one row per data-quality exception found
              by the nightly integrity-checks scheduled job
              (backend/src/modules/system/integrityChecks.job.js). The job runs
              a fixed set of READ-ONLY cross-module SELECTs (orphaned students,
              invoice balance mismatches, missing enrollments, denormalized
              counter drift, stale accepted offers) and INSERTs one row here per
              finding. Never written to by anything else — no other module
              table is ever mutated by the integrity job.
  Depends   : 25_JobScheduler.sql (dbo.JobRunLog, optional FK).
  Notes     : Idempotent (IF OBJECT_ID guard). Next free schema number at
              authoring time: 35 (00-34 already claimed; see Schema/ directory
              listing — 29 OrganizationDiscount, 30 PaymentPlan, 31
              PaymentCheckout/RefundDunning, 32 ERPPostingBatch, 33
              AdvisoryCommitteeCase, 34 FeeStructureVersioning were all taken
              by parallel WP-2.x/WP-3.x agents this wave).
==============================================================================*/
USE SIS_V1;
GO

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

/*------------------------------------------------------------------------------
  IntegrityExceptionLog : One row per data-quality exception detected by a
  nightly integrity check. Deduped by the job itself within a rolling 24h
  window on (CheckCode, EntityType, EntityId) so re-runs never flood this
  table with the same still-unresolved finding.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.IntegrityExceptionLog', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.IntegrityExceptionLog
    (
        ExceptionId     INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_IntegrityExceptionLog PRIMARY KEY,
        CheckCode       NVARCHAR(50)     NOT NULL,
        Severity        NVARCHAR(10)     NOT NULL
                        CONSTRAINT CK_IntegrityExceptionLog_Severity
                        CHECK (Severity IN (N'Low',N'Medium',N'High')),
        EntityType      NVARCHAR(100)    NOT NULL,
        EntityId        INT              NULL,
        Description     NVARCHAR(500)    NOT NULL,
        DetectedDate    DATETIME2        NOT NULL CONSTRAINT DF_IntegrityExceptionLog_DetectedDate DEFAULT GETUTCDATE(),
        Status          NVARCHAR(20)     NOT NULL
                        CONSTRAINT DF_IntegrityExceptionLog_Status DEFAULT N'Open'
                        CONSTRAINT CK_IntegrityExceptionLog_Status CHECK (Status IN (N'Open',N'Acknowledged',N'Resolved')),
        ResolvedBy      NVARCHAR(100)    NULL,
        ResolvedDate    DATETIME2        NULL,
        JobRunLogId     INT              NULL,
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_IntegrityExceptionLog_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_IntegrityExceptionLog_IsActive DEFAULT 1,
        CONSTRAINT FK_IntegrityExceptionLog_JobRunLog FOREIGN KEY (JobRunLogId) REFERENCES dbo.JobRunLog (JobRunLogId)
    );

    -- Dedup lookup: "does an open/recent finding already exist for this
    -- (CheckCode, EntityType, EntityId) within the last 24h?"
    CREATE NONCLUSTERED INDEX IX_IntegrityExceptionLog_Dedup
        ON dbo.IntegrityExceptionLog (CheckCode, EntityType, EntityId, DetectedDate DESC);

    -- Admin viewer list: filter by Status / Severity / CheckCode, newest first.
    CREATE NONCLUSTERED INDEX IX_IntegrityExceptionLog_Status
        ON dbo.IntegrityExceptionLog (Status, DetectedDate DESC);
    CREATE NONCLUSTERED INDEX IX_IntegrityExceptionLog_Severity
        ON dbo.IntegrityExceptionLog (Severity, DetectedDate DESC);
    CREATE NONCLUSTERED INDEX IX_IntegrityExceptionLog_CheckCode
        ON dbo.IntegrityExceptionLog (CheckCode, DetectedDate DESC);
END
GO

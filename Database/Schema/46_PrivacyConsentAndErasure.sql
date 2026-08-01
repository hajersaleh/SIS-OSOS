/*==============================================================================
  File      : 46_PrivacyConsentAndErasure.sql
  Module    : Privacy & Compliance — consent capture + right-to-erasure
  Purpose   : Audit round 2 found no consent capture and no erasure procedure
              anywhere in the system (W5-2).

  Design decisions worth stating plainly:

  1. ERASURE IS ANONYMISATION, NOT DELETION. A university cannot simply delete a
     student: degree conferrals, transcripts, financial postings and audit rows
     are statutory records, and several carry NOT NULL foreign keys to Student.
     Erasure therefore overwrites the identifying columns and leaves the
     academic/financial spine intact and still-linkable by StudentId.

  2. IT IS A REQUEST WORKFLOW, NOT A BUTTON. Erasure is irreversible, so it is
     requested, reviewed, and only then executed - with the reviewer and reason
     recorded. Executing is blocked while statutory retention still applies
     (active enrolment, outstanding balance, ungraduated record); the service
     computes those blockers rather than the operator having to remember them.

  3. ENCRYPTION AT REST IS A DEPLOYMENT CONCERN, DELIBERATELY NOT FAKED HERE.
     The audit also flagged no column-level encryption for NationalId/bank
     details. Doing that properly means SQL Server Always Encrypted (or TDE for
     the whole database) with a key store the application never sees - it is a
     DBA/infrastructure task with key-rotation and backup implications, not an
     ALTER TABLE. Rolling a bespoke application-layer cipher here would be worse
     than nothing: it would look like encryption while keeping the key next to
     the data. What this script DOES provide is dbo.SensitiveColumn: an explicit
     registry of which columns are PII, so the erasure routine, export logging,
     and a future Always Encrypted rollout all work from one list instead of
     three hand-maintained ones. See docs for the deployment runbook.

  Notes     : Idempotent throughout.
==============================================================================*/
USE SIS_V1;
GO

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

/* ---------- Consent capture ---------- */
IF OBJECT_ID(N'dbo.DataConsent', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.DataConsent
    (
        ConsentId     INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_DataConsent PRIMARY KEY,
        SubjectType   NVARCHAR(20)  NOT NULL,   -- 'Student' | 'Applicant'
        SubjectId     INT           NOT NULL,
        ConsentType   NVARCHAR(50)  NOT NULL,   -- see Seeds/26 for the catalogue
        IsGranted     BIT           NOT NULL,
        PolicyVersion NVARCHAR(20)  NOT NULL,   -- which privacy notice was agreed
        SourceIp      NVARCHAR(45)  NULL,
        RecordedVia   NVARCHAR(30)  NULL,       -- 'Portal' | 'Staff' | 'Import'
        GrantedDate   DATETIME2     NULL,
        WithdrawnDate DATETIME2     NULL,
        CreatedBy     NVARCHAR(100) NOT NULL,
        CreatedDate   DATETIME2     NOT NULL CONSTRAINT DF_DataConsent_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy    NVARCHAR(100) NULL,
        ModifiedDate  DATETIME2     NULL,
        IsActive      BIT           NOT NULL CONSTRAINT DF_DataConsent_IsActive DEFAULT 1,
        CONSTRAINT CK_DataConsent_SubjectType CHECK (SubjectType IN (N'Student', N'Applicant'))
    );
    -- One current row per (subject, consent type); history lives in AuditLog.
    CREATE UNIQUE INDEX UQ_DataConsent_Subject
        ON dbo.DataConsent (SubjectType, SubjectId, ConsentType) WHERE IsActive = 1;
END
GO

/* ---------- Erasure request workflow ---------- */
IF OBJECT_ID(N'dbo.DataErasureRequest', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.DataErasureRequest
    (
        ErasureId      INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_DataErasureRequest PRIMARY KEY,
        SubjectType    NVARCHAR(20)   NOT NULL,
        SubjectId      INT            NOT NULL,
        Status         NVARCHAR(20)   NOT NULL CONSTRAINT DF_DataErasureRequest_Status DEFAULT N'Requested',
        RequestReason  NVARCHAR(1000) NOT NULL,
        RequestedBy    NVARCHAR(100)  NOT NULL,
        RequestedDate  DATETIME2      NOT NULL CONSTRAINT DF_DataErasureRequest_RequestedDate DEFAULT GETUTCDATE(),
        ReviewedBy     NVARCHAR(100)  NULL,
        ReviewedDate   DATETIME2      NULL,
        DecisionNotes  NVARCHAR(1000) NULL,
        -- Blockers computed at execution time, stored so a refusal is explainable later.
        RetentionBlockers NVARCHAR(MAX) NULL,
        ExecutedDate   DATETIME2      NULL,
        ColumnsCleared INT            NULL,
        CreatedBy      NVARCHAR(100)  NOT NULL,
        CreatedDate    DATETIME2      NOT NULL CONSTRAINT DF_DataErasureRequest_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy     NVARCHAR(100)  NULL,
        ModifiedDate   DATETIME2      NULL,
        IsActive       BIT            NOT NULL CONSTRAINT DF_DataErasureRequest_IsActive DEFAULT 1,
        CONSTRAINT CK_DataErasureRequest_SubjectType CHECK (SubjectType IN (N'Student', N'Applicant')),
        CONSTRAINT CK_DataErasureRequest_Status
            CHECK (Status IN (N'Requested', N'Approved', N'Rejected', N'Executed', N'Blocked'))
    );
    CREATE INDEX IX_DataErasureRequest_Subject ON dbo.DataErasureRequest (SubjectType, SubjectId);
END
GO

/* ---------- PII column registry ---------- */
IF OBJECT_ID(N'dbo.SensitiveColumn', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.SensitiveColumn
    (
        SensitiveColumnId INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_SensitiveColumn PRIMARY KEY,
        TableName      NVARCHAR(128) NOT NULL,
        ColumnName     NVARCHAR(128) NOT NULL,
        Classification NVARCHAR(30)  NOT NULL,  -- 'Identifier' | 'Contact' | 'Demographic' | 'Financial'
        -- How erasure treats it: NULL it, or overwrite (for NOT NULL columns).
        ErasureAction  NVARCHAR(20)  NOT NULL,
        ErasureValue   NVARCHAR(200) NULL,
        CreatedBy      NVARCHAR(100) NOT NULL,
        CreatedDate    DATETIME2     NOT NULL CONSTRAINT DF_SensitiveColumn_CreatedDate DEFAULT GETUTCDATE(),
        IsActive       BIT           NOT NULL CONSTRAINT DF_SensitiveColumn_IsActive DEFAULT 1,
        CONSTRAINT CK_SensitiveColumn_Action CHECK (ErasureAction IN (N'Null', N'Overwrite', N'Retain')),
        CONSTRAINT UQ_SensitiveColumn UNIQUE (TableName, ColumnName)
    );
END
GO

IF NOT EXISTS (SELECT 1 FROM dbo.SchemaVersion WHERE ScriptNumber = 46)
    INSERT INTO dbo.SchemaVersion (ScriptNumber, ScriptName, AppliedDate, AppliedBy, CreatedBy)
    VALUES (46, N'46_PrivacyConsentAndErasure', GETUTCDATE(), N'prd-audit-2', N'prd-audit-2');
GO

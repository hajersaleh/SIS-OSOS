/*==============================================================================
  File      : 41_AdmissionRequirements.sql
  Module    : Admission Management - requirement auto-evaluation + waitlist
  Database  : SIS_V1  (Microsoft SQL Server)
  Purpose   : PRD Phase 4 ADM-F-04 / ADM-F-12.
              1) dbo.ProgramAdmissionRequirement - structured, machine-evaluable
                 admission requirements per program (min GPA / min age /
                 required document / English score / interview flag). The
                 pre-existing dbo.AdmissionCriteria stays as the free-text,
                 public-portal-facing display list; this table is the
                 evaluator's data source.
              2) dbo.ApplicationRequirementEvaluation - per-requirement
                 Meets / DoesNotMeet / NeedsReview snapshot taken at submission
                 (and on staff re-evaluation), denormalized so later edits to a
                 program's requirements never rewrite history.
              3) AdmissionApplication.EligibilityStatus (overall snapshot) +
                 WaitlistPosition / WaitlistedDate (FIFO waitlist per first
                 choice program + academic year). Status CHECK already contains
                 'Waitlisted' (verified live) - no constraint change needed.
  Notes     : Idempotent. ASCII-only string literals (sqlcmd codepage rule).
==============================================================================*/
USE SIS_V1;
GO

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

/*------------------------------------------------------------------------------
  ProgramAdmissionRequirement : machine-evaluable requirement rows per program.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.ProgramAdmissionRequirement', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.ProgramAdmissionRequirement
    (
        RequirementId    INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_ProgramAdmissionRequirement PRIMARY KEY,
        ProgramId        INT             NOT NULL,
        RequirementType  NVARCHAR(30)    NOT NULL
                         CONSTRAINT CK_ProgramAdmissionRequirement_Type
                         CHECK (RequirementType IN (N'MinGPA', N'MinAge', N'RequiredDocument', N'EnglishScore', N'Interview')),
        RequirementValue DECIMAL(10,2)   NULL,   -- MinGPA / MinAge / EnglishScore threshold
        DocumentType     NVARCHAR(100)   NULL,   -- RequiredDocument: must match ApplicantDocument.DocumentType
        Description      NVARCHAR(300)   NOT NULL,
        IsMandatory      BIT             NOT NULL CONSTRAINT DF_ProgramAdmissionRequirement_IsMandatory DEFAULT 1,
        CreatedBy        NVARCHAR(100)   NOT NULL,
        CreatedDate      DATETIME2       NOT NULL CONSTRAINT DF_ProgramAdmissionRequirement_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy       NVARCHAR(100)   NULL,
        ModifiedDate     DATETIME2       NULL,
        IsActive         BIT             NOT NULL CONSTRAINT DF_ProgramAdmissionRequirement_IsActive DEFAULT 1
    );
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_ProgramAdmissionRequirement_Program')
    ALTER TABLE dbo.ProgramAdmissionRequirement ADD CONSTRAINT FK_ProgramAdmissionRequirement_Program
        FOREIGN KEY (ProgramId) REFERENCES dbo.Program (ProgramId);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_ProgramAdmissionRequirement_Program' AND object_id = OBJECT_ID(N'dbo.ProgramAdmissionRequirement'))
    CREATE NONCLUSTERED INDEX IX_ProgramAdmissionRequirement_Program
        ON dbo.ProgramAdmissionRequirement (ProgramId) WHERE IsActive = 1;
GO

/*------------------------------------------------------------------------------
  ApplicationRequirementEvaluation : snapshot of one requirement's outcome for
  one application. Denormalized (type/description copied) so the snapshot is
  stable even if the requirement row is later edited or deactivated.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.ApplicationRequirementEvaluation', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.ApplicationRequirementEvaluation
    (
        EvaluationId     INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_ApplicationRequirementEvaluation PRIMARY KEY,
        ApplicationId    INT             NOT NULL,
        RequirementId    INT             NULL,
        RequirementType  NVARCHAR(30)    NOT NULL,
        Description      NVARCHAR(300)   NOT NULL,
        IsMandatory      BIT             NOT NULL CONSTRAINT DF_ApplicationRequirementEvaluation_IsMandatory DEFAULT 1,
        Result           NVARCHAR(20)    NOT NULL
                         CONSTRAINT CK_ApplicationRequirementEvaluation_Result
                         CHECK (Result IN (N'Meets', N'DoesNotMeet', N'NeedsReview')),
        Detail           NVARCHAR(500)   NULL,
        EvaluatedDate    DATETIME2       NOT NULL CONSTRAINT DF_ApplicationRequirementEvaluation_EvaluatedDate DEFAULT GETUTCDATE(),
        CreatedBy        NVARCHAR(100)   NOT NULL,
        CreatedDate      DATETIME2       NOT NULL CONSTRAINT DF_ApplicationRequirementEvaluation_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy       NVARCHAR(100)   NULL,
        ModifiedDate     DATETIME2       NULL,
        IsActive         BIT             NOT NULL CONSTRAINT DF_ApplicationRequirementEvaluation_IsActive DEFAULT 1
    );
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_ApplicationRequirementEvaluation_Application')
    ALTER TABLE dbo.ApplicationRequirementEvaluation ADD CONSTRAINT FK_ApplicationRequirementEvaluation_Application
        FOREIGN KEY (ApplicationId) REFERENCES dbo.AdmissionApplication (ApplicationId);
GO

IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_ApplicationRequirementEvaluation_Requirement')
    ALTER TABLE dbo.ApplicationRequirementEvaluation ADD CONSTRAINT FK_ApplicationRequirementEvaluation_Requirement
        FOREIGN KEY (RequirementId) REFERENCES dbo.ProgramAdmissionRequirement (RequirementId);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_ApplicationRequirementEvaluation_Application' AND object_id = OBJECT_ID(N'dbo.ApplicationRequirementEvaluation'))
    CREATE NONCLUSTERED INDEX IX_ApplicationRequirementEvaluation_Application
        ON dbo.ApplicationRequirementEvaluation (ApplicationId) WHERE IsActive = 1;
GO

/*------------------------------------------------------------------------------
  AdmissionApplication : overall eligibility snapshot + waitlist columns.
------------------------------------------------------------------------------*/
IF COL_LENGTH(N'dbo.AdmissionApplication', N'EligibilityStatus') IS NULL
    ALTER TABLE dbo.AdmissionApplication ADD EligibilityStatus NVARCHAR(20) NULL;
GO

IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_AdmissionApplication_Eligibility')
    ALTER TABLE dbo.AdmissionApplication ADD CONSTRAINT CK_AdmissionApplication_Eligibility
        CHECK (EligibilityStatus IS NULL OR EligibilityStatus IN (N'Eligible', N'NotEligible', N'NeedsReview'));
GO

IF COL_LENGTH(N'dbo.AdmissionApplication', N'WaitlistPosition') IS NULL
    ALTER TABLE dbo.AdmissionApplication ADD WaitlistPosition INT NULL;
GO

IF COL_LENGTH(N'dbo.AdmissionApplication', N'WaitlistedDate') IS NULL
    ALTER TABLE dbo.AdmissionApplication ADD WaitlistedDate DATETIME2 NULL;
GO

/*------------------------------------------------------------------------------
  Sample requirements for the existing active programs (idempotent by
  ProgramId + RequirementType + DocumentType).
    Program 2 (BSCIT) : HighSchoolCertificate document, min age 17, min GPA 2.5
    Program 3 (BScCS) : HighSchoolCertificate + Transcript documents, min age 17
------------------------------------------------------------------------------*/
MERGE dbo.ProgramAdmissionRequirement AS tgt
USING (VALUES
    (2, N'RequiredDocument', NULL,  N'HighSchoolCertificate', N'Attested high school certificate is required', 1),
    (2, N'MinAge',           17.00, NULL,                     N'Applicant must be at least 17 years old', 1),
    (2, N'MinGPA',           2.50,  NULL,                     N'Minimum high school GPA of 2.5 (manual verification against transcript)', 1),
    (3, N'RequiredDocument', NULL,  N'HighSchoolCertificate', N'Attested high school certificate is required', 1),
    (3, N'RequiredDocument', NULL,  N'Transcript',            N'Academic transcript is required', 1),
    (3, N'MinAge',           17.00, NULL,                     N'Applicant must be at least 17 years old', 1)
) AS src (ProgramId, RequirementType, RequirementValue, DocumentType, Description, IsMandatory)
ON  tgt.ProgramId = src.ProgramId
AND tgt.RequirementType = src.RequirementType
AND ISNULL(tgt.DocumentType, N'') = ISNULL(src.DocumentType, N'')
WHEN NOT MATCHED BY TARGET THEN
    INSERT (ProgramId, RequirementType, RequirementValue, DocumentType, Description, IsMandatory, CreatedBy)
    VALUES (src.ProgramId, src.RequirementType, src.RequirementValue, src.DocumentType, src.Description, src.IsMandatory, N'seed');
GO

/*==============================================================================
  VERSION STAMP
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM dbo.SchemaVersion WHERE ScriptNumber = 41)
    INSERT INTO dbo.SchemaVersion (ScriptNumber, ScriptName, AppliedDate, AppliedBy, CreatedBy)
    VALUES (41, N'41_AdmissionRequirements', GETUTCDATE(), N'db-designer', N'db-designer');
GO

PRINT N'[Schema/41] ProgramAdmissionRequirement + ApplicationRequirementEvaluation + waitlist/eligibility columns applied.';
GO

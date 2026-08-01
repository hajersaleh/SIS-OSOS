/*==============================================================================
  File      : 10_Scholarship.sql
  Module    : Scholarship Management (PRD module 15)
  Database  : SIS_V1  (Microsoft SQL Server)
  Purpose   : Scholarship catalog (institutional/government/corporate/endowment
              funding) and per-student awards. Mirrors 14_Sponsorship.sql's
              shape (Coverage Type/Percent/Amount) for a familiar admin UX, but
              intentionally simpler — no CategoryMatrix coverage, no invoice
              accrual/batch billing. Deliberately scoped out for this pass (see
              cerebrum/anatomy): award tracking + GPA eligibility only, not yet
              wired into the live enrollment billing pipeline that Sponsorship
              already uses — that integration is a separate, larger follow-up.
  Notes     : Idempotent. Depends on 03 (Program, Semester), 05 (Student).
              14_Sponsorship.sql's own header explicitly deferred Scholarships
              as out of scope for that phase — this is that follow-up.
==============================================================================*/
USE SIS_V1;
GO

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

/*------------------------------------------------------------------------------
  Scholarship : Named award scheme, optionally program-scoped and GPA-gated.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.Scholarship', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.Scholarship
    (
        ScholarshipId       INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_Scholarship PRIMARY KEY,
        ScholarshipCode     NVARCHAR(20)     NOT NULL CONSTRAINT UQ_Scholarship_Code UNIQUE,
        ScholarshipName     NVARCHAR(200)    NOT NULL,
        FundingSource       NVARCHAR(20)     NOT NULL
                            CONSTRAINT DF_Scholarship_FundingSource DEFAULT N'Institutional'
                            CONSTRAINT CK_Scholarship_FundingSource CHECK (FundingSource IN
                                (N'Institutional',N'Government',N'Corporate',N'Endowment',N'Other')),
        CoverageType        NVARCHAR(20)     NOT NULL
                            CONSTRAINT CK_Scholarship_CoverageType CHECK (CoverageType IN (N'Full',N'Percent',N'Amount')),
        CoveragePercent     DECIMAL(5,2)     NULL,
        CoverageAmount      DECIMAL(18,2)    NULL,
        MaxRecipients       INT              NULL,
        MinGPARequired      DECIMAL(4,2)     NULL,
        ProgramId           INT              NULL,
        IsRecurring         BIT              NOT NULL CONSTRAINT DF_Scholarship_IsRecurring DEFAULT 1,
        Status              NVARCHAR(20)     NOT NULL
                            CONSTRAINT DF_Scholarship_Status DEFAULT N'Active'
                            CONSTRAINT CK_Scholarship_Status CHECK (Status IN (N'Active',N'Closed')),
        CreatedBy           NVARCHAR(100)    NOT NULL,
        CreatedDate         DATETIME2        NOT NULL CONSTRAINT DF_Scholarship_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy          NVARCHAR(100)    NULL,
        ModifiedDate        DATETIME2        NULL,
        IsActive            BIT              NOT NULL CONSTRAINT DF_Scholarship_IsActive DEFAULT 1,
        CONSTRAINT CK_Scholarship_CoverageValue CHECK (
            (CoverageType = N'Full') OR
            (CoverageType = N'Percent' AND CoveragePercent IS NOT NULL) OR
            (CoverageType = N'Amount' AND CoverageAmount IS NOT NULL)
        )
    );
END
GO

/*------------------------------------------------------------------------------
  StudentScholarship : A student's award under a scholarship for one semester.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.StudentScholarship', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.StudentScholarship
    (
        StudentScholarshipId INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_StudentScholarship PRIMARY KEY,
        StudentId            INT             NOT NULL,
        ScholarshipId        INT             NOT NULL,
        SemesterId           INT             NOT NULL,
        Status               NVARCHAR(20)    NOT NULL
                            CONSTRAINT DF_StudentScholarship_Status DEFAULT N'Awarded'
                            CONSTRAINT CK_StudentScholarship_Status CHECK (Status IN (N'Awarded',N'Active',N'Terminated',N'Expired')),
        AwardedAmount        DECIMAL(18,2)   NULL,
        AwardedDate          DATETIME2       NOT NULL CONSTRAINT DF_StudentScholarship_AwardedDate DEFAULT GETUTCDATE(),
        TerminatedDate       DATETIME2       NULL,
        TerminationReason    NVARCHAR(500)   NULL,
        CreatedBy            NVARCHAR(100)   NOT NULL,
        CreatedDate          DATETIME2       NOT NULL CONSTRAINT DF_StudentScholarship_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy           NVARCHAR(100)   NULL,
        ModifiedDate         DATETIME2       NULL,
        IsActive             BIT             NOT NULL CONSTRAINT DF_StudentScholarship_IsActive DEFAULT 1,
        CONSTRAINT UQ_StudentScholarship UNIQUE (StudentId, ScholarshipId, SemesterId)
    );
END
GO

/*==============================================================================
  FOREIGN KEYS
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_Scholarship_Program')
    ALTER TABLE dbo.Scholarship ADD CONSTRAINT FK_Scholarship_Program
        FOREIGN KEY (ProgramId) REFERENCES dbo.Program (ProgramId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_StudentScholarship_Student')
    ALTER TABLE dbo.StudentScholarship ADD CONSTRAINT FK_StudentScholarship_Student
        FOREIGN KEY (StudentId) REFERENCES dbo.Student (StudentId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_StudentScholarship_Scholarship')
    ALTER TABLE dbo.StudentScholarship ADD CONSTRAINT FK_StudentScholarship_Scholarship
        FOREIGN KEY (ScholarshipId) REFERENCES dbo.Scholarship (ScholarshipId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_StudentScholarship_Semester')
    ALTER TABLE dbo.StudentScholarship ADD CONSTRAINT FK_StudentScholarship_Semester
        FOREIGN KEY (SemesterId) REFERENCES dbo.Semester (SemesterId);
GO

/*==============================================================================
  INDEXES
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_StudentScholarship_Student' AND object_id = OBJECT_ID(N'dbo.StudentScholarship'))
    CREATE NONCLUSTERED INDEX IX_StudentScholarship_Student ON dbo.StudentScholarship (StudentId) WHERE IsActive = 1;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_StudentScholarship_Scholarship' AND object_id = OBJECT_ID(N'dbo.StudentScholarship'))
    CREATE NONCLUSTERED INDEX IX_StudentScholarship_Scholarship ON dbo.StudentScholarship (ScholarshipId, Status) WHERE IsActive = 1;
GO

/*==============================================================================
  VERSION STAMP
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM dbo.SchemaVersion WHERE ScriptNumber = 10)
    INSERT INTO dbo.SchemaVersion (ScriptNumber, ScriptName, AppliedDate, AppliedBy, CreatedBy)
    VALUES (10, N'10_Scholarship', GETUTCDATE(), N'db-designer', N'db-designer');
GO

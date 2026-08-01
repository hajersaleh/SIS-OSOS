/*==============================================================================
  File      : 09_Graduation.sql
  Module    : Graduation Management
  Database  : SIS_V1  (Microsoft SQL Server)
  Purpose   : Student graduation applications — eligibility snapshot at
              submission, staff review (Approve/Reject), and conferral
              (degree awarded, honors, certificate number).
  Notes     : Idempotent. Depends on 03 (Program, Semester), 05 (Student),
              19 (WorkflowInstance — optional, workflow wiring is inert
              until a WF-GRAD-* definition is published, same pattern as
              the Grading module's grade-sheet/grade-change workflow hooks).
==============================================================================*/
USE SIS_V1;
GO

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

/*------------------------------------------------------------------------------
  GraduationApplication : One graduation application per student per attempt.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.GraduationApplication', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.GraduationApplication
    (
        ApplicationId           INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_GraduationApplication PRIMARY KEY,
        ApplicationNumber       NVARCHAR(50)    NOT NULL CONSTRAINT UQ_GraduationApplication_Number UNIQUE,
        StudentId               INT             NOT NULL,
        ProgramId               INT             NOT NULL,
        SemesterId              INT             NOT NULL,
        Status                  NVARCHAR(20)    NOT NULL
                                CONSTRAINT CK_GraduationApplication_Status CHECK (Status IN
                                    (N'Draft',N'Submitted',N'UnderReview',N'Approved',N'Rejected',N'Conferred')),
        ApplicationDate         DATETIME2       NOT NULL CONSTRAINT DF_GraduationApplication_AppDate DEFAULT GETUTCDATE(),
        CumulativeGPASnapshot   DECIMAL(4,2)    NULL,
        CreditHoursSnapshot     INT             NULL,
        EligibilityNotes        NVARCHAR(1000)  NULL,
        ReviewedBy              NVARCHAR(100)   NULL,
        ReviewedDate            DATETIME2       NULL,
        RejectionReason         NVARCHAR(500)   NULL,
        ApprovedDate            DATETIME2       NULL,
        ConferredDate           DATETIME2       NULL,
        DegreeAwarded           NVARCHAR(200)   NULL,
        Honors                  NVARCHAR(50)    NULL
                                CONSTRAINT CK_GraduationApplication_Honors CHECK (Honors IS NULL OR Honors IN
                                    (N'Cum Laude',N'Magna Cum Laude',N'Summa Cum Laude')),
        CertificateNumber       NVARCHAR(50)    NULL,
        WorkflowInstanceId      INT             NULL,
        CreatedBy               NVARCHAR(100)   NOT NULL,
        CreatedDate             DATETIME2       NOT NULL CONSTRAINT DF_GraduationApplication_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy              NVARCHAR(100)   NULL,
        ModifiedDate            DATETIME2       NULL,
        IsActive                BIT             NOT NULL CONSTRAINT DF_GraduationApplication_IsActive DEFAULT 1
    );
END
GO

/*==============================================================================
  FOREIGN KEYS
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_GraduationApplication_Student')
    ALTER TABLE dbo.GraduationApplication ADD CONSTRAINT FK_GraduationApplication_Student
        FOREIGN KEY (StudentId) REFERENCES dbo.Student (StudentId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_GraduationApplication_Program')
    ALTER TABLE dbo.GraduationApplication ADD CONSTRAINT FK_GraduationApplication_Program
        FOREIGN KEY (ProgramId) REFERENCES dbo.Program (ProgramId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_GraduationApplication_Semester')
    ALTER TABLE dbo.GraduationApplication ADD CONSTRAINT FK_GraduationApplication_Semester
        FOREIGN KEY (SemesterId) REFERENCES dbo.Semester (SemesterId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_GraduationApplication_WorkflowInstance')
    ALTER TABLE dbo.GraduationApplication ADD CONSTRAINT FK_GraduationApplication_WorkflowInstance
        FOREIGN KEY (WorkflowInstanceId) REFERENCES dbo.WorkflowInstance (InstanceId);
GO

/*==============================================================================
  INDEXES
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_GraduationApplication_Student' AND object_id = OBJECT_ID(N'dbo.GraduationApplication'))
    CREATE NONCLUSTERED INDEX IX_GraduationApplication_Student ON dbo.GraduationApplication (StudentId) WHERE IsActive = 1;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_GraduationApplication_Status' AND object_id = OBJECT_ID(N'dbo.GraduationApplication'))
    CREATE NONCLUSTERED INDEX IX_GraduationApplication_Status ON dbo.GraduationApplication (Status, SemesterId) WHERE IsActive = 1;
GO

/*==============================================================================
  VERSION STAMP
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM dbo.SchemaVersion WHERE ScriptNumber = 9)
    INSERT INTO dbo.SchemaVersion (ScriptNumber, ScriptName, AppliedDate, AppliedBy, CreatedBy)
    VALUES (9, N'09_Graduation', GETUTCDATE(), N'db-designer', N'db-designer');
GO

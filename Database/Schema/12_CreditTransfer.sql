/*==============================================================================
  File      : 12_CreditTransfer.sql
  Module    : Credit Transfer Management
  Database  : SIS_V1  (Microsoft SQL Server)
  Purpose   : External credit transfer requests (transfer students, study
              abroad, credit-by-exam) — staff maps the source course to an
              equivalent internal Course and an approved credit value; on
              approval the credits are added to the student's earned total.
              Transfer credits do not count toward CGPA (standard policy —
              see cerebrum), so there is no grade-points column here.
  Notes     : Idempotent. Depends on 03 (Course), 05 (Student).
==============================================================================*/
USE SIS_V1;
GO

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

/*------------------------------------------------------------------------------
  CreditTransferRequest : One request per external course a student wants
  credited toward their program.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.CreditTransferRequest', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.CreditTransferRequest
    (
        RequestId               INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_CreditTransferRequest PRIMARY KEY,
        RequestNumber           NVARCHAR(50)    NOT NULL CONSTRAINT UQ_CreditTransferRequest_Number UNIQUE,
        StudentId               INT             NOT NULL,
        SourceInstitution       NVARCHAR(200)   NOT NULL,
        SourceCourseCode        NVARCHAR(50)    NOT NULL,
        SourceCourseName        NVARCHAR(200)   NOT NULL,
        SourceCredits           DECIMAL(5,2)    NOT NULL,
        SourceGrade             NVARCHAR(10)    NULL,
        TargetCourseId          INT             NULL,
        EquivalentCredits       DECIMAL(5,2)    NULL,
        Status                  NVARCHAR(20)    NOT NULL
                                CONSTRAINT CK_CreditTransferRequest_Status CHECK (Status IN
                                    (N'Draft',N'Submitted',N'UnderReview',N'Approved',N'Rejected')),
        SubmittedDate            DATETIME2       NULL,
        ReviewedBy               NVARCHAR(100)   NULL,
        ReviewedDate             DATETIME2       NULL,
        RejectionReason          NVARCHAR(500)   NULL,
        Notes                    NVARCHAR(1000)  NULL,
        CreatedBy                NVARCHAR(100)   NOT NULL,
        CreatedDate              DATETIME2       NOT NULL CONSTRAINT DF_CreditTransferRequest_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy               NVARCHAR(100)   NULL,
        ModifiedDate             DATETIME2       NULL,
        IsActive                 BIT             NOT NULL CONSTRAINT DF_CreditTransferRequest_IsActive DEFAULT 1
    );
END
GO

/*==============================================================================
  FOREIGN KEYS
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_CreditTransferRequest_Student')
    ALTER TABLE dbo.CreditTransferRequest ADD CONSTRAINT FK_CreditTransferRequest_Student
        FOREIGN KEY (StudentId) REFERENCES dbo.Student (StudentId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_CreditTransferRequest_TargetCourse')
    ALTER TABLE dbo.CreditTransferRequest ADD CONSTRAINT FK_CreditTransferRequest_TargetCourse
        FOREIGN KEY (TargetCourseId) REFERENCES dbo.Course (CourseId);
GO

/*==============================================================================
  INDEXES
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_CreditTransferRequest_Student' AND object_id = OBJECT_ID(N'dbo.CreditTransferRequest'))
    CREATE NONCLUSTERED INDEX IX_CreditTransferRequest_Student ON dbo.CreditTransferRequest (StudentId) WHERE IsActive = 1;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_CreditTransferRequest_Status' AND object_id = OBJECT_ID(N'dbo.CreditTransferRequest'))
    CREATE NONCLUSTERED INDEX IX_CreditTransferRequest_Status ON dbo.CreditTransferRequest (Status) WHERE IsActive = 1;
GO

/*==============================================================================
  VERSION STAMP
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM dbo.SchemaVersion WHERE ScriptNumber = 12)
    INSERT INTO dbo.SchemaVersion (ScriptNumber, ScriptName, AppliedDate, AppliedBy, CreatedBy)
    VALUES (12, N'12_CreditTransfer', GETUTCDATE(), N'db-designer', N'db-designer');
GO

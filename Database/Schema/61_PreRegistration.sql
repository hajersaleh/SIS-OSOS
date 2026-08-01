/*==============================================================================
  File      : 61_PreRegistration.sql
  Module    : Registration Planning & Pre-registration (PRD Phase 7 §4)
  Database  : SIS_V1  (Microsoft SQL Server)
  Purpose   : Closes the final real PRD gap found during the traceability
              review (2026-07-29/30): the PRD's own §12 database design names
              `PreRegistrationIntent(StudentId, SemesterId, CourseId)` but no
              such table existed. Adds that table plus a pre-registration
              window (mirrors the existing RegistrationOpenDate/CloseDate
              pattern already on dbo.Semester) so a policy-enabled intent-
              capture period can run ahead of real registration.
  Notes     : Idempotent. Depends on 03 (Semester, Course), 05 (Student).
==============================================================================*/
USE SIS_V1;
GO

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

/*------------------------------------------------------------------------------
  Semester pre-registration window : mirrors RegistrationOpenDate/CloseDate.
  NULL/NULL = no pre-registration window configured for this term.
------------------------------------------------------------------------------*/
IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.Semester') AND name = 'PreRegistrationOpenDate')
    ALTER TABLE dbo.Semester ADD PreRegistrationOpenDate DATETIME2 NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.Semester') AND name = 'PreRegistrationCloseDate')
    ALTER TABLE dbo.Semester ADD PreRegistrationCloseDate DATETIME2 NULL;
GO

/*------------------------------------------------------------------------------
  PreRegistrationIntent : a student's non-binding intent to take a course in
  a future semester (no seat commitment, no CourseSection reference — supply
  side hasn't necessarily built sections yet). Feeds the demand-forecast grid
  and, once real registration opens, is surfaced back to the student as a
  one-click "register your pre-selected courses" quick action.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.PreRegistrationIntent', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.PreRegistrationIntent
    (
        IntentId        INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_PreRegistrationIntent PRIMARY KEY,
        StudentId       INT             NOT NULL,
        SemesterId      INT             NOT NULL,
        CourseId        INT             NOT NULL,
        CreatedBy       NVARCHAR(100)   NOT NULL,
        CreatedDate     DATETIME2       NOT NULL CONSTRAINT DF_PreRegistrationIntent_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)   NULL,
        ModifiedDate    DATETIME2       NULL,
        IsActive        BIT             NOT NULL CONSTRAINT DF_PreRegistrationIntent_IsActive DEFAULT 1,
        CONSTRAINT UQ_PreRegistrationIntent UNIQUE (StudentId, SemesterId, CourseId)
    );
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_PreRegIntent_Student')
    ALTER TABLE dbo.PreRegistrationIntent ADD CONSTRAINT FK_PreRegIntent_Student
        FOREIGN KEY (StudentId) REFERENCES dbo.Student (StudentId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_PreRegIntent_Semester')
    ALTER TABLE dbo.PreRegistrationIntent ADD CONSTRAINT FK_PreRegIntent_Semester
        FOREIGN KEY (SemesterId) REFERENCES dbo.Semester (SemesterId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_PreRegIntent_Course')
    ALTER TABLE dbo.PreRegistrationIntent ADD CONSTRAINT FK_PreRegIntent_Course
        FOREIGN KEY (CourseId) REFERENCES dbo.Course (CourseId);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_PreRegIntent_Semester' AND object_id = OBJECT_ID(N'dbo.PreRegistrationIntent'))
    CREATE NONCLUSTERED INDEX IX_PreRegIntent_Semester ON dbo.PreRegistrationIntent (SemesterId, CourseId) WHERE IsActive = 1;
GO

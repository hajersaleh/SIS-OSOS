/*==============================================================================
  File      : 36_ExamDepth.sql
  Module    : Examination Management — Depth extension (WP-3.5)
  Database  : SIS_V1  (Microsoft SQL Server)
  Purpose   : Make-up exams (self-referencing ExamSchedule.ParentExamId), seat
              assignment, structured invigilator assignment (additive to the
              existing free-text ExamSchedule.InvigilatorIds), and exam incident
              reporting with an optional grade hold flag.
  Notes     : Idempotent. Depends on 08_Assessment_Grading.sql (ExamSchedule),
              05_Student.sql (Student), 02_Organization.sql (Room, StaffMember).
              Does NOT alter dbo.ExamAttendance.Status CHECK constraint.
==============================================================================*/
USE SIS_V1;
GO

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

/*------------------------------------------------------------------------------
  ExamSchedule.ParentExamId : links a make-up exam sitting to the original exam.
------------------------------------------------------------------------------*/
IF NOT EXISTS (SELECT 1 FROM sys.columns
                WHERE object_id = OBJECT_ID(N'dbo.ExamSchedule') AND name = N'ParentExamId')
    ALTER TABLE dbo.ExamSchedule ADD ParentExamId INT NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_ExamSchedule_ParentExam')
    ALTER TABLE dbo.ExamSchedule ADD CONSTRAINT FK_ExamSchedule_ParentExam
        FOREIGN KEY (ParentExamId) REFERENCES dbo.ExamSchedule (ExamId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_ExamSchedule_ParentExam' AND object_id = OBJECT_ID(N'dbo.ExamSchedule'))
    CREATE NONCLUSTERED INDEX IX_ExamSchedule_ParentExam ON dbo.ExamSchedule (ParentExamId) WHERE ParentExamId IS NOT NULL;
GO

/*------------------------------------------------------------------------------
  ExamSeatAssignment : one seat per student per exam sitting.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.ExamSeatAssignment', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.ExamSeatAssignment
    (
        SeatId          INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_ExamSeatAssignment PRIMARY KEY,
        ExamId          INT              NOT NULL,
        StudentId       INT              NOT NULL,
        RoomId          INT              NULL,
        SeatNumber      NVARCHAR(20)     NULL,
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_ExamSeatAssignment_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_ExamSeatAssignment_IsActive DEFAULT 1,
        CONSTRAINT UQ_ExamSeatAssignment UNIQUE (ExamId, StudentId)
    );
END
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_ExamSeatAssignment_Exam')
    ALTER TABLE dbo.ExamSeatAssignment ADD CONSTRAINT FK_ExamSeatAssignment_Exam
        FOREIGN KEY (ExamId) REFERENCES dbo.ExamSchedule (ExamId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_ExamSeatAssignment_Student')
    ALTER TABLE dbo.ExamSeatAssignment ADD CONSTRAINT FK_ExamSeatAssignment_Student
        FOREIGN KEY (StudentId) REFERENCES dbo.Student (StudentId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_ExamSeatAssignment_Room')
    ALTER TABLE dbo.ExamSeatAssignment ADD CONSTRAINT FK_ExamSeatAssignment_Room
        FOREIGN KEY (RoomId) REFERENCES dbo.Room (RoomId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_ExamSeatAssignment_Exam' AND object_id = OBJECT_ID(N'dbo.ExamSeatAssignment'))
    CREATE NONCLUSTERED INDEX IX_ExamSeatAssignment_Exam ON dbo.ExamSeatAssignment (ExamId) WHERE IsActive = 1;
GO

/*------------------------------------------------------------------------------
  ExamInvigilator : structured invigilator assignment (Chief/Assistant).
  Additive — the pre-existing ExamSchedule.InvigilatorIds free-text column is
  left untouched for backward compatibility.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.ExamInvigilator', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.ExamInvigilator
    (
        InvigilatorId   INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_ExamInvigilator PRIMARY KEY,
        ExamId          INT              NOT NULL,
        StaffId         INT              NOT NULL,
        Role            NVARCHAR(20)     NOT NULL
                        CONSTRAINT CK_ExamInvigilator_Role CHECK (Role IN (N'Chief',N'Assistant')),
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_ExamInvigilator_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_ExamInvigilator_IsActive DEFAULT 1,
        CONSTRAINT UQ_ExamInvigilator UNIQUE (ExamId, StaffId)
    );
END
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_ExamInvigilator_Exam')
    ALTER TABLE dbo.ExamInvigilator ADD CONSTRAINT FK_ExamInvigilator_Exam
        FOREIGN KEY (ExamId) REFERENCES dbo.ExamSchedule (ExamId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_ExamInvigilator_Staff')
    ALTER TABLE dbo.ExamInvigilator ADD CONSTRAINT FK_ExamInvigilator_Staff
        FOREIGN KEY (StaffId) REFERENCES dbo.StaffMember (StaffId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_ExamInvigilator_Exam' AND object_id = OBJECT_ID(N'dbo.ExamInvigilator'))
    CREATE NONCLUSTERED INDEX IX_ExamInvigilator_Exam ON dbo.ExamInvigilator (ExamId) WHERE IsActive = 1;
GO

/*------------------------------------------------------------------------------
  ExamIncident : incident reported during/around an exam sitting, optionally
  holding grade publication for the affected student.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.ExamIncident', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.ExamIncident
    (
        IncidentId      INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_ExamIncident PRIMARY KEY,
        ExamId          INT              NOT NULL,
        StudentId       INT              NULL,
        IncidentType    NVARCHAR(50)     NOT NULL,
        Description     NVARCHAR(500)    NULL,
        Status          NVARCHAR(20)     NOT NULL
                        CONSTRAINT CK_ExamIncident_Status CHECK (Status IN (N'Reported',N'UnderReview',N'Resolved'))
                        CONSTRAINT DF_ExamIncident_Status DEFAULT N'Reported',
        GradeHold       BIT              NOT NULL CONSTRAINT DF_ExamIncident_GradeHold DEFAULT 0,
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_ExamIncident_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_ExamIncident_IsActive DEFAULT 1
    );
END
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_ExamIncident_Exam')
    ALTER TABLE dbo.ExamIncident ADD CONSTRAINT FK_ExamIncident_Exam
        FOREIGN KEY (ExamId) REFERENCES dbo.ExamSchedule (ExamId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_ExamIncident_Student')
    ALTER TABLE dbo.ExamIncident ADD CONSTRAINT FK_ExamIncident_Student
        FOREIGN KEY (StudentId) REFERENCES dbo.Student (StudentId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_ExamIncident_Exam' AND object_id = OBJECT_ID(N'dbo.ExamIncident'))
    CREATE NONCLUSTERED INDEX IX_ExamIncident_Exam ON dbo.ExamIncident (ExamId) WHERE IsActive = 1;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_ExamIncident_Student' AND object_id = OBJECT_ID(N'dbo.ExamIncident'))
    CREATE NONCLUSTERED INDEX IX_ExamIncident_Student ON dbo.ExamIncident (StudentId) WHERE IsActive = 1 AND StudentId IS NOT NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_ExamIncident_GradeHold' AND object_id = OBJECT_ID(N'dbo.ExamIncident'))
    CREATE NONCLUSTERED INDEX IX_ExamIncident_GradeHold ON dbo.ExamIncident (StudentId, GradeHold) WHERE IsActive = 1 AND GradeHold = 1;
GO

/*==============================================================================
  VERSION STAMP
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM dbo.SchemaVersion WHERE ScriptNumber = 36)
    INSERT INTO dbo.SchemaVersion (ScriptNumber, ScriptName, AppliedDate, AppliedBy, CreatedBy)
    VALUES (36, N'36_ExamDepth', GETUTCDATE(), N'db-designer', N'db-designer');
GO

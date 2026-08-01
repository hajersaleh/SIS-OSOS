/*==============================================================================
  File      : 07_Attendance.sql
  Module    : Attendance Management
  Database  : SIS_V1  (Microsoft SQL Server)
  Purpose   : Class attendance sessions, per-student attendance records,
              excuses, warnings and per-course attendance summaries.
  Notes     : Idempotent. Depends on 02 (nothing directly), 03 (Semester),
              05 (Student/StudentCourseEnrollment), 06 (CourseSection).
              AttendanceRecord is high-volume (BIGINT key); a date range
              partition (ps_ByDate on SessionDate) is applied by the
              partitioning migration script — kept as a heap-friendly table
              here so this schema file runs standalone.
==============================================================================*/
USE SIS_V1;
GO

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

/*------------------------------------------------------------------------------
  AttendanceSession : A single teaching session against a section.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.AttendanceSession', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.AttendanceSession
    (
        SessionId       INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_AttendanceSession PRIMARY KEY,
        SectionId       INT              NOT NULL,
        SessionDate     DATE             NOT NULL,
        StartTime       TIME             NOT NULL,
        EndTime         TIME             NOT NULL,
        SessionType     NVARCHAR(20)     NOT NULL
                        CONSTRAINT CK_AttendanceSession_Type CHECK (SessionType IN (N'Lecture',N'Lab',N'Tutorial',N'Exam',N'Field')),
        QRCode          NVARCHAR(500)    NULL,
        QRExpiry        DATETIME2        NULL,
        PostedBy        NVARCHAR(100)    NULL,
        PostedDate      DATETIME2        NULL,
        IsPosted        BIT              NOT NULL CONSTRAINT DF_AttendanceSession_IsPosted DEFAULT 0,
        Notes           NVARCHAR(500)    NULL,
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_AttendanceSession_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_AttendanceSession_IsActive DEFAULT 1
    );
END
GO

/*------------------------------------------------------------------------------
  AttendanceExcuse : Student excuse request covering a date range/session.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.AttendanceExcuse', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.AttendanceExcuse
    (
        ExcuseId        INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_AttendanceExcuse PRIMARY KEY,
        StudentId       INT              NOT NULL,
        SessionId       INT              NULL,
        DateFrom        DATE             NOT NULL,
        DateTo          DATE             NOT NULL,
        ExcuseType      NVARCHAR(50)     NOT NULL,
        DocumentPath    NVARCHAR(500)    NULL,
        Status          NVARCHAR(20)     NOT NULL
                        CONSTRAINT CK_AttendanceExcuse_Status CHECK (Status IN (N'Pending',N'Approved',N'Rejected')),
        SubmittedDate   DATETIME2        NOT NULL CONSTRAINT DF_AttendanceExcuse_Submitted DEFAULT GETUTCDATE(),
        ReviewedBy      NVARCHAR(100)    NULL,
        ReviewedDate    DATETIME2        NULL,
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_AttendanceExcuse_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_AttendanceExcuse_IsActive DEFAULT 1
    );
END
GO

/*------------------------------------------------------------------------------
  AttendanceRecord : Per-student attendance status for a session (high volume).
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.AttendanceRecord', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.AttendanceRecord
    (
        RecordId        BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_AttendanceRecord PRIMARY KEY,
        SessionId       INT              NOT NULL,
        StudentId       INT              NOT NULL,
        EnrollmentId    INT              NOT NULL,
        Status          NVARCHAR(20)     NOT NULL
                        CONSTRAINT CK_AttendanceRecord_Status CHECK (Status IN (N'Present',N'Absent',N'Late',N'Excused',N'NotApplicable')),
        MarkedBy        NVARCHAR(100)    NULL,
        MarkedDate      DATETIME2        NULL,
        MarkedMethod    NVARCHAR(20)     NOT NULL
                        CONSTRAINT CK_AttendanceRecord_Method CHECK (MarkedMethod IN (N'QR',N'Manual',N'System',N'Biometric')),
        ExcuseId        INT              NULL,
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_AttendanceRecord_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_AttendanceRecord_IsActive DEFAULT 1,
        CONSTRAINT UQ_AttendanceRecord UNIQUE (SessionId, StudentId)
    );
END
GO

/*------------------------------------------------------------------------------
  AttendanceWarning : Escalating absence warning issued to a student.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.AttendanceWarning', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.AttendanceWarning
    (
        WarningId           INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_AttendanceWarning PRIMARY KEY,
        StudentId           INT             NOT NULL,
        SectionId           INT             NOT NULL,
        SemesterId          INT             NOT NULL,
        WarningLevel        INT             NOT NULL
                            CONSTRAINT CK_AttendanceWarning_Level CHECK (WarningLevel IN (1,2,3)),
        AttendancePercent   DECIMAL(5,2)    NOT NULL,
        IssuedDate          DATETIME2       NOT NULL CONSTRAINT DF_AttendanceWarning_Issued DEFAULT GETUTCDATE(),
        IssuedBy            NVARCHAR(100)   NOT NULL,
        NotificationSent    BIT             NOT NULL CONSTRAINT DF_AttendanceWarning_Notified DEFAULT 0,
        CreatedBy           NVARCHAR(100)   NOT NULL,
        CreatedDate         DATETIME2       NOT NULL CONSTRAINT DF_AttendanceWarning_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy          NVARCHAR(100)   NULL,
        ModifiedDate        DATETIME2       NULL,
        IsActive            BIT             NOT NULL CONSTRAINT DF_AttendanceWarning_IsActive DEFAULT 1
    );
END
GO

/*------------------------------------------------------------------------------
  StudentCourseAttendanceSummary : Rolled-up attendance per student/section.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.StudentCourseAttendanceSummary', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.StudentCourseAttendanceSummary
    (
        SummaryId       INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_StudentCourseAttendanceSummary PRIMARY KEY,
        StudentId       INT              NOT NULL,
        SectionId       INT              NOT NULL,
        SemesterId      INT              NOT NULL,
        TotalSessions   INT              NOT NULL CONSTRAINT DF_SCAS_TotalSessions DEFAULT 0,
        PresentCount    INT              NOT NULL CONSTRAINT DF_SCAS_PresentCount DEFAULT 0,
        AbsentCount     INT              NOT NULL CONSTRAINT DF_SCAS_AbsentCount DEFAULT 0,
        LateCount       INT              NOT NULL CONSTRAINT DF_SCAS_LateCount DEFAULT 0,
        ExcusedCount    INT              NOT NULL CONSTRAINT DF_SCAS_ExcusedCount DEFAULT 0,
        AttendancePercent AS (CASE WHEN TotalSessions = 0 THEN 0
                              ELSE CAST(PresentCount + ExcusedCount AS DECIMAL(9,2)) / TotalSessions * 100 END) PERSISTED,
        LastUpdated     DATETIME2        NOT NULL CONSTRAINT DF_SCAS_LastUpdated DEFAULT GETUTCDATE(),
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_SCAS_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_SCAS_IsActive DEFAULT 1,
        CONSTRAINT UQ_StudentCourseAttendanceSummary UNIQUE (StudentId, SectionId, SemesterId)
    );
END
GO

/*==============================================================================
  FOREIGN KEYS
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_AttendanceSession_Section')
    ALTER TABLE dbo.AttendanceSession ADD CONSTRAINT FK_AttendanceSession_Section
        FOREIGN KEY (SectionId) REFERENCES dbo.CourseSection (SectionId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_AttendanceExcuse_Student')
    ALTER TABLE dbo.AttendanceExcuse ADD CONSTRAINT FK_AttendanceExcuse_Student
        FOREIGN KEY (StudentId) REFERENCES dbo.Student (StudentId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_AttendanceExcuse_Session')
    ALTER TABLE dbo.AttendanceExcuse ADD CONSTRAINT FK_AttendanceExcuse_Session
        FOREIGN KEY (SessionId) REFERENCES dbo.AttendanceSession (SessionId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_AttendanceRecord_Session')
    ALTER TABLE dbo.AttendanceRecord ADD CONSTRAINT FK_AttendanceRecord_Session
        FOREIGN KEY (SessionId) REFERENCES dbo.AttendanceSession (SessionId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_AttendanceRecord_Student')
    ALTER TABLE dbo.AttendanceRecord ADD CONSTRAINT FK_AttendanceRecord_Student
        FOREIGN KEY (StudentId) REFERENCES dbo.Student (StudentId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_AttendanceRecord_Enrollment')
    ALTER TABLE dbo.AttendanceRecord ADD CONSTRAINT FK_AttendanceRecord_Enrollment
        FOREIGN KEY (EnrollmentId) REFERENCES dbo.StudentCourseEnrollment (EnrollmentId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_AttendanceRecord_Excuse')
    ALTER TABLE dbo.AttendanceRecord ADD CONSTRAINT FK_AttendanceRecord_Excuse
        FOREIGN KEY (ExcuseId) REFERENCES dbo.AttendanceExcuse (ExcuseId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_AttendanceWarning_Student')
    ALTER TABLE dbo.AttendanceWarning ADD CONSTRAINT FK_AttendanceWarning_Student
        FOREIGN KEY (StudentId) REFERENCES dbo.Student (StudentId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_AttendanceWarning_Section')
    ALTER TABLE dbo.AttendanceWarning ADD CONSTRAINT FK_AttendanceWarning_Section
        FOREIGN KEY (SectionId) REFERENCES dbo.CourseSection (SectionId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_AttendanceWarning_Semester')
    ALTER TABLE dbo.AttendanceWarning ADD CONSTRAINT FK_AttendanceWarning_Semester
        FOREIGN KEY (SemesterId) REFERENCES dbo.Semester (SemesterId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_SCAS_Student')
    ALTER TABLE dbo.StudentCourseAttendanceSummary ADD CONSTRAINT FK_SCAS_Student
        FOREIGN KEY (StudentId) REFERENCES dbo.Student (StudentId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_SCAS_Section')
    ALTER TABLE dbo.StudentCourseAttendanceSummary ADD CONSTRAINT FK_SCAS_Section
        FOREIGN KEY (SectionId) REFERENCES dbo.CourseSection (SectionId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_SCAS_Semester')
    ALTER TABLE dbo.StudentCourseAttendanceSummary ADD CONSTRAINT FK_SCAS_Semester
        FOREIGN KEY (SemesterId) REFERENCES dbo.Semester (SemesterId);
GO

/*==============================================================================
  INDEXES
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_AttendanceSession_Section_Date' AND object_id = OBJECT_ID(N'dbo.AttendanceSession'))
    CREATE NONCLUSTERED INDEX IX_AttendanceSession_Section_Date ON dbo.AttendanceSession (SectionId, SessionDate);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_AttendanceRecord_Student' AND object_id = OBJECT_ID(N'dbo.AttendanceRecord'))
    CREATE NONCLUSTERED INDEX IX_AttendanceRecord_Student ON dbo.AttendanceRecord (StudentId, SessionId) INCLUDE (Status);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_AttendanceRecord_Enrollment' AND object_id = OBJECT_ID(N'dbo.AttendanceRecord'))
    CREATE NONCLUSTERED INDEX IX_AttendanceRecord_Enrollment ON dbo.AttendanceRecord (EnrollmentId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_AttendanceExcuse_Student' AND object_id = OBJECT_ID(N'dbo.AttendanceExcuse'))
    CREATE NONCLUSTERED INDEX IX_AttendanceExcuse_Student ON dbo.AttendanceExcuse (StudentId, Status);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_AttendanceWarning_Student' AND object_id = OBJECT_ID(N'dbo.AttendanceWarning'))
    CREATE NONCLUSTERED INDEX IX_AttendanceWarning_Student ON dbo.AttendanceWarning (StudentId, SectionId, SemesterId);
GO

/*==============================================================================
  VERSION STAMP
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM dbo.SchemaVersion WHERE ScriptNumber = 7)
    INSERT INTO dbo.SchemaVersion (ScriptNumber, ScriptName, AppliedDate, AppliedBy, CreatedBy)
    VALUES (7, N'07_Attendance', GETUTCDATE(), N'db-designer', N'db-designer');
GO

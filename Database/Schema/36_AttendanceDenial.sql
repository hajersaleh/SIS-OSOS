/*==============================================================================
  File      : 36_AttendanceDenial.sql
  Module    : Attendance Management — Attendance Denial Workflow (WP-3.4)
  Database  : SIS_V1  (Microsoft SQL Server)
  Purpose   : Extends the existing Attendance module (07_Attendance.sql —
              AttendanceSession / AttendanceRecord / AttendanceExcuse /
              AttendanceWarning / StudentCourseAttendanceSummary) with an
              exam-denial workflow: when a student's confirmed absence rate
              crosses the module's existing most-severe warning threshold
              (dbo.SystemPolicy-backed policy.level3, defaulting to 65%
              attendance — see backend/src/modules/attendance/attendance.service.js
              getPolicy()), a Candidate AttendanceDenial row is created. Staff
              then Confirm (bars the student from the exam, ExamBarred=1) or
              Overturn (dismisses the candidacy) it via
              POST /attendance/denials/:id/confirm|overturn (ATTENDANCE:UPDATE
              — no new RBAC action added; reuses the existing ATTENDANCE
              resource per the WP-3.4 brief). Confirmation is blocked while a
              Pending (unreviewed) AttendanceExcuse still covers one of the
              absences that pushed the student over the threshold.
  Notes     : Idempotent (IF OBJECT_ID checks). Depends on 05_Student.sql
              (dbo.Student), 06_CourseOffering.sql (dbo.CourseSection),
              03_Academic_Structure.sql (dbo.Semester), and 07_Attendance.sql
              (dbo.AttendanceWarning, whose WarningId this table FKs against —
              the table already exists, per the WP-3.4 brief's instruction to
              only fall back to a plain nullable INT if it did not).
              Next free schema number at authoring time: 35 was open too, but
              this file takes 36 per the WP-3.4 task brief's explicit example
              to avoid any collision with other parallel wave agents claiming
              35 concurrently (29-34 already claimed this wave).
              Seeds one new dbo.SystemPolicy row: 'attendance.denial.appealDays'
              (read via the same safe dbo.SystemPolicy pattern as
              backend/src/assessment/services/grading.service.js's
              repo.getPolicies() — NOT the nonexistent dbo.SystemSetting table
              that attendance.service.js's getPolicy() silently falls back
              around; that is a known pre-existing latent bug, not to be
              repeated here).
==============================================================================*/
USE SIS_V1;
GO

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

/*------------------------------------------------------------------------------
  AttendanceDenial : Exam-denial candidacy/decision for a student in a section,
  triggered when the confirmed absence rate crosses the module's most-severe
  warning threshold. WarningId optionally links the AttendanceWarning row
  (if any) that was issued in the same evaluation pass; nullable because a
  denial can also be re-evaluated on a later posted session where no *new*
  warning fires (the student was already at max warning level).
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.AttendanceDenial', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.AttendanceDenial
    (
        DenialId                  INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_AttendanceDenial PRIMARY KEY,
        WarningId                 INT             NULL,
        StudentId                 INT             NOT NULL,
        SectionId                 INT             NOT NULL,
        SemesterId                INT             NOT NULL,
        AttendancePercentAtIssue  DECIMAL(5,2)    NOT NULL,
        Status                    NVARCHAR(20)    NOT NULL
                                  CONSTRAINT DF_AttendanceDenial_Status DEFAULT N'Candidate'
                                  CONSTRAINT CK_AttendanceDenial_Status
                                  CHECK (Status IN (N'Candidate',N'Confirmed',N'Overturned',N'Appealed',N'Final')),
        ExamBarred                BIT             NOT NULL CONSTRAINT DF_AttendanceDenial_ExamBarred DEFAULT 1,
        ReviewedBy                NVARCHAR(100)   NULL,
        ReviewedDate              DATETIME2       NULL,
        ReviewNotes               NVARCHAR(500)   NULL,
        AppealDeadline            DATE            NULL,
        CreatedBy                 NVARCHAR(100)   NOT NULL,
        CreatedDate                DATETIME2      NOT NULL CONSTRAINT DF_AttendanceDenial_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy                 NVARCHAR(100)  NULL,
        ModifiedDate                DATETIME2     NULL,
        IsActive                    BIT           NOT NULL CONSTRAINT DF_AttendanceDenial_IsActive DEFAULT 1,
        CONSTRAINT FK_AttendanceDenial_Warning FOREIGN KEY (WarningId) REFERENCES dbo.AttendanceWarning (WarningId),
        CONSTRAINT FK_AttendanceDenial_Student FOREIGN KEY (StudentId) REFERENCES dbo.Student (StudentId),
        CONSTRAINT FK_AttendanceDenial_Section FOREIGN KEY (SectionId) REFERENCES dbo.CourseSection (SectionId),
        CONSTRAINT FK_AttendanceDenial_Semester FOREIGN KEY (SemesterId) REFERENCES dbo.Semester (SemesterId)
    );

    CREATE NONCLUSTERED INDEX IX_AttendanceDenial_Student ON dbo.AttendanceDenial (StudentId);
    CREATE NONCLUSTERED INDEX IX_AttendanceDenial_Section ON dbo.AttendanceDenial (SectionId, SemesterId);
    CREATE NONCLUSTERED INDEX IX_AttendanceDenial_Status ON dbo.AttendanceDenial (Status);

    -- At most one non-Overturned (i.e. still-live) denial per student/section/semester;
    -- mirrors the app-level idempotency check in attendance.service.js's
    -- evaluateDenialCandidate() (findActiveDenial before insert). A simple comparison
    -- predicate keeps this a valid SQL Server filtered index.
    CREATE UNIQUE NONCLUSTERED INDEX UX_AttendanceDenial_LivePerStudentSection
        ON dbo.AttendanceDenial (StudentId, SectionId, SemesterId)
        WHERE Status <> N'Overturned' AND IsActive = 1;
END
GO

/*------------------------------------------------------------------------------
  Policy seed : appeal window length in days, applied to AppealDeadline when a
  denial is Confirmed. Read defensively (try/catch, default fallback) from the
  real dbo.SystemPolicy table by the service layer — see file header note.
------------------------------------------------------------------------------*/
IF NOT EXISTS (SELECT 1 FROM dbo.SystemPolicy WHERE PolicyKey = N'attendance.denial.appealDays')
    INSERT INTO dbo.SystemPolicy (PolicyKey, PolicyValue, DataType, Description, Module, CreatedBy)
    VALUES (N'attendance.denial.appealDays', N'14', N'Int', N'Number of days a student has to appeal a Confirmed attendance-based exam denial, counted from the confirmation date.', N'Attendance', N'seed');
GO

/*==============================================================================
  VERSION STAMP
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM dbo.SchemaVersion WHERE ScriptNumber = 36)
    INSERT INTO dbo.SchemaVersion (ScriptNumber, ScriptName, AppliedDate, AppliedBy, CreatedBy)
    VALUES (36, N'36_AttendanceDenial', GETUTCDATE(), N'wp3.4-agent', N'wp3.4-agent');
GO

PRINT N'[Schema/36] AttendanceDenial created.';
GO

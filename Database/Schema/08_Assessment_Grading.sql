/*==============================================================================
  File      : 08_Assessment_Grading.sql
  Module    : Examination Management + Grading Management + Academic Records
              (GPA/standing)
  Database  : SIS_V1  (Microsoft SQL Server)
  Purpose   : Assessment plans/components, student marks, section grade sheets
              (Draft->Submitted->Approved->Published approval workflow), grade
              change requests, exam schedules/attendance, per-term GPA records,
              and academic-standing history.
  Notes     : Idempotent. Depends on 03 (Semester, AcademicYear, GradingScale —
              already created), 05 (Student, StudentCourseEnrollment), 06
              (CourseSection, CourseOffering, Course, Room), 19 (WorkflowInstance).
              GradingScale/GradingScaleGrade already exist (03_Academic_Structure.sql)
              and are reused as-is by this module.
==============================================================================*/
USE SIS_V1;
GO

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

/*------------------------------------------------------------------------------
  AssessmentPlan : One active weighting plan per section.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.AssessmentPlan', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.AssessmentPlan
    (
        PlanId          INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_AssessmentPlan PRIMARY KEY,
        SectionId       INT              NOT NULL,
        SemesterId      INT              NOT NULL,
        Status          NVARCHAR(20)     NOT NULL
                        CONSTRAINT CK_AssessmentPlan_Status CHECK (Status IN (N'Draft',N'Published',N'Locked')),
        TotalWeight     DECIMAL(5,2)     NOT NULL CONSTRAINT DF_AssessmentPlan_TotalWeight DEFAULT 100,
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_AssessmentPlan_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_AssessmentPlan_IsActive DEFAULT 1
    );
END
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_AssessmentPlan_Section_Active' AND object_id = OBJECT_ID(N'dbo.AssessmentPlan'))
    CREATE UNIQUE NONCLUSTERED INDEX UX_AssessmentPlan_Section_Active ON dbo.AssessmentPlan (SectionId) WHERE IsActive = 1;
GO

/*------------------------------------------------------------------------------
  AssessmentComponent : Weighted graded item within a plan (quiz, midterm, ...).
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.AssessmentComponent', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.AssessmentComponent
    (
        ComponentId     INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_AssessmentComponent PRIMARY KEY,
        PlanId          INT              NOT NULL,
        ComponentName   NVARCHAR(100)    NOT NULL,
        ComponentType   NVARCHAR(30)     NOT NULL
                        CONSTRAINT CK_AssessmentComponent_Type CHECK (ComponentType IN
                            (N'Quiz',N'Assignment',N'Midterm',N'Final',N'Project',N'Participation',N'Presentation',N'Lab',N'Other')),
        Weight          DECIMAL(5,2)     NOT NULL,
        MaxMark         DECIMAL(10,2)    NOT NULL,
        IsMandatory     BIT              NOT NULL CONSTRAINT DF_AssessmentComponent_IsMandatory DEFAULT 1,
        DueDate         DATE             NULL,
        Description     NVARCHAR(500)    NULL,
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_AssessmentComponent_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_AssessmentComponent_IsActive DEFAULT 1
    );
END
GO

/*------------------------------------------------------------------------------
  StudentAssessmentMark : A student's mark for one component (upserted).
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.StudentAssessmentMark', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.StudentAssessmentMark
    (
        MarkId          INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_StudentAssessmentMark PRIMARY KEY,
        ComponentId     INT              NOT NULL,
        StudentId       INT              NOT NULL,
        EnrollmentId    INT              NOT NULL,
        Mark            DECIMAL(10,2)    NULL,
        IsExcused       BIT              NOT NULL CONSTRAINT DF_StudentAssessmentMark_IsExcused DEFAULT 0,
        Notes           NVARCHAR(500)    NULL,
        EnteredBy       NVARCHAR(100)    NULL,
        EnteredDate     DATETIME2        NULL,
        ReviewedBy      NVARCHAR(100)    NULL,
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_StudentAssessmentMark_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_StudentAssessmentMark_IsActive DEFAULT 1,
        CONSTRAINT UQ_StudentAssessmentMark UNIQUE (ComponentId, StudentId)
    );
END
GO

/*------------------------------------------------------------------------------
  SectionGradeSheet : One active grade sheet per section, driving the
  Draft -> Submitted -> Approved -> Published approval workflow.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.SectionGradeSheet', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.SectionGradeSheet
    (
        SheetId             INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_SectionGradeSheet PRIMARY KEY,
        SectionId           INT             NOT NULL,
        SemesterId          INT             NOT NULL,
        Status              NVARCHAR(20)    NOT NULL
                            CONSTRAINT CK_SectionGradeSheet_Status CHECK (Status IN (N'Draft',N'Submitted',N'Approved',N'Published',N'Locked')),
        SubmittedBy         NVARCHAR(100)   NULL,
        SubmittedDate       DATETIME2       NULL,
        ApprovedBy          NVARCHAR(100)   NULL,
        ApprovedDate        DATETIME2       NULL,
        PublishedDate       DATETIME2       NULL,
        WorkflowInstanceId  INT             NULL,
        CreatedBy           NVARCHAR(100)   NOT NULL,
        CreatedDate         DATETIME2       NOT NULL CONSTRAINT DF_SectionGradeSheet_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy          NVARCHAR(100)   NULL,
        ModifiedDate        DATETIME2       NULL,
        IsActive            BIT             NOT NULL CONSTRAINT DF_SectionGradeSheet_IsActive DEFAULT 1
    );
END
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_SectionGradeSheet_Section_Active' AND object_id = OBJECT_ID(N'dbo.SectionGradeSheet'))
    CREATE UNIQUE NONCLUSTERED INDEX UX_SectionGradeSheet_Section_Active ON dbo.SectionGradeSheet (SectionId) WHERE IsActive = 1;
GO

/*------------------------------------------------------------------------------
  SectionGradeEntry : One computed/final grade row per student on a sheet.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.SectionGradeEntry', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.SectionGradeEntry
    (
        EntryId         INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_SectionGradeEntry PRIMARY KEY,
        SheetId         INT              NOT NULL,
        StudentId       INT              NOT NULL,
        EnrollmentId    INT              NOT NULL,
        TotalPercent    DECIMAL(5,2)     NULL,
        LetterGrade     NVARCHAR(5)      NULL,
        GradePoints     DECIMAL(4,2)     NULL,
        IsPassed        BIT              NULL,
        IsAbsent        BIT              NOT NULL CONSTRAINT DF_SectionGradeEntry_IsAbsent DEFAULT 0,
        Notes           NVARCHAR(500)    NULL,
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_SectionGradeEntry_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_SectionGradeEntry_IsActive DEFAULT 1,
        CONSTRAINT UQ_SectionGradeEntry UNIQUE (SheetId, StudentId)
    );
END
GO

/*------------------------------------------------------------------------------
  GradeChangeRequest : Post-publication grade correction, workflow-approved.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.GradeChangeRequest', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.GradeChangeRequest
    (
        RequestId           INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_GradeChangeRequest PRIMARY KEY,
        RequestNumber        NVARCHAR(50)    NOT NULL CONSTRAINT UQ_GradeChangeRequest_Number UNIQUE,
        SectionId            INT             NOT NULL,
        StudentId            INT             NOT NULL,
        EnrollmentId         INT             NOT NULL,
        OldGrade             NVARCHAR(5)     NULL,
        NewGrade             NVARCHAR(5)     NOT NULL,
        Reason               NVARCHAR(MAX)   NOT NULL,
        SupportingDoc        NVARCHAR(500)   NULL,
        Status               NVARCHAR(20)    NOT NULL
                             CONSTRAINT CK_GradeChangeRequest_Status CHECK (Status IN (N'Submitted',N'UnderReview',N'Approved',N'Rejected')),
        WorkflowInstanceId   INT             NULL,
        CreatedBy            NVARCHAR(100)   NOT NULL,
        CreatedDate          DATETIME2       NOT NULL CONSTRAINT DF_GradeChangeRequest_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy           NVARCHAR(100)   NULL,
        ModifiedDate         DATETIME2       NULL,
        IsActive             BIT             NOT NULL CONSTRAINT DF_GradeChangeRequest_IsActive DEFAULT 1
    );
END
GO

/*------------------------------------------------------------------------------
  ExamSchedule : A scheduled exam sitting for a section.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.ExamSchedule', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.ExamSchedule
    (
        ExamId          INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_ExamSchedule PRIMARY KEY,
        SectionId       INT              NOT NULL,
        SemesterId      INT              NOT NULL,
        ExamType        NVARCHAR(20)     NOT NULL
                        CONSTRAINT CK_ExamSchedule_Type CHECK (ExamType IN (N'Midterm',N'Final',N'Quiz',N'Makeup')),
        ExamDate        DATE             NOT NULL,
        StartTime       NVARCHAR(20)     NOT NULL,
        EndTime         NVARCHAR(20)     NOT NULL,
        RoomId          INT              NULL,
        InvigilatorIds  NVARCHAR(4000)   NULL,
        Status          NVARCHAR(20)     NOT NULL
                        CONSTRAINT CK_ExamSchedule_Status CHECK (Status IN (N'Scheduled',N'Completed',N'Cancelled',N'Postponed')),
        Notes           NVARCHAR(500)    NULL,
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_ExamSchedule_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_ExamSchedule_IsActive DEFAULT 1
    );
END
GO

/*------------------------------------------------------------------------------
  ExamAttendance : Per-student presence at an exam sitting (upserted).
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.ExamAttendance', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.ExamAttendance
    (
        ExamAttendanceId INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_ExamAttendance PRIMARY KEY,
        ExamId          INT              NOT NULL,
        StudentId       INT              NOT NULL,
        Status          NVARCHAR(20)     NOT NULL
                        CONSTRAINT CK_ExamAttendance_Status CHECK (Status IN (N'Present',N'Absent',N'Excused')),
        MarkedBy        NVARCHAR(100)    NULL,
        MarkedDate      DATETIME2        NULL,
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_ExamAttendance_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_ExamAttendance_IsActive DEFAULT 1,
        CONSTRAINT UQ_ExamAttendance UNIQUE (ExamId, StudentId)
    );
END
GO

/*------------------------------------------------------------------------------
  StudentTermRecord : Per-student, per-semester GPA snapshot.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.StudentTermRecord', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.StudentTermRecord
    (
        TermRecordId          INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_StudentTermRecord PRIMARY KEY,
        StudentId              INT             NOT NULL,
        SemesterId              INT             NOT NULL,
        TermGPA                 DECIMAL(4,2)    NULL,
        CumulativeGPA           DECIMAL(4,2)    NULL,
        CreditHoursAttempted    INT             NOT NULL CONSTRAINT DF_StudentTermRecord_Attempted DEFAULT 0,
        CreditHoursEarned       INT             NOT NULL CONSTRAINT DF_StudentTermRecord_Earned DEFAULT 0,
        CreatedBy               NVARCHAR(100)   NOT NULL,
        CreatedDate              DATETIME2       NOT NULL CONSTRAINT DF_StudentTermRecord_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy               NVARCHAR(100)   NULL,
        ModifiedDate             DATETIME2       NULL,
        IsActive                 BIT             NOT NULL CONSTRAINT DF_StudentTermRecord_IsActive DEFAULT 1,
        CONSTRAINT UQ_StudentTermRecord UNIQUE (StudentId, SemesterId)
    );
END
GO

/*------------------------------------------------------------------------------
  StudentStandingHistory : Per-student, per-semester academic-standing evaluation.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.StudentStandingHistory', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.StudentStandingHistory
    (
        HistoryId               INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_StudentStandingHistory PRIMARY KEY,
        StudentId                INT             NOT NULL,
        SemesterId                INT             NOT NULL,
        TermGPA                   DECIMAL(4,2)    NULL,
        CumulativeGPA             DECIMAL(4,2)    NULL,
        CreditHoursAttempted      INT             NOT NULL CONSTRAINT DF_StudentStandingHistory_Attempted DEFAULT 0,
        CreditHoursEarned         INT             NOT NULL CONSTRAINT DF_StudentStandingHistory_Earned DEFAULT 0,
        AcademicStanding          NVARCHAR(30)    NOT NULL
                                  CONSTRAINT CK_StudentStandingHistory_Standing CHECK (AcademicStanding IN
                                      (N'GoodStanding',N'Warning',N'Probation',N'Suspension',N'Dismissal')),
        PreviousStanding          NVARCHAR(30)    NULL,
        EvaluationDate            DATETIME2       NOT NULL CONSTRAINT DF_StudentStandingHistory_EvalDate DEFAULT GETUTCDATE(),
        CreatedBy                 NVARCHAR(100)   NOT NULL,
        CreatedDate                DATETIME2       NOT NULL CONSTRAINT DF_StudentStandingHistory_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy                 NVARCHAR(100)   NULL,
        ModifiedDate                DATETIME2       NULL,
        IsActive                    BIT             NOT NULL CONSTRAINT DF_StudentStandingHistory_IsActive DEFAULT 1,
        CONSTRAINT UQ_StudentStandingHistory UNIQUE (StudentId, SemesterId)
    );
END
GO

/*==============================================================================
  FOREIGN KEYS
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_AssessmentPlan_Section')
    ALTER TABLE dbo.AssessmentPlan ADD CONSTRAINT FK_AssessmentPlan_Section
        FOREIGN KEY (SectionId) REFERENCES dbo.CourseSection (SectionId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_AssessmentPlan_Semester')
    ALTER TABLE dbo.AssessmentPlan ADD CONSTRAINT FK_AssessmentPlan_Semester
        FOREIGN KEY (SemesterId) REFERENCES dbo.Semester (SemesterId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_AssessmentComponent_Plan')
    ALTER TABLE dbo.AssessmentComponent ADD CONSTRAINT FK_AssessmentComponent_Plan
        FOREIGN KEY (PlanId) REFERENCES dbo.AssessmentPlan (PlanId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_StudentAssessmentMark_Component')
    ALTER TABLE dbo.StudentAssessmentMark ADD CONSTRAINT FK_StudentAssessmentMark_Component
        FOREIGN KEY (ComponentId) REFERENCES dbo.AssessmentComponent (ComponentId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_StudentAssessmentMark_Student')
    ALTER TABLE dbo.StudentAssessmentMark ADD CONSTRAINT FK_StudentAssessmentMark_Student
        FOREIGN KEY (StudentId) REFERENCES dbo.Student (StudentId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_StudentAssessmentMark_Enrollment')
    ALTER TABLE dbo.StudentAssessmentMark ADD CONSTRAINT FK_StudentAssessmentMark_Enrollment
        FOREIGN KEY (EnrollmentId) REFERENCES dbo.StudentCourseEnrollment (EnrollmentId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_SectionGradeSheet_Section')
    ALTER TABLE dbo.SectionGradeSheet ADD CONSTRAINT FK_SectionGradeSheet_Section
        FOREIGN KEY (SectionId) REFERENCES dbo.CourseSection (SectionId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_SectionGradeSheet_Semester')
    ALTER TABLE dbo.SectionGradeSheet ADD CONSTRAINT FK_SectionGradeSheet_Semester
        FOREIGN KEY (SemesterId) REFERENCES dbo.Semester (SemesterId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_SectionGradeSheet_WorkflowInstance')
    ALTER TABLE dbo.SectionGradeSheet ADD CONSTRAINT FK_SectionGradeSheet_WorkflowInstance
        FOREIGN KEY (WorkflowInstanceId) REFERENCES dbo.WorkflowInstance (InstanceId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_SectionGradeEntry_Sheet')
    ALTER TABLE dbo.SectionGradeEntry ADD CONSTRAINT FK_SectionGradeEntry_Sheet
        FOREIGN KEY (SheetId) REFERENCES dbo.SectionGradeSheet (SheetId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_SectionGradeEntry_Student')
    ALTER TABLE dbo.SectionGradeEntry ADD CONSTRAINT FK_SectionGradeEntry_Student
        FOREIGN KEY (StudentId) REFERENCES dbo.Student (StudentId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_SectionGradeEntry_Enrollment')
    ALTER TABLE dbo.SectionGradeEntry ADD CONSTRAINT FK_SectionGradeEntry_Enrollment
        FOREIGN KEY (EnrollmentId) REFERENCES dbo.StudentCourseEnrollment (EnrollmentId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_GradeChangeRequest_Section')
    ALTER TABLE dbo.GradeChangeRequest ADD CONSTRAINT FK_GradeChangeRequest_Section
        FOREIGN KEY (SectionId) REFERENCES dbo.CourseSection (SectionId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_GradeChangeRequest_Student')
    ALTER TABLE dbo.GradeChangeRequest ADD CONSTRAINT FK_GradeChangeRequest_Student
        FOREIGN KEY (StudentId) REFERENCES dbo.Student (StudentId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_GradeChangeRequest_Enrollment')
    ALTER TABLE dbo.GradeChangeRequest ADD CONSTRAINT FK_GradeChangeRequest_Enrollment
        FOREIGN KEY (EnrollmentId) REFERENCES dbo.StudentCourseEnrollment (EnrollmentId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_GradeChangeRequest_WorkflowInstance')
    ALTER TABLE dbo.GradeChangeRequest ADD CONSTRAINT FK_GradeChangeRequest_WorkflowInstance
        FOREIGN KEY (WorkflowInstanceId) REFERENCES dbo.WorkflowInstance (InstanceId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_ExamSchedule_Section')
    ALTER TABLE dbo.ExamSchedule ADD CONSTRAINT FK_ExamSchedule_Section
        FOREIGN KEY (SectionId) REFERENCES dbo.CourseSection (SectionId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_ExamSchedule_Semester')
    ALTER TABLE dbo.ExamSchedule ADD CONSTRAINT FK_ExamSchedule_Semester
        FOREIGN KEY (SemesterId) REFERENCES dbo.Semester (SemesterId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_ExamSchedule_Room')
    ALTER TABLE dbo.ExamSchedule ADD CONSTRAINT FK_ExamSchedule_Room
        FOREIGN KEY (RoomId) REFERENCES dbo.Room (RoomId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_ExamAttendance_Exam')
    ALTER TABLE dbo.ExamAttendance ADD CONSTRAINT FK_ExamAttendance_Exam
        FOREIGN KEY (ExamId) REFERENCES dbo.ExamSchedule (ExamId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_ExamAttendance_Student')
    ALTER TABLE dbo.ExamAttendance ADD CONSTRAINT FK_ExamAttendance_Student
        FOREIGN KEY (StudentId) REFERENCES dbo.Student (StudentId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_StudentTermRecord_Student')
    ALTER TABLE dbo.StudentTermRecord ADD CONSTRAINT FK_StudentTermRecord_Student
        FOREIGN KEY (StudentId) REFERENCES dbo.Student (StudentId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_StudentTermRecord_Semester')
    ALTER TABLE dbo.StudentTermRecord ADD CONSTRAINT FK_StudentTermRecord_Semester
        FOREIGN KEY (SemesterId) REFERENCES dbo.Semester (SemesterId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_StudentStandingHistory_Student')
    ALTER TABLE dbo.StudentStandingHistory ADD CONSTRAINT FK_StudentStandingHistory_Student
        FOREIGN KEY (StudentId) REFERENCES dbo.Student (StudentId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_StudentStandingHistory_Semester')
    ALTER TABLE dbo.StudentStandingHistory ADD CONSTRAINT FK_StudentStandingHistory_Semester
        FOREIGN KEY (SemesterId) REFERENCES dbo.Semester (SemesterId);
GO

/*==============================================================================
  INDEXES
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_AssessmentComponent_Plan' AND object_id = OBJECT_ID(N'dbo.AssessmentComponent'))
    CREATE NONCLUSTERED INDEX IX_AssessmentComponent_Plan ON dbo.AssessmentComponent (PlanId) WHERE IsActive = 1;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_StudentAssessmentMark_Student' AND object_id = OBJECT_ID(N'dbo.StudentAssessmentMark'))
    CREATE NONCLUSTERED INDEX IX_StudentAssessmentMark_Student ON dbo.StudentAssessmentMark (StudentId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_SectionGradeEntry_Student' AND object_id = OBJECT_ID(N'dbo.SectionGradeEntry'))
    CREATE NONCLUSTERED INDEX IX_SectionGradeEntry_Student ON dbo.SectionGradeEntry (StudentId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_GradeChangeRequest_Student' AND object_id = OBJECT_ID(N'dbo.GradeChangeRequest'))
    CREATE NONCLUSTERED INDEX IX_GradeChangeRequest_Student ON dbo.GradeChangeRequest (StudentId, Status);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_ExamSchedule_Section' AND object_id = OBJECT_ID(N'dbo.ExamSchedule'))
    CREATE NONCLUSTERED INDEX IX_ExamSchedule_Section ON dbo.ExamSchedule (SectionId, ExamDate) WHERE IsActive = 1;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_ExamSchedule_Semester' AND object_id = OBJECT_ID(N'dbo.ExamSchedule'))
    CREATE NONCLUSTERED INDEX IX_ExamSchedule_Semester ON dbo.ExamSchedule (SemesterId) WHERE IsActive = 1;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_StudentTermRecord_Student' AND object_id = OBJECT_ID(N'dbo.StudentTermRecord'))
    CREATE NONCLUSTERED INDEX IX_StudentTermRecord_Student ON dbo.StudentTermRecord (StudentId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_StudentStandingHistory_Student' AND object_id = OBJECT_ID(N'dbo.StudentStandingHistory'))
    CREATE NONCLUSTERED INDEX IX_StudentStandingHistory_Student ON dbo.StudentStandingHistory (StudentId);
GO

/*==============================================================================
  VERSION STAMP
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM dbo.SchemaVersion WHERE ScriptNumber = 8)
    INSERT INTO dbo.SchemaVersion (ScriptNumber, ScriptName, AppliedDate, AppliedBy, CreatedBy)
    VALUES (8, N'08_Assessment_Grading', GETUTCDATE(), N'db-designer', N'db-designer');
GO

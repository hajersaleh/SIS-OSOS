/*==============================================================================
  File      : 05_Student.sql
  Module    : Student Management
  Database  : SIS_V1  (Microsoft SQL Server)
  Purpose   : Student master, status history, holds, term records, course
              enrollments, registration/service requests and transcript log.
  Notes     : Idempotent. Depends on 01 (AppUser), 02 (StaffMember/Campus),
              03 (Program/Major/StudyPlan/Batch/Semester) and 04 (Application).
              StudentCourseEnrollment.CourseSectionId FK is created in
              06_CourseOffering.sql (CourseSection defined there).
              InvoiceId / SponsorId / WorkflowInstanceId columns have no FK
              here; added by Finance (13) / Sponsorship (14) / Workflow (20).
==============================================================================*/
USE SIS_V1;
GO

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

/*------------------------------------------------------------------------------
  Student : Enrolled student master record.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.Student', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.Student
    (
        StudentId               INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_Student PRIMARY KEY,
        StudentNumber           NVARCHAR(50)    NOT NULL CONSTRAINT UQ_Student_Number UNIQUE,
        UserId                  INT             NULL,
        ApplicationId           INT             NULL,
        BatchId                 INT             NOT NULL,
        ProgramId               INT             NOT NULL,
        MajorId                 INT             NULL,
        StudyPlanId             INT             NOT NULL,
        CampusId                INT             NOT NULL,
        NationalId              NVARCHAR(50)    NULL,
        PassportNumber          NVARCHAR(50)    NULL,
        FirstName               NVARCHAR(100)   NOT NULL,
        LastName                NVARCHAR(100)   NOT NULL,
        FullName                AS (FirstName + N' ' + LastName) PERSISTED,
        FirstNameAr             NVARCHAR(100)   NULL,
        LastNameAr              NVARCHAR(100)   NULL,
        DateOfBirth             DATE            NOT NULL,
        Gender                  NVARCHAR(10)    NOT NULL
                                CONSTRAINT CK_Student_Gender CHECK (Gender IN (N'Male',N'Female')),
        NationalityId           INT             NOT NULL,
        Email                   NVARCHAR(200)   NOT NULL CONSTRAINT UQ_Student_Email UNIQUE,
        PersonalEmail           NVARCHAR(200)   NULL,
        Phone                   NVARCHAR(50)    NOT NULL,
        Photo                   NVARCHAR(500)   NULL,
        EnrollmentDate          DATE            NOT NULL,
        ExpectedGraduationYear  INT             NULL,
        CurrentStatus           NVARCHAR(30)    NOT NULL
                                CONSTRAINT CK_Student_Status CHECK (CurrentStatus IN (N'Active',N'Inactive',N'Suspended',N'Withdrawn',N'Graduated',N'Deceased',N'OnLeave',N'Transferred')),
        CurrentSemesterId       INT             NULL,
        CumulativeGPA           DECIMAL(4,2)    NULL CONSTRAINT DF_Student_CumulativeGPA DEFAULT 0,
        TotalCreditHoursEarned  INT             NOT NULL CONSTRAINT DF_Student_CreditsEarned DEFAULT 0,
        TotalCreditHoursAttempted INT           NOT NULL CONSTRAINT DF_Student_CreditsAttempted DEFAULT 0,
        AdvisorId               INT             NULL,
        SponsorId               INT             NULL,
        CreatedBy               NVARCHAR(100)   NOT NULL,
        CreatedDate             DATETIME2       NOT NULL CONSTRAINT DF_Student_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy              NVARCHAR(100)   NULL,
        ModifiedDate            DATETIME2       NULL,
        IsActive                BIT             NOT NULL CONSTRAINT DF_Student_IsActive DEFAULT 1
    );
END
GO

/*------------------------------------------------------------------------------
  StudentStatusHistory : Audit of student status transitions.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.StudentStatusHistory', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.StudentStatusHistory
    (
        HistoryId           INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_StudentStatusHistory PRIMARY KEY,
        StudentId           INT             NOT NULL,
        OldStatus           NVARCHAR(30)    NULL,
        NewStatus           NVARCHAR(30)    NOT NULL,
        EffectiveDate       DATE            NOT NULL,
        Reason              NVARCHAR(500)   NULL,
        ChangedBy           NVARCHAR(100)   NOT NULL,
        WorkflowInstanceId  INT             NULL,
        CreatedBy           NVARCHAR(100)   NOT NULL,
        CreatedDate         DATETIME2       NOT NULL CONSTRAINT DF_StudentStatusHistory_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy          NVARCHAR(100)   NULL,
        ModifiedDate        DATETIME2       NULL,
        IsActive            BIT             NOT NULL CONSTRAINT DF_StudentStatusHistory_IsActive DEFAULT 1
    );
END
GO

/*------------------------------------------------------------------------------
  StudentHold : Restrictions placed on a student (registration/transcript etc.).
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.StudentHold', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.StudentHold
    (
        HoldId              INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_StudentHold PRIMARY KEY,
        StudentId           INT             NOT NULL,
        HoldType            NVARCHAR(50)    NOT NULL
                            CONSTRAINT CK_StudentHold_Type CHECK (HoldType IN (N'Academic',N'Financial',N'Administrative',N'Library',N'Disciplinary')),
        HoldDescription     NVARCHAR(500)   NOT NULL,
        PlacedDate          DATE            NOT NULL,
        PlacedBy            NVARCHAR(100)   NOT NULL,
        ReleasedDate        DATE            NULL,
        ReleasedBy          NVARCHAR(100)   NULL,
        PreventRegistration BIT             NOT NULL CONSTRAINT DF_StudentHold_PreventReg DEFAULT 1,
        PreventTranscript   BIT             NOT NULL CONSTRAINT DF_StudentHold_PreventTrans DEFAULT 0,
        PreventGraduation   BIT             NOT NULL CONSTRAINT DF_StudentHold_PreventGrad DEFAULT 1,
        CreatedBy           NVARCHAR(100)   NOT NULL,
        CreatedDate         DATETIME2       NOT NULL CONSTRAINT DF_StudentHold_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy          NVARCHAR(100)   NULL,
        ModifiedDate        DATETIME2       NULL,
        IsActive            BIT             NOT NULL CONSTRAINT DF_StudentHold_IsActive DEFAULT 1
    );
END
GO

/*------------------------------------------------------------------------------
  StudentTermRecord : Per-term academic summary (term & cumulative GPA).
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.StudentTermRecord', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.StudentTermRecord
    (
        TermRecordId        INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_StudentTermRecord PRIMARY KEY,
        StudentId           INT             NOT NULL,
        SemesterId          INT             NOT NULL,
        CreditHoursAttempted INT            NOT NULL CONSTRAINT DF_StudentTermRecord_Attempted DEFAULT 0,
        CreditHoursEarned   INT             NOT NULL CONSTRAINT DF_StudentTermRecord_Earned DEFAULT 0,
        TermGPA             DECIMAL(4,2)    NULL,
        CumulativeGPA       DECIMAL(4,2)    NULL,
        AcademicStanding    NVARCHAR(30)    NULL,
        IsEnrolled          BIT             NOT NULL CONSTRAINT DF_StudentTermRecord_IsEnrolled DEFAULT 1,
        RegistrationDate    DATETIME2       NULL,
        CreatedBy           NVARCHAR(100)   NOT NULL,
        CreatedDate         DATETIME2       NOT NULL CONSTRAINT DF_StudentTermRecord_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy          NVARCHAR(100)   NULL,
        ModifiedDate        DATETIME2       NULL,
        IsActive            BIT             NOT NULL CONSTRAINT DF_StudentTermRecord_IsActive DEFAULT 1,
        CONSTRAINT UQ_StudentTermRecord UNIQUE (StudentId, SemesterId)
    );
END
GO

/*------------------------------------------------------------------------------
  StudentCourseEnrollment : Student registration in a course section.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.StudentCourseEnrollment', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.StudentCourseEnrollment
    (
        EnrollmentId        INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_StudentCourseEnrollment PRIMARY KEY,
        StudentId           INT             NOT NULL,
        CourseSectionId     INT             NOT NULL,
        SemesterId          INT             NOT NULL,
        EnrollmentDate      DATETIME2       NOT NULL CONSTRAINT DF_StudentCourseEnrollment_Date DEFAULT GETUTCDATE(),
        Status              NVARCHAR(20)    NOT NULL
                            CONSTRAINT CK_StudentCourseEnrollment_Status CHECK (Status IN (N'Enrolled',N'Dropped',N'Withdrawn',N'Completed',N'Failed',N'Auditing')),
        FinalGrade          NVARCHAR(5)     NULL,
        GradePoints         DECIMAL(4,2)    NULL,
        IsPassed            BIT             NULL,
        IsCountedInGPA      BIT             NOT NULL CONSTRAINT DF_StudentCourseEnrollment_CountedGPA DEFAULT 1,
        WithdrawalDate      DATETIME2       NULL,
        InvoiceId           INT             NULL,
        CreatedBy           NVARCHAR(100)   NOT NULL,
        CreatedDate         DATETIME2       NOT NULL CONSTRAINT DF_StudentCourseEnrollment_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy          NVARCHAR(100)   NULL,
        ModifiedDate        DATETIME2       NULL,
        IsActive            BIT             NOT NULL CONSTRAINT DF_StudentCourseEnrollment_IsActive DEFAULT 1,
        CONSTRAINT UQ_StudentCourseEnrollment UNIQUE (StudentId, CourseSectionId)
    );
END
GO

/*------------------------------------------------------------------------------
  RegistrationRequest : Add/drop/withdraw registration workflow request.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.RegistrationRequest', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.RegistrationRequest
    (
        RequestId           INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_RegistrationRequest PRIMARY KEY,
        RequestNumber       NVARCHAR(50)    NOT NULL CONSTRAINT UQ_RegistrationRequest_Number UNIQUE,
        StudentId           INT             NOT NULL,
        SemesterId          INT             NOT NULL,
        RequestType         NVARCHAR(20)    NOT NULL
                            CONSTRAINT CK_RegistrationRequest_Type CHECK (RequestType IN (N'Register',N'Drop',N'Withdraw',N'AddDrop')),
        Status              NVARCHAR(20)    NOT NULL
                            CONSTRAINT CK_RegistrationRequest_Status CHECK (Status IN (N'Pending',N'Approved',N'Rejected',N'Cancelled')),
        RequestDate         DATETIME2       NOT NULL CONSTRAINT DF_RegistrationRequest_Date DEFAULT GETUTCDATE(),
        ProcessedDate       DATETIME2       NULL,
        ProcessedBy         NVARCHAR(100)   NULL,
        WorkflowInstanceId  INT             NULL,
        Notes               NVARCHAR(MAX)   NULL,
        CreatedBy           NVARCHAR(100)   NOT NULL,
        CreatedDate         DATETIME2       NOT NULL CONSTRAINT DF_RegistrationRequest_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy          NVARCHAR(100)   NULL,
        ModifiedDate        DATETIME2       NULL,
        IsActive            BIT             NOT NULL CONSTRAINT DF_RegistrationRequest_IsActive DEFAULT 1
    );
END
GO

/*------------------------------------------------------------------------------
  ServiceRequest : General student service/help request.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.ServiceRequest', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.ServiceRequest
    (
        ServiceRequestId    INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_ServiceRequest PRIMARY KEY,
        RequestNumber       NVARCHAR(50)    NOT NULL CONSTRAINT UQ_ServiceRequest_Number UNIQUE,
        StudentId           INT             NOT NULL,
        RequestType         NVARCHAR(100)   NOT NULL,
        Status              NVARCHAR(20)    NOT NULL
                            CONSTRAINT CK_ServiceRequest_Status CHECK (Status IN (N'Open',N'InProgress',N'Completed',N'Cancelled')),
        Priority            NVARCHAR(10)    NOT NULL CONSTRAINT DF_ServiceRequest_Priority DEFAULT N'Normal',
        RequestDate         DATETIME2       NOT NULL CONSTRAINT DF_ServiceRequest_Date DEFAULT GETUTCDATE(),
        RequiredDate        DATE            NULL,
        ClosedDate          DATETIME2       NULL,
        HandledBy           NVARCHAR(100)   NULL,
        Notes               NVARCHAR(MAX)   NULL,
        CreatedBy           NVARCHAR(100)   NOT NULL,
        CreatedDate         DATETIME2       NOT NULL CONSTRAINT DF_ServiceRequest_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy          NVARCHAR(100)   NULL,
        ModifiedDate        DATETIME2       NULL,
        IsActive            BIT             NOT NULL CONSTRAINT DF_ServiceRequest_IsActive DEFAULT 1
    );
END
GO

/*------------------------------------------------------------------------------
  TranscriptIssueLog : Record of transcript issuance events.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.TranscriptIssueLog', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.TranscriptIssueLog
    (
        LogId           INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_TranscriptIssueLog PRIMARY KEY,
        StudentId       INT              NOT NULL,
        IssuedDate      DATETIME2        NOT NULL CONSTRAINT DF_TranscriptIssueLog_Date DEFAULT GETUTCDATE(),
        IssuedBy        NVARCHAR(100)    NOT NULL,
        Purpose         NVARCHAR(200)    NULL,
        IsOfficial      BIT              NOT NULL CONSTRAINT DF_TranscriptIssueLog_IsOfficial DEFAULT 0,
        DeliveryMethod  NVARCHAR(50)     NULL,
        Fee             DECIMAL(10,2)    NOT NULL CONSTRAINT DF_TranscriptIssueLog_Fee DEFAULT 0,
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_TranscriptIssueLog_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_TranscriptIssueLog_IsActive DEFAULT 1
    );
END
GO

/*==============================================================================
  FOREIGN KEYS
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_Student_AppUser')
    ALTER TABLE dbo.Student ADD CONSTRAINT FK_Student_AppUser
        FOREIGN KEY (UserId) REFERENCES dbo.AppUser (UserId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_Student_Application')
    ALTER TABLE dbo.Student ADD CONSTRAINT FK_Student_Application
        FOREIGN KEY (ApplicationId) REFERENCES dbo.AdmissionApplication (ApplicationId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_Student_Batch')
    ALTER TABLE dbo.Student ADD CONSTRAINT FK_Student_Batch
        FOREIGN KEY (BatchId) REFERENCES dbo.Batch (BatchId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_Student_Program')
    ALTER TABLE dbo.Student ADD CONSTRAINT FK_Student_Program
        FOREIGN KEY (ProgramId) REFERENCES dbo.Program (ProgramId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_Student_Major')
    ALTER TABLE dbo.Student ADD CONSTRAINT FK_Student_Major
        FOREIGN KEY (MajorId) REFERENCES dbo.Major (MajorId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_Student_StudyPlan')
    ALTER TABLE dbo.Student ADD CONSTRAINT FK_Student_StudyPlan
        FOREIGN KEY (StudyPlanId) REFERENCES dbo.StudyPlan (StudyPlanId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_Student_Campus')
    ALTER TABLE dbo.Student ADD CONSTRAINT FK_Student_Campus
        FOREIGN KEY (CampusId) REFERENCES dbo.Campus (CampusId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_Student_Nationality')
    ALTER TABLE dbo.Student ADD CONSTRAINT FK_Student_Nationality
        FOREIGN KEY (NationalityId) REFERENCES dbo.Nationality (NationalityId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_Student_CurrentSemester')
    ALTER TABLE dbo.Student ADD CONSTRAINT FK_Student_CurrentSemester
        FOREIGN KEY (CurrentSemesterId) REFERENCES dbo.Semester (SemesterId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_Student_Advisor')
    ALTER TABLE dbo.Student ADD CONSTRAINT FK_Student_Advisor
        FOREIGN KEY (AdvisorId) REFERENCES dbo.StaffMember (StaffId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_StudentStatusHistory_Student')
    ALTER TABLE dbo.StudentStatusHistory ADD CONSTRAINT FK_StudentStatusHistory_Student
        FOREIGN KEY (StudentId) REFERENCES dbo.Student (StudentId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_StudentHold_Student')
    ALTER TABLE dbo.StudentHold ADD CONSTRAINT FK_StudentHold_Student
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
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_StudentCourseEnrollment_Student')
    ALTER TABLE dbo.StudentCourseEnrollment ADD CONSTRAINT FK_StudentCourseEnrollment_Student
        FOREIGN KEY (StudentId) REFERENCES dbo.Student (StudentId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_StudentCourseEnrollment_Semester')
    ALTER TABLE dbo.StudentCourseEnrollment ADD CONSTRAINT FK_StudentCourseEnrollment_Semester
        FOREIGN KEY (SemesterId) REFERENCES dbo.Semester (SemesterId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_RegistrationRequest_Student')
    ALTER TABLE dbo.RegistrationRequest ADD CONSTRAINT FK_RegistrationRequest_Student
        FOREIGN KEY (StudentId) REFERENCES dbo.Student (StudentId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_RegistrationRequest_Semester')
    ALTER TABLE dbo.RegistrationRequest ADD CONSTRAINT FK_RegistrationRequest_Semester
        FOREIGN KEY (SemesterId) REFERENCES dbo.Semester (SemesterId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_ServiceRequest_Student')
    ALTER TABLE dbo.ServiceRequest ADD CONSTRAINT FK_ServiceRequest_Student
        FOREIGN KEY (StudentId) REFERENCES dbo.Student (StudentId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_TranscriptIssueLog_Student')
    ALTER TABLE dbo.TranscriptIssueLog ADD CONSTRAINT FK_TranscriptIssueLog_Student
        FOREIGN KEY (StudentId) REFERENCES dbo.Student (StudentId);
GO

/*==============================================================================
  INDEXES
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Student_ProgramBatch' AND object_id = OBJECT_ID(N'dbo.Student'))
    CREATE NONCLUSTERED INDEX IX_Student_ProgramBatch ON dbo.Student (ProgramId, BatchId, CampusId) INCLUDE (StudentNumber, FullName, CurrentStatus) WHERE IsActive = 1;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Student_Status' AND object_id = OBJECT_ID(N'dbo.Student'))
    CREATE NONCLUSTERED INDEX IX_Student_Status ON dbo.Student (CurrentStatus) WHERE IsActive = 1;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Student_Advisor' AND object_id = OBJECT_ID(N'dbo.Student'))
    CREATE NONCLUSTERED INDEX IX_Student_Advisor ON dbo.Student (AdvisorId) WHERE AdvisorId IS NOT NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_StudentStatusHistory_Student' AND object_id = OBJECT_ID(N'dbo.StudentStatusHistory'))
    CREATE NONCLUSTERED INDEX IX_StudentStatusHistory_Student ON dbo.StudentStatusHistory (StudentId, EffectiveDate DESC);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_StudentHold_Student' AND object_id = OBJECT_ID(N'dbo.StudentHold'))
    CREATE NONCLUSTERED INDEX IX_StudentHold_Student ON dbo.StudentHold (StudentId) WHERE ReleasedDate IS NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_StudentTermRecord_Semester' AND object_id = OBJECT_ID(N'dbo.StudentTermRecord'))
    CREATE NONCLUSTERED INDEX IX_StudentTermRecord_Semester ON dbo.StudentTermRecord (SemesterId, StudentId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_StudentCourseEnrollment_Section' AND object_id = OBJECT_ID(N'dbo.StudentCourseEnrollment'))
    CREATE NONCLUSTERED INDEX IX_StudentCourseEnrollment_Section ON dbo.StudentCourseEnrollment (CourseSectionId, Status);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_StudentCourseEnrollment_StudentSem' AND object_id = OBJECT_ID(N'dbo.StudentCourseEnrollment'))
    CREATE NONCLUSTERED INDEX IX_StudentCourseEnrollment_StudentSem ON dbo.StudentCourseEnrollment (StudentId, SemesterId) INCLUDE (FinalGrade, GradePoints, IsCountedInGPA);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_RegistrationRequest_Student' AND object_id = OBJECT_ID(N'dbo.RegistrationRequest'))
    CREATE NONCLUSTERED INDEX IX_RegistrationRequest_Student ON dbo.RegistrationRequest (StudentId, SemesterId, Status);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_ServiceRequest_Student' AND object_id = OBJECT_ID(N'dbo.ServiceRequest'))
    CREATE NONCLUSTERED INDEX IX_ServiceRequest_Student ON dbo.ServiceRequest (StudentId, Status);
GO

/* ID card renewal (PRD: card expiry is yearly from issue date; renewal resets
   it without touching EnrollmentDate). CardIssueDate NULL means "never
   explicitly issued/renewed" — the API falls back to EnrollmentDate. */
IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.Student') AND name = N'CardIssueDate')
    ALTER TABLE dbo.Student ADD CardIssueDate DATE NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.Student') AND name = N'CardRenewalCount')
    ALTER TABLE dbo.Student ADD CardRenewalCount INT NOT NULL CONSTRAINT DF_Student_CardRenewalCount DEFAULT 0;
GO

/*==============================================================================
  VERSION STAMP
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM dbo.SchemaVersion WHERE ScriptNumber = 5)
    INSERT INTO dbo.SchemaVersion (ScriptNumber, ScriptName, AppliedDate, AppliedBy, CreatedBy)
    VALUES (5, N'05_Student', GETUTCDATE(), N'db-designer', N'db-designer');
GO

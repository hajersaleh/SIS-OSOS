/*==============================================================================
  File      : 03_Academic_Structure.sql
  Module    : Academic Structure (Calendar, Programs, Courses, Study Plans,
              Batches, Grading Scales)
  Database  : SIS_V1  (Microsoft SQL Server)
  Purpose   : Academic years/semesters, program & major catalog, course catalog
              and prerequisites, versioned study plans, batches and grading.
  Notes     : Idempotent. Depends on 00 (Campus via 02) and 02 (Faculty,
              Department, Campus).
==============================================================================*/
USE SIS_V1;
GO

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

/*------------------------------------------------------------------------------
  AcademicYear : Academic year, optionally campus-scoped.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.AcademicYear', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.AcademicYear
    (
        AcademicYearId  INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_AcademicYear PRIMARY KEY,
        YearCode        NVARCHAR(20)     NOT NULL CONSTRAINT UQ_AcademicYear_Code UNIQUE,
        YearName        NVARCHAR(100)    NOT NULL,
        StartDate       DATE             NOT NULL,
        EndDate         DATE             NOT NULL,
        IsCurrent       BIT              NOT NULL CONSTRAINT DF_AcademicYear_IsCurrent DEFAULT 0,
        CampusId        INT              NULL,
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_AcademicYear_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_AcademicYear_IsActive DEFAULT 1
    );
END
GO

/*------------------------------------------------------------------------------
  Semester : Term within an academic year, with registration windows.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.Semester', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.Semester
    (
        SemesterId          INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_Semester PRIMARY KEY,
        AcademicYearId      INT             NOT NULL,
        SemesterCode        NVARCHAR(20)    NOT NULL CONSTRAINT UQ_Semester_Code UNIQUE,
        SemesterName        NVARCHAR(100)   NOT NULL,
        SemesterType        NVARCHAR(20)    NOT NULL
                            CONSTRAINT CK_Semester_Type CHECK (SemesterType IN (N'Fall',N'Spring',N'Summer',N'Intensive')),
        StartDate           DATE            NOT NULL,
        EndDate             DATE            NOT NULL,
        GradeDeadline       DATE            NULL,
        AttendanceDeadline  DATE            NULL,
        IsCurrent           BIT             NOT NULL CONSTRAINT DF_Semester_IsCurrent DEFAULT 0,
        RegistrationOpenDate  DATETIME2     NULL,
        RegistrationCloseDate DATETIME2     NULL,
        AddDropDeadline     DATE            NULL,
        WithdrawalDeadline  DATE            NULL,
        CreatedBy           NVARCHAR(100)   NOT NULL,
        CreatedDate         DATETIME2       NOT NULL CONSTRAINT DF_Semester_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy          NVARCHAR(100)   NULL,
        ModifiedDate        DATETIME2       NULL,
        IsActive            BIT             NOT NULL CONSTRAINT DF_Semester_IsActive DEFAULT 1
    );
END
GO

/*------------------------------------------------------------------------------
  SemesterCalendarEvent : Key dates/events within a semester.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.SemesterCalendarEvent', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.SemesterCalendarEvent
    (
        EventId         INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_SemesterCalendarEvent PRIMARY KEY,
        SemesterId      INT              NOT NULL,
        CampusId        INT              NULL,
        EventType       NVARCHAR(50)     NOT NULL,
        EventName       NVARCHAR(200)    NOT NULL,
        EventDate       DATE             NOT NULL,
        EndDate         DATE             NULL,
        Description     NVARCHAR(500)    NULL,
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_SemesterCalendarEvent_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_SemesterCalendarEvent_IsActive DEFAULT 1
    );
END
GO

/*------------------------------------------------------------------------------
  Program : Degree/certificate program offered by a department/faculty.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.Program', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.Program
    (
        ProgramId           INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_Program PRIMARY KEY,
        ProgramCode         NVARCHAR(20)    NOT NULL CONSTRAINT UQ_Program_Code UNIQUE,
        ProgramName         NVARCHAR(200)   NOT NULL,
        ProgramNameAr       NVARCHAR(200)   NULL,
        DepartmentId        INT             NOT NULL,
        FacultyId           INT             NOT NULL,
        ProgramType         NVARCHAR(50)    NOT NULL
                            CONSTRAINT CK_Program_Type CHECK (ProgramType IN (N'Undergraduate',N'Postgraduate',N'Diploma',N'Certificate',N'Professional')),
        DurationYears       DECIMAL(4,1)    NOT NULL,
        CreditHoursRequired INT             NOT NULL,
        MinGPA              DECIMAL(4,2)    NULL,
        MaxCreditHoursPerSem INT            NOT NULL CONSTRAINT DF_Program_MaxCredits DEFAULT 18,
        MinCreditHoursPerSem INT            NOT NULL CONSTRAINT DF_Program_MinCredits DEFAULT 12,
        IsMultiCampus       BIT             NOT NULL CONSTRAINT DF_Program_IsMultiCampus DEFAULT 0,
        CreatedBy           NVARCHAR(100)   NOT NULL,
        CreatedDate         DATETIME2       NOT NULL CONSTRAINT DF_Program_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy          NVARCHAR(100)   NULL,
        ModifiedDate        DATETIME2       NULL,
        IsActive            BIT             NOT NULL CONSTRAINT DF_Program_IsActive DEFAULT 1
    );
END
GO

/*------------------------------------------------------------------------------
  Major : Specialization/track within a program.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.Major', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.Major
    (
        MajorId             INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_Major PRIMARY KEY,
        ProgramId           INT             NOT NULL,
        MajorCode           NVARCHAR(20)    NOT NULL CONSTRAINT UQ_Major_Code UNIQUE,
        MajorName           NVARCHAR(200)   NOT NULL,
        MajorNameAr         NVARCHAR(200)   NULL,
        CreditHoursRequired INT             NOT NULL,
        CreatedBy           NVARCHAR(100)   NOT NULL,
        CreatedDate         DATETIME2       NOT NULL CONSTRAINT DF_Major_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy          NVARCHAR(100)   NULL,
        ModifiedDate        DATETIME2       NULL,
        IsActive            BIT             NOT NULL CONSTRAINT DF_Major_IsActive DEFAULT 1
    );
END
GO

/*------------------------------------------------------------------------------
  Course : Catalog course definition.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.Course', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.Course
    (
        CourseId        INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_Course PRIMARY KEY,
        CourseCode      NVARCHAR(20)     NOT NULL CONSTRAINT UQ_Course_Code UNIQUE,
        CourseName      NVARCHAR(200)    NOT NULL,
        CourseNameAr    NVARCHAR(200)    NULL,
        DepartmentId    INT              NOT NULL,
        CreditHours     INT              NOT NULL,
        ContactHours    INT              NOT NULL CONSTRAINT DF_Course_ContactHours DEFAULT 0,
        LecHours        INT              NOT NULL CONSTRAINT DF_Course_LecHours DEFAULT 0,
        LabHours        INT              NOT NULL CONSTRAINT DF_Course_LabHours DEFAULT 0,
        TutHours        INT              NOT NULL CONSTRAINT DF_Course_TutHours DEFAULT 0,
        CourseLevel     INT              NOT NULL
                        CONSTRAINT CK_Course_Level CHECK (CourseLevel IN (100,200,300,400,500,600)),
        CourseType      NVARCHAR(50)     NOT NULL
                        CONSTRAINT CK_Course_Type CHECK (CourseType IN (N'Core',N'Elective',N'Major',N'Service',N'Remedial')),
        Description     NVARCHAR(MAX)    NULL,
        Objectives      NVARCHAR(MAX)    NULL,
        IsGraduate      BIT              NOT NULL CONSTRAINT DF_Course_IsGraduate DEFAULT 0,
        MinGradeToPass  NVARCHAR(5)      NULL,
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_Course_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_Course_IsActive DEFAULT 1
    );
END
GO

/*------------------------------------------------------------------------------
  CoursePrerequisite : Pre/co/anti-requisite relationships between courses.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.CoursePrerequisite', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.CoursePrerequisite
    (
        PrerequisiteId          INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_CoursePrerequisite PRIMARY KEY,
        CourseId                INT         NOT NULL,
        PrerequisiteCourseId    INT         NOT NULL,
        PrerequisiteType        NVARCHAR(20) NOT NULL
                                CONSTRAINT CK_CoursePrerequisite_Type CHECK (PrerequisiteType IN (N'Prerequisite',N'Corequisite',N'Antirequisite')),
        MinGrade                NVARCHAR(5)  NULL,
        CreatedBy               NVARCHAR(100) NOT NULL,
        CreatedDate             DATETIME2    NOT NULL CONSTRAINT DF_CoursePrerequisite_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy              NVARCHAR(100) NULL,
        ModifiedDate            DATETIME2    NULL,
        IsActive                BIT          NOT NULL CONSTRAINT DF_CoursePrerequisite_IsActive DEFAULT 1,
        CONSTRAINT UQ_CoursePrerequisite UNIQUE (CourseId, PrerequisiteCourseId, PrerequisiteType),
        CONSTRAINT CK_CoursePrerequisite_NotSelf CHECK (CourseId <> PrerequisiteCourseId)
    );
END
GO

/*------------------------------------------------------------------------------
  StudyPlan : Versioned curriculum for a program/major.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.StudyPlan', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.StudyPlan
    (
        StudyPlanId     INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_StudyPlan PRIMARY KEY,
        ProgramId       INT              NOT NULL,
        MajorId         INT              NULL,
        PlanCode        NVARCHAR(50)     NOT NULL CONSTRAINT UQ_StudyPlan_Code UNIQUE,
        PlanName        NVARCHAR(200)    NOT NULL,
        VersionNumber   INT              NOT NULL CONSTRAINT DF_StudyPlan_Version DEFAULT 1,
        EffectiveYear   INT              NOT NULL,
        ExpiryYear      INT              NULL,
        TotalCreditHours INT             NOT NULL,
        IsCurrent       BIT              NOT NULL CONSTRAINT DF_StudyPlan_IsCurrent DEFAULT 0,
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_StudyPlan_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_StudyPlan_IsActive DEFAULT 1
    );
END
GO

/*------------------------------------------------------------------------------
  StudyPlanCategory : Requirement grouping within a study plan.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.StudyPlanCategory', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.StudyPlanCategory
    (
        CategoryId          INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_StudyPlanCategory PRIMARY KEY,
        StudyPlanId         INT             NOT NULL,
        CategoryName        NVARCHAR(200)   NOT NULL,
        CategoryType        NVARCHAR(50)    NOT NULL
                            CONSTRAINT CK_StudyPlanCategory_Type CHECK (CategoryType IN (N'Mandatory',N'Elective',N'General',N'Track',N'Graduation')),
        RequiredCreditHours INT             NOT NULL CONSTRAINT DF_StudyPlanCategory_ReqCredits DEFAULT 0,
        DisplayOrder        INT             NOT NULL CONSTRAINT DF_StudyPlanCategory_DisplayOrder DEFAULT 0,
        CreatedBy           NVARCHAR(100)   NOT NULL,
        CreatedDate         DATETIME2       NOT NULL CONSTRAINT DF_StudyPlanCategory_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy          NVARCHAR(100)   NULL,
        ModifiedDate        DATETIME2       NULL,
        IsActive            BIT             NOT NULL CONSTRAINT DF_StudyPlanCategory_IsActive DEFAULT 1
    );
END
GO

/*------------------------------------------------------------------------------
  StudyPlanCourse : Course membership of a plan category.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.StudyPlanCourse', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.StudyPlanCourse
    (
        PlanCourseId        INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_StudyPlanCourse PRIMARY KEY,
        CategoryId          INT             NOT NULL,
        StudyPlanId         INT             NOT NULL,
        CourseId            INT             NOT NULL,
        SuggestedSemester   INT             NULL,
        IsCore              BIT             NOT NULL CONSTRAINT DF_StudyPlanCourse_IsCore DEFAULT 1,
        SubstitutableBy     INT             NULL,
        CreatedBy           NVARCHAR(100)   NOT NULL,
        CreatedDate         DATETIME2       NOT NULL CONSTRAINT DF_StudyPlanCourse_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy          NVARCHAR(100)   NULL,
        ModifiedDate        DATETIME2       NULL,
        IsActive            BIT             NOT NULL CONSTRAINT DF_StudyPlanCourse_IsActive DEFAULT 1,
        CONSTRAINT UQ_StudyPlanCourse UNIQUE (StudyPlanId, CourseId)
    );
END
GO

/*------------------------------------------------------------------------------
  Batch : Cohort/intake of students within a program.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.Batch', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.Batch
    (
        BatchId         INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_Batch PRIMARY KEY,
        ProgramId       INT              NOT NULL,
        BatchCode       NVARCHAR(20)     NOT NULL CONSTRAINT UQ_Batch_Code UNIQUE,
        BatchName       NVARCHAR(200)    NOT NULL,
        AcademicYearId  INT              NOT NULL,
        StudyPlanId     INT              NOT NULL,
        MaxStudents     INT              NULL,
        CampusId        INT              NULL,
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_Batch_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_Batch_IsActive DEFAULT 1
    );
END
GO

/*------------------------------------------------------------------------------
  GradingScale : Named grading scale, optionally scoped to faculty/program.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.GradingScale', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.GradingScale
    (
        ScaleId         INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_GradingScale PRIMARY KEY,
        ScaleName       NVARCHAR(200)    NOT NULL,
        FacultyId       INT              NULL,
        ProgramId       INT              NULL,
        IsDefault       BIT              NOT NULL CONSTRAINT DF_GradingScale_IsDefault DEFAULT 0,
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_GradingScale_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_GradingScale_IsActive DEFAULT 1
    );
END
GO

/*------------------------------------------------------------------------------
  GradingScaleGrade : Letter-grade bands and grade points for a scale.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.GradingScaleGrade', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.GradingScaleGrade
    (
        GradeId         INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_GradingScaleGrade PRIMARY KEY,
        ScaleId         INT              NOT NULL,
        LetterGrade     NVARCHAR(5)      NOT NULL,
        MinPercent      DECIMAL(5,2)     NOT NULL,
        MaxPercent      DECIMAL(5,2)     NOT NULL,
        GradePoints     DECIMAL(4,2)     NOT NULL,
        IsPassing       BIT              NOT NULL CONSTRAINT DF_GradingScaleGrade_IsPassing DEFAULT 1,
        Description     NVARCHAR(100)    NULL,
        DisplayOrder    INT              NOT NULL CONSTRAINT DF_GradingScaleGrade_DisplayOrder DEFAULT 0,
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_GradingScaleGrade_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_GradingScaleGrade_IsActive DEFAULT 1,
        CONSTRAINT UQ_GradingScaleGrade UNIQUE (ScaleId, LetterGrade)
    );
END
GO

/*==============================================================================
  FOREIGN KEYS
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_AcademicYear_Campus')
    ALTER TABLE dbo.AcademicYear ADD CONSTRAINT FK_AcademicYear_Campus
        FOREIGN KEY (CampusId) REFERENCES dbo.Campus (CampusId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_Semester_AcademicYear')
    ALTER TABLE dbo.Semester ADD CONSTRAINT FK_Semester_AcademicYear
        FOREIGN KEY (AcademicYearId) REFERENCES dbo.AcademicYear (AcademicYearId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_SemesterCalendarEvent_Semester')
    ALTER TABLE dbo.SemesterCalendarEvent ADD CONSTRAINT FK_SemesterCalendarEvent_Semester
        FOREIGN KEY (SemesterId) REFERENCES dbo.Semester (SemesterId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_SemesterCalendarEvent_Campus')
    ALTER TABLE dbo.SemesterCalendarEvent ADD CONSTRAINT FK_SemesterCalendarEvent_Campus
        FOREIGN KEY (CampusId) REFERENCES dbo.Campus (CampusId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_Program_Department')
    ALTER TABLE dbo.Program ADD CONSTRAINT FK_Program_Department
        FOREIGN KEY (DepartmentId) REFERENCES dbo.Department (DepartmentId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_Program_Faculty')
    ALTER TABLE dbo.Program ADD CONSTRAINT FK_Program_Faculty
        FOREIGN KEY (FacultyId) REFERENCES dbo.Faculty (FacultyId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_Major_Program')
    ALTER TABLE dbo.Major ADD CONSTRAINT FK_Major_Program
        FOREIGN KEY (ProgramId) REFERENCES dbo.Program (ProgramId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_Course_Department')
    ALTER TABLE dbo.Course ADD CONSTRAINT FK_Course_Department
        FOREIGN KEY (DepartmentId) REFERENCES dbo.Department (DepartmentId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_CoursePrerequisite_Course')
    ALTER TABLE dbo.CoursePrerequisite ADD CONSTRAINT FK_CoursePrerequisite_Course
        FOREIGN KEY (CourseId) REFERENCES dbo.Course (CourseId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_CoursePrerequisite_PrereqCourse')
    ALTER TABLE dbo.CoursePrerequisite ADD CONSTRAINT FK_CoursePrerequisite_PrereqCourse
        FOREIGN KEY (PrerequisiteCourseId) REFERENCES dbo.Course (CourseId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_StudyPlan_Program')
    ALTER TABLE dbo.StudyPlan ADD CONSTRAINT FK_StudyPlan_Program
        FOREIGN KEY (ProgramId) REFERENCES dbo.Program (ProgramId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_StudyPlan_Major')
    ALTER TABLE dbo.StudyPlan ADD CONSTRAINT FK_StudyPlan_Major
        FOREIGN KEY (MajorId) REFERENCES dbo.Major (MajorId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_StudyPlanCategory_StudyPlan')
    ALTER TABLE dbo.StudyPlanCategory ADD CONSTRAINT FK_StudyPlanCategory_StudyPlan
        FOREIGN KEY (StudyPlanId) REFERENCES dbo.StudyPlan (StudyPlanId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_StudyPlanCourse_Category')
    ALTER TABLE dbo.StudyPlanCourse ADD CONSTRAINT FK_StudyPlanCourse_Category
        FOREIGN KEY (CategoryId) REFERENCES dbo.StudyPlanCategory (CategoryId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_StudyPlanCourse_StudyPlan')
    ALTER TABLE dbo.StudyPlanCourse ADD CONSTRAINT FK_StudyPlanCourse_StudyPlan
        FOREIGN KEY (StudyPlanId) REFERENCES dbo.StudyPlan (StudyPlanId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_StudyPlanCourse_Course')
    ALTER TABLE dbo.StudyPlanCourse ADD CONSTRAINT FK_StudyPlanCourse_Course
        FOREIGN KEY (CourseId) REFERENCES dbo.Course (CourseId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_StudyPlanCourse_Substitute')
    ALTER TABLE dbo.StudyPlanCourse ADD CONSTRAINT FK_StudyPlanCourse_Substitute
        FOREIGN KEY (SubstitutableBy) REFERENCES dbo.Course (CourseId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_Batch_Program')
    ALTER TABLE dbo.Batch ADD CONSTRAINT FK_Batch_Program
        FOREIGN KEY (ProgramId) REFERENCES dbo.Program (ProgramId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_Batch_AcademicYear')
    ALTER TABLE dbo.Batch ADD CONSTRAINT FK_Batch_AcademicYear
        FOREIGN KEY (AcademicYearId) REFERENCES dbo.AcademicYear (AcademicYearId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_Batch_StudyPlan')
    ALTER TABLE dbo.Batch ADD CONSTRAINT FK_Batch_StudyPlan
        FOREIGN KEY (StudyPlanId) REFERENCES dbo.StudyPlan (StudyPlanId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_Batch_Campus')
    ALTER TABLE dbo.Batch ADD CONSTRAINT FK_Batch_Campus
        FOREIGN KEY (CampusId) REFERENCES dbo.Campus (CampusId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_GradingScale_Faculty')
    ALTER TABLE dbo.GradingScale ADD CONSTRAINT FK_GradingScale_Faculty
        FOREIGN KEY (FacultyId) REFERENCES dbo.Faculty (FacultyId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_GradingScale_Program')
    ALTER TABLE dbo.GradingScale ADD CONSTRAINT FK_GradingScale_Program
        FOREIGN KEY (ProgramId) REFERENCES dbo.Program (ProgramId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_GradingScaleGrade_Scale')
    ALTER TABLE dbo.GradingScaleGrade ADD CONSTRAINT FK_GradingScaleGrade_Scale
        FOREIGN KEY (ScaleId) REFERENCES dbo.GradingScale (ScaleId);
GO

/*==============================================================================
  INDEXES
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Semester_AcademicYearId' AND object_id = OBJECT_ID(N'dbo.Semester'))
    CREATE NONCLUSTERED INDEX IX_Semester_AcademicYearId ON dbo.Semester (AcademicYearId) WHERE IsActive = 1;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Semester_IsCurrent' AND object_id = OBJECT_ID(N'dbo.Semester'))
    CREATE NONCLUSTERED INDEX IX_Semester_IsCurrent ON dbo.Semester (IsCurrent) WHERE IsCurrent = 1;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Program_Department' AND object_id = OBJECT_ID(N'dbo.Program'))
    CREATE NONCLUSTERED INDEX IX_Program_Department ON dbo.Program (DepartmentId, FacultyId) WHERE IsActive = 1;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Course_DepartmentId' AND object_id = OBJECT_ID(N'dbo.Course'))
    CREATE NONCLUSTERED INDEX IX_Course_DepartmentId ON dbo.Course (DepartmentId) INCLUDE (CourseCode, CourseName, CreditHours) WHERE IsActive = 1;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_CoursePrerequisite_CourseId' AND object_id = OBJECT_ID(N'dbo.CoursePrerequisite'))
    CREATE NONCLUSTERED INDEX IX_CoursePrerequisite_CourseId ON dbo.CoursePrerequisite (CourseId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_StudyPlan_Program' AND object_id = OBJECT_ID(N'dbo.StudyPlan'))
    CREATE NONCLUSTERED INDEX IX_StudyPlan_Program ON dbo.StudyPlan (ProgramId, MajorId) WHERE IsActive = 1;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_StudyPlanCourse_StudyPlan' AND object_id = OBJECT_ID(N'dbo.StudyPlanCourse'))
    CREATE NONCLUSTERED INDEX IX_StudyPlanCourse_StudyPlan ON dbo.StudyPlanCourse (StudyPlanId, CategoryId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Batch_Program' AND object_id = OBJECT_ID(N'dbo.Batch'))
    CREATE NONCLUSTERED INDEX IX_Batch_Program ON dbo.Batch (ProgramId, AcademicYearId) WHERE IsActive = 1;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_GradingScaleGrade_ScaleId' AND object_id = OBJECT_ID(N'dbo.GradingScaleGrade'))
    CREATE NONCLUSTERED INDEX IX_GradingScaleGrade_ScaleId ON dbo.GradingScaleGrade (ScaleId, DisplayOrder);
GO

/*==============================================================================
  VERSION STAMP
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM dbo.SchemaVersion WHERE ScriptNumber = 3)
    INSERT INTO dbo.SchemaVersion (ScriptNumber, ScriptName, AppliedDate, AppliedBy, CreatedBy)
    VALUES (3, N'03_Academic_Structure', GETUTCDATE(), N'db-designer', N'db-designer');
GO

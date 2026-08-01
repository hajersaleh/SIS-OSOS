/*==============================================================================
  File      : 06_CourseOffering.sql
  Module    : Course Offering & Timetable
  Database  : SIS_V1  (Microsoft SQL Server)
  Purpose   : Per-semester course offerings and sections, cross-listing,
              versioned timetables, meeting patterns/slots, lecturer
              assignment, teaching load and pre-registration intent.
  Notes     : Idempotent. Depends on 02 (Room/StaffMember), 03 (Course/
              Semester), 05 (Student/StudentCourseEnrollment). This file also
              creates the deferred FK StudentCourseEnrollment -> CourseSection.
==============================================================================*/
USE SIS_V1;
GO

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

/*------------------------------------------------------------------------------
  CourseOffering : A course made available in a semester at a campus.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.CourseOffering', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.CourseOffering
    (
        OfferingId      INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_CourseOffering PRIMARY KEY,
        CourseId        INT              NOT NULL,
        SemesterId      INT              NOT NULL,
        CampusId        INT              NOT NULL,
        DepartmentId    INT              NOT NULL,
        IsOpen          BIT              NOT NULL CONSTRAINT DF_CourseOffering_IsOpen DEFAULT 1,
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_CourseOffering_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_CourseOffering_IsActive DEFAULT 1,
        CONSTRAINT UQ_CourseOffering UNIQUE (CourseId, SemesterId, CampusId)
    );
END
GO

/*------------------------------------------------------------------------------
  CourseSection : A specific section of an offering (seat/capacity managed).
                  RowVersion supports optimistic concurrency during peak
                  registration.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.CourseSection', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.CourseSection
    (
        SectionId       INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_CourseSection PRIMARY KEY,
        OfferingId      INT              NOT NULL,
        SectionCode     NVARCHAR(20)     NOT NULL,
        SectionName     NVARCHAR(100)    NULL,
        RoomId          INT              NULL,
        MaxCapacity     INT              NOT NULL CONSTRAINT DF_CourseSection_MaxCapacity DEFAULT 0,
        EnrolledCount   INT              NOT NULL CONSTRAINT DF_CourseSection_EnrolledCount DEFAULT 0,
        WaitlistCount   INT              NOT NULL CONSTRAINT DF_CourseSection_WaitlistCount DEFAULT 0,
        SectionType     NVARCHAR(20)     NOT NULL
                        CONSTRAINT CK_CourseSection_Type CHECK (SectionType IN (N'Lecture',N'Lab',N'Tutorial',N'Online',N'Hybrid')),
        RowVersion      ROWVERSION       NOT NULL,
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_CourseSection_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_CourseSection_IsActive DEFAULT 1,
        CONSTRAINT UQ_CourseSection UNIQUE (OfferingId, SectionCode)
    );
END
GO

/*------------------------------------------------------------------------------
  SectionCrossList : Cross-listed section linkage (shared meeting/seats).
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.SectionCrossList', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.SectionCrossList
    (
        CrossListId     INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_SectionCrossList PRIMARY KEY,
        SectionId       INT              NOT NULL,
        LinkedSectionId INT              NOT NULL,
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_SectionCrossList_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_SectionCrossList_IsActive DEFAULT 1,
        CONSTRAINT UQ_SectionCrossList UNIQUE (SectionId, LinkedSectionId),
        CONSTRAINT CK_SectionCrossList_NotSelf CHECK (SectionId <> LinkedSectionId)
    );
END
GO

/*------------------------------------------------------------------------------
  TimetableVersion : Versioned, publishable timetable per semester/campus.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.TimetableVersion', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.TimetableVersion
    (
        VersionId       INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_TimetableVersion PRIMARY KEY,
        SemesterId      INT              NOT NULL,
        CampusId        INT              NULL,
        VersionName     NVARCHAR(100)    NOT NULL,
        PublishedDate   DATETIME2        NULL,
        IsPublished     BIT              NOT NULL CONSTRAINT DF_TimetableVersion_IsPublished DEFAULT 0,
        IsCurrent       BIT              NOT NULL CONSTRAINT DF_TimetableVersion_IsCurrent DEFAULT 0,
        PublishedBy     NVARCHAR(100)    NULL,
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_TimetableVersion_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_TimetableVersion_IsActive DEFAULT 1
    );
END
GO

/*------------------------------------------------------------------------------
  MeetingPatternTemplate : Reusable day/time pattern template.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.MeetingPatternTemplate', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.MeetingPatternTemplate
    (
        PatternId       INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_MeetingPatternTemplate PRIMARY KEY,
        PatternCode     NVARCHAR(20)     NOT NULL CONSTRAINT UQ_MeetingPatternTemplate_Code UNIQUE,
        PatternName     NVARCHAR(100)    NOT NULL,
        DaysOfWeek      NVARCHAR(20)     NOT NULL,
        Duration        INT              NOT NULL,
        Description     NVARCHAR(200)    NULL,
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_MeetingPatternTemplate_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_MeetingPatternTemplate_IsActive DEFAULT 1
    );
END
GO

/*------------------------------------------------------------------------------
  TimetableSlot : Concrete scheduled meeting for a section in a timetable
                  version (also used for exam slots).
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.TimetableSlot', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.TimetableSlot
    (
        SlotId              INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_TimetableSlot PRIMARY KEY,
        SectionId           INT             NOT NULL,
        TimetableVersionId  INT             NOT NULL,
        DayOfWeek           INT             NOT NULL
                            CONSTRAINT CK_TimetableSlot_DayOfWeek CHECK (DayOfWeek BETWEEN 1 AND 7),
        StartTime           TIME            NOT NULL,
        EndTime             TIME            NOT NULL,
        RoomId              INT             NULL,
        PatternId           INT             NULL,
        IsExam              BIT             NOT NULL CONSTRAINT DF_TimetableSlot_IsExam DEFAULT 0,
        CreatedBy           NVARCHAR(100)   NOT NULL,
        CreatedDate         DATETIME2       NOT NULL CONSTRAINT DF_TimetableSlot_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy          NVARCHAR(100)   NULL,
        ModifiedDate        DATETIME2       NULL,
        IsActive            BIT             NOT NULL CONSTRAINT DF_TimetableSlot_IsActive DEFAULT 1
    );
END
GO

/*------------------------------------------------------------------------------
  Lecturer : Staff assignment to a section with role.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.Lecturer', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.Lecturer
    (
        LecturerId      INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_Lecturer PRIMARY KEY,
        SectionId       INT              NOT NULL,
        StaffId         INT              NOT NULL,
        Role            NVARCHAR(30)     NOT NULL
                        CONSTRAINT CK_Lecturer_Role CHECK (Role IN (N'Primary',N'Secondary',N'GuestLecturer',N'LabInstructor')),
        IsPrimary       BIT              NOT NULL CONSTRAINT DF_Lecturer_IsPrimary DEFAULT 0,
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_Lecturer_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_Lecturer_IsActive DEFAULT 1,
        CONSTRAINT UQ_Lecturer UNIQUE (SectionId, StaffId)
    );
END
GO

/*------------------------------------------------------------------------------
  TeachingLoadRecord : Aggregated teaching load per staff per semester.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.TeachingLoadRecord', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.TeachingLoadRecord
    (
        LoadId              INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_TeachingLoadRecord PRIMARY KEY,
        StaffId             INT             NOT NULL,
        SemesterId          INT             NOT NULL,
        TotalSections       INT             NOT NULL CONSTRAINT DF_TeachingLoadRecord_Sections DEFAULT 0,
        TotalCreditHours    INT             NOT NULL CONSTRAINT DF_TeachingLoadRecord_Credits DEFAULT 0,
        TotalContactHours   INT             NOT NULL CONSTRAINT DF_TeachingLoadRecord_Contact DEFAULT 0,
        Status              NVARCHAR(20)    NOT NULL
                            CONSTRAINT CK_TeachingLoadRecord_Status CHECK (Status IN (N'Normal',N'Overload',N'Underload')),
        CreatedBy           NVARCHAR(100)   NOT NULL,
        CreatedDate         DATETIME2       NOT NULL CONSTRAINT DF_TeachingLoadRecord_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy          NVARCHAR(100)   NULL,
        ModifiedDate        DATETIME2       NULL,
        IsActive            BIT             NOT NULL CONSTRAINT DF_TeachingLoadRecord_IsActive DEFAULT 1,
        CONSTRAINT UQ_TeachingLoadRecord UNIQUE (StaffId, SemesterId)
    );
END
GO

/*------------------------------------------------------------------------------
  PreRegistrationIntent : Student's intended courses ahead of registration.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.PreRegistrationIntent', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.PreRegistrationIntent
    (
        IntentId        INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_PreRegistrationIntent PRIMARY KEY,
        StudentId       INT              NOT NULL,
        CourseId        INT              NOT NULL,
        SemesterId      INT              NOT NULL,
        Priority        INT              NOT NULL CONSTRAINT DF_PreRegistrationIntent_Priority DEFAULT 1,
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_PreRegistrationIntent_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_PreRegistrationIntent_IsActive DEFAULT 1,
        CONSTRAINT UQ_PreRegistrationIntent UNIQUE (StudentId, CourseId, SemesterId)
    );
END
GO

/*==============================================================================
  FOREIGN KEYS
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_CourseOffering_Course')
    ALTER TABLE dbo.CourseOffering ADD CONSTRAINT FK_CourseOffering_Course
        FOREIGN KEY (CourseId) REFERENCES dbo.Course (CourseId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_CourseOffering_Semester')
    ALTER TABLE dbo.CourseOffering ADD CONSTRAINT FK_CourseOffering_Semester
        FOREIGN KEY (SemesterId) REFERENCES dbo.Semester (SemesterId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_CourseOffering_Campus')
    ALTER TABLE dbo.CourseOffering ADD CONSTRAINT FK_CourseOffering_Campus
        FOREIGN KEY (CampusId) REFERENCES dbo.Campus (CampusId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_CourseOffering_Department')
    ALTER TABLE dbo.CourseOffering ADD CONSTRAINT FK_CourseOffering_Department
        FOREIGN KEY (DepartmentId) REFERENCES dbo.Department (DepartmentId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_CourseSection_Offering')
    ALTER TABLE dbo.CourseSection ADD CONSTRAINT FK_CourseSection_Offering
        FOREIGN KEY (OfferingId) REFERENCES dbo.CourseOffering (OfferingId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_CourseSection_Room')
    ALTER TABLE dbo.CourseSection ADD CONSTRAINT FK_CourseSection_Room
        FOREIGN KEY (RoomId) REFERENCES dbo.Room (RoomId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_SectionCrossList_Section')
    ALTER TABLE dbo.SectionCrossList ADD CONSTRAINT FK_SectionCrossList_Section
        FOREIGN KEY (SectionId) REFERENCES dbo.CourseSection (SectionId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_SectionCrossList_LinkedSection')
    ALTER TABLE dbo.SectionCrossList ADD CONSTRAINT FK_SectionCrossList_LinkedSection
        FOREIGN KEY (LinkedSectionId) REFERENCES dbo.CourseSection (SectionId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_TimetableVersion_Semester')
    ALTER TABLE dbo.TimetableVersion ADD CONSTRAINT FK_TimetableVersion_Semester
        FOREIGN KEY (SemesterId) REFERENCES dbo.Semester (SemesterId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_TimetableVersion_Campus')
    ALTER TABLE dbo.TimetableVersion ADD CONSTRAINT FK_TimetableVersion_Campus
        FOREIGN KEY (CampusId) REFERENCES dbo.Campus (CampusId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_TimetableSlot_Section')
    ALTER TABLE dbo.TimetableSlot ADD CONSTRAINT FK_TimetableSlot_Section
        FOREIGN KEY (SectionId) REFERENCES dbo.CourseSection (SectionId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_TimetableSlot_Version')
    ALTER TABLE dbo.TimetableSlot ADD CONSTRAINT FK_TimetableSlot_Version
        FOREIGN KEY (TimetableVersionId) REFERENCES dbo.TimetableVersion (VersionId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_TimetableSlot_Room')
    ALTER TABLE dbo.TimetableSlot ADD CONSTRAINT FK_TimetableSlot_Room
        FOREIGN KEY (RoomId) REFERENCES dbo.Room (RoomId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_TimetableSlot_Pattern')
    ALTER TABLE dbo.TimetableSlot ADD CONSTRAINT FK_TimetableSlot_Pattern
        FOREIGN KEY (PatternId) REFERENCES dbo.MeetingPatternTemplate (PatternId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_Lecturer_Section')
    ALTER TABLE dbo.Lecturer ADD CONSTRAINT FK_Lecturer_Section
        FOREIGN KEY (SectionId) REFERENCES dbo.CourseSection (SectionId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_Lecturer_Staff')
    ALTER TABLE dbo.Lecturer ADD CONSTRAINT FK_Lecturer_Staff
        FOREIGN KEY (StaffId) REFERENCES dbo.StaffMember (StaffId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_TeachingLoadRecord_Staff')
    ALTER TABLE dbo.TeachingLoadRecord ADD CONSTRAINT FK_TeachingLoadRecord_Staff
        FOREIGN KEY (StaffId) REFERENCES dbo.StaffMember (StaffId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_TeachingLoadRecord_Semester')
    ALTER TABLE dbo.TeachingLoadRecord ADD CONSTRAINT FK_TeachingLoadRecord_Semester
        FOREIGN KEY (SemesterId) REFERENCES dbo.Semester (SemesterId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_PreRegistrationIntent_Student')
    ALTER TABLE dbo.PreRegistrationIntent ADD CONSTRAINT FK_PreRegistrationIntent_Student
        FOREIGN KEY (StudentId) REFERENCES dbo.Student (StudentId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_PreRegistrationIntent_Course')
    ALTER TABLE dbo.PreRegistrationIntent ADD CONSTRAINT FK_PreRegistrationIntent_Course
        FOREIGN KEY (CourseId) REFERENCES dbo.Course (CourseId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_PreRegistrationIntent_Semester')
    ALTER TABLE dbo.PreRegistrationIntent ADD CONSTRAINT FK_PreRegistrationIntent_Semester
        FOREIGN KEY (SemesterId) REFERENCES dbo.Semester (SemesterId);
GO

/* Deferred cross-file FK: StudentCourseEnrollment (05) -> CourseSection (06) */
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_StudentCourseEnrollment_CourseSection')
    ALTER TABLE dbo.StudentCourseEnrollment ADD CONSTRAINT FK_StudentCourseEnrollment_CourseSection
        FOREIGN KEY (CourseSectionId) REFERENCES dbo.CourseSection (SectionId);
GO

/*==============================================================================
  INDEXES
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_CourseOffering_Semester' AND object_id = OBJECT_ID(N'dbo.CourseOffering'))
    CREATE NONCLUSTERED INDEX IX_CourseOffering_Semester ON dbo.CourseOffering (SemesterId, CampusId) INCLUDE (CourseId) WHERE IsActive = 1;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_CourseSection_Offering' AND object_id = OBJECT_ID(N'dbo.CourseSection'))
    CREATE NONCLUSTERED INDEX IX_CourseSection_Offering ON dbo.CourseSection (OfferingId) INCLUDE (SectionCode, MaxCapacity, EnrolledCount) WHERE IsActive = 1;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_TimetableSlot_Section' AND object_id = OBJECT_ID(N'dbo.TimetableSlot'))
    CREATE NONCLUSTERED INDEX IX_TimetableSlot_Section ON dbo.TimetableSlot (SectionId, TimetableVersionId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_TimetableSlot_Room' AND object_id = OBJECT_ID(N'dbo.TimetableSlot'))
    CREATE NONCLUSTERED INDEX IX_TimetableSlot_Room ON dbo.TimetableSlot (RoomId, DayOfWeek, StartTime) WHERE RoomId IS NOT NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Lecturer_Staff' AND object_id = OBJECT_ID(N'dbo.Lecturer'))
    CREATE NONCLUSTERED INDEX IX_Lecturer_Staff ON dbo.Lecturer (StaffId) WHERE IsActive = 1;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_PreRegistrationIntent_Semester' AND object_id = OBJECT_ID(N'dbo.PreRegistrationIntent'))
    CREATE NONCLUSTERED INDEX IX_PreRegistrationIntent_Semester ON dbo.PreRegistrationIntent (SemesterId, CourseId);
GO

/*==============================================================================
  VERSION STAMP
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM dbo.SchemaVersion WHERE ScriptNumber = 6)
    INSERT INTO dbo.SchemaVersion (ScriptNumber, ScriptName, AppliedDate, AppliedBy, CreatedBy)
    VALUES (6, N'06_CourseOffering', GETUTCDATE(), N'db-designer', N'db-designer');
GO

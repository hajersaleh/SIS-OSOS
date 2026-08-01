/*==============================================================================
  File      : 02_Organization.sql
  Module    : Organizational Structure (Campus, Buildings, Rooms, Faculty,
              Departments, Positions, Staff, User Campus Scope)
  Database  : SIS_V1  (Microsoft SQL Server)
  Purpose   : Physical and organizational hierarchy plus staff master and the
              multi-campus data-scoping table for users.
  Notes     : Idempotent. Depends on 00 (City) and 01 (AppUser).
==============================================================================*/
USE SIS_V1;
GO

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

/*------------------------------------------------------------------------------
  Campus : Top-level physical/organizational location.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.Campus', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.Campus
    (
        CampusId        INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_Campus PRIMARY KEY,
        CampusCode      NVARCHAR(20)     NOT NULL CONSTRAINT UQ_Campus_Code UNIQUE,
        CampusName      NVARCHAR(200)    NOT NULL,
        CampusNameAr    NVARCHAR(200)    NULL,
        Address         NVARCHAR(500)    NULL,
        CityId          INT              NOT NULL,
        Phone           NVARCHAR(50)     NULL,
        Email           NVARCHAR(200)    NULL,
        IsDefault       BIT              NOT NULL CONSTRAINT DF_Campus_IsDefault DEFAULT 0,
        Logo            NVARCHAR(500)    NULL,
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_Campus_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_Campus_IsActive DEFAULT 1
    );
END
GO

/*------------------------------------------------------------------------------
  Building : Building within a campus.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.Building', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.Building
    (
        BuildingId      INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_Building PRIMARY KEY,
        CampusId        INT              NOT NULL,
        BuildingCode    NVARCHAR(20)     NOT NULL,
        BuildingName    NVARCHAR(200)    NOT NULL,
        FloorCount      INT              NULL,
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_Building_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_Building_IsActive DEFAULT 1,
        CONSTRAINT UQ_Building_Campus_Code UNIQUE (CampusId, BuildingCode)
    );
END
GO

/*------------------------------------------------------------------------------
  Room : Bookable/teaching space within a building.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.Room', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.Room
    (
        RoomId          INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_Room PRIMARY KEY,
        BuildingId      INT              NOT NULL,
        RoomCode        NVARCHAR(20)     NOT NULL,
        RoomName        NVARCHAR(200)    NOT NULL,
        RoomType        NVARCHAR(50)     NOT NULL
                        CONSTRAINT CK_Room_RoomType CHECK (RoomType IN (N'Lecture',N'Lab',N'Seminar',N'Exam',N'Office')),
        Capacity        INT              NOT NULL CONSTRAINT DF_Room_Capacity DEFAULT 0,
        HasProjector    BIT              NOT NULL CONSTRAINT DF_Room_HasProjector DEFAULT 0,
        HasComputers    BIT              NOT NULL CONSTRAINT DF_Room_HasComputers DEFAULT 0,
        IsBookable      BIT              NOT NULL CONSTRAINT DF_Room_IsBookable DEFAULT 1,
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_Room_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_Room_IsActive DEFAULT 1,
        CONSTRAINT UQ_Room_Building_Code UNIQUE (BuildingId, RoomCode)
    );
END
GO

/*------------------------------------------------------------------------------
  Faculty : Academic faculty / college.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.Faculty', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.Faculty
    (
        FacultyId       INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_Faculty PRIMARY KEY,
        FacultyCode     NVARCHAR(20)     NOT NULL CONSTRAINT UQ_Faculty_Code UNIQUE,
        FacultyName     NVARCHAR(200)    NOT NULL,
        FacultyNameAr   NVARCHAR(200)    NULL,
        DeanName        NVARCHAR(200)    NULL,
        Email           NVARCHAR(200)    NULL,
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_Faculty_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_Faculty_IsActive DEFAULT 1
    );
END
GO

/*------------------------------------------------------------------------------
  FacultyCampus : Faculty presence across campuses (many-to-many).
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.FacultyCampus', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.FacultyCampus
    (
        FacultyCampusId INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_FacultyCampus PRIMARY KEY,
        FacultyId       INT              NOT NULL,
        CampusId        INT              NOT NULL,
        IsDefault       BIT              NOT NULL CONSTRAINT DF_FacultyCampus_IsDefault DEFAULT 0,
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_FacultyCampus_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_FacultyCampus_IsActive DEFAULT 1,
        CONSTRAINT UQ_FacultyCampus UNIQUE (FacultyId, CampusId)
    );
END
GO

/*------------------------------------------------------------------------------
  Department : Academic department within a faculty.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.Department', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.Department
    (
        DepartmentId    INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_Department PRIMARY KEY,
        FacultyId       INT              NOT NULL,
        DepartmentCode  NVARCHAR(20)     NOT NULL CONSTRAINT UQ_Department_Code UNIQUE,
        DepartmentName  NVARCHAR(200)    NOT NULL,
        DepartmentNameAr NVARCHAR(200)   NULL,
        HeadName        NVARCHAR(200)    NULL,
        Email           NVARCHAR(200)    NULL,
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_Department_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_Department_IsActive DEFAULT 1
    );
END
GO

/*------------------------------------------------------------------------------
  OrgPosition : Organizational position/title definition.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.OrgPosition', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.OrgPosition
    (
        PositionId      INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_OrgPosition PRIMARY KEY,
        PositionCode    NVARCHAR(50)     NOT NULL CONSTRAINT UQ_OrgPosition_Code UNIQUE,
        PositionName    NVARCHAR(200)    NOT NULL,
        PositionLevel   INT              NOT NULL CONSTRAINT DF_OrgPosition_Level DEFAULT 0,
        DepartmentId    INT              NULL,
        FacultyId       INT              NULL,
        CampusId        INT              NULL,
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_OrgPosition_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_OrgPosition_IsActive DEFAULT 1
    );
END
GO

/*------------------------------------------------------------------------------
  UserCampusScope : Restricts a user's data visibility to campuses.
                    NULL CampusId = access to all campuses.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.UserCampusScope', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.UserCampusScope
    (
        ScopeId         INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_UserCampusScope PRIMARY KEY,
        UserId          INT              NOT NULL,
        CampusId        INT              NULL,
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_UserCampusScope_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_UserCampusScope_IsActive DEFAULT 1
    );
END
GO

/*------------------------------------------------------------------------------
  StaffMember : Staff master (academic / administrative / technical).
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.StaffMember', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.StaffMember
    (
        StaffId         INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_StaffMember PRIMARY KEY,
        StaffNumber     NVARCHAR(50)     NOT NULL CONSTRAINT UQ_StaffMember_Number UNIQUE,
        UserId          INT              NULL,
        DepartmentId    INT              NOT NULL,
        FirstName       NVARCHAR(100)    NOT NULL,
        LastName        NVARCHAR(100)    NOT NULL,
        FullName        AS (FirstName + N' ' + LastName) PERSISTED,
        Email           NVARCHAR(200)    NOT NULL CONSTRAINT UQ_StaffMember_Email UNIQUE,
        Phone           NVARCHAR(50)     NULL,
        PositionId      INT              NULL,
        JoinDate        DATE             NOT NULL,
        StaffType       NVARCHAR(50)     NOT NULL
                        CONSTRAINT CK_StaffMember_Type CHECK (StaffType IN (N'Academic',N'Administrative',N'Technical')),
        IsLecturer      BIT              NOT NULL CONSTRAINT DF_StaffMember_IsLecturer DEFAULT 0,
        HRSystemId      NVARCHAR(100)    NULL,
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_StaffMember_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_StaffMember_IsActive DEFAULT 1
    );
END
GO

/*==============================================================================
  FOREIGN KEYS
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_Campus_City')
    ALTER TABLE dbo.Campus ADD CONSTRAINT FK_Campus_City
        FOREIGN KEY (CityId) REFERENCES dbo.City (CityId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_Building_Campus')
    ALTER TABLE dbo.Building ADD CONSTRAINT FK_Building_Campus
        FOREIGN KEY (CampusId) REFERENCES dbo.Campus (CampusId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_Room_Building')
    ALTER TABLE dbo.Room ADD CONSTRAINT FK_Room_Building
        FOREIGN KEY (BuildingId) REFERENCES dbo.Building (BuildingId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_FacultyCampus_Faculty')
    ALTER TABLE dbo.FacultyCampus ADD CONSTRAINT FK_FacultyCampus_Faculty
        FOREIGN KEY (FacultyId) REFERENCES dbo.Faculty (FacultyId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_FacultyCampus_Campus')
    ALTER TABLE dbo.FacultyCampus ADD CONSTRAINT FK_FacultyCampus_Campus
        FOREIGN KEY (CampusId) REFERENCES dbo.Campus (CampusId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_Department_Faculty')
    ALTER TABLE dbo.Department ADD CONSTRAINT FK_Department_Faculty
        FOREIGN KEY (FacultyId) REFERENCES dbo.Faculty (FacultyId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_OrgPosition_Department')
    ALTER TABLE dbo.OrgPosition ADD CONSTRAINT FK_OrgPosition_Department
        FOREIGN KEY (DepartmentId) REFERENCES dbo.Department (DepartmentId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_OrgPosition_Faculty')
    ALTER TABLE dbo.OrgPosition ADD CONSTRAINT FK_OrgPosition_Faculty
        FOREIGN KEY (FacultyId) REFERENCES dbo.Faculty (FacultyId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_OrgPosition_Campus')
    ALTER TABLE dbo.OrgPosition ADD CONSTRAINT FK_OrgPosition_Campus
        FOREIGN KEY (CampusId) REFERENCES dbo.Campus (CampusId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_UserCampusScope_AppUser')
    ALTER TABLE dbo.UserCampusScope ADD CONSTRAINT FK_UserCampusScope_AppUser
        FOREIGN KEY (UserId) REFERENCES dbo.AppUser (UserId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_UserCampusScope_Campus')
    ALTER TABLE dbo.UserCampusScope ADD CONSTRAINT FK_UserCampusScope_Campus
        FOREIGN KEY (CampusId) REFERENCES dbo.Campus (CampusId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_StaffMember_Department')
    ALTER TABLE dbo.StaffMember ADD CONSTRAINT FK_StaffMember_Department
        FOREIGN KEY (DepartmentId) REFERENCES dbo.Department (DepartmentId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_StaffMember_AppUser')
    ALTER TABLE dbo.StaffMember ADD CONSTRAINT FK_StaffMember_AppUser
        FOREIGN KEY (UserId) REFERENCES dbo.AppUser (UserId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_StaffMember_OrgPosition')
    ALTER TABLE dbo.StaffMember ADD CONSTRAINT FK_StaffMember_OrgPosition
        FOREIGN KEY (PositionId) REFERENCES dbo.OrgPosition (PositionId);
GO

/*==============================================================================
  INDEXES
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Building_CampusId' AND object_id = OBJECT_ID(N'dbo.Building'))
    CREATE NONCLUSTERED INDEX IX_Building_CampusId ON dbo.Building (CampusId) WHERE IsActive = 1;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Room_BuildingId' AND object_id = OBJECT_ID(N'dbo.Room'))
    CREATE NONCLUSTERED INDEX IX_Room_BuildingId ON dbo.Room (BuildingId) WHERE IsActive = 1;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Department_FacultyId' AND object_id = OBJECT_ID(N'dbo.Department'))
    CREATE NONCLUSTERED INDEX IX_Department_FacultyId ON dbo.Department (FacultyId) WHERE IsActive = 1;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_UserCampusScope_UserId' AND object_id = OBJECT_ID(N'dbo.UserCampusScope'))
    CREATE NONCLUSTERED INDEX IX_UserCampusScope_UserId ON dbo.UserCampusScope (UserId) WHERE IsActive = 1;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_StaffMember_DepartmentId' AND object_id = OBJECT_ID(N'dbo.StaffMember'))
    CREATE NONCLUSTERED INDEX IX_StaffMember_DepartmentId ON dbo.StaffMember (DepartmentId) WHERE IsActive = 1;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_StaffMember_IsLecturer' AND object_id = OBJECT_ID(N'dbo.StaffMember'))
    CREATE NONCLUSTERED INDEX IX_StaffMember_IsLecturer ON dbo.StaffMember (IsLecturer) INCLUDE (StaffNumber, FullName) WHERE IsLecturer = 1;
GO

/*==============================================================================
  VERSION STAMP
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM dbo.SchemaVersion WHERE ScriptNumber = 2)
    INSERT INTO dbo.SchemaVersion (ScriptNumber, ScriptName, AppliedDate, AppliedBy, CreatedBy)
    VALUES (2, N'02_Organization', GETUTCDATE(), N'db-designer', N'db-designer');
GO

/*==============================================================================
  File      : 40_TimetableHardConstraints.sql
  Module    : Timetable Management - PRD Phase 7 section 7 hard constraints
  Database  : SIS_V1  (Microsoft SQL Server)
  Purpose   : Structures required by the two PRD hard constraints that had no
              backing storage until now:
                - dbo.LecturerAvailability : per-staff weekly UNAVAILABILITY
                  blocks ("availability block violation" constraint). A row
                  means the staff member cannot teach in that window; SemesterId
                  NULL means the block applies every semester.
                - SystemPolicy travel.minGapMinutes : minimum minutes required
                  between two consecutive slots of the same lecturer on
                  DIFFERENT campuses ("campus travel impossibility" constraint).
  Notes     : Room capacity / room type mismatch constraints need no new
              structures (dbo.Room.Capacity / RoomType already exist in
              02_Organization.sql); they are enforced in
              backend/src/repositories/registration.repository.js#addSlot.
==============================================================================*/
USE SIS_V1;
GO

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

/*------------------------------------------------------------------------------
  LecturerAvailability : Weekly window in which a staff member is NOT available
                         to teach (PRD Phase 7 section 6 "availability blocks").
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.LecturerAvailability', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.LecturerAvailability
    (
        AvailabilityId  INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_LecturerAvailability PRIMARY KEY,
        StaffId         INT              NOT NULL,
        SemesterId      INT              NULL,  -- NULL = applies to every semester
        DayOfWeek       INT              NOT NULL
                        CONSTRAINT CK_LecturerAvailability_DayOfWeek CHECK (DayOfWeek BETWEEN 1 AND 7),
        StartTime       TIME             NOT NULL,
        EndTime         TIME             NOT NULL,
        Reason          NVARCHAR(200)    NULL,
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_LecturerAvailability_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_LecturerAvailability_IsActive DEFAULT 1,
        CONSTRAINT CK_LecturerAvailability_TimeOrder CHECK (StartTime < EndTime),
        CONSTRAINT FK_LecturerAvailability_Staff FOREIGN KEY (StaffId) REFERENCES dbo.StaffMember (StaffId),
        CONSTRAINT FK_LecturerAvailability_Semester FOREIGN KEY (SemesterId) REFERENCES dbo.Semester (SemesterId)
    );

    CREATE NONCLUSTERED INDEX IX_LecturerAvailability_Staff_Day
        ON dbo.LecturerAvailability (StaffId, DayOfWeek)
        INCLUDE (SemesterId, StartTime, EndTime)
        WHERE IsActive = 1;
END
GO

/*------------------------------------------------------------------------------
  Policy default : travel.minGapMinutes (idempotent MERGE; never overwrites an
  admin-edited value - same pattern as 35_TeachingLoadPolicy.sql).
------------------------------------------------------------------------------*/
MERGE dbo.SystemPolicy AS tgt
USING (VALUES
    (N'travel.minGapMinutes', N'30', N'Int', N'Minimum minutes required between two consecutive timetable slots taught by the same lecturer on different campuses.', N'Timetable')
) AS src (PolicyKey, PolicyValue, DataType, Description, Module)
ON tgt.PolicyKey = src.PolicyKey
WHEN NOT MATCHED BY TARGET THEN
    INSERT (PolicyKey, PolicyValue, DataType, Description, Module, CreatedBy)
    VALUES (src.PolicyKey, src.PolicyValue, src.DataType, src.Description, src.Module, N'db-designer');
GO

/*==============================================================================
  VERSION STAMP
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM dbo.SchemaVersion WHERE ScriptNumber = 40)
    INSERT INTO dbo.SchemaVersion (ScriptNumber, ScriptName, AppliedDate, AppliedBy, CreatedBy)
    VALUES (40, N'40_TimetableHardConstraints', GETUTCDATE(), N'db-designer', N'db-designer');
GO

PRINT N'[40] Timetable hard-constraint structures created (LecturerAvailability + travel.minGapMinutes).';
GO

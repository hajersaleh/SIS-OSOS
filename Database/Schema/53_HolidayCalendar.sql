/*==============================================================================
  File      : Schema/53_HolidayCalendar.sql
  Purpose   : W7-7 — institution/campus holiday calendar so Appointment slot
              generation can skip non-working days. CampusId nullable = same
              institution-wide-vs-campus-specific convention as
              TimetableVersion.CampusId. No AcademicCalendar table existed
              anywhere in the schema prior to this.
==============================================================================*/
USE SIS_V1;
GO
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'Holiday' AND schema_id = SCHEMA_ID('dbo'))
BEGIN
    CREATE TABLE dbo.Holiday
    (
        HolidayId       INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_Holiday PRIMARY KEY,
        HolidayDate     DATE             NOT NULL,
        HolidayName     NVARCHAR(200)    NOT NULL,
        CampusId        INT              NULL,   -- NULL = institution-wide
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_Holiday_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_Holiday_IsActive DEFAULT 1,
        CONSTRAINT FK_Holiday_Campus FOREIGN KEY (CampusId) REFERENCES dbo.Campus (CampusId),
        CONSTRAINT UQ_Holiday_DateCampus UNIQUE (HolidayDate, CampusId)
    );
    CREATE INDEX IX_Holiday_Date ON dbo.Holiday (HolidayDate) WHERE IsActive = 1;
END
GO

PRINT N'[Schema/53] dbo.Holiday created.';
GO

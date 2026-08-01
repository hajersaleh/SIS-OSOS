/*==============================================================================
  File      : Schema/56_GraduationClearance.sql
  Purpose   : W8-3 — per-department graduation clearance checklist. A
              GraduationApplication cannot be Conferred until every clearance
              row for it reads 'Cleared'. Clearance types are a fixed,
              institution-wide set (same CHECK-constraint-enum convention as
              dbo.StudentHold.HoldType, per bug-021) rather than a lookup
              table — there is no per-institution configuration need here.
==============================================================================*/
USE SIS_V1;
GO
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'GraduationClearance' AND schema_id = SCHEMA_ID('dbo'))
BEGIN
    CREATE TABLE dbo.GraduationClearance
    (
        ClearanceId     INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_GraduationClearance PRIMARY KEY,
        ApplicationId   INT              NOT NULL,
        ClearanceType   NVARCHAR(20)     NOT NULL
                        CONSTRAINT CK_GraduationClearance_Type CHECK (ClearanceType IN
                            (N'Library', N'Finance', N'Department', N'Hostel')),
        Status          NVARCHAR(20)     NOT NULL
                        CONSTRAINT DF_GraduationClearance_Status DEFAULT N'Pending'
                        CONSTRAINT CK_GraduationClearance_Status CHECK (Status IN (N'Pending', N'Cleared', N'Denied')),
        Notes           NVARCHAR(500)    NULL,
        ClearedBy       NVARCHAR(100)    NULL,
        ClearedDate     DATETIME2        NULL,
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_GraduationClearance_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_GraduationClearance_IsActive DEFAULT 1,
        CONSTRAINT FK_GraduationClearance_Application FOREIGN KEY (ApplicationId) REFERENCES dbo.GraduationApplication (ApplicationId),
        CONSTRAINT UQ_GraduationClearance_AppType UNIQUE (ApplicationId, ClearanceType)
    );
    CREATE INDEX IX_GraduationClearance_Application ON dbo.GraduationClearance (ApplicationId);
END
GO

PRINT N'[Schema/56] dbo.GraduationClearance created.';
GO

/*==============================================================================
  File      : Schema/55_ReportSubscription.sql
  Purpose   : W8-2 — recurring "subscribe once, get it automatically" exports
              on top of W8-1's Download Center. A scheduled job (not this
              file) scans for due subscriptions, generates a real ExportJob
              via the same dataset registry/file writers as an on-demand
              request, and notifies the owner it is ready.
==============================================================================*/
USE SIS_V1;
GO
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'ReportSubscription' AND schema_id = SCHEMA_ID('dbo'))
BEGIN
    CREATE TABLE dbo.ReportSubscription
    (
        SubscriptionId  INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_ReportSubscription PRIMARY KEY,
        UserId          INT              NOT NULL,
        DatasetCode     NVARCHAR(50)     NOT NULL,
        Format          NVARCHAR(10)     NOT NULL
                        CONSTRAINT CK_ReportSubscription_Format CHECK (Format IN (N'Excel', N'CSV')),
        Parameters      NVARCHAR(MAX)    NULL,   -- JSON: {semesterId, threshold, asOfDate, ...}
        Frequency       NVARCHAR(10)     NOT NULL
                        CONSTRAINT CK_ReportSubscription_Frequency CHECK (Frequency IN (N'Daily', N'Weekly', N'Monthly')),
        DayOfWeek       INT              NULL
                        CONSTRAINT CK_ReportSubscription_DayOfWeek CHECK (DayOfWeek BETWEEN 1 AND 7),   -- Weekly only (1=Mon..7=Sun)
        DayOfMonth      INT              NULL
                        CONSTRAINT CK_ReportSubscription_DayOfMonth CHECK (DayOfMonth BETWEEN 1 AND 28), -- Monthly only; capped at 28 so every month has that day
        TimeOfDay       TIME(0)          NOT NULL CONSTRAINT DF_ReportSubscription_TimeOfDay DEFAULT '06:00:00',
        LastRunDate     DATETIME2        NULL,
        NextRunDate     DATETIME2        NOT NULL,
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_ReportSubscription_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_ReportSubscription_IsActive DEFAULT 1,
        CONSTRAINT FK_ReportSubscription_User FOREIGN KEY (UserId) REFERENCES dbo.AppUser (UserId)
    );
    CREATE INDEX IX_ReportSubscription_Due ON dbo.ReportSubscription (NextRunDate) WHERE IsActive = 1;
END
GO

PRINT N'[Schema/55] dbo.ReportSubscription created.';
GO

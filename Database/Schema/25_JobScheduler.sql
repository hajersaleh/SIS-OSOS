/*==============================================================================
  File      : 25_JobScheduler.sql
  Module    : System Administration / Job Scheduler Infrastructure (WP-1.1)
  Database  : SIS_V1  (Microsoft SQL Server)
  Purpose   : JobRunLog — one row per execution of a registered scheduled job
              (backend/src/jobs/registry.js), written by backend/src/jobs/worker.js's
              scheduler-queue processor. Status moves Running -> Completed|Failed.
  Notes     : Idempotent (IF OBJECT_ID guard). No FK to a "JobDefinition" table —
              job identity is the free-text JobCode from JOB_REGISTRY, which is a
              code-owned array, not a DB table (per WP-1.1 design).
==============================================================================*/
USE SIS_V1;
GO

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

/*------------------------------------------------------------------------------
  JobRunLog : Execution history for scheduled/cron jobs run via the scheduler
              queue (sis.scheduler). One row is inserted at job start (Status =
              'Running') and updated at job end (Status = 'Completed'|'Failed').
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.JobRunLog', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.JobRunLog
    (
        JobRunLogId     INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_JobRunLog PRIMARY KEY,
        JobCode         NVARCHAR(50)     NOT NULL,
        StartedDate     DATETIME2        NOT NULL CONSTRAINT DF_JobRunLog_StartedDate DEFAULT GETUTCDATE(),
        FinishedDate    DATETIME2        NULL,
        Status          NVARCHAR(20)     NOT NULL CONSTRAINT DF_JobRunLog_Status DEFAULT (N'Running')
                        CONSTRAINT CK_JobRunLog_Status
                        CHECK (Status IN (N'Running', N'Completed', N'Failed')),
        ItemsProcessed  INT              NULL,
        ErrorSummary    NVARCHAR(MAX)    NULL,
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_JobRunLog_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_JobRunLog_IsActive DEFAULT 1
    );
END
GO

/* Lookup pattern: "recent runs for job X" / "currently running jobs". */
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_JobRunLog_JobCode_StartedDate' AND object_id = OBJECT_ID(N'dbo.JobRunLog'))
    CREATE INDEX IX_JobRunLog_JobCode_StartedDate ON dbo.JobRunLog (JobCode, StartedDate DESC);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_JobRunLog_Status' AND object_id = OBJECT_ID(N'dbo.JobRunLog'))
    CREATE INDEX IX_JobRunLog_Status ON dbo.JobRunLog (Status) WHERE Status = N'Running';
GO

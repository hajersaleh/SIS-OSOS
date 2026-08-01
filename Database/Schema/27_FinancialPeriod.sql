/*==============================================================================
  File      : 27_FinancialPeriod.sql
  Module    : Finance & Billing — Financial Period Close (WP-1.2 scaffolding)
  Database  : SIS_V1  (Microsoft SQL Server)
  Purpose   : FinancialPeriod master table tracking the Open/Closing/Closed
              lifecycle of an accounting period, for the future period-close
              workflow. Scaffolding only — no service/route logic yet.
==============================================================================*/
USE SIS_V1;
GO

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

/*------------------------------------------------------------------------------
  FinancialPeriod : One row per accounting period (e.g. month/quarter/year),
  identified by a configurable PeriodCode.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.FinancialPeriod', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.FinancialPeriod
    (
        FinancialPeriodId INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_FinancialPeriod PRIMARY KEY,
        PeriodCode         NVARCHAR(20)     NOT NULL CONSTRAINT UQ_FinancialPeriod_Code UNIQUE,
        StartDate          DATE             NOT NULL,
        EndDate            DATE             NOT NULL,
        Status             NVARCHAR(20)     NOT NULL
                           CONSTRAINT DF_FinancialPeriod_Status DEFAULT N'Open'
                           CONSTRAINT CK_FinancialPeriod_Status CHECK (Status IN (N'Open', N'Closing', N'Closed')),
        ClosedBy           NVARCHAR(100)    NULL,
        ClosedDate         DATETIME2        NULL,
        CreatedBy          NVARCHAR(100)    NOT NULL,
        CreatedDate        DATETIME2        NOT NULL CONSTRAINT DF_FinancialPeriod_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy         NVARCHAR(100)    NULL,
        ModifiedDate       DATETIME2        NULL,
        IsActive           BIT              NOT NULL CONSTRAINT DF_FinancialPeriod_IsActive DEFAULT 1
    );

    CREATE NONCLUSTERED INDEX IX_FinancialPeriod_Status
        ON dbo.FinancialPeriod (Status, StartDate DESC);
END
GO

/*==============================================================================
  VERSION STAMP
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM dbo.SchemaVersion WHERE ScriptNumber = 27)
    INSERT INTO dbo.SchemaVersion (ScriptNumber, ScriptName, AppliedDate, AppliedBy, CreatedBy)
    VALUES (27, N'27_FinancialPeriod', GETUTCDATE(), N'orchestrator', N'orchestrator');
GO

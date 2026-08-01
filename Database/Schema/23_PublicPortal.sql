/*==============================================================================
  File      : 23_PublicPortal.sql
  Module    : Public Admissions Portal
  Database  : SIS_V1  (Microsoft SQL Server)
  Purpose   : Supports the anonymous public portal (/apply): marketing copy on
              Program for eligibility/about text, an OTP table for email
              verification during online registration, and a locked system
              AppUser used as the audit/workflow "initiator of record" for
              applications submitted with no logged-in account.
  Notes     : Idempotent. Depends on 01 (AppUser), 03 (Program).
==============================================================================*/
USE SIS_V1;
GO

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

/*------------------------------------------------------------------------------
  Program : add public-facing marketing copy + registration-open flag.
------------------------------------------------------------------------------*/
IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.Program') AND name = N'PublicDescription')
    ALTER TABLE dbo.Program ADD PublicDescription NVARCHAR(MAX) NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.Program') AND name = N'PublicEligibility')
    ALTER TABLE dbo.Program ADD PublicEligibility NVARCHAR(MAX) NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.Program') AND name = N'IsOpenForRegistration')
    ALTER TABLE dbo.Program ADD IsOpenForRegistration BIT NOT NULL CONSTRAINT DF_Program_IsOpenForRegistration DEFAULT 1;
GO

/*------------------------------------------------------------------------------
  EmailOtp : short-lived one-time codes for pre-account email verification
  (public online-registration flow). CodeHash only — the raw code is never
  persisted. One row per request; a fresh request supersedes prior unconsumed
  rows for the same Email+Purpose (service layer enforces this).
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.EmailOtp', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.EmailOtp
    (
        OtpId           INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_EmailOtp PRIMARY KEY,
        Email           NVARCHAR(200)   NOT NULL,
        CodeHash        NVARCHAR(128)   NOT NULL,
        Purpose         NVARCHAR(50)    NOT NULL CONSTRAINT DF_EmailOtp_Purpose DEFAULT N'Admission',
        ExpiresAt       DATETIME2       NOT NULL,
        ConsumedAt      DATETIME2       NULL,
        Attempts        INT             NOT NULL CONSTRAINT DF_EmailOtp_Attempts DEFAULT 0,
        RequestIp       NVARCHAR(64)    NULL,
        CreatedBy       NVARCHAR(100)   NOT NULL,
        CreatedDate     DATETIME2       NOT NULL CONSTRAINT DF_EmailOtp_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)   NULL,
        ModifiedDate    DATETIME2       NULL,
        IsActive        BIT             NOT NULL CONSTRAINT DF_EmailOtp_IsActive DEFAULT 1
    );
END
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_EmailOtp_Email' AND object_id = OBJECT_ID(N'dbo.EmailOtp'))
    CREATE NONCLUSTERED INDEX IX_EmailOtp_Email ON dbo.EmailOtp (Email, Purpose, ExpiresAt DESC);
GO

/*------------------------------------------------------------------------------
  Locked system AppUser: audit/workflow "initiator of record" for applications
  submitted through the public portal with no account (WorkflowInstance.
  InitiatedByUserId is NOT NULL, so a real AppUser row is required).
  PasswordHash NULL + IsLocked=1 — this account can never authenticate.
------------------------------------------------------------------------------*/
IF NOT EXISTS (SELECT 1 FROM dbo.AppUser WHERE Username = N'public-portal-service')
    INSERT INTO dbo.AppUser (Username, Email, PasswordHash, UserType, IsLocked, ForcePasswordChange, CreatedBy)
    VALUES (N'public-portal-service', N'public-portal@system.local', NULL, N'System', 1, 0, N'seed');
GO

/*==============================================================================
  VERSION STAMP
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM dbo.SchemaVersion WHERE ScriptNumber = 23)
    INSERT INTO dbo.SchemaVersion (ScriptNumber, ScriptName, AppliedDate, AppliedBy, CreatedBy)
    VALUES (23, N'23_PublicPortal', GETUTCDATE(), N'db-designer', N'db-designer');
GO

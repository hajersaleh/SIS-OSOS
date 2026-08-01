/*==============================================================================
  File      : 37_PolicyScopeOverride.sql
  Module    : System Configuration — Policy Scope-Cascade Resolver (WP-4.3)
  Database  : SIS_V1  (Microsoft SQL Server)
  Purpose   : dbo.SystemPolicy (00_Core_Config.sql) is a FLAT global key/value
              table — every policy read (grading's standing thresholds,
              timetable's teaching-load caps, etc.) resolves to the exact same
              value for every Campus/Program in the institution. This is a real
              gap for a multi-campus institution (CLAUDE.md requires
              "Multi-Campus Operations"; WP-1.3 already built campus row-level
              SCOPING for data reads via UserCampusScope/campusScope.js — this
              migration is the policy-VALUE equivalent).

              Adds dbo.SystemPolicyOverride: a Campus- or Program-scoped
              override of a given PolicyKey's value. Resolution order (applied
              in application code, see system-config.service.js#resolvePolicy)
              is Program override > Campus override > global SystemPolicy value
              > caller-supplied fallback default.
  Depends   : 00 (dbo.SystemPolicy). No FK to dbo.Campus/dbo.Program on ScopeId
              since ScopeType is polymorphic (validated at the application
              layer instead — system-config.service.js checks ScopeType to
              know which table to validate ScopeId against before insert).
  Notes     : Idempotent. Every check is guarded so re-running this script is
              safe, following this project's existing schema-script convention.
==============================================================================*/
USE SIS_V1;
GO

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF OBJECT_ID(N'dbo.SystemPolicyOverride', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.SystemPolicyOverride
    (
        OverrideId      INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_SystemPolicyOverride PRIMARY KEY,
        PolicyKey       NVARCHAR(100)    NOT NULL,
        ScopeType       NVARCHAR(20)     NOT NULL,
        ScopeId         INT              NOT NULL,
        PolicyValue     NVARCHAR(MAX)    NULL,
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_SystemPolicyOverride_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_SystemPolicyOverride_IsActive DEFAULT 1,
        CONSTRAINT CK_SystemPolicyOverride_ScopeType CHECK (ScopeType IN (N'Campus', N'Program')),
        CONSTRAINT FK_SystemPolicyOverride_Policy FOREIGN KEY (PolicyKey) REFERENCES dbo.SystemPolicy (PolicyKey),
        CONSTRAINT UQ_SystemPolicyOverride UNIQUE (PolicyKey, ScopeType, ScopeId)
    );
END
GO

/* Lookup index for the resolver's hot path: "give me every override for these
   policy keys that matches this caller's Campus/Program scope" (system-config
   .repository.js#getOverrideMap). The UNIQUE constraint above already covers
   single-key point lookups; this covers the IN(...) batch form used by
   resolvePolicies(). */
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_SystemPolicyOverride_ScopeLookup' AND object_id = OBJECT_ID(N'dbo.SystemPolicyOverride'))
    CREATE NONCLUSTERED INDEX IX_SystemPolicyOverride_ScopeLookup
        ON dbo.SystemPolicyOverride (PolicyKey, IsActive)
        INCLUDE (ScopeType, ScopeId, PolicyValue);
GO

/*==============================================================================
  VERSION STAMP
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM dbo.SchemaVersion WHERE ScriptNumber = 37)
    INSERT INTO dbo.SchemaVersion (ScriptNumber, ScriptName, AppliedDate, AppliedBy, CreatedBy)
    VALUES (37, N'37_PolicyScopeOverride', GETUTCDATE(), N'wp4-3', N'wp4-3');
GO

PRINT N'[37] SystemPolicyOverride (Policy Scope-Cascade Resolver) created.';
GO

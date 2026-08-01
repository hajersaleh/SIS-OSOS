/*==============================================================================
  File      : 43_PolicyScopeFacultyLevel.sql
  Module    : System Configuration — Policy Scope-Cascade, Faculty level
  Purpose   : WP-4.3 shipped SystemPolicyOverride with only Campus and Program
              scope types. The PRD specifies a four-level cascade
              (Institution -> Campus -> Faculty -> Program); Faculty was
              missing, so a dean could not set a policy for their whole faculty
              without repeating it on every program.

              This widens CK_SystemPolicyOverride_ScopeType to admit 'Faculty'.
              Resolution order in system-config.service.js#resolvePolicies
              becomes: Program > Faculty > Campus > global SystemPolicy value
              > caller-supplied fallback default.

  Institution level: deliberately NOT a new scope row type. dbo.SystemPolicy is
              already the single institution-wide value for a key, so an
              'Institution' override row would be a second, competing source of
              truth for exactly the same thing. The global SystemPolicy row IS
              the Institution tier of the cascade.

  Notes     : Idempotent. Faculty overrides resolve for a caller that passes
              facultyId directly, or that passes only programId (the service
              derives the program's FacultyId).
==============================================================================*/
USE SIS_V1;
GO

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF EXISTS (
    SELECT 1 FROM sys.check_constraints
     WHERE name = N'CK_SystemPolicyOverride_ScopeType'
       AND parent_object_id = OBJECT_ID(N'dbo.SystemPolicyOverride')
       AND definition NOT LIKE N'%Faculty%'
)
BEGIN
    ALTER TABLE dbo.SystemPolicyOverride DROP CONSTRAINT CK_SystemPolicyOverride_ScopeType;
    ALTER TABLE dbo.SystemPolicyOverride
        ADD CONSTRAINT CK_SystemPolicyOverride_ScopeType
        CHECK (ScopeType IN (N'Campus', N'Faculty', N'Program'));
END
GO

IF NOT EXISTS (SELECT 1 FROM dbo.SchemaVersion WHERE ScriptNumber = 43)
    INSERT INTO dbo.SchemaVersion (ScriptNumber, ScriptName, AppliedDate, AppliedBy, CreatedBy)
    VALUES (43, N'43_PolicyScopeFacultyLevel', GETUTCDATE(), N'prd-audit-2', N'prd-audit-2');
GO

/*==============================================================================
  File      : 44_AuditImpersonationActions.sql
  Module    : Audit & Compliance — impersonation action values
  Purpose   : PRD 3.16 requires Super Admin impersonation to be audited. The
              audit service maps any action outside CK_AuditLog_Action's domain
              down to 'Update', so impersonation events would have been
              indistinguishable from ordinary edits in the audit viewer — an
              auditor could not filter for them, which defeats the requirement.

              Adds 'Impersonate' and 'StopImpersonation' to the allowed domain
              so an impersonation session is a first-class, searchable event.
  Notes     : Idempotent — only rewrites the constraint when the new values are
              absent. Existing rows are unaffected (widening, never narrowing).
==============================================================================*/
USE SIS_V1;
GO

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF EXISTS (
    SELECT 1 FROM sys.check_constraints
     WHERE name = N'CK_AuditLog_Action'
       AND parent_object_id = OBJECT_ID(N'dbo.AuditLog')
       AND definition NOT LIKE N'%Impersonate%'
)
BEGIN
    ALTER TABLE dbo.AuditLog DROP CONSTRAINT CK_AuditLog_Action;
    ALTER TABLE dbo.AuditLog
        ADD CONSTRAINT CK_AuditLog_Action CHECK (Action IN (
            N'Create', N'Update', N'Delete', N'Approve', N'Reject', N'Return',
            N'Submit', N'Cancel', N'Login', N'Logout', N'Export', N'Override',
            N'Escalate', N'Impersonate', N'StopImpersonation'
        ));
END
GO

IF NOT EXISTS (SELECT 1 FROM dbo.SchemaVersion WHERE ScriptNumber = 44)
    INSERT INTO dbo.SchemaVersion (ScriptNumber, ScriptName, AppliedDate, AppliedBy, CreatedBy)
    VALUES (44, N'44_AuditImpersonationActions', GETUTCDATE(), N'prd-audit-2', N'prd-audit-2');
GO

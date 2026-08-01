/*==============================================================================
  File      : Seeds/44_AdmissionsSponsorshipManagerStep.sql
  Purpose   : Second WF-ADM-APP workflow step (PRD ADM-A-03): a sponsored
              application requires a second, senior-tier approval after the
              front-line Admission Officer review, verifying the sponsorship
              declaration before the application can be Approved. Applications
              with no sponsorship skip straight to Approved after step 1,
              exactly as before this change.
  Notes     : Idempotent (guarded INSERT). Uses WorkflowStep.SkipConditionJson
              — a column that existed in Schema/19_Workflow_Engine.sql since
              this project's early sessions but had never been evaluated by
              the engine anywhere (engine/workflow/workflow.service.js#
              resolveNextStep, added 2026-07-30, is what makes this column
              real). This system's fixed 5-role model (CLAUDE.md) has no
              distinct "Manager" role separate from ADMINISTRATOR — the
              natural escalation tier above the front-line Admission Officer
              (ADMINISTRATOR, step 1) in this org's actual hierarchy is
              SUPER_ADMIN, used here as the step-2 approver.
==============================================================================*/
USE SIS_V1;
GO
SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

DECLARE @DefinitionId INT = (SELECT DefinitionId FROM dbo.WorkflowDefinition WHERE WorkflowCode = N'WF-ADM-APP' AND IsActive = 1);
DECLARE @SuperAdminRoleId INT = (SELECT RoleId FROM dbo.Role WHERE RoleCode = N'SUPER_ADMIN');

IF @DefinitionId IS NOT NULL AND @SuperAdminRoleId IS NOT NULL
BEGIN
    IF NOT EXISTS (SELECT 1 FROM dbo.WorkflowStep WHERE DefinitionId = @DefinitionId AND StepOrder = 2)
    BEGIN
        INSERT INTO dbo.WorkflowStep
            (DefinitionId, StepOrder, StepName, ApproverType, AssignedRoleId, SLAHours, AllowReturn, SkipConditionJson, CreatedBy)
        VALUES
            (@DefinitionId, 2, N'Sponsorship Verification (Manager Review)', N'Role', @SuperAdminRoleId, 72, 1,
             N'{"field":"hasSponsorship","equals":false}', N'seed');
    END
END
GO

PRINT N'[Seeds/44] WF-ADM-APP step 2 (Sponsorship Verification, skip-conditioned on hasSponsorship) seeded.';
GO

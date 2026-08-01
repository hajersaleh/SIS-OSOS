/*==============================================================================
  File      : Seeds/23_ApprovalWorkflowDefinitions.sql
  Purpose   : Give the Finance and Appointment approvals real, published
              workflow definitions so their decisions run through the data-driven
              Workflow Engine instead of being direct status flips.

              19_Workflow_Engine.sql seeded WF-FIN-DISC / WF-FIN-REFUND /
              WF-FIN-SPON as UNPUBLISHED shells with zero steps, so any submit()
              would have thrown WFL-E-001/002. This publishes them with a single
              ADMINISTRATOR review step and adds WF-APT-APPROVAL for appointment
              confirmation.

  Note on refunds: the amount-threshold escalation (Requested ->
              ManagerApproved -> CFOApproved) stays in refund.service.js. The
              engine stores SkipConditionJson on WorkflowStep but act() never
              evaluates it, so a conditional second step cannot be expressed
              declaratively yet; the mirrored instance therefore records the
              overall approve/reject decision, and the finance-specific staging
              remains module-side. Revisit if skip-condition evaluation lands.

  Notes     : Idempotent (guarded INSERT/UPDATE). Follows Seeds/19's structure.
              ASCII punctuation only (bug-039).
==============================================================================*/
USE SIS_V1;
GO
SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF NOT EXISTS (SELECT 1 FROM dbo.WorkflowDefinition WHERE WorkflowCode = N'WF-APT-APPROVAL' AND Version = 1)
    INSERT INTO dbo.WorkflowDefinition (WorkflowCode, WorkflowName, Module, EntityType, Version, IsPublished, CreatedBy)
    VALUES (N'WF-APT-APPROVAL', N'Appointment Confirmation', N'Appointments', N'Appointment', 1, 0, N'seed');
GO

DECLARE @adminRoleId INT = (SELECT RoleId FROM dbo.Role WHERE RoleCode = N'ADMINISTRATOR');
DECLARE @defId INT;

DECLARE @targets TABLE (WorkflowCode NVARCHAR(50), StepName NVARCHAR(200), SLAHours INT);
INSERT INTO @targets (WorkflowCode, StepName, SLAHours) VALUES
    (N'WF-FIN-DISC',    N'Finance Discount Review',      72),
    (N'WF-FIN-REFUND',  N'Finance Refund Review',        72),
    (N'WF-FIN-SPON',    N'Sponsorship Link Review',      72),
    (N'WF-APT-APPROVAL',N'Appointment Confirmation',     24);

DECLARE @code NVARCHAR(50), @step NVARCHAR(200), @sla INT;
DECLARE cur CURSOR LOCAL FAST_FORWARD FOR SELECT WorkflowCode, StepName, SLAHours FROM @targets;
OPEN cur;
FETCH NEXT FROM cur INTO @code, @step, @sla;
WHILE @@FETCH_STATUS = 0
BEGIN
    SELECT @defId = DefinitionId FROM dbo.WorkflowDefinition WHERE WorkflowCode = @code AND Version = 1;

    IF @defId IS NOT NULL
    BEGIN
        IF NOT EXISTS (SELECT 1 FROM dbo.WorkflowStep WHERE DefinitionId = @defId)
            INSERT INTO dbo.WorkflowStep (DefinitionId, StepOrder, StepName, ApproverType, AssignedRoleId, SLAHours, AllowReturn, CreatedBy)
            VALUES (@defId, 1, @step, N'Role', @adminRoleId, @sla, 1, N'seed');

        UPDATE dbo.WorkflowDefinition
           SET IsPublished = 1, ModifiedBy = N'seed', ModifiedDate = GETUTCDATE()
         WHERE DefinitionId = @defId AND IsPublished = 0;
    END

    FETCH NEXT FROM cur INTO @code, @step, @sla;
END
CLOSE cur;
DEALLOCATE cur;
GO

PRINT N'[Seeds/23] Finance + Appointment approval workflows published with review steps.';
GO

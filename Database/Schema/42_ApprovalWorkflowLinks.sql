/* ============================================================================
   42_ApprovalWorkflowLinks.sql
   PRD / CLAUDE.md: "No workflow should be hardcoded. Approval hierarchy must be
   data-driven." Refunds, student discounts, and appointments performed their
   approvals as direct status flips with no WorkflowInstance behind them, so
   there was no inbox entry, no approver authority check, and no auditable
   decision chain.

   Adds the nullable link column each of those entities needs to mirror its
   approval onto a Workflow Engine instance. Nullable by design: rows created
   before this migration (and any created while a definition is unpublished)
   simply carry NULL and keep working.
   ============================================================================ */
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.Refund') AND name = N'WorkflowInstanceId')
    ALTER TABLE dbo.Refund ADD WorkflowInstanceId INT NULL;
GO

IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.StudentDiscount') AND name = N'WorkflowInstanceId')
    ALTER TABLE dbo.StudentDiscount ADD WorkflowInstanceId INT NULL;
GO

IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.Appointment') AND name = N'WorkflowInstanceId')
    ALTER TABLE dbo.Appointment ADD WorkflowInstanceId INT NULL;
GO

IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_Refund_WorkflowInstance')
    ALTER TABLE dbo.Refund ADD CONSTRAINT FK_Refund_WorkflowInstance
        FOREIGN KEY (WorkflowInstanceId) REFERENCES dbo.WorkflowInstance (InstanceId);
GO

IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_StudentDiscount_WorkflowInstance')
    ALTER TABLE dbo.StudentDiscount ADD CONSTRAINT FK_StudentDiscount_WorkflowInstance
        FOREIGN KEY (WorkflowInstanceId) REFERENCES dbo.WorkflowInstance (InstanceId);
GO

IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_Appointment_WorkflowInstance')
    ALTER TABLE dbo.Appointment ADD CONSTRAINT FK_Appointment_WorkflowInstance
        FOREIGN KEY (WorkflowInstanceId) REFERENCES dbo.WorkflowInstance (InstanceId);
GO

IF NOT EXISTS (SELECT 1 FROM dbo.SchemaVersion WHERE ScriptNumber = 42)
    INSERT INTO dbo.SchemaVersion (ScriptNumber, ScriptName, AppliedDate, AppliedBy, CreatedBy)
    VALUES (42, N'42_ApprovalWorkflowLinks', GETUTCDATE(), N'prd-audit-2', N'prd-audit-2');
GO

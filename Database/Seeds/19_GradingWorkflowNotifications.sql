/*==============================================================================
  File      : Seeds/19_GradingWorkflowNotifications.sql
  Purpose   : Make the grading module's workflow + notification integrations
              real (they were dead code while gradingService was instantiated
              with no collaborators):
              1. Adds the WF-GRD-SUBMISSION definition (grade-sheet approval,
                 absent from the 19_Workflow_Engine.sql catalogue).
              2. Seeds one ADMINISTRATOR-role step for WF-GRD-SUBMISSION and
                 WF-ACA-GRADECHG, then publishes both definitions.
              3. Seeds templates/rules for the grading events emitted by
                 assessment/services/grading.service.js that had no rows:
                 GRADE_SHEET_SUBMITTED, GRADE_SHEET_RETURNED, GRADES_PUBLISHED,
                 ACADEMIC_STANDING_CHANGED, GRADE_CHANGE_APPROVED,
                 EXAM_INCIDENT_GRADE_HOLD.
  Notes     : Idempotent (MERGE / guarded inserts).
==============================================================================*/
USE SIS_V1;
GO
SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

/* ---------------------------------------------------------------- workflows */
IF NOT EXISTS (SELECT 1 FROM dbo.WorkflowDefinition WHERE WorkflowCode = N'WF-GRD-SUBMISSION' AND Version = 1)
    INSERT INTO dbo.WorkflowDefinition (WorkflowCode, WorkflowName, Module, EntityType, Version, IsPublished, CreatedBy)
    VALUES (N'WF-GRD-SUBMISSION', N'Grade Sheet Approval', N'Grades', N'SectionGradeSheet', 1, 0, N'seed');
GO

DECLARE @adminRoleId INT = (SELECT RoleId FROM dbo.Role WHERE RoleCode = N'ADMINISTRATOR');

DECLARE @defId INT;
SELECT @defId = DefinitionId FROM dbo.WorkflowDefinition WHERE WorkflowCode = N'WF-GRD-SUBMISSION' AND Version = 1;
IF NOT EXISTS (SELECT 1 FROM dbo.WorkflowStep WHERE DefinitionId = @defId)
    INSERT INTO dbo.WorkflowStep (DefinitionId, StepOrder, StepName, ApproverType, AssignedRoleId, SLAHours, AllowReturn, CreatedBy)
    VALUES (@defId, 1, N'Registrar Grade Review', N'Role', @adminRoleId, 72, 1, N'seed');
UPDATE dbo.WorkflowDefinition SET IsPublished = 1, ModifiedBy = N'seed', ModifiedDate = GETUTCDATE()
 WHERE DefinitionId = @defId AND IsPublished = 0;

SELECT @defId = DefinitionId FROM dbo.WorkflowDefinition WHERE WorkflowCode = N'WF-ACA-GRADECHG' AND Version = 1;
IF NOT EXISTS (SELECT 1 FROM dbo.WorkflowStep WHERE DefinitionId = @defId)
    INSERT INTO dbo.WorkflowStep (DefinitionId, StepOrder, StepName, ApproverType, AssignedRoleId, SLAHours, AllowReturn, CreatedBy)
    VALUES (@defId, 1, N'Grade Change Review', N'Role', @adminRoleId, 72, 1, N'seed');
UPDATE dbo.WorkflowDefinition SET IsPublished = 1, ModifiedBy = N'seed', ModifiedDate = GETUTCDATE()
 WHERE DefinitionId = @defId AND IsPublished = 0;
GO

/* ------------------------------------------------------------ notifications */
MERGE dbo.NotificationTemplate AS tgt
USING (VALUES
    (N'GRD-SHEET-SUBMITTED', N'Grade Sheet Submitted', N'InSystem',
     N'Grade sheet submitted for review',
     N'Grade sheet #{{sheetId}} for section #{{sectionId}} was submitted by {{submittedBy}} and is awaiting review.'),
    (N'GRD-SHEET-RETURNED', N'Grade Sheet Returned', N'InSystem',
     N'Grade sheet returned',
     N'Grade sheet #{{sheetId}} was returned to Draft. Reason: {{reason}}'),
    (N'GRD-PUBLISHED', N'Grades Published', N'InSystem',
     N'Your grades have been published',
     N'Final grades for one of your course sections have been published. Check your transcript and GPA history for details.'),
    (N'GRD-PUBLISHED', N'Grades Published', N'Email',
     N'Your grades have been published',
     N'<p>Final grades for one of your course sections have been published.</p><p>Log in to the student portal to view your transcript and GPA history.</p>'),
    (N'ACAD-STANDING-CHANGED', N'Academic Standing Changed', N'InSystem',
     N'Your academic standing has changed',
     N'Your academic standing has changed from {{from}} to {{to}}. Please contact your advisor to discuss an improvement plan.'),
    (N'ACAD-STANDING-CHANGED', N'Academic Standing Changed', N'Email',
     N'Your academic standing has changed',
     N'<p>Your academic standing has changed from <strong>{{from}}</strong> to <strong>{{to}}</strong>.</p><p>Please contact your academic advisor to discuss an improvement plan.</p>'),
    (N'GRD-CHANGE-APPROVED', N'Grade Change Approved', N'InSystem',
     N'A grade change was approved',
     N'Grade change request #{{requestId}} affecting your record has been approved. Your transcript and GPA have been updated.'),
    (N'EXAM-INCIDENT-HOLD', N'Exam Incident Grade Hold', N'InSystem',
     N'Exam incident with grade hold reported',
     N'Exam incident #{{incidentId}} on exam #{{examId}} was reported with a grade hold. Grade publication for the affected section is blocked until it is resolved.')
) AS src (TemplateCode, TemplateName, Channel, Subject, Body)
ON tgt.TemplateCode = src.TemplateCode AND tgt.Channel = src.Channel AND tgt.Language = N'en'
WHEN NOT MATCHED BY TARGET THEN
    INSERT (TemplateCode, TemplateName, Channel, Language, Subject, Body, CreatedBy)
    VALUES (src.TemplateCode, src.TemplateName, src.Channel, N'en', src.Subject, src.Body, N'seed');
GO

MERGE dbo.NotificationRule AS tgt
USING (VALUES
    (N'GRADE_SHEET_SUBMITTED',     N'GRD-SHEET-SUBMITTED',   N'["InSystem"]',         N'RoleMembers', N'ADMINISTRATOR', N'Academic'),
    (N'GRADE_SHEET_RETURNED',      N'GRD-SHEET-RETURNED',    N'["InSystem"]',         N'RoleMembers', N'ADMINISTRATOR', N'Academic'),
    (N'GRADES_PUBLISHED',          N'GRD-PUBLISHED',         N'["InSystem","Email"]', N'EntityOwner', NULL,             N'Academic'),
    (N'ACADEMIC_STANDING_CHANGED', N'ACAD-STANDING-CHANGED', N'["InSystem","Email"]', N'EntityOwner', NULL,             N'Academic'),
    (N'GRADE_CHANGE_APPROVED',     N'GRD-CHANGE-APPROVED',   N'["InSystem"]',         N'EntityOwner', NULL,             N'Academic'),
    (N'EXAM_INCIDENT_GRADE_HOLD',  N'EXAM-INCIDENT-HOLD',    N'["InSystem"]',         N'RoleMembers', N'ADMINISTRATOR', N'Academic')
) AS src (EventCode, TemplateCode, Channels, RecipientResolver, RecipientRoleCode, Category)
ON tgt.EventCode = src.EventCode AND tgt.TemplateCode = src.TemplateCode
WHEN NOT MATCHED BY TARGET THEN
    INSERT (EventCode, TemplateCode, Channels, RecipientResolver, RecipientRoleCode, Category, CreatedBy)
    VALUES (src.EventCode, src.TemplateCode, src.Channels, src.RecipientResolver, src.RecipientRoleCode, src.Category, N'seed');
GO

PRINT N'[Seeds/19] Grading workflows published + grading notification templates/rules seeded.';
GO

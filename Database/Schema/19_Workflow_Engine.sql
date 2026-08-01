/*==============================================================================
  File      : 19_Workflow_Engine.sql
  Module    : Workflow Engine (data-driven approvals)
  Database  : SIS_V1  (Microsoft SQL Server)
  Purpose   : WorkflowDefinition → WorkflowStep → WorkflowInstance → WorkflowAction
              plus approval delegation. No approval flow is hardcoded anywhere:
              module services call the engine with a WorkflowCode and entity ref.
  Notes     : Idempotent. Column names are load-bearing — 22_Reporting.sql's
              vw_WorkflowPendingApprovals joins on WorkflowCode / CurrentStepId /
              StepId / AssignedRoleId / AssignedUserId / SLAHours / InstanceStatus /
              SubmittedDate. Do not rename without updating that view.
==============================================================================*/
USE SIS_V1;
GO

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

/*------------------------------------------------------------------------------
  WorkflowDefinition : One row per configurable business workflow (versioned).
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.WorkflowDefinition', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.WorkflowDefinition
    (
        DefinitionId    INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_WorkflowDefinition PRIMARY KEY,
        WorkflowCode    NVARCHAR(50)     NOT NULL,
        WorkflowName    NVARCHAR(200)    NOT NULL,
        Module          NVARCHAR(50)     NOT NULL,
        EntityType      NVARCHAR(100)    NOT NULL,
        Version         INT              NOT NULL CONSTRAINT DF_WorkflowDefinition_Version DEFAULT 1,
        IsPublished     BIT              NOT NULL CONSTRAINT DF_WorkflowDefinition_IsPublished DEFAULT 0,
        Description     NVARCHAR(500)    NULL,
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_WorkflowDefinition_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_WorkflowDefinition_IsActive DEFAULT 1,
        CONSTRAINT UQ_WorkflowDefinition_CodeVersion UNIQUE (WorkflowCode, Version)
    );
END
GO

/*------------------------------------------------------------------------------
  WorkflowStep : Ordered approval steps of a definition version.
                 Approver resolution: Role | User | Position | Initiator.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.WorkflowStep', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.WorkflowStep
    (
        StepId          INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_WorkflowStep PRIMARY KEY,
        DefinitionId    INT              NOT NULL,
        StepOrder       INT              NOT NULL,
        StepName        NVARCHAR(200)    NOT NULL,
        ApproverType    NVARCHAR(20)     NOT NULL
                        CONSTRAINT CK_WorkflowStep_ApproverType
                        CHECK (ApproverType IN (N'Role', N'User', N'Position', N'Initiator')),
        AssignedRoleId  INT              NULL,
        AssignedUserId  INT              NULL,
        AssignedPositionCode NVARCHAR(50) NULL,
        SLAHours        INT              NULL,
        EscalationRoleId INT             NULL,
        AllowReturn     BIT              NOT NULL CONSTRAINT DF_WorkflowStep_AllowReturn DEFAULT 1,
        SkipConditionJson NVARCHAR(MAX)  NULL,   -- optional data-driven skip rule, evaluated by the engine
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_WorkflowStep_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_WorkflowStep_IsActive DEFAULT 1,
        CONSTRAINT UQ_WorkflowStep_Order UNIQUE (DefinitionId, StepOrder)
    );
END
GO

/*------------------------------------------------------------------------------
  WorkflowInstance : A running (or finished) workflow over one entity.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.WorkflowInstance', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.WorkflowInstance
    (
        InstanceId      INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_WorkflowInstance PRIMARY KEY,
        WorkflowCode    NVARCHAR(50)     NOT NULL,
        DefinitionId    INT              NOT NULL,   -- version pinning: in-flight instances finish on their version
        EntityType      NVARCHAR(100)    NOT NULL,
        EntityId        INT              NOT NULL,
        CurrentStepId   INT              NULL,
        InstanceStatus  NVARCHAR(20)     NOT NULL
                        CONSTRAINT DF_WorkflowInstance_Status DEFAULT N'Draft'
                        CONSTRAINT CK_WorkflowInstance_Status
                        CHECK (InstanceStatus IN (N'Draft', N'Submitted', N'UnderReview',
                                                  N'Approved', N'Rejected', N'Returned', N'Cancelled')),
        InitiatedByUserId INT            NOT NULL,
        SubmittedDate   DATETIME2        NULL,
        CompletedDate   DATETIME2        NULL,
        ContextJson     NVARCHAR(MAX)    NULL,   -- snapshot of business context for skip rules / display
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_WorkflowInstance_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_WorkflowInstance_IsActive DEFAULT 1
    );
END
GO

/*------------------------------------------------------------------------------
  WorkflowAction : Immutable log of every action taken on an instance.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.WorkflowAction', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.WorkflowAction
    (
        ActionId        BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_WorkflowAction PRIMARY KEY,
        InstanceId      INT              NOT NULL,
        StepId          INT              NULL,
        ActionType      NVARCHAR(20)     NOT NULL
                        CONSTRAINT CK_WorkflowAction_Type
                        CHECK (ActionType IN (N'Submit', N'Approve', N'Reject', N'Return',
                                              N'Cancel', N'Delegate', N'Escalate', N'Override')),
        ActorUserId     INT              NOT NULL,
        OnBehalfOfUserId INT             NULL,   -- set when acting under a delegation
        Comment         NVARCHAR(2000)   NULL,   -- mandatory (service-enforced) on Reject/Return/Override
        ActionDate      DATETIME2        NOT NULL CONSTRAINT DF_WorkflowAction_ActionDate DEFAULT GETUTCDATE(),
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_WorkflowAction_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_WorkflowAction_IsActive DEFAULT 1
    );
END
GO

/*------------------------------------------------------------------------------
  WorkflowDelegation : Time-boxed approval delegation (no chaining).
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.WorkflowDelegation', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.WorkflowDelegation
    (
        DelegationId    INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_WorkflowDelegation PRIMARY KEY,
        FromUserId      INT              NOT NULL,
        ToUserId        INT              NOT NULL,
        Module          NVARCHAR(50)     NULL,   -- NULL = all modules
        StartDate       DATETIME2        NOT NULL,
        EndDate         DATETIME2        NOT NULL,
        Reason          NVARCHAR(500)    NULL,
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_WorkflowDelegation_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_WorkflowDelegation_IsActive DEFAULT 1,
        CONSTRAINT CK_WorkflowDelegation_Window CHECK (StartDate < EndDate),
        CONSTRAINT CK_WorkflowDelegation_NoSelf CHECK (FromUserId <> ToUserId)
    );
END
GO

/*==============================================================================
  FOREIGN KEYS
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_WorkflowStep_Definition')
    ALTER TABLE dbo.WorkflowStep ADD CONSTRAINT FK_WorkflowStep_Definition
        FOREIGN KEY (DefinitionId) REFERENCES dbo.WorkflowDefinition (DefinitionId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_WorkflowStep_Role')
    ALTER TABLE dbo.WorkflowStep ADD CONSTRAINT FK_WorkflowStep_Role
        FOREIGN KEY (AssignedRoleId) REFERENCES dbo.Role (RoleId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_WorkflowStep_User')
    ALTER TABLE dbo.WorkflowStep ADD CONSTRAINT FK_WorkflowStep_User
        FOREIGN KEY (AssignedUserId) REFERENCES dbo.AppUser (UserId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_WorkflowInstance_Definition')
    ALTER TABLE dbo.WorkflowInstance ADD CONSTRAINT FK_WorkflowInstance_Definition
        FOREIGN KEY (DefinitionId) REFERENCES dbo.WorkflowDefinition (DefinitionId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_WorkflowInstance_CurrentStep')
    ALTER TABLE dbo.WorkflowInstance ADD CONSTRAINT FK_WorkflowInstance_CurrentStep
        FOREIGN KEY (CurrentStepId) REFERENCES dbo.WorkflowStep (StepId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_WorkflowInstance_Initiator')
    ALTER TABLE dbo.WorkflowInstance ADD CONSTRAINT FK_WorkflowInstance_Initiator
        FOREIGN KEY (InitiatedByUserId) REFERENCES dbo.AppUser (UserId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_WorkflowAction_Instance')
    ALTER TABLE dbo.WorkflowAction ADD CONSTRAINT FK_WorkflowAction_Instance
        FOREIGN KEY (InstanceId) REFERENCES dbo.WorkflowInstance (InstanceId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_WorkflowAction_Actor')
    ALTER TABLE dbo.WorkflowAction ADD CONSTRAINT FK_WorkflowAction_Actor
        FOREIGN KEY (ActorUserId) REFERENCES dbo.AppUser (UserId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_WorkflowDelegation_From')
    ALTER TABLE dbo.WorkflowDelegation ADD CONSTRAINT FK_WorkflowDelegation_From
        FOREIGN KEY (FromUserId) REFERENCES dbo.AppUser (UserId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_WorkflowDelegation_To')
    ALTER TABLE dbo.WorkflowDelegation ADD CONSTRAINT FK_WorkflowDelegation_To
        FOREIGN KEY (ToUserId) REFERENCES dbo.AppUser (UserId);
GO

/*==============================================================================
  INDEXES
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_WorkflowInstance_Entity' AND object_id = OBJECT_ID(N'dbo.WorkflowInstance'))
    CREATE NONCLUSTERED INDEX IX_WorkflowInstance_Entity
        ON dbo.WorkflowInstance (EntityType, EntityId) INCLUDE (InstanceStatus, WorkflowCode);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_WorkflowInstance_Pending' AND object_id = OBJECT_ID(N'dbo.WorkflowInstance'))
    CREATE NONCLUSTERED INDEX IX_WorkflowInstance_Pending
        ON dbo.WorkflowInstance (InstanceStatus, CurrentStepId)
        INCLUDE (WorkflowCode, EntityType, EntityId, SubmittedDate)
        WHERE InstanceStatus IN (N'Submitted', N'UnderReview');
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_WorkflowAction_Instance' AND object_id = OBJECT_ID(N'dbo.WorkflowAction'))
    CREATE NONCLUSTERED INDEX IX_WorkflowAction_Instance
        ON dbo.WorkflowAction (InstanceId, ActionDate);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_WorkflowDelegation_Active' AND object_id = OBJECT_ID(N'dbo.WorkflowDelegation'))
    CREATE NONCLUSTERED INDEX IX_WorkflowDelegation_Active
        ON dbo.WorkflowDelegation (FromUserId, StartDate, EndDate) WHERE IsActive = 1;
GO

/*==============================================================================
  SEED — workflow definition catalogue (Phase 3 PRD seed list; steps are
  configured via the Workflow Setup screens/API, not hardcoded here).
==============================================================================*/
MERGE dbo.WorkflowDefinition AS tgt
USING (VALUES
    (N'WF-ADM-APP',      N'Admission Application Review',   N'Admissions',    N'AdmissionApplication'),
    (N'WF-ADM-OFFER',    N'Offer Letter Approval',          N'Admissions',    N'OfferLetter'),
    (N'WF-STU-REG',      N'Registration Approval',          N'Registration',  N'RegistrationRequest'),
    (N'WF-STU-STATUS',   N'Student Status Change',          N'Students',      N'StudentStatusChange'),
    (N'WF-FIN-DISC',     N'Student Discount Approval',      N'Finance',       N'StudentDiscount'),
    (N'WF-FIN-REFUND',   N'Refund Approval',                N'Finance',       N'RefundRequest'),
    (N'WF-FIN-SPON',     N'Sponsorship Link Approval',      N'Sponsorship',   N'StudentSponsorship'),
    (N'WF-ACA-GRADECHG', N'Grade Change Approval',          N'Grades',        N'GradeChangeRequest'),
    (N'WF-ACA-PLAN',     N'Study Plan Approval',            N'Academic',      N'StudyPlan'),
    (N'WF-GRD-CLEAR',    N'Graduation Clearance',           N'Graduation',    N'GraduationCandidate'),
    (N'WF-CRT-TRANSFER', N'Credit Transfer Evaluation',     N'CreditTransfer',N'CreditTransferRequest')
) AS src (WorkflowCode, WorkflowName, Module, EntityType)
ON tgt.WorkflowCode = src.WorkflowCode AND tgt.Version = 1
WHEN NOT MATCHED BY TARGET THEN
    INSERT (WorkflowCode, WorkflowName, Module, EntityType, Version, IsPublished, CreatedBy)
    VALUES (src.WorkflowCode, src.WorkflowName, src.Module, src.EntityType, 1, 0, N'seed');
GO

/*==============================================================================
  VERSION STAMP
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM dbo.SchemaVersion WHERE ScriptNumber = 19)
    INSERT INTO dbo.SchemaVersion (ScriptNumber, ScriptName, AppliedDate, AppliedBy, CreatedBy)
    VALUES (19, N'19_Workflow_Engine', GETUTCDATE(), N'orchestrator', N'orchestrator');
GO

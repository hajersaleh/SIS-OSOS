/*==============================================================================
  File      : 21_Audit.sql
  Module    : Audit & Compliance
  Database  : SIS_V1  (Microsoft SQL Server)
  Purpose   : Partitioned append-only AuditLog, the usp_Audit_Write procedure
              (single write path for the app), and IntegrationLog for the
              integration hub.
  Notes     : Idempotent. AuditLog serves BOTH app writers:
                - shared/audit/middleware.js  → usp_Audit_Write (ActorId/ActionCode/MetadataJson)
                - shared/audit/audit.service.js → direct INSERT (Username/Module/UserAgent)
              Partitioning: quarterly ps_ByDate on EventDate, ALL TO [PRIMARY]
              (dev-friendly; production remaps filegroups via migration).
==============================================================================*/
USE SIS_V1;
GO

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

/*------------------------------------------------------------------------------
  Partition function/scheme : quarterly boundaries (RANGE RIGHT).
  Shared with AttendanceRecord (07 notes) once its partitioning migration runs.
------------------------------------------------------------------------------*/
IF NOT EXISTS (SELECT 1 FROM sys.partition_functions WHERE name = N'pf_ByDate')
    CREATE PARTITION FUNCTION pf_ByDate (DATETIME2)
    AS RANGE RIGHT FOR VALUES
    (N'2026-01-01', N'2026-04-01', N'2026-07-01', N'2026-10-01',
     N'2027-01-01', N'2027-04-01', N'2027-07-01', N'2027-10-01',
     N'2028-01-01');
GO
IF NOT EXISTS (SELECT 1 FROM sys.partition_schemes WHERE name = N'ps_ByDate')
    CREATE PARTITION SCHEME ps_ByDate
    AS PARTITION pf_ByDate ALL TO ([PRIMARY]);
GO

/*------------------------------------------------------------------------------
  AuditLog : Append-only business audit trail (partitioned by EventDate).
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.AuditLog', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.AuditLog
    (
        AuditId         BIGINT IDENTITY(1,1) NOT NULL,
        EventDate       DATETIME2        NOT NULL CONSTRAINT DF_AuditLog_EventDate DEFAULT GETUTCDATE(),
        CorrelationId   NVARCHAR(200)    NULL,
        UserId          BIGINT           NULL,
        Username        NVARCHAR(100)    NULL,
        UserType        NVARCHAR(50)     NULL,
        EntityType      NVARCHAR(128)    NOT NULL,
        EntityId        NVARCHAR(64)     NULL,
        Action          NVARCHAR(32)     NOT NULL
                        CONSTRAINT CK_AuditLog_Action
                        CHECK (Action IN (N'Create', N'Update', N'Delete', N'Approve', N'Reject',
                                          N'Return', N'Submit', N'Cancel', N'Login', N'Logout',
                                          N'Export', N'Override', N'Escalate')),
        Module          NVARCHAR(50)     NULL,
        BeforeJson      NVARCHAR(MAX)    NULL,
        AfterJson       NVARCHAR(MAX)    NULL,
        MetadataJson    NVARCHAR(MAX)    NULL,
        ClientIp        NVARCHAR(64)     NULL,
        UserAgent       NVARCHAR(500)    NULL,
        CreatedBy       NVARCHAR(100)    NOT NULL CONSTRAINT DF_AuditLog_CreatedBy DEFAULT (SUSER_SNAME()),
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_AuditLog_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_AuditLog_IsActive DEFAULT 1,
        CONSTRAINT PK_AuditLog PRIMARY KEY CLUSTERED (EventDate, AuditId)
    ) ON ps_ByDate (EventDate);
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_AuditLog_Entity' AND object_id = OBJECT_ID(N'dbo.AuditLog'))
    CREATE NONCLUSTERED INDEX IX_AuditLog_Entity
        ON dbo.AuditLog (EntityType, EntityId, EventDate DESC) ON ps_ByDate (EventDate);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_AuditLog_User' AND object_id = OBJECT_ID(N'dbo.AuditLog'))
    CREATE NONCLUSTERED INDEX IX_AuditLog_User
        ON dbo.AuditLog (UserId, EventDate DESC) ON ps_ByDate (EventDate);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_AuditLog_Correlation' AND object_id = OBJECT_ID(N'dbo.AuditLog'))
    CREATE NONCLUSTERED INDEX IX_AuditLog_Correlation
        ON dbo.AuditLog (CorrelationId) ON ps_ByDate (EventDate);
GO

/*------------------------------------------------------------------------------
  usp_Audit_Write : Single write path used by shared/audit/middleware.js.
                    Append-only — no update/delete procedures exist by design.
------------------------------------------------------------------------------*/
CREATE OR ALTER PROCEDURE dbo.usp_Audit_Write
    @CorrelationId  NVARCHAR(200) = NULL,
    @ActorId        BIGINT        = NULL,
    @ActorType      NVARCHAR(50)  = N'System',
    @ClientIp       NVARCHAR(64)  = NULL,
    @ActionCode     NVARCHAR(32),
    @EntityType     NVARCHAR(128),
    @EntityId       NVARCHAR(64)  = NULL,
    @BeforeJson     NVARCHAR(MAX) = NULL,
    @AfterJson      NVARCHAR(MAX) = NULL,
    @MetadataJson   NVARCHAR(MAX) = NULL
AS
BEGIN
    SET NOCOUNT ON;

    -- Normalise unknown action codes instead of failing the caller: the audit
    -- write must never block a business transaction.
    IF @ActionCode NOT IN (N'Create', N'Update', N'Delete', N'Approve', N'Reject',
                           N'Return', N'Submit', N'Cancel', N'Login', N'Logout',
                           N'Export', N'Override', N'Escalate')
        SET @ActionCode = N'Update';

    INSERT INTO dbo.AuditLog
        (CorrelationId, UserId, UserType, EntityType, EntityId,
         Action, BeforeJson, AfterJson, MetadataJson, ClientIp, EventDate)
    VALUES
        (@CorrelationId, @ActorId, @ActorType, @EntityType, @EntityId,
         @ActionCode, @BeforeJson, @AfterJson, @MetadataJson, @ClientIp, GETUTCDATE());
END
GO

/*------------------------------------------------------------------------------
  IntegrationLog : Message log for every inbound/outbound integration call
                   (payment gateway, SMS, email, ERP, SSO, LMS, HR, Gov).
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.IntegrationLog', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.IntegrationLog
    (
        IntegrationLogId BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_IntegrationLog PRIMARY KEY,
        SystemCode      NVARCHAR(50)     NOT NULL,   -- e.g. PAYMENT_GATEWAY, SMS, EMAIL, ERP
        Direction       NVARCHAR(10)     NOT NULL
                        CONSTRAINT CK_IntegrationLog_Direction CHECK (Direction IN (N'Outbound', N'Inbound')),
        Endpoint        NVARCHAR(500)    NULL,
        ExternalRefNo   NVARCHAR(200)    NULL,   -- idempotency key: gateway txn id, ERP doc no, ...
        PayloadHash     NVARCHAR(128)    NULL,
        Status          NVARCHAR(20)     NOT NULL
                        CONSTRAINT CK_IntegrationLog_Status
                        CHECK (Status IN (N'Pending', N'Success', N'Failed', N'Retried', N'DeadLetter')),
        HttpStatus      INT              NULL,
        ErrorMessage    NVARCHAR(MAX)    NULL,
        RetryCount      INT              NOT NULL CONSTRAINT DF_IntegrationLog_RetryCount DEFAULT 0,
        CorrelationId   NVARCHAR(200)    NULL,
        EventDate       DATETIME2        NOT NULL CONSTRAINT DF_IntegrationLog_EventDate DEFAULT GETUTCDATE(),
        CreatedBy       NVARCHAR(100)    NOT NULL CONSTRAINT DF_IntegrationLog_CreatedBy DEFAULT (SUSER_SNAME()),
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_IntegrationLog_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_IntegrationLog_IsActive DEFAULT 1
    );

    CREATE NONCLUSTERED INDEX IX_IntegrationLog_System_Status
        ON dbo.IntegrationLog (SystemCode, Status, EventDate DESC);
    CREATE NONCLUSTERED INDEX IX_IntegrationLog_ExternalRef
        ON dbo.IntegrationLog (SystemCode, ExternalRefNo);
END
GO

/*==============================================================================
  VERSION STAMP
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM dbo.SchemaVersion WHERE ScriptNumber = 21)
    INSERT INTO dbo.SchemaVersion (ScriptNumber, ScriptName, AppliedDate, AppliedBy, CreatedBy)
    VALUES (21, N'21_Audit', GETUTCDATE(), N'orchestrator', N'orchestrator');
GO

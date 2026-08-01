/*==============================================================================
  File      : 01_Security.sql
  Module    : Security, Identity, RBAC, Menu & Notification Preferences
  Database  : SIS_V1  (Microsoft SQL Server)
  Purpose   : Application users, password/security policy, refresh tokens,
              login auditing, roles, permissions, role/user mapping, menu
              security and per-user notification preferences.
  Notes     : Idempotent. AppUser is decoupled from Student/StaffMember and
              linked via LinkedEntityId + LinkedEntityType + UserType.
==============================================================================*/
USE SIS_V1;
GO

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

/*------------------------------------------------------------------------------
  AppUser : Authenticatable identity for any user type.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.AppUser', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.AppUser
    (
        UserId              INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_AppUser PRIMARY KEY,
        Username            NVARCHAR(100)    NOT NULL CONSTRAINT UQ_AppUser_Username UNIQUE,
        Email               NVARCHAR(200)    NOT NULL CONSTRAINT UQ_AppUser_Email UNIQUE,
        PasswordHash        NVARCHAR(500)    NULL,
        UserType            NVARCHAR(50)     NOT NULL
                            CONSTRAINT CK_AppUser_UserType CHECK (UserType IN (N'Student',N'Staff',N'Admin',N'System')),
        LinkedEntityId      INT              NULL,
        LinkedEntityType    NVARCHAR(50)     NULL,
        IsLocked            BIT              NOT NULL CONSTRAINT DF_AppUser_IsLocked DEFAULT 0,
        LockoutUntil        DATETIME2        NULL,
        FailedLoginCount    INT              NOT NULL CONSTRAINT DF_AppUser_FailedLoginCount DEFAULT 0,
        LastLoginDate       DATETIME2        NULL,
        ForcePasswordChange BIT              NOT NULL CONSTRAINT DF_AppUser_ForcePasswordChange DEFAULT 1,
        MFAEnabled          BIT              NOT NULL CONSTRAINT DF_AppUser_MFAEnabled DEFAULT 0,
        MFASecret           NVARCHAR(200)    NULL,
        SSOProvider         NVARCHAR(50)     NULL,
        SSOSubjectId        NVARCHAR(200)    NULL,
        CreatedBy           NVARCHAR(100)    NOT NULL,
        CreatedDate         DATETIME2        NOT NULL CONSTRAINT DF_AppUser_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy          NVARCHAR(100)    NULL,
        ModifiedDate        DATETIME2        NULL,
        IsActive            BIT              NOT NULL CONSTRAINT DF_AppUser_IsActive DEFAULT 1
    );
END
GO

/*------------------------------------------------------------------------------
  SecurityPolicy : Password / lockout / session policy set.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.SecurityPolicy', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.SecurityPolicy
    (
        PolicyId                INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_SecurityPolicy PRIMARY KEY,
        PolicyName              NVARCHAR(100)   NOT NULL,
        MinPasswordLength       INT             NOT NULL CONSTRAINT DF_SecurityPolicy_MinLen DEFAULT 8,
        MaxPasswordLength       INT             NOT NULL CONSTRAINT DF_SecurityPolicy_MaxLen DEFAULT 128,
        RequireUppercase        BIT             NOT NULL CONSTRAINT DF_SecurityPolicy_ReqUpper DEFAULT 1,
        RequireLowercase        BIT             NOT NULL CONSTRAINT DF_SecurityPolicy_ReqLower DEFAULT 1,
        RequireDigit            BIT             NOT NULL CONSTRAINT DF_SecurityPolicy_ReqDigit DEFAULT 1,
        RequireSpecialChar      BIT             NOT NULL CONSTRAINT DF_SecurityPolicy_ReqSpecial DEFAULT 1,
        PasswordHistoryCount    INT             NOT NULL CONSTRAINT DF_SecurityPolicy_History DEFAULT 5,
        PasswordExpiryDays      INT             NOT NULL CONSTRAINT DF_SecurityPolicy_Expiry DEFAULT 90,
        MaxFailedAttempts       INT             NOT NULL CONSTRAINT DF_SecurityPolicy_MaxFailed DEFAULT 5,
        LockoutDurationMinutes  INT             NOT NULL CONSTRAINT DF_SecurityPolicy_Lockout DEFAULT 30,
        SessionTimeoutMinutes   INT             NOT NULL CONSTRAINT DF_SecurityPolicy_SessTimeout DEFAULT 20,
        AbsoluteTimeoutHours    INT             NOT NULL CONSTRAINT DF_SecurityPolicy_AbsTimeout DEFAULT 8,
        MFARequired             BIT             NOT NULL CONSTRAINT DF_SecurityPolicy_MFAReq DEFAULT 0,
        CreatedBy               NVARCHAR(100)   NOT NULL,
        CreatedDate             DATETIME2       NOT NULL CONSTRAINT DF_SecurityPolicy_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy              NVARCHAR(100)   NULL,
        ModifiedDate            DATETIME2       NULL,
        IsActive                BIT             NOT NULL CONSTRAINT DF_SecurityPolicy_IsActive DEFAULT 1
    );
END
GO

/*------------------------------------------------------------------------------
  RefreshToken : Issued JWT refresh tokens (hashed) for a user session.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.RefreshToken', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.RefreshToken
    (
        TokenId         INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_RefreshToken PRIMARY KEY,
        UserId          INT              NOT NULL,
        TokenHash       NVARCHAR(500)    NOT NULL,
        ExpiryDate      DATETIME2        NOT NULL,
        IsRevoked       BIT              NOT NULL CONSTRAINT DF_RefreshToken_IsRevoked DEFAULT 0,
        RevokedDate     DATETIME2        NULL,
        ClientIp        NVARCHAR(50)     NULL,
        UserAgent       NVARCHAR(500)    NULL,
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_RefreshToken_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_RefreshToken_IsActive DEFAULT 1
    );
END
GO

/*------------------------------------------------------------------------------
  LoginAudit : Security event trail for authentication activity.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.LoginAudit', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.LoginAudit
    (
        AuditId         BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_LoginAudit PRIMARY KEY,
        UserId          INT              NULL,
        Username        NVARCHAR(100)    NULL,
        EventType       NVARCHAR(50)     NOT NULL
                        CONSTRAINT CK_LoginAudit_EventType CHECK (EventType IN (N'Login',N'Logout',N'FailedLogin',N'PasswordChange',N'LockoutTriggered')),
        ClientIp        NVARCHAR(50)     NULL,
        UserAgent       NVARCHAR(500)    NULL,
        SessionId       NVARCHAR(200)    NULL,
        Details         NVARCHAR(MAX)    NULL,
        EventDate       DATETIME2        NOT NULL CONSTRAINT DF_LoginAudit_EventDate DEFAULT GETUTCDATE(),
        CreatedBy       NVARCHAR(100)    NOT NULL CONSTRAINT DF_LoginAudit_CreatedBy DEFAULT (SUSER_SNAME()),
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_LoginAudit_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_LoginAudit_IsActive DEFAULT 1
    );
END
GO

/*------------------------------------------------------------------------------
  Role : Named collection of permissions.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.Role', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.Role
    (
        RoleId          INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_Role PRIMARY KEY,
        RoleCode        NVARCHAR(50)     NOT NULL CONSTRAINT UQ_Role_RoleCode UNIQUE,
        RoleName        NVARCHAR(150)    NOT NULL,
        Description     NVARCHAR(500)    NULL,
        IsSystem        BIT              NOT NULL CONSTRAINT DF_Role_IsSystem DEFAULT 0,
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_Role_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_Role_IsActive DEFAULT 1
    );
END
GO

/*------------------------------------------------------------------------------
  Permission : Atomic resource.action permission; PermissionCode is computed.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.Permission', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.Permission
    (
        PermissionId    INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_Permission PRIMARY KEY,
        Resource        NVARCHAR(100)    NOT NULL,
        Action          NVARCHAR(50)     NOT NULL,
        Description     NVARCHAR(500)    NULL,
        PermissionCode  AS (Resource + N'.' + Action) PERSISTED
                        CONSTRAINT UQ_Permission_Code UNIQUE,
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_Permission_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_Permission_IsActive DEFAULT 1
    );
END
GO

/*------------------------------------------------------------------------------
  RolePermission : Role-to-Permission mapping.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.RolePermission', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.RolePermission
    (
        RolePermissionId INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_RolePermission PRIMARY KEY,
        RoleId          INT              NOT NULL,
        PermissionId    INT              NOT NULL,
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_RolePermission_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_RolePermission_IsActive DEFAULT 1,
        CONSTRAINT UQ_RolePermission UNIQUE (RoleId, PermissionId)
    );
END
GO

/*------------------------------------------------------------------------------
  UserRole : User-to-Role assignment with effective dating.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.UserRole', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.UserRole
    (
        UserRoleId      INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_UserRole PRIMARY KEY,
        UserId          INT              NOT NULL,
        RoleId          INT              NOT NULL,
        EffectiveFrom   DATETIME2        NOT NULL CONSTRAINT DF_UserRole_EffectiveFrom DEFAULT GETUTCDATE(),
        EffectiveTo     DATETIME2        NULL,
        GrantedBy       NVARCHAR(100)    NOT NULL,
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_UserRole_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_UserRole_IsActive DEFAULT 1,
        CONSTRAINT UQ_UserRole UNIQUE (UserId, RoleId)
    );
END
GO

/*------------------------------------------------------------------------------
  MenuItem : Hierarchical navigation with permission-gated visibility.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.MenuItem', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.MenuItem
    (
        MenuItemId          INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_MenuItem PRIMARY KEY,
        MenuCode            NVARCHAR(100)   NOT NULL CONSTRAINT UQ_MenuItem_Code UNIQUE,
        MenuName            NVARCHAR(150)   NOT NULL,
        ParentMenuId        INT             NULL,
        Url                 NVARCHAR(500)   NULL,
        Icon                NVARCHAR(100)   NULL,
        DisplayOrder        INT             NOT NULL CONSTRAINT DF_MenuItem_DisplayOrder DEFAULT 0,
        Module              NVARCHAR(50)    NULL,
        -- NVARCHAR(151) = exact type of Permission.PermissionCode (Resource 100 + '.' + Action 50);
        -- FK columns must match the referenced computed column's length exactly (Msg 1753).
        RequiredPermission  NVARCHAR(151)   NULL,
        IsVisible           BIT             NOT NULL CONSTRAINT DF_MenuItem_IsVisible DEFAULT 1,
        CreatedBy           NVARCHAR(100)   NOT NULL,
        CreatedDate         DATETIME2       NOT NULL CONSTRAINT DF_MenuItem_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy          NVARCHAR(100)   NULL,
        ModifiedDate        DATETIME2       NULL,
        IsActive            BIT             NOT NULL CONSTRAINT DF_MenuItem_IsActive DEFAULT 1
    );
END
GO

/*------------------------------------------------------------------------------
  UserNotificationPreference : Per-user channel opt-in per notification category.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.UserNotificationPreference', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.UserNotificationPreference
    (
        PreferenceId        INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_UserNotificationPreference PRIMARY KEY,
        UserId              INT             NOT NULL,
        NotificationCategory NVARCHAR(100)  NOT NULL,
        EmailEnabled        BIT             NOT NULL CONSTRAINT DF_UNP_Email DEFAULT 1,
        SMSEnabled          BIT             NOT NULL CONSTRAINT DF_UNP_SMS DEFAULT 1,
        InSystemEnabled     BIT             NOT NULL CONSTRAINT DF_UNP_InSystem DEFAULT 1,
        IsMandatory         BIT             NOT NULL CONSTRAINT DF_UNP_Mandatory DEFAULT 0,
        CreatedBy           NVARCHAR(100)   NOT NULL,
        CreatedDate         DATETIME2       NOT NULL CONSTRAINT DF_UNP_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy          NVARCHAR(100)   NULL,
        ModifiedDate        DATETIME2       NULL,
        IsActive            BIT             NOT NULL CONSTRAINT DF_UNP_IsActive DEFAULT 1,
        CONSTRAINT UQ_UserNotificationPreference UNIQUE (UserId, NotificationCategory)
    );
END
GO

/*------------------------------------------------------------------------------
  PasswordHistory : Prior password hashes for reuse prevention
  (SecurityPolicy.PasswordHistoryCount). Read by shared/auth/password.service.js.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.PasswordHistory', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.PasswordHistory
    (
        PasswordHistoryId INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_PasswordHistory PRIMARY KEY,
        UserId          INT              NOT NULL,
        PasswordHash    NVARCHAR(500)    NOT NULL,
        CreatedBy       NVARCHAR(100)    NOT NULL CONSTRAINT DF_PasswordHistory_CreatedBy DEFAULT (SUSER_SNAME()),
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_PasswordHistory_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_PasswordHistory_IsActive DEFAULT 1
    );
END
GO

/*==============================================================================
  FOREIGN KEYS
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_RefreshToken_AppUser')
    ALTER TABLE dbo.RefreshToken ADD CONSTRAINT FK_RefreshToken_AppUser
        FOREIGN KEY (UserId) REFERENCES dbo.AppUser (UserId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_LoginAudit_AppUser')
    ALTER TABLE dbo.LoginAudit ADD CONSTRAINT FK_LoginAudit_AppUser
        FOREIGN KEY (UserId) REFERENCES dbo.AppUser (UserId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_RolePermission_Role')
    ALTER TABLE dbo.RolePermission ADD CONSTRAINT FK_RolePermission_Role
        FOREIGN KEY (RoleId) REFERENCES dbo.Role (RoleId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_RolePermission_Permission')
    ALTER TABLE dbo.RolePermission ADD CONSTRAINT FK_RolePermission_Permission
        FOREIGN KEY (PermissionId) REFERENCES dbo.Permission (PermissionId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_UserRole_AppUser')
    ALTER TABLE dbo.UserRole ADD CONSTRAINT FK_UserRole_AppUser
        FOREIGN KEY (UserId) REFERENCES dbo.AppUser (UserId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_UserRole_Role')
    ALTER TABLE dbo.UserRole ADD CONSTRAINT FK_UserRole_Role
        FOREIGN KEY (RoleId) REFERENCES dbo.Role (RoleId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_MenuItem_ParentMenu')
    ALTER TABLE dbo.MenuItem ADD CONSTRAINT FK_MenuItem_ParentMenu
        FOREIGN KEY (ParentMenuId) REFERENCES dbo.MenuItem (MenuItemId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_MenuItem_Permission')
    ALTER TABLE dbo.MenuItem ADD CONSTRAINT FK_MenuItem_Permission
        FOREIGN KEY (RequiredPermission) REFERENCES dbo.Permission (PermissionCode);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_UserNotificationPreference_AppUser')
    ALTER TABLE dbo.UserNotificationPreference ADD CONSTRAINT FK_UserNotificationPreference_AppUser
        FOREIGN KEY (UserId) REFERENCES dbo.AppUser (UserId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_PasswordHistory_AppUser')
    ALTER TABLE dbo.PasswordHistory ADD CONSTRAINT FK_PasswordHistory_AppUser
        FOREIGN KEY (UserId) REFERENCES dbo.AppUser (UserId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_PasswordHistory_User_Date' AND object_id = OBJECT_ID(N'dbo.PasswordHistory'))
    CREATE NONCLUSTERED INDEX IX_PasswordHistory_User_Date ON dbo.PasswordHistory (UserId, CreatedDate DESC);
GO

/*==============================================================================
  INDEXES
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_AppUser_UserType' AND object_id = OBJECT_ID(N'dbo.AppUser'))
    CREATE NONCLUSTERED INDEX IX_AppUser_UserType ON dbo.AppUser (UserType) INCLUDE (Username, Email) WHERE IsActive = 1;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_AppUser_LinkedEntity' AND object_id = OBJECT_ID(N'dbo.AppUser'))
    CREATE NONCLUSTERED INDEX IX_AppUser_LinkedEntity ON dbo.AppUser (LinkedEntityType, LinkedEntityId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_RefreshToken_UserId' AND object_id = OBJECT_ID(N'dbo.RefreshToken'))
    CREATE NONCLUSTERED INDEX IX_RefreshToken_UserId ON dbo.RefreshToken (UserId, ExpiryDate) WHERE IsRevoked = 0;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_LoginAudit_User_Date' AND object_id = OBJECT_ID(N'dbo.LoginAudit'))
    CREATE NONCLUSTERED INDEX IX_LoginAudit_User_Date ON dbo.LoginAudit (UserId, EventDate DESC);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_UserRole_UserId' AND object_id = OBJECT_ID(N'dbo.UserRole'))
    CREATE NONCLUSTERED INDEX IX_UserRole_UserId ON dbo.UserRole (UserId) WHERE IsActive = 1;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_MenuItem_ParentMenuId' AND object_id = OBJECT_ID(N'dbo.MenuItem'))
    CREATE NONCLUSTERED INDEX IX_MenuItem_ParentMenuId ON dbo.MenuItem (ParentMenuId, DisplayOrder);
GO

/*==============================================================================
  VERSION STAMP
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM dbo.SchemaVersion WHERE ScriptNumber = 1)
    INSERT INTO dbo.SchemaVersion (ScriptNumber, ScriptName, AppliedDate, AppliedBy, CreatedBy)
    VALUES (1, N'01_Security', GETUTCDATE(), N'db-designer', N'db-designer');
GO

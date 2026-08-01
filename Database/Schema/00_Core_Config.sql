/*==============================================================================
  File      : 00_Core_Config.sql
  Module    : Core Configuration & Reference Data
  Database  : SIS_V1  (Microsoft SQL Server)
  Purpose   : Foundational configuration, numbering schemes, system policies,
              geographic reference data, generic lookups and languages.
  Notes     : Idempotent. Run as part of ordered build (00 -> 22).
              PascalCase singular table names. Soft delete via IsActive.
==============================================================================*/
USE SIS_V1;
GO

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

/*------------------------------------------------------------------------------
  SchemaVersion : Migration tracking for applied schema scripts.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.SchemaVersion', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.SchemaVersion
    (
        VersionId       INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_SchemaVersion PRIMARY KEY,
        ScriptNumber    INT              NOT NULL,
        ScriptName      NVARCHAR(200)    NOT NULL,
        AppliedDate     DATETIME2        NOT NULL CONSTRAINT DF_SchemaVersion_AppliedDate DEFAULT GETUTCDATE(),
        AppliedBy       NVARCHAR(100)    NOT NULL,
        CreatedBy       NVARCHAR(100)    NOT NULL CONSTRAINT DF_SchemaVersion_CreatedBy DEFAULT (SUSER_SNAME()),
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_SchemaVersion_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_SchemaVersion_IsActive DEFAULT 1
    );
END
GO

/*------------------------------------------------------------------------------
  NumberingScheme : Data-driven auto-numbering (StudentNumber, InvoiceNumber...).
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.NumberingScheme', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.NumberingScheme
    (
        SchemeCode      NVARCHAR(50)     NOT NULL CONSTRAINT PK_NumberingScheme PRIMARY KEY,
        SchemeName      NVARCHAR(200)    NOT NULL,
        Prefix          NVARCHAR(20)     NULL,
        Root            NVARCHAR(20)     NULL,
        CurrentSerial   INT              NOT NULL CONSTRAINT DF_NumberingScheme_CurrentSerial DEFAULT 0,
        Padding         INT              NOT NULL CONSTRAINT DF_NumberingScheme_Padding DEFAULT 6,
        Separator       NVARCHAR(5)      NULL CONSTRAINT DF_NumberingScheme_Separator DEFAULT N'-',
        Format          NVARCHAR(200)    NULL,
        Module          NVARCHAR(50)     NULL,
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_NumberingScheme_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_NumberingScheme_IsActive DEFAULT 1
    );
END
GO

/*------------------------------------------------------------------------------
  SystemPolicy : Key/value system configuration (typed, optionally encrypted).
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.SystemPolicy', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.SystemPolicy
    (
        PolicyKey       NVARCHAR(100)    NOT NULL CONSTRAINT PK_SystemPolicy PRIMARY KEY,
        PolicyValue     NVARCHAR(MAX)    NULL,
        DataType        NVARCHAR(30)     NOT NULL CONSTRAINT DF_SystemPolicy_DataType DEFAULT N'String'
                        CONSTRAINT CK_SystemPolicy_DataType CHECK (DataType IN (N'String',N'Int',N'Decimal',N'Bool',N'Date',N'Json')),
        Description     NVARCHAR(500)    NULL,
        Module          NVARCHAR(50)     NULL,
        IsEncrypted     BIT              NOT NULL CONSTRAINT DF_SystemPolicy_IsEncrypted DEFAULT 0,
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_SystemPolicy_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_SystemPolicy_IsActive DEFAULT 1
    );
END
GO

/*------------------------------------------------------------------------------
  Country : ISO country reference.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.Country', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.Country
    (
        CountryId       INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_Country PRIMARY KEY,
        CountryCode     CHAR(3)          NOT NULL CONSTRAINT UQ_Country_CountryCode UNIQUE,
        CountryName     NVARCHAR(150)    NOT NULL,
        IsDefault       BIT              NOT NULL CONSTRAINT DF_Country_IsDefault DEFAULT 0,
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_Country_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_Country_IsActive DEFAULT 1
    );
END
GO

/*------------------------------------------------------------------------------
  City : City reference, child of Country.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.City', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.City
    (
        CityId          INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_City PRIMARY KEY,
        CountryId       INT              NOT NULL,
        CityName        NVARCHAR(150)    NOT NULL,
        IsDefault       BIT              NOT NULL CONSTRAINT DF_City_IsDefault DEFAULT 0,
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_City_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_City_IsActive DEFAULT 1
    );
END
GO

/*------------------------------------------------------------------------------
  Nationality : Nationality reference.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.Nationality', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.Nationality
    (
        NationalityId   INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_Nationality PRIMARY KEY,
        NationalityCode CHAR(3)          NOT NULL CONSTRAINT UQ_Nationality_Code UNIQUE,
        NationalityName NVARCHAR(150)    NOT NULL,
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_Nationality_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_Nationality_IsActive DEFAULT 1
    );
END
GO

/*------------------------------------------------------------------------------
  LookupCategory : Grouping for generic lookup values.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.LookupCategory', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.LookupCategory
    (
        CategoryId      INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_LookupCategory PRIMARY KEY,
        CategoryCode    NVARCHAR(50)     NOT NULL CONSTRAINT UQ_LookupCategory_Code UNIQUE,
        CategoryName    NVARCHAR(200)    NOT NULL,
        IsSystem        BIT              NOT NULL CONSTRAINT DF_LookupCategory_IsSystem DEFAULT 0,
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_LookupCategory_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_LookupCategory_IsActive DEFAULT 1
    );
END
GO

/*------------------------------------------------------------------------------
  LookupValue : Generic, hierarchical lookup values within a category.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.LookupValue', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.LookupValue
    (
        LookupId        INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_LookupValue PRIMARY KEY,
        CategoryId      INT              NOT NULL,
        LookupCode      NVARCHAR(50)     NOT NULL,
        LookupValue     NVARCHAR(200)    NOT NULL,
        DisplayOrder    INT              NOT NULL CONSTRAINT DF_LookupValue_DisplayOrder DEFAULT 0,
        ParentLookupId  INT              NULL,
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_LookupValue_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_LookupValue_IsActive DEFAULT 1,
        CONSTRAINT UQ_LookupValue_Category_Code UNIQUE (CategoryId, LookupCode)
    );
END
GO

/*------------------------------------------------------------------------------
  Language : Supported UI/content languages.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.Language', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.Language
    (
        LanguageId      INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_Language PRIMARY KEY,
        LanguageCode    CHAR(5)          NOT NULL CONSTRAINT UQ_Language_Code UNIQUE,
        LanguageName    NVARCHAR(100)    NOT NULL,
        IsDefault       BIT              NOT NULL CONSTRAINT DF_Language_IsDefault DEFAULT 0,
        IsRTL           BIT              NOT NULL CONSTRAINT DF_Language_IsRTL DEFAULT 0,
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_Language_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_Language_IsActive DEFAULT 1
    );
END
GO

/*==============================================================================
  FOREIGN KEYS
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_City_Country')
    ALTER TABLE dbo.City ADD CONSTRAINT FK_City_Country
        FOREIGN KEY (CountryId) REFERENCES dbo.Country (CountryId);
GO

IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_LookupValue_LookupCategory')
    ALTER TABLE dbo.LookupValue ADD CONSTRAINT FK_LookupValue_LookupCategory
        FOREIGN KEY (CategoryId) REFERENCES dbo.LookupCategory (CategoryId);
GO

IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_LookupValue_ParentLookup')
    ALTER TABLE dbo.LookupValue ADD CONSTRAINT FK_LookupValue_ParentLookup
        FOREIGN KEY (ParentLookupId) REFERENCES dbo.LookupValue (LookupId);
GO

/*==============================================================================
  INDEXES
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_City_CountryId' AND object_id = OBJECT_ID(N'dbo.City'))
    CREATE NONCLUSTERED INDEX IX_City_CountryId ON dbo.City (CountryId) WHERE IsActive = 1;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_LookupValue_CategoryId' AND object_id = OBJECT_ID(N'dbo.LookupValue'))
    CREATE NONCLUSTERED INDEX IX_LookupValue_CategoryId ON dbo.LookupValue (CategoryId, DisplayOrder) WHERE IsActive = 1;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_NumberingScheme_Module' AND object_id = OBJECT_ID(N'dbo.NumberingScheme'))
    CREATE NONCLUSTERED INDEX IX_NumberingScheme_Module ON dbo.NumberingScheme (Module) WHERE IsActive = 1;
GO

/*==============================================================================
  VERSION STAMP
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM dbo.SchemaVersion WHERE ScriptNumber = 0)
    INSERT INTO dbo.SchemaVersion (ScriptNumber, ScriptName, AppliedDate, AppliedBy, CreatedBy)
    VALUES (0, N'00_Core_Config', GETUTCDATE(), N'db-designer', N'db-designer');
GO

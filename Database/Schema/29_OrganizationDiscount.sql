/*==============================================================================
  File      : 29_OrganizationDiscount.sql
  Module    : Organization + Discounts (WP-2.1, Finance & Billing extension)
  Database  : SIS_V1  (Microsoft SQL Server)
  Purpose   : Corporate/agency Organizations that sponsor discount agreements
              (distinct from Sponsor/SponsorContract in 14_Sponsorship.sql,
              which funds a direct coverage split) + a generic Discount
              catalogue + per-student discount grants (StudentDiscount).
              Wires into finance.service.js's billForEnrollment() via the
              financeHooks.discountResolver extension point (finance.hooks.js,
              WP-2.0) — no edits to finance.service.js/.repository.js needed.
  Notes     : Idempotent. Depends on 00 (LookupCategory/LookupValue), 05
              (Student), 03 (Semester), 11 (FeeCategory). OrganizationType and
              DiscountType are modeled as generic Lookup categories (matching
              the existing CURRENCY convention in Seeds/11_LookupCategories.sql)
              rather than bespoke tables, so they're editable via the existing
              /masters/lookups/:categoryCode/values admin screen with zero
              extra API surface.
==============================================================================*/
USE SIS_V1;
GO

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

/*------------------------------------------------------------------------------
  Organization : External corporate/agency body an institution has a discount
  agreement with (e.g. a partner employer or embassy) — separate from
  dbo.Sponsor, which represents direct-payer sponsorship funding.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.Organization', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.Organization
    (
        OrganizationId      INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_Organization PRIMARY KEY,
        Code                NVARCHAR(30)     NOT NULL CONSTRAINT UQ_Organization_Code UNIQUE,
        NameEn              NVARCHAR(200)    NOT NULL,
        NameLocal           NVARCHAR(200)    NULL,
        OrganizationTypeId  INT              NULL,
        ContactPerson       NVARCHAR(150)    NULL,
        Email               NVARCHAR(150)    NULL,
        Phone               NVARCHAR(30)     NULL,
        AgreementRefNo      NVARCHAR(50)     NULL,
        AgreementStart      DATE             NULL,
        AgreementEnd        DATE             NULL,
        Status              NVARCHAR(20)     NOT NULL
                            CONSTRAINT DF_Organization_Status DEFAULT N'Active'
                            CONSTRAINT CK_Organization_Status CHECK (Status IN (N'Active',N'Inactive',N'Suspended')),
        CreatedBy           NVARCHAR(100)    NOT NULL,
        CreatedDate         DATETIME2        NOT NULL CONSTRAINT DF_Organization_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy          NVARCHAR(100)    NULL,
        ModifiedDate        DATETIME2        NULL,
        IsActive            BIT              NOT NULL CONSTRAINT DF_Organization_IsActive DEFAULT 1
    );
END
GO

/*------------------------------------------------------------------------------
  Discount : Catalogue of discount definitions (percentage or fixed amount),
  optionally scoped to a single FeeCategory.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.Discount', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.Discount
    (
        DiscountId              INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_Discount PRIMARY KEY,
        Code                    NVARCHAR(30)     NOT NULL CONSTRAINT UQ_Discount_Code UNIQUE,
        NameEn                  NVARCHAR(200)    NOT NULL,
        NameLocal                NVARCHAR(200)   NULL,
        DiscountTypeId          INT              NULL,
        Value                   DECIMAL(18,2)    NOT NULL,
        AppliesToFeeCategoryId  INT              NULL,
        MaxAmountPerTerm        DECIMAL(18,2)    NULL,
        RequiresProofDocument   BIT              NOT NULL CONSTRAINT DF_Discount_RequiresProof DEFAULT 0,
        RequiresApproval        BIT              NOT NULL CONSTRAINT DF_Discount_RequiresApproval DEFAULT 1,
        ValidFrom               DATE             NULL,
        ValidTo                 DATE             NULL,
        IsStackable             BIT              NOT NULL CONSTRAINT DF_Discount_IsStackable DEFAULT 0,
        CreatedBy               NVARCHAR(100)    NOT NULL,
        CreatedDate             DATETIME2        NOT NULL CONSTRAINT DF_Discount_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy              NVARCHAR(100)    NULL,
        ModifiedDate            DATETIME2        NULL,
        IsActive                BIT              NOT NULL CONSTRAINT DF_Discount_IsActive DEFAULT 1,
        CONSTRAINT CK_Discount_Value CHECK (Value >= 0)
    );
END
GO

/*------------------------------------------------------------------------------
  OrganizationDiscountAgreement : Which discounts an Organization's agreement
  makes available (e.g. a partner-employer tuition discount), with its own
  validity window and beneficiary cap independent of the Discount's own
  ValidFrom/ValidTo (an agreement can lapse before the discount definition
  itself is retired, and vice versa).
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.OrganizationDiscountAgreement', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.OrganizationDiscountAgreement
    (
        OrganizationDiscountAgreementId INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_OrganizationDiscountAgreement PRIMARY KEY,
        OrganizationId       INT             NOT NULL,
        DiscountId           INT             NOT NULL,
        StartDate            DATE            NOT NULL,
        EndDate              DATE            NULL,
        MaxBeneficiaries     INT             NULL,
        CreatedBy            NVARCHAR(100)   NOT NULL,
        CreatedDate          DATETIME2       NOT NULL CONSTRAINT DF_OrgDiscAgr_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy           NVARCHAR(100)   NULL,
        ModifiedDate         DATETIME2       NULL,
        IsActive             BIT             NOT NULL CONSTRAINT DF_OrgDiscAgr_IsActive DEFAULT 1,
        CONSTRAINT UQ_OrganizationDiscountAgreement UNIQUE (OrganizationId, DiscountId)
    );
END
GO

/*------------------------------------------------------------------------------
  StudentDiscount : A discount granted to a specific student for a specific
  term. SnapshotValue freezes the Discount's Value at grant time so a later
  edit to the Discount catalogue never silently changes an already-granted
  award (mirrors Scholarship's AwardedAmount snapshot pattern). Revocation is
  forward-only — it never rewrites invoice lines already issued.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.StudentDiscount', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.StudentDiscount
    (
        StudentDiscountId    INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_StudentDiscount PRIMARY KEY,
        StudentId            INT             NOT NULL,
        DiscountId           INT             NOT NULL,
        SemesterId           INT             NOT NULL,
        SnapshotValue        DECIMAL(18,2)   NOT NULL,
        ProofDocumentId      INT             NULL,
        Status               NVARCHAR(20)    NOT NULL
                            CONSTRAINT DF_StudentDiscount_Status DEFAULT N'Requested'
                            CONSTRAINT CK_StudentDiscount_Status CHECK (Status IN (N'Requested',N'Approved',N'Rejected',N'Revoked')),
        CreatedBy            NVARCHAR(100)   NOT NULL,
        CreatedDate          DATETIME2       NOT NULL CONSTRAINT DF_StudentDiscount_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy           NVARCHAR(100)   NULL,
        ModifiedDate         DATETIME2       NULL,
        IsActive             BIT             NOT NULL CONSTRAINT DF_StudentDiscount_IsActive DEFAULT 1,
        CONSTRAINT UQ_StudentDiscount UNIQUE (StudentId, DiscountId, SemesterId)
    );
END
GO

/*==============================================================================
  FOREIGN KEYS
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_Organization_OrganizationType')
    ALTER TABLE dbo.Organization ADD CONSTRAINT FK_Organization_OrganizationType FOREIGN KEY (OrganizationTypeId) REFERENCES dbo.LookupValue (LookupId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_Discount_DiscountType')
    ALTER TABLE dbo.Discount ADD CONSTRAINT FK_Discount_DiscountType FOREIGN KEY (DiscountTypeId) REFERENCES dbo.LookupValue (LookupId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_Discount_FeeCategory')
    ALTER TABLE dbo.Discount ADD CONSTRAINT FK_Discount_FeeCategory FOREIGN KEY (AppliesToFeeCategoryId) REFERENCES dbo.FeeCategory (FeeCategoryId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_OrgDiscAgr_Organization')
    ALTER TABLE dbo.OrganizationDiscountAgreement ADD CONSTRAINT FK_OrgDiscAgr_Organization FOREIGN KEY (OrganizationId) REFERENCES dbo.Organization (OrganizationId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_OrgDiscAgr_Discount')
    ALTER TABLE dbo.OrganizationDiscountAgreement ADD CONSTRAINT FK_OrgDiscAgr_Discount FOREIGN KEY (DiscountId) REFERENCES dbo.Discount (DiscountId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_StudentDiscount_Student')
    ALTER TABLE dbo.StudentDiscount ADD CONSTRAINT FK_StudentDiscount_Student FOREIGN KEY (StudentId) REFERENCES dbo.Student (StudentId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_StudentDiscount_Discount')
    ALTER TABLE dbo.StudentDiscount ADD CONSTRAINT FK_StudentDiscount_Discount FOREIGN KEY (DiscountId) REFERENCES dbo.Discount (DiscountId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_StudentDiscount_Semester')
    ALTER TABLE dbo.StudentDiscount ADD CONSTRAINT FK_StudentDiscount_Semester FOREIGN KEY (SemesterId) REFERENCES dbo.Semester (SemesterId);
GO

/*==============================================================================
  INDEXES
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Organization_Status' AND object_id = OBJECT_ID(N'dbo.Organization'))
    CREATE NONCLUSTERED INDEX IX_Organization_Status ON dbo.Organization (Status) WHERE IsActive = 1;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Discount_FeeCategory' AND object_id = OBJECT_ID(N'dbo.Discount'))
    CREATE NONCLUSTERED INDEX IX_Discount_FeeCategory ON dbo.Discount (AppliesToFeeCategoryId) WHERE IsActive = 1;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_OrgDiscAgr_Organization' AND object_id = OBJECT_ID(N'dbo.OrganizationDiscountAgreement'))
    CREATE NONCLUSTERED INDEX IX_OrgDiscAgr_Organization ON dbo.OrganizationDiscountAgreement (OrganizationId) WHERE IsActive = 1;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_StudentDiscount_Student_Semester' AND object_id = OBJECT_ID(N'dbo.StudentDiscount'))
    CREATE NONCLUSTERED INDEX IX_StudentDiscount_Student_Semester ON dbo.StudentDiscount (StudentId, SemesterId) INCLUDE (Status, DiscountId, SnapshotValue) WHERE IsActive = 1;
GO

/*==============================================================================
  LOOKUP CATEGORIES : OrganizationType / DiscountType (generic Lookup mechanism,
  matching Seeds/11_LookupCategories.sql's CURRENCY pattern). Managed thereafter
  via GET/POST/PUT/DELETE /masters/lookups/:categoryCode/values.
==============================================================================*/
MERGE dbo.LookupCategory AS tgt
USING (VALUES
    (N'ORGANIZATION_TYPE', N'Organization Type', 1),
    (N'DISCOUNT_TYPE', N'Discount Type', 1)
) AS src (CategoryCode, CategoryName, IsSystem)
ON tgt.CategoryCode = src.CategoryCode
WHEN NOT MATCHED BY TARGET THEN
    INSERT (CategoryCode, CategoryName, IsSystem, CreatedBy)
    VALUES (src.CategoryCode, src.CategoryName, src.IsSystem, N'seed');
GO

MERGE dbo.LookupValue AS tgt
USING (
    SELECT c.CategoryId, v.LookupCode, v.LookupValue, v.DisplayOrder
      FROM dbo.LookupCategory c
      CROSS APPLY (VALUES
        (N'EMPLOYER', N'Employer', 1),
        (N'EMBASSY', N'Embassy / Government', 2),
        (N'NGO', N'NGO / Non-Profit', 3),
        (N'AGENCY', N'Partner Agency', 4),
        (N'OTHER', N'Other', 5)
      ) v (LookupCode, LookupValue, DisplayOrder)
     WHERE c.CategoryCode = N'ORGANIZATION_TYPE'
) AS src (CategoryId, LookupCode, LookupValue, DisplayOrder)
ON tgt.CategoryId = src.CategoryId AND tgt.LookupCode = src.LookupCode
WHEN NOT MATCHED BY TARGET THEN
    INSERT (CategoryId, LookupCode, LookupValue, DisplayOrder, CreatedBy)
    VALUES (src.CategoryId, src.LookupCode, src.LookupValue, src.DisplayOrder, N'seed');
GO

MERGE dbo.LookupValue AS tgt
USING (
    SELECT c.CategoryId, v.LookupCode, v.LookupValue, v.DisplayOrder
      FROM dbo.LookupCategory c
      CROSS APPLY (VALUES
        (N'PERCENTAGE', N'Percentage', 1),
        (N'FIXED_AMOUNT', N'Fixed Amount', 2)
      ) v (LookupCode, LookupValue, DisplayOrder)
     WHERE c.CategoryCode = N'DISCOUNT_TYPE'
) AS src (CategoryId, LookupCode, LookupValue, DisplayOrder)
ON tgt.CategoryId = src.CategoryId AND tgt.LookupCode = src.LookupCode
WHEN NOT MATCHED BY TARGET THEN
    INSERT (CategoryId, LookupCode, LookupValue, DisplayOrder, CreatedBy)
    VALUES (src.CategoryId, src.LookupCode, src.LookupValue, src.DisplayOrder, N'seed');
GO

/*==============================================================================
  VERSION STAMP
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM dbo.SchemaVersion WHERE ScriptNumber = 29)
    INSERT INTO dbo.SchemaVersion (ScriptNumber, ScriptName, AppliedDate, AppliedBy, CreatedBy)
    VALUES (29, N'29_OrganizationDiscount', GETUTCDATE(), N'wp-2.1-agent', N'wp-2.1-agent');
GO

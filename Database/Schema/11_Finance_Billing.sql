/*==============================================================================
  File      : 11_Finance_Billing.sql
  Module    : Finance & Billing (PRD Phase 6 SS4-6)
  Database  : SIS_V1  (Microsoft SQL Server)
  Purpose   : Fee setup (FeeCategory/FeeStructure/FeeStructureItem), invoicing
              (Invoice/InvoiceLine), receipting (Receipt/ReceiptAllocation),
              and corrections (CreditNote). Adds the deferred FK
              StudentCourseEnrollment.InvoiceId -> Invoice (owned by this
              module per SCHEMA_NOTES.md).
  Notes     : Idempotent. Depends on 00 (NumberingScheme), 03 (Program/
              AcademicYear/Semester), 05 (Student/StudentCourseEnrollment),
              06 (CourseSection). Every financial table carries PostingStatus/
              ERPIntegrationStatus/ERPReferenceNumber per project convention.
              Discounts and Scholarships are OUT OF SCOPE for this script —
              tracked as a follow-up (see root memory.md); FeeStructureItem
              already carries the IsDiscountable/IsSponsorCoverable hooks a
              discount engine would need.
==============================================================================*/
USE SIS_V1;
GO

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

/*------------------------------------------------------------------------------
  FeeCategory : Classification of every billable item (chart-of-accounts bridge).
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.FeeCategory', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.FeeCategory
    (
        FeeCategoryId       INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_FeeCategory PRIMARY KEY,
        FeeCategoryCode     NVARCHAR(20)     NOT NULL CONSTRAINT UQ_FeeCategory_Code UNIQUE,
        FeeCategoryName     NVARCHAR(200)    NOT NULL,
        FeeNature           NVARCHAR(20)     NOT NULL
                            CONSTRAINT CK_FeeCategory_Nature CHECK (FeeNature IN (N'Recurring',N'OneTime',N'PerService',N'Penalty')),
        GLAccountCode       NVARCHAR(30)     NOT NULL,
        IsRefundable        BIT              NOT NULL CONSTRAINT DF_FeeCategory_IsRefundable DEFAULT 1,
        IsDiscountable       BIT             NOT NULL CONSTRAINT DF_FeeCategory_IsDiscountable DEFAULT 1,
        IsSponsorCoverable  BIT              NOT NULL CONSTRAINT DF_FeeCategory_IsSponsorCoverable DEFAULT 1,
        CreatedBy           NVARCHAR(100)    NOT NULL,
        CreatedDate         DATETIME2        NOT NULL CONSTRAINT DF_FeeCategory_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy          NVARCHAR(100)    NULL,
        ModifiedDate        DATETIME2        NULL,
        IsActive            BIT              NOT NULL CONSTRAINT DF_FeeCategory_IsActive DEFAULT 1
    );
END
GO

/*------------------------------------------------------------------------------
  FeeStructure : Priced catalogue per Program x AcademicYear x Campus.
  Batches bind to one structure at admission (grandfathering); see Batch.FeeStructureId
  hook added at the bottom of this script.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.FeeStructure', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.FeeStructure
    (
        FeeStructureId      INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_FeeStructure PRIMARY KEY,
        StructureCode       NVARCHAR(30)     NOT NULL CONSTRAINT UQ_FeeStructure_Code UNIQUE,
        ProgramId           INT              NOT NULL,
        AcademicYearId      INT              NOT NULL,
        CampusId            INT              NOT NULL,
        StudentCategory     NVARCHAR(20)     NOT NULL
                            CONSTRAINT DF_FeeStructure_StudentCategory DEFAULT N'Domestic'
                            CONSTRAINT CK_FeeStructure_StudentCategory CHECK (StudentCategory IN (N'Domestic',N'International')),
        CreatedBy           NVARCHAR(100)    NOT NULL,
        CreatedDate         DATETIME2        NOT NULL CONSTRAINT DF_FeeStructure_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy          NVARCHAR(100)    NULL,
        ModifiedDate        DATETIME2        NULL,
        IsActive            BIT              NOT NULL CONSTRAINT DF_FeeStructure_IsActive DEFAULT 1,
        CONSTRAINT UQ_FeeStructure_Scope UNIQUE (ProgramId, AcademicYearId, CampusId, StudentCategory)
    );
END
GO

/*------------------------------------------------------------------------------
  FeeStructureItem : Priced line within a fee structure.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.FeeStructureItem', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.FeeStructureItem
    (
        FeeStructureItemId  INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_FeeStructureItem PRIMARY KEY,
        FeeStructureId      INT              NOT NULL,
        FeeCategoryId       INT              NOT NULL,
        Basis               NVARCHAR(20)     NOT NULL
                            CONSTRAINT CK_FeeStructureItem_Basis CHECK (Basis IN (N'PerTerm',N'PerCreditHour',N'OneTime',N'PerService')),
        Amount              DECIMAL(18,2)    NOT NULL,
        TriggerEvent        NVARCHAR(20)     NOT NULL
                            CONSTRAINT DF_FeeStructureItem_Trigger DEFAULT N'Registration'
                            CONSTRAINT CK_FeeStructureItem_Trigger CHECK (TriggerEvent IN (N'Enrollment',N'Registration',N'ServiceRequest')),
        CreatedBy           NVARCHAR(100)    NOT NULL,
        CreatedDate         DATETIME2        NOT NULL CONSTRAINT DF_FeeStructureItem_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy          NVARCHAR(100)    NULL,
        ModifiedDate        DATETIME2        NULL,
        IsActive            BIT              NOT NULL CONSTRAINT DF_FeeStructureItem_IsActive DEFAULT 1,
        CONSTRAINT UQ_FeeStructureItem UNIQUE (FeeStructureId, FeeCategoryId, Basis)
    );
END
GO

/*------------------------------------------------------------------------------
  Invoice : Immutable billing document (corrections via CreditNote only).
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.Invoice', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.Invoice
    (
        InvoiceId           INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_Invoice PRIMARY KEY,
        InvoiceNumber       NVARCHAR(50)     NOT NULL CONSTRAINT UQ_Invoice_Number UNIQUE,
        StudentId            INT             NOT NULL,
        SemesterId           INT             NOT NULL,
        IssueDate           DATE             NOT NULL CONSTRAINT DF_Invoice_IssueDate DEFAULT (CAST(GETUTCDATE() AS DATE)),
        DueDate              DATE            NOT NULL,
        Status               NVARCHAR(20)    NOT NULL
                            CONSTRAINT DF_Invoice_Status DEFAULT N'Issued'
                            CONSTRAINT CK_Invoice_Status CHECK (Status IN (N'Draft',N'Issued',N'PartiallyPaid',N'Paid',N'Overdue',N'Cancelled')),
        TotalAmount          DECIMAL(18,2)   NOT NULL CONSTRAINT DF_Invoice_TotalAmount DEFAULT 0,
        PaidAmount           DECIMAL(18,2)   NOT NULL CONSTRAINT DF_Invoice_PaidAmount DEFAULT 0,
        PostingStatus        NVARCHAR(20)    NOT NULL CONSTRAINT DF_Invoice_PostingStatus DEFAULT N'Unposted'
                            CONSTRAINT CK_Invoice_PostingStatus CHECK (PostingStatus IN (N'Unposted',N'Posted',N'Failed')),
        ERPIntegrationStatus NVARCHAR(20)    NOT NULL CONSTRAINT DF_Invoice_ERPStatus DEFAULT N'Pending',
        ERPReferenceNumber   NVARCHAR(100)   NULL,
        CreatedBy            NVARCHAR(100)   NOT NULL,
        CreatedDate          DATETIME2       NOT NULL CONSTRAINT DF_Invoice_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy           NVARCHAR(100)   NULL,
        ModifiedDate         DATETIME2       NULL,
        IsActive             BIT             NOT NULL CONSTRAINT DF_Invoice_IsActive DEFAULT 1
    );
END
GO

/*------------------------------------------------------------------------------
  InvoiceLine : One billable charge, with the sponsor split already applied.
  NetAmount = Quantity*UnitAmount - DiscountAmount - SponsorCoveredAmount
  (computed in the service layer at insert time, not a computed column, so a
  later credit note can co-exist without a recompute contradiction).
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.InvoiceLine', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.InvoiceLine
    (
        InvoiceLineId        INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_InvoiceLine PRIMARY KEY,
        InvoiceId            INT             NOT NULL,
        FeeCategoryId        INT             NOT NULL,
        Description          NVARCHAR(300)   NOT NULL,
        SourceSectionId      INT             NULL,
        Quantity             DECIMAL(10,2)   NOT NULL CONSTRAINT DF_InvoiceLine_Quantity DEFAULT 1,
        UnitAmount           DECIMAL(18,2)   NOT NULL,
        GrossAmount          DECIMAL(18,2)   NOT NULL,
        DiscountAmount       DECIMAL(18,2)   NOT NULL CONSTRAINT DF_InvoiceLine_Discount DEFAULT 0,
        SponsorCoveredAmount DECIMAL(18,2)   NOT NULL CONSTRAINT DF_InvoiceLine_SponsorCovered DEFAULT 0,
        NetAmount            DECIMAL(18,2)   NOT NULL,
        CreatedBy            NVARCHAR(100)   NOT NULL,
        CreatedDate          DATETIME2       NOT NULL CONSTRAINT DF_InvoiceLine_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy            NVARCHAR(100)  NULL,
        ModifiedDate          DATETIME2      NULL,
        IsActive              BIT            NOT NULL CONSTRAINT DF_InvoiceLine_IsActive DEFAULT 1
    );
END
GO

/*------------------------------------------------------------------------------
  Receipt : Payment record (cashier or gateway); allocated to invoices.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.Receipt', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.Receipt
    (
        ReceiptId            INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_Receipt PRIMARY KEY,
        ReceiptNumber        NVARCHAR(50)    NOT NULL CONSTRAINT UQ_Receipt_Number UNIQUE,
        StudentId            INT             NOT NULL,
        PaymentMethod        NVARCHAR(20)    NOT NULL
                            CONSTRAINT CK_Receipt_Method CHECK (PaymentMethod IN (N'Cash',N'Card',N'BankTransfer',N'Cheque',N'Gateway')),
        Amount               DECIMAL(18,2)   NOT NULL,
        ReceiptDate          DATETIME2       NOT NULL CONSTRAINT DF_Receipt_Date DEFAULT GETUTCDATE(),
        GatewayReference     NVARCHAR(200)   NULL,
        PostingStatus        NVARCHAR(20)    NOT NULL CONSTRAINT DF_Receipt_PostingStatus DEFAULT N'Unposted'
                            CONSTRAINT CK_Receipt_PostingStatus CHECK (PostingStatus IN (N'Unposted',N'Posted',N'Failed')),
        ERPIntegrationStatus NVARCHAR(20)    NOT NULL CONSTRAINT DF_Receipt_ERPStatus DEFAULT N'Pending',
        ERPReferenceNumber   NVARCHAR(100)   NULL,
        CreatedBy            NVARCHAR(100)   NOT NULL,
        CreatedDate          DATETIME2       NOT NULL CONSTRAINT DF_Receipt_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy           NVARCHAR(100)   NULL,
        ModifiedDate         DATETIME2       NULL,
        IsActive             BIT             NOT NULL CONSTRAINT DF_Receipt_IsActive DEFAULT 1
    );
END
GO

/*------------------------------------------------------------------------------
  ReceiptAllocation : Splits a receipt across one or more invoices.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.ReceiptAllocation', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.ReceiptAllocation
    (
        ReceiptAllocationId  INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_ReceiptAllocation PRIMARY KEY,
        ReceiptId            INT             NOT NULL,
        InvoiceId            INT             NOT NULL,
        Amount               DECIMAL(18,2)   NOT NULL,
        CreatedBy            NVARCHAR(100)   NOT NULL,
        CreatedDate          DATETIME2       NOT NULL CONSTRAINT DF_ReceiptAllocation_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy           NVARCHAR(100)   NULL,
        ModifiedDate         DATETIME2       NULL,
        IsActive             BIT             NOT NULL CONSTRAINT DF_ReceiptAllocation_IsActive DEFAULT 1,
        CONSTRAINT UQ_ReceiptAllocation UNIQUE (ReceiptId, InvoiceId)
    );
END
GO

/*------------------------------------------------------------------------------
  CreditNote : Correction against an issued invoice (header-level amount;
  itemized credit notes are a future enhancement — see PRD Phase 6 SS5).
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.CreditNote', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.CreditNote
    (
        CreditNoteId         INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_CreditNote PRIMARY KEY,
        CreditNoteNumber     NVARCHAR(50)    NOT NULL CONSTRAINT UQ_CreditNote_Number UNIQUE,
        InvoiceId            INT             NOT NULL,
        Reason               NVARCHAR(500)   NOT NULL,
        Amount               DECIMAL(18,2)   NOT NULL,
        PostingStatus        NVARCHAR(20)    NOT NULL CONSTRAINT DF_CreditNote_PostingStatus DEFAULT N'Unposted'
                            CONSTRAINT CK_CreditNote_PostingStatus CHECK (PostingStatus IN (N'Unposted',N'Posted',N'Failed')),
        ERPIntegrationStatus NVARCHAR(20)    NOT NULL CONSTRAINT DF_CreditNote_ERPStatus DEFAULT N'Pending',
        ERPReferenceNumber   NVARCHAR(100)   NULL,
        CreatedBy            NVARCHAR(100)   NOT NULL,
        CreatedDate          DATETIME2       NOT NULL CONSTRAINT DF_CreditNote_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy           NVARCHAR(100)   NULL,
        ModifiedDate         DATETIME2       NULL,
        IsActive             BIT             NOT NULL CONSTRAINT DF_CreditNote_IsActive DEFAULT 1
    );
END
GO

/*==============================================================================
  FOREIGN KEYS
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_FeeStructure_Program')
    ALTER TABLE dbo.FeeStructure ADD CONSTRAINT FK_FeeStructure_Program FOREIGN KEY (ProgramId) REFERENCES dbo.Program (ProgramId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_FeeStructure_AcademicYear')
    ALTER TABLE dbo.FeeStructure ADD CONSTRAINT FK_FeeStructure_AcademicYear FOREIGN KEY (AcademicYearId) REFERENCES dbo.AcademicYear (AcademicYearId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_FeeStructure_Campus')
    ALTER TABLE dbo.FeeStructure ADD CONSTRAINT FK_FeeStructure_Campus FOREIGN KEY (CampusId) REFERENCES dbo.Campus (CampusId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_FeeStructureItem_FeeStructure')
    ALTER TABLE dbo.FeeStructureItem ADD CONSTRAINT FK_FeeStructureItem_FeeStructure FOREIGN KEY (FeeStructureId) REFERENCES dbo.FeeStructure (FeeStructureId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_FeeStructureItem_FeeCategory')
    ALTER TABLE dbo.FeeStructureItem ADD CONSTRAINT FK_FeeStructureItem_FeeCategory FOREIGN KEY (FeeCategoryId) REFERENCES dbo.FeeCategory (FeeCategoryId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_Invoice_Student')
    ALTER TABLE dbo.Invoice ADD CONSTRAINT FK_Invoice_Student FOREIGN KEY (StudentId) REFERENCES dbo.Student (StudentId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_Invoice_Semester')
    ALTER TABLE dbo.Invoice ADD CONSTRAINT FK_Invoice_Semester FOREIGN KEY (SemesterId) REFERENCES dbo.Semester (SemesterId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_InvoiceLine_Invoice')
    ALTER TABLE dbo.InvoiceLine ADD CONSTRAINT FK_InvoiceLine_Invoice FOREIGN KEY (InvoiceId) REFERENCES dbo.Invoice (InvoiceId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_InvoiceLine_FeeCategory')
    ALTER TABLE dbo.InvoiceLine ADD CONSTRAINT FK_InvoiceLine_FeeCategory FOREIGN KEY (FeeCategoryId) REFERENCES dbo.FeeCategory (FeeCategoryId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_InvoiceLine_CourseSection')
    ALTER TABLE dbo.InvoiceLine ADD CONSTRAINT FK_InvoiceLine_CourseSection FOREIGN KEY (SourceSectionId) REFERENCES dbo.CourseSection (SectionId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_Receipt_Student')
    ALTER TABLE dbo.Receipt ADD CONSTRAINT FK_Receipt_Student FOREIGN KEY (StudentId) REFERENCES dbo.Student (StudentId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_ReceiptAllocation_Receipt')
    ALTER TABLE dbo.ReceiptAllocation ADD CONSTRAINT FK_ReceiptAllocation_Receipt FOREIGN KEY (ReceiptId) REFERENCES dbo.Receipt (ReceiptId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_ReceiptAllocation_Invoice')
    ALTER TABLE dbo.ReceiptAllocation ADD CONSTRAINT FK_ReceiptAllocation_Invoice FOREIGN KEY (InvoiceId) REFERENCES dbo.Invoice (InvoiceId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_CreditNote_Invoice')
    ALTER TABLE dbo.CreditNote ADD CONSTRAINT FK_CreditNote_Invoice FOREIGN KEY (InvoiceId) REFERENCES dbo.Invoice (InvoiceId);
GO

/* Deferred FK owned by this module (see SCHEMA_NOTES.md line 37) */
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_StudentCourseEnrollment_Invoice')
    ALTER TABLE dbo.StudentCourseEnrollment ADD CONSTRAINT FK_StudentCourseEnrollment_Invoice
        FOREIGN KEY (InvoiceId) REFERENCES dbo.Invoice (InvoiceId);
GO

/* Batch grandfathering hook (PRD SS4: "a batch binds to one structure") */
IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.Batch') AND name = N'FeeStructureId')
    ALTER TABLE dbo.Batch ADD FeeStructureId INT NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_Batch_FeeStructure')
    ALTER TABLE dbo.Batch ADD CONSTRAINT FK_Batch_FeeStructure FOREIGN KEY (FeeStructureId) REFERENCES dbo.FeeStructure (FeeStructureId);
GO

/*==============================================================================
  INDEXES
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Invoice_Student' AND object_id = OBJECT_ID(N'dbo.Invoice'))
    CREATE NONCLUSTERED INDEX IX_Invoice_Student ON dbo.Invoice (StudentId, SemesterId) INCLUDE (Status, TotalAmount, PaidAmount) WHERE IsActive = 1;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Invoice_Status' AND object_id = OBJECT_ID(N'dbo.Invoice'))
    CREATE NONCLUSTERED INDEX IX_Invoice_Status ON dbo.Invoice (Status) WHERE IsActive = 1;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_InvoiceLine_Invoice' AND object_id = OBJECT_ID(N'dbo.InvoiceLine'))
    CREATE NONCLUSTERED INDEX IX_InvoiceLine_Invoice ON dbo.InvoiceLine (InvoiceId) WHERE IsActive = 1;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Receipt_Student' AND object_id = OBJECT_ID(N'dbo.Receipt'))
    CREATE NONCLUSTERED INDEX IX_Receipt_Student ON dbo.Receipt (StudentId, ReceiptDate DESC) WHERE IsActive = 1;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_ReceiptAllocation_Invoice' AND object_id = OBJECT_ID(N'dbo.ReceiptAllocation'))
    CREATE NONCLUSTERED INDEX IX_ReceiptAllocation_Invoice ON dbo.ReceiptAllocation (InvoiceId);
GO

/*==============================================================================
  VERSION STAMP
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM dbo.SchemaVersion WHERE ScriptNumber = 11)
    INSERT INTO dbo.SchemaVersion (ScriptNumber, ScriptName, AppliedDate, AppliedBy, CreatedBy)
    VALUES (11, N'11_Finance_Billing', GETUTCDATE(), N'orchestrator', N'orchestrator');
GO

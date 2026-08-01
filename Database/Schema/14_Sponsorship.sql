/*==============================================================================
  File      : 14_Sponsorship.sql
  Module    : Sponsorship Management (PRD Phase 6 SS8)
  Database  : SIS_V1  (Microsoft SQL Server)
  Purpose   : Sponsor + SponsorContract masters, the StudentSponsorship coverage
              link (Full/Percent/Amount/CategoryMatrix per Phase 4 SS7 funding
              variants), per-line sponsor billing accrual, and the periodic
              SponsorInvoice batch run. Adds the deferred FKs
              ApplicationSponsorship.SponsorId/.SponsorContractId and
              Student.SponsorId (owned by this module per SCHEMA_NOTES.md).
  Notes     : Idempotent. Depends on 04 (ApplicationSponsorship), 05 (Student),
              11 (FeeCategory, InvoiceLine, NumberingScheme seed 'SPONSORINV').
              Scholarships/Discounts remain out of scope (see 11's header note).
==============================================================================*/
USE SIS_V1;
GO

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

/*------------------------------------------------------------------------------
  Sponsor : External funding party (government body, employer, foundation).
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.Sponsor', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.Sponsor
    (
        SponsorId           INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_Sponsor PRIMARY KEY,
        SponsorCode         NVARCHAR(20)     NOT NULL CONSTRAINT UQ_Sponsor_Code UNIQUE,
        SponsorName         NVARCHAR(200)    NOT NULL,
        SponsorType         NVARCHAR(20)     NOT NULL
                            CONSTRAINT DF_Sponsor_Type DEFAULT N'Corporate'
                            CONSTRAINT CK_Sponsor_Type CHECK (SponsorType IN (N'Government',N'Corporate',N'NGO',N'Individual')),
        ContactPerson       NVARCHAR(200)    NULL,
        Email               NVARCHAR(200)    NULL,
        Phone               NVARCHAR(50)     NULL,
        BillingAddress      NVARCHAR(500)    NULL,
        CreditLimit         DECIMAL(18,2)    NULL,
        Status               NVARCHAR(20)    NOT NULL
                            CONSTRAINT DF_Sponsor_Status DEFAULT N'Active'
                            CONSTRAINT CK_Sponsor_Status CHECK (Status IN (N'Active',N'Suspended',N'Closed')),
        CreatedBy           NVARCHAR(100)    NOT NULL,
        CreatedDate         DATETIME2        NOT NULL CONSTRAINT DF_Sponsor_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy          NVARCHAR(100)    NULL,
        ModifiedDate        DATETIME2        NULL,
        IsActive            BIT              NOT NULL CONSTRAINT DF_Sponsor_IsActive DEFAULT 1
    );
END
GO

/*------------------------------------------------------------------------------
  SponsorContract : Funding agreement with headroom caps + billing frequency.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.SponsorContract', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.SponsorContract
    (
        SponsorContractId   INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_SponsorContract PRIMARY KEY,
        SponsorId           INT              NOT NULL,
        ContractNumber      NVARCHAR(50)     NOT NULL CONSTRAINT UQ_SponsorContract_Number UNIQUE,
        StartDate           DATE             NOT NULL,
        EndDate              DATE            NOT NULL,
        MaxStudents          INT             NULL,
        MaxAmount            DECIMAL(18,2)   NULL,
        BillingFrequency     NVARCHAR(20)    NOT NULL
                            CONSTRAINT DF_SponsorContract_Freq DEFAULT N'Term'
                            CONSTRAINT CK_SponsorContract_Freq CHECK (BillingFrequency IN (N'Monthly',N'Term')),
        Status               NVARCHAR(20)    NOT NULL
                            CONSTRAINT DF_SponsorContract_Status DEFAULT N'Active'
                            CONSTRAINT CK_SponsorContract_Status CHECK (Status IN (N'Active',N'Expired',N'Terminated')),
        CreatedBy           NVARCHAR(100)    NOT NULL,
        CreatedDate         DATETIME2        NOT NULL CONSTRAINT DF_SponsorContract_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy          NVARCHAR(100)    NULL,
        ModifiedDate        DATETIME2        NULL,
        IsActive            BIT              NOT NULL CONSTRAINT DF_SponsorContract_IsActive DEFAULT 1,
        CONSTRAINT CK_SponsorContract_Dates CHECK (StartDate < EndDate)
    );
END
GO

/*------------------------------------------------------------------------------
  StudentSponsorship : Coverage link (mirrors ApplicationSponsorship's coverage
  shape) driving the sponsor split at every billing event.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.StudentSponsorship', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.StudentSponsorship
    (
        StudentSponsorshipId INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_StudentSponsorship PRIMARY KEY,
        StudentId            INT             NOT NULL,
        SponsorContractId    INT             NOT NULL,
        CoverageType         NVARCHAR(20)    NOT NULL
                            CONSTRAINT CK_StudentSponsorship_Coverage CHECK (CoverageType IN (N'Full',N'Percent',N'Amount',N'CategoryMatrix')),
        CoveragePercent      DECIMAL(5,2)    NULL,
        CoverageAmount       DECIMAL(18,2)   NULL,
        StartSemesterId       INT            NOT NULL,
        EndSemesterId         INT            NULL,
        Status                NVARCHAR(20)   NOT NULL
                            CONSTRAINT DF_StudentSponsorship_Status DEFAULT N'Active'
                            CONSTRAINT CK_StudentSponsorship_Status CHECK (Status IN (N'Active',N'Terminated',N'Expired')),
        CreatedBy            NVARCHAR(100)   NOT NULL,
        CreatedDate          DATETIME2       NOT NULL CONSTRAINT DF_StudentSponsorship_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy           NVARCHAR(100)   NULL,
        ModifiedDate         DATETIME2       NULL,
        IsActive             BIT             NOT NULL CONSTRAINT DF_StudentSponsorship_IsActive DEFAULT 1
    );
END
GO

/*------------------------------------------------------------------------------
  SponsorBillingItem : Sponsor's covered share of one invoice line, accrued
  until swept into a SponsorInvoice batch run.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.SponsorBillingItem', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.SponsorBillingItem
    (
        SponsorBillingItemId INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_SponsorBillingItem PRIMARY KEY,
        StudentSponsorshipId INT             NOT NULL,
        InvoiceLineId         INT            NOT NULL,
        Amount                DECIMAL(18,2)  NOT NULL,
        BillingStatus         NVARCHAR(20)   NOT NULL
                            CONSTRAINT DF_SponsorBillingItem_Status DEFAULT N'Pending'
                            CONSTRAINT CK_SponsorBillingItem_Status CHECK (BillingStatus IN (N'Pending',N'Invoiced')),
        SponsorInvoiceId      INT            NULL,
        CreatedBy             NVARCHAR(100)  NOT NULL,
        CreatedDate           DATETIME2      NOT NULL CONSTRAINT DF_SponsorBillingItem_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy            NVARCHAR(100)  NULL,
        ModifiedDate          DATETIME2      NULL,
        IsActive              BIT            NOT NULL CONSTRAINT DF_SponsorBillingItem_IsActive DEFAULT 1,
        CONSTRAINT UQ_SponsorBillingItem_Line UNIQUE (InvoiceLineId)
    );
END
GO

/*------------------------------------------------------------------------------
  SponsorInvoice : Periodic batch aggregation of SponsorBillingItems per contract.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.SponsorInvoice', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.SponsorInvoice
    (
        SponsorInvoiceId     INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_SponsorInvoice PRIMARY KEY,
        SponsorInvoiceNumber NVARCHAR(50)     NOT NULL CONSTRAINT UQ_SponsorInvoice_Number UNIQUE,
        SponsorContractId    INT              NOT NULL,
        PeriodStart          DATE             NOT NULL,
        PeriodEnd            DATE             NOT NULL,
        TotalAmount          DECIMAL(18,2)    NOT NULL,
        Status                NVARCHAR(20)    NOT NULL
                            CONSTRAINT DF_SponsorInvoice_Status DEFAULT N'Issued'
                            CONSTRAINT CK_SponsorInvoice_Status CHECK (Status IN (N'Issued',N'PartiallyPaid',N'Paid',N'Overdue',N'Cancelled')),
        PostingStatus         NVARCHAR(20)    NOT NULL CONSTRAINT DF_SponsorInvoice_PostingStatus DEFAULT N'Unposted'
                            CONSTRAINT CK_SponsorInvoice_PostingStatus CHECK (PostingStatus IN (N'Unposted',N'Posted',N'Failed')),
        ERPIntegrationStatus  NVARCHAR(20)    NOT NULL CONSTRAINT DF_SponsorInvoice_ERPStatus DEFAULT N'Pending',
        ERPReferenceNumber    NVARCHAR(100)   NULL,
        CreatedBy             NVARCHAR(100)   NOT NULL,
        CreatedDate           DATETIME2       NOT NULL CONSTRAINT DF_SponsorInvoice_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy            NVARCHAR(100)   NULL,
        ModifiedDate          DATETIME2       NULL,
        IsActive              BIT             NOT NULL CONSTRAINT DF_SponsorInvoice_IsActive DEFAULT 1
    );
END
GO

/*==============================================================================
  FOREIGN KEYS
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_SponsorContract_Sponsor')
    ALTER TABLE dbo.SponsorContract ADD CONSTRAINT FK_SponsorContract_Sponsor FOREIGN KEY (SponsorId) REFERENCES dbo.Sponsor (SponsorId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_StudentSponsorship_Student')
    ALTER TABLE dbo.StudentSponsorship ADD CONSTRAINT FK_StudentSponsorship_Student FOREIGN KEY (StudentId) REFERENCES dbo.Student (StudentId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_StudentSponsorship_Contract')
    ALTER TABLE dbo.StudentSponsorship ADD CONSTRAINT FK_StudentSponsorship_Contract FOREIGN KEY (SponsorContractId) REFERENCES dbo.SponsorContract (SponsorContractId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_StudentSponsorship_StartSemester')
    ALTER TABLE dbo.StudentSponsorship ADD CONSTRAINT FK_StudentSponsorship_StartSemester FOREIGN KEY (StartSemesterId) REFERENCES dbo.Semester (SemesterId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_StudentSponsorship_EndSemester')
    ALTER TABLE dbo.StudentSponsorship ADD CONSTRAINT FK_StudentSponsorship_EndSemester FOREIGN KEY (EndSemesterId) REFERENCES dbo.Semester (SemesterId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_SponsorBillingItem_Sponsorship')
    ALTER TABLE dbo.SponsorBillingItem ADD CONSTRAINT FK_SponsorBillingItem_Sponsorship FOREIGN KEY (StudentSponsorshipId) REFERENCES dbo.StudentSponsorship (StudentSponsorshipId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_SponsorBillingItem_InvoiceLine')
    ALTER TABLE dbo.SponsorBillingItem ADD CONSTRAINT FK_SponsorBillingItem_InvoiceLine FOREIGN KEY (InvoiceLineId) REFERENCES dbo.InvoiceLine (InvoiceLineId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_SponsorBillingItem_SponsorInvoice')
    ALTER TABLE dbo.SponsorBillingItem ADD CONSTRAINT FK_SponsorBillingItem_SponsorInvoice FOREIGN KEY (SponsorInvoiceId) REFERENCES dbo.SponsorInvoice (SponsorInvoiceId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_SponsorInvoice_Contract')
    ALTER TABLE dbo.SponsorInvoice ADD CONSTRAINT FK_SponsorInvoice_Contract FOREIGN KEY (SponsorContractId) REFERENCES dbo.SponsorContract (SponsorContractId);
GO

/* Deferred FKs owned by this module (see SCHEMA_NOTES.md line 36) */
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_ApplicationSponsorship_Sponsor')
    ALTER TABLE dbo.ApplicationSponsorship ADD CONSTRAINT FK_ApplicationSponsorship_Sponsor
        FOREIGN KEY (SponsorId) REFERENCES dbo.Sponsor (SponsorId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_ApplicationSponsorship_Contract')
    ALTER TABLE dbo.ApplicationSponsorship ADD CONSTRAINT FK_ApplicationSponsorship_Contract
        FOREIGN KEY (SponsorContractId) REFERENCES dbo.SponsorContract (SponsorContractId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_Student_Sponsor')
    ALTER TABLE dbo.Student ADD CONSTRAINT FK_Student_Sponsor
        FOREIGN KEY (SponsorId) REFERENCES dbo.Sponsor (SponsorId);
GO

/*==============================================================================
  INDEXES
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_StudentSponsorship_Student' AND object_id = OBJECT_ID(N'dbo.StudentSponsorship'))
    CREATE NONCLUSTERED INDEX IX_StudentSponsorship_Student ON dbo.StudentSponsorship (StudentId) WHERE IsActive = 1 AND Status = N'Active';
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_SponsorBillingItem_Pending' AND object_id = OBJECT_ID(N'dbo.SponsorBillingItem'))
    CREATE NONCLUSTERED INDEX IX_SponsorBillingItem_Pending ON dbo.SponsorBillingItem (StudentSponsorshipId, BillingStatus) WHERE IsActive = 1;
GO

/*==============================================================================
  VERSION STAMP
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM dbo.SchemaVersion WHERE ScriptNumber = 14)
    INSERT INTO dbo.SchemaVersion (ScriptNumber, ScriptName, AppliedDate, AppliedBy, CreatedBy)
    VALUES (14, N'14_Sponsorship', GETUTCDATE(), N'orchestrator', N'orchestrator');
GO

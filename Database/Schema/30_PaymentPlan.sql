/*==============================================================================
  File      : 30_PaymentPlan.sql
  Module    : Finance & Billing — Payment Plans (WP-2.2)
  Database  : SIS_V1  (Microsoft SQL Server)
  Purpose   : Installment-plan templates and their application to a specific
              student invoice. A PaymentPlan defines a reusable installment
              schedule (e.g. "50/50 over the term"); granting a plan to an
              Invoice materializes concrete StudentPaymentPlanInstallment rows
              that are paid down one at a time via the existing Finance
              receipting flow (finance.service.js recordPayment) — this module
              never duplicates receipt/allocation logic, it only tracks the
              installment schedule and marks rows Paid once a real Receipt
              exists for them.
  Notes     : Idempotent (matches project convention). Depends on 00 (numbering
              N/A — plan Code is user-defined like Scholarship.ScholarshipCode),
              03 (Semester, for term-start offsets), 05 (Student), 11 (Invoice,
              Receipt). Next available schema number after this file is 31 —
              28 was already used twice by two parallel agents (see anatomy.md),
              29 may be claimed by another WP-2.x agent, so this module takes 30
              per the work-package instructions.
              DownPaymentPercent is stored as a policy hook (mirrors the
              IsDiscountable/IsSponsorCoverable hook pattern in
              11_Finance_Billing.sql) for a future "collect X% up front at
              grant time" flow — NOT applied to installment materialization in
              this pass, which splits the full outstanding invoice balance
              across the installment template rows.
==============================================================================*/
USE SIS_V1;
GO

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

/*------------------------------------------------------------------------------
  PaymentPlan : Reusable installment-schedule template (master table).
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.PaymentPlan', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.PaymentPlan
    (
        PaymentPlanId       INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_PaymentPlan PRIMARY KEY,
        Code                NVARCHAR(30)     NOT NULL CONSTRAINT UQ_PaymentPlan_Code UNIQUE,
        NameEn              NVARCHAR(150)    NOT NULL,
        InstallmentCount    INT              NOT NULL,
        DownPaymentPercent  DECIMAL(5,2)     NOT NULL CONSTRAINT DF_PaymentPlan_DownPaymentPercent DEFAULT 0,
        RequiresApproval    BIT              NOT NULL CONSTRAINT DF_PaymentPlan_RequiresApproval DEFAULT 1,
        CreatedBy           NVARCHAR(100)    NOT NULL,
        CreatedDate         DATETIME2        NOT NULL CONSTRAINT DF_PaymentPlan_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy          NVARCHAR(100)    NULL,
        ModifiedDate        DATETIME2        NULL,
        IsActive            BIT              NOT NULL CONSTRAINT DF_PaymentPlan_IsActive DEFAULT 1,
        CONSTRAINT CK_PaymentPlan_InstallmentCount CHECK (InstallmentCount > 0),
        CONSTRAINT CK_PaymentPlan_DownPaymentPercent CHECK (DownPaymentPercent >= 0 AND DownPaymentPercent <= 100)
    );
END
GO

/*------------------------------------------------------------------------------
  PaymentPlanInstallmentTemplate : One scheduled slice within a PaymentPlan.
  Sum of PercentOrAmount across rows with IsPercent=1 for a given plan must
  equal exactly 100 — enforced at the service layer on create (not a DB
  constraint, since SQL Server cannot CHECK across sibling rows).
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.PaymentPlanInstallmentTemplate', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.PaymentPlanInstallmentTemplate
    (
        PaymentPlanInstallmentTemplateId INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_PaymentPlanInstallmentTemplate PRIMARY KEY,
        PaymentPlanId          INT             NOT NULL,
        SeqNo                  INT             NOT NULL,
        PercentOrAmount         DECIMAL(18,2)  NOT NULL,
        IsPercent               BIT            NOT NULL CONSTRAINT DF_PPInstTemplate_IsPercent DEFAULT 1,
        OffsetDaysFromTermStart INT            NOT NULL CONSTRAINT DF_PPInstTemplate_Offset DEFAULT 0,
        CreatedBy               NVARCHAR(100)  NOT NULL,
        CreatedDate              DATETIME2     NOT NULL CONSTRAINT DF_PPInstTemplate_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy               NVARCHAR(100) NULL,
        ModifiedDate             DATETIME2     NULL,
        IsActive                 BIT           NOT NULL CONSTRAINT DF_PPInstTemplate_IsActive DEFAULT 1,
        CONSTRAINT UQ_PaymentPlanInstallmentTemplate UNIQUE (PaymentPlanId, SeqNo),
        CONSTRAINT CK_PPInstTemplate_PercentOrAmount CHECK (PercentOrAmount > 0)
    );
END
GO

/*------------------------------------------------------------------------------
  StudentPaymentPlan : A PaymentPlan granted against one specific Invoice.
  One plan per invoice (UNIQUE InvoiceId) — an invoice already on a plan
  cannot be double-enrolled.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.StudentPaymentPlan', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.StudentPaymentPlan
    (
        StudentPaymentPlanId INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_StudentPaymentPlan PRIMARY KEY,
        StudentId            INT             NOT NULL,
        InvoiceId            INT             NOT NULL CONSTRAINT UQ_StudentPaymentPlan_Invoice UNIQUE,
        PaymentPlanId        INT             NOT NULL,
        Status               NVARCHAR(20)    NOT NULL
                             CONSTRAINT DF_StudentPaymentPlan_Status DEFAULT N'Requested'
                             CONSTRAINT CK_StudentPaymentPlan_Status CHECK (Status IN (N'Requested',N'Approved',N'Active',N'Completed',N'Defaulted')),
        GrantedDate          DATETIME2       NULL,
        CreatedBy            NVARCHAR(100)   NOT NULL,
        CreatedDate          DATETIME2       NOT NULL CONSTRAINT DF_StudentPaymentPlan_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy           NVARCHAR(100)   NULL,
        ModifiedDate         DATETIME2       NULL,
        IsActive             BIT             NOT NULL CONSTRAINT DF_StudentPaymentPlan_IsActive DEFAULT 1
    );
END
GO

/*------------------------------------------------------------------------------
  StudentPaymentPlanInstallment : Materialized, individually-payable slice of
  a granted StudentPaymentPlan. PaidReceiptId links back to the real
  dbo.Receipt created by finance.service.js's recordPayment once settled.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.StudentPaymentPlanInstallment', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.StudentPaymentPlanInstallment
    (
        StudentPaymentPlanInstallmentId INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_StudentPaymentPlanInstallment PRIMARY KEY,
        StudentPaymentPlanId  INT             NOT NULL,
        SeqNo                 INT             NOT NULL,
        DueDate               DATE            NOT NULL,
        Amount                DECIMAL(18,2)   NOT NULL,
        Status                NVARCHAR(20)    NOT NULL
                              CONSTRAINT DF_SPPInstallment_Status DEFAULT N'Pending'
                              CONSTRAINT CK_SPPInstallment_Status CHECK (Status IN (N'Pending',N'Paid',N'Overdue',N'Waived')),
        PaidReceiptId         INT             NULL,
        CreatedBy             NVARCHAR(100)   NOT NULL,
        CreatedDate           DATETIME2       NOT NULL CONSTRAINT DF_SPPInstallment_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy            NVARCHAR(100)   NULL,
        ModifiedDate          DATETIME2       NULL,
        IsActive              BIT             NOT NULL CONSTRAINT DF_SPPInstallment_IsActive DEFAULT 1,
        CONSTRAINT UQ_StudentPaymentPlanInstallment UNIQUE (StudentPaymentPlanId, SeqNo),
        CONSTRAINT CK_SPPInstallment_Amount CHECK (Amount > 0)
    );
END
GO

/*==============================================================================
  FOREIGN KEYS
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_PPInstTemplate_PaymentPlan')
    ALTER TABLE dbo.PaymentPlanInstallmentTemplate ADD CONSTRAINT FK_PPInstTemplate_PaymentPlan
        FOREIGN KEY (PaymentPlanId) REFERENCES dbo.PaymentPlan (PaymentPlanId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_StudentPaymentPlan_Student')
    ALTER TABLE dbo.StudentPaymentPlan ADD CONSTRAINT FK_StudentPaymentPlan_Student
        FOREIGN KEY (StudentId) REFERENCES dbo.Student (StudentId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_StudentPaymentPlan_Invoice')
    ALTER TABLE dbo.StudentPaymentPlan ADD CONSTRAINT FK_StudentPaymentPlan_Invoice
        FOREIGN KEY (InvoiceId) REFERENCES dbo.Invoice (InvoiceId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_StudentPaymentPlan_PaymentPlan')
    ALTER TABLE dbo.StudentPaymentPlan ADD CONSTRAINT FK_StudentPaymentPlan_PaymentPlan
        FOREIGN KEY (PaymentPlanId) REFERENCES dbo.PaymentPlan (PaymentPlanId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_SPPInstallment_StudentPaymentPlan')
    ALTER TABLE dbo.StudentPaymentPlanInstallment ADD CONSTRAINT FK_SPPInstallment_StudentPaymentPlan
        FOREIGN KEY (StudentPaymentPlanId) REFERENCES dbo.StudentPaymentPlan (StudentPaymentPlanId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_SPPInstallment_Receipt')
    ALTER TABLE dbo.StudentPaymentPlanInstallment ADD CONSTRAINT FK_SPPInstallment_Receipt
        FOREIGN KEY (PaidReceiptId) REFERENCES dbo.Receipt (ReceiptId);
GO

/*==============================================================================
  INDEXES
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_PPInstTemplate_Plan' AND object_id = OBJECT_ID(N'dbo.PaymentPlanInstallmentTemplate'))
    CREATE NONCLUSTERED INDEX IX_PPInstTemplate_Plan ON dbo.PaymentPlanInstallmentTemplate (PaymentPlanId) WHERE IsActive = 1;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_StudentPaymentPlan_Student' AND object_id = OBJECT_ID(N'dbo.StudentPaymentPlan'))
    CREATE NONCLUSTERED INDEX IX_StudentPaymentPlan_Student ON dbo.StudentPaymentPlan (StudentId) INCLUDE (Status) WHERE IsActive = 1;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_SPPInstallment_Plan' AND object_id = OBJECT_ID(N'dbo.StudentPaymentPlanInstallment'))
    CREATE NONCLUSTERED INDEX IX_SPPInstallment_Plan ON dbo.StudentPaymentPlanInstallment (StudentPaymentPlanId) INCLUDE (Status) WHERE IsActive = 1;
GO

/*==============================================================================
  VERSION STAMP
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM dbo.SchemaVersion WHERE ScriptNumber = 30)
    INSERT INTO dbo.SchemaVersion (ScriptNumber, ScriptName, AppliedDate, AppliedBy, CreatedBy)
    VALUES (30, N'30_PaymentPlan', GETUTCDATE(), N'wp2.2-agent', N'wp2.2-agent');
GO

/*==============================================================================
  File      : 31_RefundDunning.sql
  Module    : Finance & Billing — Refunds + Dunning (WP-2.3)
  Database  : SIS_V1  (Microsoft SQL Server)
  Purpose   : Refund workflow (Requested -> ManagerApproved -> CFOApproved ->
              Processed, or a single-stage Requested -> Processed path for
              amounts at/under the configurable manager threshold) against an
              existing dbo.Receipt/dbo.Invoice, plus a Dunning (overdue-invoice
              reminder escalation) engine: configurable DunningLevel rungs
              (days-overdue threshold -> notification channel -> optional
              account-hold trigger) and a DunningAction log the scheduled job
              writes to (with per Invoice+Level dedup).
  Notes     : Idempotent. Depends on 00 (LookupCategory/LookupValue,
              NumberingScheme, SchemaVersion), 11 (Invoice, Receipt), 28
              (Invoice.RowVersion — optimistic concurrency for the refund
              reversal UPDATE). RefundReason is modeled as a generic Lookup
              category (REFUND_REASON) matching the ORGANIZATION_TYPE/
              DISCOUNT_TYPE convention in 29_OrganizationDiscount.sql, so it is
              editable via the existing /masters/lookups/:categoryCode/values
              admin screen with zero extra API surface. Refund carries
              PostingStatus/ERPIntegrationStatus/ERPReferenceNumber like its
              sibling money-movement documents (Invoice/Receipt/CreditNote in
              11_Finance_Billing.sql) per the project's financial-table
              convention — DunningLevel/DunningAction do not move money, so
              they follow the plain master/transaction-table convention
              instead. Next available schema number after this file is 32 —
              29 (OrganizationDiscount) and 30 (PaymentPlan) were already
              claimed by parallel WP-2.x agents at the time this file was
              written (see Database/Schema directory listing), so this module
              takes 31. The REFUND numbering scheme (RFD-2026-NNNNNN) already
              exists in Seeds/01_NumberingSchemes.sql — no seed change needed.
==============================================================================*/
USE SIS_V1;
GO

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

/*------------------------------------------------------------------------------
  Refund : Refund request/approval/processing record against a Receipt
  (optionally tied to the specific Invoice whose PaidAmount it reverses).
  Amount is validated at the service layer against the Receipt's Amount minus
  any already-approved/processed refunds for that receipt (a DB CHECK cannot
  see sibling rows). RefundMethod mirrors Receipt.PaymentMethod's domain
  narrowed to what can actually be refunded (no 'Cheque' refund-out method).
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.Refund', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.Refund
    (
        RefundId                INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_Refund PRIMARY KEY,
        RefundNumber             NVARCHAR(30)     NOT NULL CONSTRAINT UQ_Refund_Number UNIQUE,
        ReceiptId                 INT             NOT NULL,
        InvoiceId                 INT             NULL,
        Amount                    DECIMAL(18,2)   NOT NULL,
        RefundReasonId            INT             NULL,
        Status                    NVARCHAR(20)    NOT NULL
                                  CONSTRAINT DF_Refund_Status DEFAULT N'Requested'
                                  CONSTRAINT CK_Refund_Status CHECK (Status IN (N'Requested',N'ManagerApproved',N'CFOApproved',N'Rejected',N'Processed')),
        RefundMethod              NVARCHAR(20)    NOT NULL
                                  CONSTRAINT CK_Refund_Method CHECK (RefundMethod IN (N'Gateway',N'BankTransfer',N'Cash')),
        GatewayRefundReference    NVARCHAR(100)   NULL,
        ProcessedDate             DATETIME2       NULL,
        DecisionNotes             NVARCHAR(500)   NULL,
        PostingStatus             NVARCHAR(20)    NOT NULL CONSTRAINT DF_Refund_PostingStatus DEFAULT N'Unposted'
                                  CONSTRAINT CK_Refund_PostingStatus CHECK (PostingStatus IN (N'Unposted',N'Posted',N'Failed')),
        ERPIntegrationStatus      NVARCHAR(20)    NOT NULL CONSTRAINT DF_Refund_ERPStatus DEFAULT N'Pending',
        ERPReferenceNumber        NVARCHAR(100)   NULL,
        CreatedBy                 NVARCHAR(100)   NOT NULL,
        CreatedDate                DATETIME2      NOT NULL CONSTRAINT DF_Refund_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy                 NVARCHAR(100)  NULL,
        ModifiedDate                DATETIME2     NULL,
        IsActive                    BIT           NOT NULL CONSTRAINT DF_Refund_IsActive DEFAULT 1,
        CONSTRAINT CK_Refund_Amount CHECK (Amount > 0)
    );
END
GO

/*------------------------------------------------------------------------------
  DunningLevel : Configurable escalation rung for overdue-invoice reminders.
  Channel is the notification/action taken once an invoice's days-overdue
  reaches DaysOverdueFrom; HoldTrigger flags a rung that should also place an
  account hold (hold *placement* is a Student-module concern — this column is
  the data-driven signal a future integration reads, per CLAUDE.md's "no
  hardcoded workflow" rule; this pass does not create StudentHold rows).
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.DunningLevel', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.DunningLevel
    (
        DunningLevelId       INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_DunningLevel PRIMARY KEY,
        Code                  NVARCHAR(20)     NOT NULL CONSTRAINT UQ_DunningLevel_Code UNIQUE,
        DaysOverdueFrom       INT              NOT NULL,
        Channel               NVARCHAR(20)     NOT NULL
                              CONSTRAINT CK_DunningLevel_Channel CHECK (Channel IN (N'Email',N'SMS',N'Hold')),
        HoldTrigger           BIT              NOT NULL CONSTRAINT DF_DunningLevel_HoldTrigger DEFAULT 0,
        CreatedBy             NVARCHAR(100)    NOT NULL,
        CreatedDate           DATETIME2        NOT NULL CONSTRAINT DF_DunningLevel_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy            NVARCHAR(100)    NULL,
        ModifiedDate          DATETIME2        NULL,
        IsActive              BIT              NOT NULL CONSTRAINT DF_DunningLevel_IsActive DEFAULT 1,
        CONSTRAINT CK_DunningLevel_DaysOverdueFrom CHECK (DaysOverdueFrom >= 0)
    );
END
GO

/*------------------------------------------------------------------------------
  DunningAction : One reminder/escalation fired for one Invoice at one
  DunningLevel. Deduplicated per (InvoiceId, DunningLevelId) by the scheduled
  job (application-level check) and additionally guarded here by a filtered
  unique index so a retried/concurrent job run cannot double-insert.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.DunningAction', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.DunningAction
    (
        DunningActionId       INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_DunningAction PRIMARY KEY,
        InvoiceId             INT              NOT NULL,
        DunningLevelId        INT              NOT NULL,
        ActionDate             DATETIME2       NOT NULL CONSTRAINT DF_DunningAction_ActionDate DEFAULT GETUTCDATE(),
        Channel                NVARCHAR(20)    NOT NULL,
        Status                 NVARCHAR(20)    NOT NULL
                               CONSTRAINT DF_DunningAction_Status DEFAULT N'Sent'
                               CONSTRAINT CK_DunningAction_Status CHECK (Status IN (N'Sent',N'Failed')),
        CreatedBy               NVARCHAR(100)  NOT NULL,
        CreatedDate              DATETIME2     NOT NULL CONSTRAINT DF_DunningAction_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy               NVARCHAR(100) NULL,
        ModifiedDate             DATETIME2     NULL,
        IsActive                 BIT           NOT NULL CONSTRAINT DF_DunningAction_IsActive DEFAULT 1
    );
END
GO

/*==============================================================================
  FOREIGN KEYS
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_Refund_Receipt')
    ALTER TABLE dbo.Refund ADD CONSTRAINT FK_Refund_Receipt FOREIGN KEY (ReceiptId) REFERENCES dbo.Receipt (ReceiptId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_Refund_Invoice')
    ALTER TABLE dbo.Refund ADD CONSTRAINT FK_Refund_Invoice FOREIGN KEY (InvoiceId) REFERENCES dbo.Invoice (InvoiceId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_Refund_RefundReason')
    ALTER TABLE dbo.Refund ADD CONSTRAINT FK_Refund_RefundReason FOREIGN KEY (RefundReasonId) REFERENCES dbo.LookupValue (LookupId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_DunningAction_Invoice')
    ALTER TABLE dbo.DunningAction ADD CONSTRAINT FK_DunningAction_Invoice FOREIGN KEY (InvoiceId) REFERENCES dbo.Invoice (InvoiceId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_DunningAction_DunningLevel')
    ALTER TABLE dbo.DunningAction ADD CONSTRAINT FK_DunningAction_DunningLevel FOREIGN KEY (DunningLevelId) REFERENCES dbo.DunningLevel (DunningLevelId);
GO

/*==============================================================================
  INDEXES
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Refund_Receipt' AND object_id = OBJECT_ID(N'dbo.Refund'))
    CREATE NONCLUSTERED INDEX IX_Refund_Receipt ON dbo.Refund (ReceiptId) WHERE IsActive = 1;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Refund_Invoice' AND object_id = OBJECT_ID(N'dbo.Refund'))
    CREATE NONCLUSTERED INDEX IX_Refund_Invoice ON dbo.Refund (InvoiceId) WHERE IsActive = 1;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Refund_Status' AND object_id = OBJECT_ID(N'dbo.Refund'))
    CREATE NONCLUSTERED INDEX IX_Refund_Status ON dbo.Refund (Status) WHERE IsActive = 1;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_DunningAction_Invoice' AND object_id = OBJECT_ID(N'dbo.DunningAction'))
    CREATE NONCLUSTERED INDEX IX_DunningAction_Invoice ON dbo.DunningAction (InvoiceId) WHERE IsActive = 1;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_DunningAction_Invoice_Level' AND object_id = OBJECT_ID(N'dbo.DunningAction'))
    CREATE UNIQUE NONCLUSTERED INDEX UX_DunningAction_Invoice_Level ON dbo.DunningAction (InvoiceId, DunningLevelId) WHERE IsActive = 1;
GO

/*==============================================================================
  LOOKUP CATEGORY : REFUND_REASON (generic Lookup mechanism, matching
  Seeds/11_LookupCategories.sql's CURRENCY pattern / 29_OrganizationDiscount.sql's
  ORGANIZATION_TYPE pattern). Managed thereafter via GET/POST/PUT/DELETE
  /masters/lookups/:categoryCode/values.
==============================================================================*/
MERGE dbo.LookupCategory AS tgt
USING (VALUES
    (N'REFUND_REASON', N'Refund Reason', 1)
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
        (N'OVERPAYMENT',       N'Overpayment', 1),
        (N'WITHDRAWAL',        N'Student Withdrawal', 2),
        (N'COURSE_CANCELLED',  N'Course/Section Cancelled', 3),
        (N'DUPLICATE_PAYMENT', N'Duplicate Payment', 4),
        (N'GOODWILL',          N'Goodwill / Administrative', 5),
        (N'OTHER',             N'Other', 6)
      ) v (LookupCode, LookupValue, DisplayOrder)
     WHERE c.CategoryCode = N'REFUND_REASON'
) AS src (CategoryId, LookupCode, LookupValue, DisplayOrder)
ON tgt.CategoryId = src.CategoryId AND tgt.LookupCode = src.LookupCode
WHEN NOT MATCHED BY TARGET THEN
    INSERT (CategoryId, LookupCode, LookupValue, DisplayOrder, CreatedBy)
    VALUES (src.CategoryId, src.LookupCode, src.LookupValue, src.DisplayOrder, N'seed');
GO

/*==============================================================================
  SEED : DunningLevel defaults (7 / 30 / 60 days, escalating Email -> SMS ->
  Hold). Idempotent (MERGE on Code) — never overwrites an admin-edited row.
==============================================================================*/
MERGE dbo.DunningLevel AS tgt
USING (VALUES
    (N'L1_7D',  7,  N'Email', 0),
    (N'L2_30D', 30, N'SMS',   0),
    (N'L3_60D', 60, N'Hold',  1)
) AS src (Code, DaysOverdueFrom, Channel, HoldTrigger)
ON tgt.Code = src.Code
WHEN NOT MATCHED BY TARGET THEN
    INSERT (Code, DaysOverdueFrom, Channel, HoldTrigger, CreatedBy)
    VALUES (src.Code, src.DaysOverdueFrom, src.Channel, src.HoldTrigger, N'seed');
GO

/*==============================================================================
  SYSTEM POLICY : refund.managerThreshold (amount above which a refund needs
  ManagerApproved -> CFOApproved two-stage sign-off instead of one stage).
  Idempotent — never overwrites a value an admin already changed.
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM dbo.SystemPolicy WHERE PolicyKey = N'refund.managerThreshold')
    INSERT INTO dbo.SystemPolicy (PolicyKey, PolicyValue, DataType, Description, Module, CreatedBy)
    VALUES (N'refund.managerThreshold', N'500', N'Decimal', N'Refund amount above which two-stage (Manager then CFO) approval is required; at/under this amount a single approval processes the refund.', N'Finance', N'seed');
GO

/*==============================================================================
  VERSION STAMP
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM dbo.SchemaVersion WHERE ScriptNumber = 31)
    INSERT INTO dbo.SchemaVersion (ScriptNumber, ScriptName, AppliedDate, AppliedBy, CreatedBy)
    VALUES (31, N'31_RefundDunning', GETUTCDATE(), N'wp2.3-agent', N'wp2.3-agent');
GO

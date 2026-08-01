/*==============================================================================
  File      : 62_CashierShift.sql
  Module    : Finance & Billing (PRD Phase 6 §6) — Cashier module
  Database  : SIS_V1  (Microsoft SQL Server)
  Purpose   : Closes a genuine PRD Gap found during the 2026-07-30 traceability
              review: "Cashier module for on-campus payments (cash/card/
              cheque/bank transfer) with shift open/close and cash
              reconciliation report" was never built as a distinct console —
              on-campus payment RECORDING already existed (POST
              /finance/payments, dbo.Receipt.PaymentMethod already supports
              Cash/Card/Cheque/BankTransfer), but nothing tracked a cashier's
              shift lifecycle or reconciled counted cash against expected
              cash receipts. Adds that shift wrapper; the payment-recording
              path itself is unchanged and reused as-is.
  Notes     : Idempotent. Depends on 01 (AppUser), 02 (Campus), 11 (Receipt).
==============================================================================*/
USE SIS_V1;
GO

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

/*------------------------------------------------------------------------------
  CashierShift : one open/close cycle for a cashier at a campus. ExpectedCash
  is computed at close time as OpeningFloat + SUM(Receipt.Amount) for every
  Cash-method receipt recorded during the shift; Variance = ClosingCashCounted
  - ExpectedCash. Signed (PRD §14: "Cashier shift reports signed (user +
  timestamp) and retained") via SignedBy/ClosedDate on the row itself, rather
  than a separate document table — the shift row IS the signed report.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.CashierShift', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.CashierShift
    (
        ShiftId             INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_CashierShift PRIMARY KEY,
        CashierUserId       INT             NOT NULL,
        CampusId            INT             NOT NULL,
        OpeningFloat        DECIMAL(18,2)   NOT NULL CONSTRAINT DF_CashierShift_OpeningFloat DEFAULT 0,
        OpenedDate          DATETIME2       NOT NULL CONSTRAINT DF_CashierShift_OpenedDate DEFAULT GETUTCDATE(),
        ClosedDate          DATETIME2       NULL,
        ClosingCashCounted  DECIMAL(18,2)   NULL,
        ExpectedCash        DECIMAL(18,2)   NULL,
        Variance            DECIMAL(18,2)   NULL,
        Status              NVARCHAR(20)    NOT NULL CONSTRAINT DF_CashierShift_Status DEFAULT N'Open'
                            CONSTRAINT CK_CashierShift_Status CHECK (Status IN (N'Open', N'Closed')),
        SignedBy            NVARCHAR(100)   NULL,
        CreatedBy           NVARCHAR(100)   NOT NULL,
        CreatedDate         DATETIME2       NOT NULL CONSTRAINT DF_CashierShift_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy          NVARCHAR(100)   NULL,
        ModifiedDate        DATETIME2       NULL,
        IsActive            BIT             NOT NULL CONSTRAINT DF_CashierShift_IsActive DEFAULT 1
    );
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_CashierShift_User')
    ALTER TABLE dbo.CashierShift ADD CONSTRAINT FK_CashierShift_User
        FOREIGN KEY (CashierUserId) REFERENCES dbo.AppUser (UserId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_CashierShift_Campus')
    ALTER TABLE dbo.CashierShift ADD CONSTRAINT FK_CashierShift_Campus
        FOREIGN KEY (CampusId) REFERENCES dbo.Campus (CampusId);
GO

-- A cashier may only have one Open shift at a time.
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_CashierShift_OneOpenPerCashier' AND object_id = OBJECT_ID(N'dbo.CashierShift'))
    CREATE UNIQUE NONCLUSTERED INDEX UX_CashierShift_OneOpenPerCashier ON dbo.CashierShift (CashierUserId) WHERE Status = N'Open' AND IsActive = 1;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_CashierShift_Campus_Date' AND object_id = OBJECT_ID(N'dbo.CashierShift'))
    CREATE NONCLUSTERED INDEX IX_CashierShift_Campus_Date ON dbo.CashierShift (CampusId, OpenedDate) WHERE IsActive = 1;
GO

/*------------------------------------------------------------------------------
  Receipt.CashierShiftId : attributes a Cash/Card/Cheque/BankTransfer receipt
  taken over the counter to the cashier's open shift at the time, so the
  close-shift reconciliation can sum exactly the receipts it covers. NULL for
  every receipt from a non-cashier flow (student self-service gateway
  checkout, staff recording a payment with no open shift).
------------------------------------------------------------------------------*/
IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.Receipt') AND name = 'CashierShiftId')
    ALTER TABLE dbo.Receipt ADD CashierShiftId INT NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_Receipt_CashierShift')
    ALTER TABLE dbo.Receipt ADD CONSTRAINT FK_Receipt_CashierShift
        FOREIGN KEY (CashierShiftId) REFERENCES dbo.CashierShift (ShiftId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Receipt_CashierShift' AND object_id = OBJECT_ID(N'dbo.Receipt'))
    CREATE NONCLUSTERED INDEX IX_Receipt_CashierShift ON dbo.Receipt (CashierShiftId) WHERE CashierShiftId IS NOT NULL AND IsActive = 1;
GO

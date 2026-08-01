/*==============================================================================
  File      : Seeds/38_GLAccountDefaults.sql
  Purpose   : Seed dbo.GLAccount with a real record for every account code
              already in use across the finance/ERP-posting pipeline before
              Schema/59_GLAccount.sql's FK from FeeCategory.GLAccountCode is
              applied (the FK cannot succeed on a populated database unless
              every existing code already has a matching row here) --
              AR-1200/CASH-1000 (finance.glAccountsReceivable /
              finance.glCashBank SystemPolicy defaults, Seeds/36-37) plus the
              4 codes already live on dbo.FeeCategory (4000-TUITION,
              4010-REGFEE, 4020-LABFEE, 4900-LATEFEE).
  Notes     : Idempotent (MERGE) -- never overwrites a value an admin already
              changed via the GL Accounts admin screen.
==============================================================================*/
USE SIS_V1;
GO
SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

MERGE dbo.GLAccount AS tgt
USING (VALUES
    (N'AR-1200',     N'Accounts Receivable - Student Fees', N'Asset',   N'Debit',  N'Amounts owed by students, debited when an invoice is posted to the ERP.'),
    (N'CASH-1000',   N'Cash and Bank',                       N'Asset',   N'Debit',  N'Cash/bank clearing account, debited when a receipt is posted to the ERP.'),
    (N'4000-TUITION',N'Tuition Fee Revenue',                 N'Revenue', N'Credit', N'Tuition revenue, credited per InvoiceLine when an invoice is posted.'),
    (N'4010-REGFEE', N'Registration Fee Revenue',            N'Revenue', N'Credit', N'One-time registration fee revenue.'),
    (N'4020-LABFEE', N'Lab Fee Revenue',                     N'Revenue', N'Credit', N'Laboratory fee revenue.'),
    (N'4900-LATEFEE',N'Late Payment Fine Revenue',           N'Revenue', N'Credit', N'Late-payment penalty revenue.')
) AS src (AccountCode, AccountName, AccountType, NormalBalance, Description)
ON tgt.AccountCode = src.AccountCode
WHEN NOT MATCHED BY TARGET THEN
    INSERT (AccountCode, AccountName, AccountType, NormalBalance, Description, CreatedBy)
    VALUES (src.AccountCode, src.AccountName, src.AccountType, src.NormalBalance, src.Description, N'seed');
GO

PRINT N'[Seeds/38] GL Account defaults seeded.';
GO

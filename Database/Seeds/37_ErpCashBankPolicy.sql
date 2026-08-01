/*==============================================================================
  File      : Seeds/37_ErpCashBankPolicy.sql
  Purpose   : Default dbo.SystemPolicy row for the GL account used as the
              Cash/Bank debit side when the ERP posting batch
              (erp-posting.service.js) builds double-entry GL lines for a
              Receipt: Debit this Cash/Bank account for the receipt amount,
              Credit finance.glAccountsReceivable (Seeds/36) for the same
              amount. One shared account across all PaymentMethod values
              (Cash/Card/BankTransfer/Cheque/Gateway) for now — a real chart
              of accounts with a GL code per payment method is a future
              enhancement, not built here (matches the "Invoices only, for
              now" / single-account scoping already agreed for bug-117).
  Notes     : Idempotent (MERGE) — never overwrites a value an admin already
              changed via System Configuration.
==============================================================================*/
USE SIS_V1;
GO
SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

MERGE dbo.SystemPolicy AS tgt
USING (VALUES
    (N'finance.glCashBank', N'CASH-1000', N'String', N'GL account code debited for the receipt amount when the ERP posting batch builds double-entry GL lines for a Receipt (credited side is finance.glAccountsReceivable). Shared across all payment methods.', N'Finance')
) AS src (PolicyKey, PolicyValue, DataType, Description, Module)
ON tgt.PolicyKey = src.PolicyKey
WHEN NOT MATCHED BY TARGET THEN
    INSERT (PolicyKey, PolicyValue, DataType, Description, Module, CreatedBy)
    VALUES (src.PolicyKey, src.PolicyValue, src.DataType, src.Description, src.Module, N'seed');
GO

PRINT N'[Seeds/37] ERP Cash/Bank GL policy default seeded.';
GO

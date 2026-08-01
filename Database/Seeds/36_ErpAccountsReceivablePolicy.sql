/*==============================================================================
  File      : Seeds/36_ErpAccountsReceivablePolicy.sql
  Purpose   : Default dbo.SystemPolicy row for the GL account used as the
              Accounts Receivable debit side when the ERP posting batch
              (erp-posting.service.js) builds double-entry GL lines for an
              Invoice: one Credit per InvoiceLine's FeeCategory.GLAccountCode
              (revenue), balanced by a single Debit to this AR account for
              the invoice total. Editable later via the System Configuration
              screen without a code change, following the same pattern as
              attendance.warningLevel*Pct (Seeds/20).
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
    (N'finance.glAccountsReceivable', N'AR-1200', N'String', N'GL account code debited for the invoice total when the ERP posting batch builds double-entry GL lines for an Invoice (credited lines come from each FeeCategory.GLAccountCode).', N'Finance')
) AS src (PolicyKey, PolicyValue, DataType, Description, Module)
ON tgt.PolicyKey = src.PolicyKey
WHEN NOT MATCHED BY TARGET THEN
    INSERT (PolicyKey, PolicyValue, DataType, Description, Module, CreatedBy)
    VALUES (src.PolicyKey, src.PolicyValue, src.DataType, src.Description, src.Module, N'seed');
GO

PRINT N'[Seeds/36] ERP Accounts Receivable GL policy default seeded.';
GO

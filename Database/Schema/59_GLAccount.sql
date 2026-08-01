/*==============================================================================
  File      : 59_GLAccount.sql
  Module    : Finance & Billing — GL Chart of Accounts
  Database  : SIS_V1  (Microsoft SQL Server)
  Purpose   : Every GL account code the ERP posting pipeline (erp-posting
              .service.js) writes into a Debit/Credit line was previously a
              bare NVARCHAR string with no backing record anywhere -- neither
              `dbo.FeeCategory.GLAccountCode` nor the `finance.glAccountsReceivable`
              / `finance.glCashBank` SystemPolicy values referenced anything
              real, so a typo or a code that doesn't exist in the actual
              ERP's chart of accounts would post silently. This table is that
              missing master record: every account code in use is now a real,
              admin-manageable row with an explicit AccountType (the standard
              five-way classification) and NormalBalance (Debit or Credit --
              the side that increases the account), which the ERP posting
              lines must match. Also the natural home for the Debit/Credit
              accounts a future Refund/CreditNote posting flow will need
              (Refunds are not yet part of the ERP posting batch at all --
              this table is built to already support that when it lands).
  Notes     : Idempotent. ASCII-only string literals (sqlcmd codepage rule).
              dbo.FeeCategory.GLAccountCode gains a FOREIGN KEY to
              GLAccount.AccountCode (not a numeric FK -- the code column
              stays the source of truth so existing rows don't need remapping)
              once every currently-used code has a matching seeded row
              (Seeds/38_GLAccountDefaults.sql must run before this
              constraint can succeed on a populated database -- both are
              applied together).
==============================================================================*/
USE SIS_V1;
GO

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

/*------------------------------------------------------------------------------
  GLAccount : Chart of accounts. One row per account code any posting
  pipeline (ERP invoices/receipts today, refunds/credit notes later) can
  reference as a Debit or Credit line.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.GLAccount', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.GLAccount
    (
        GLAccountId    INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_GLAccount PRIMARY KEY,
        AccountCode    NVARCHAR(30)   NOT NULL CONSTRAINT UQ_GLAccount_Code UNIQUE,
        AccountName    NVARCHAR(200)  NOT NULL,
        AccountType    NVARCHAR(20)   NOT NULL
                       CONSTRAINT CK_GLAccount_Type CHECK (AccountType IN (N'Asset',N'Liability',N'Equity',N'Revenue',N'Expense')),
        NormalBalance  NVARCHAR(10)   NOT NULL
                       CONSTRAINT CK_GLAccount_NormalBalance CHECK (NormalBalance IN (N'Debit',N'Credit')),
        Description    NVARCHAR(500)  NULL,
        CreatedBy      NVARCHAR(100)  NOT NULL,
        CreatedDate    DATETIME2      NOT NULL CONSTRAINT DF_GLAccount_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy     NVARCHAR(100)  NULL,
        ModifiedDate   DATETIME2      NULL,
        IsActive       BIT            NOT NULL CONSTRAINT DF_GLAccount_IsActive DEFAULT 1
    );

    CREATE NONCLUSTERED INDEX IX_GLAccount_Type ON dbo.GLAccount (AccountType);
END
GO

/*==============================================================================
  FOREIGN KEYS
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_FeeCategory_GLAccount')
    ALTER TABLE dbo.FeeCategory ADD CONSTRAINT FK_FeeCategory_GLAccount
        FOREIGN KEY (GLAccountCode) REFERENCES dbo.GLAccount (AccountCode);
GO

/*==============================================================================
  VERSION STAMP
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM dbo.SchemaVersion WHERE ScriptNumber = 59)
    INSERT INTO dbo.SchemaVersion (ScriptNumber, ScriptName, AppliedDate, AppliedBy, CreatedBy)
    VALUES (59, N'59_GLAccount', GETUTCDATE(), N'agent', N'agent');
GO

/*
  28_InvoiceRowVersion.sql
  PRD-compliance fix (WP-1.9): dbo.Invoice is named by the PRD as a
  contention-prone table needing optimistic concurrency (concurrent receipt/
  payment allocation can race on PaidAmount/Status), the same reason
  dbo.CourseSection carries RowVersion (see 06_CourseOffering.sql). Invoice
  was missing the column entirely. Adds a SQL Server ROWVERSION (TIMESTAMP)
  column, auto-maintained by the engine on every UPDATE — no backfill needed,
  existing rows get an initial value for free.
*/
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF COL_LENGTH('dbo.Invoice', 'RowVersion') IS NULL
BEGIN
    ALTER TABLE dbo.Invoice ADD RowVersion ROWVERSION NOT NULL;
END
GO

/*==============================================================================
  File      : Seeds/11_LookupCategories.sql
  Purpose   : System-wide lookup categories/values not owned by any single
              module. Currency is the first: referenced by System
              Configuration's org.defaultCurrency policy key and available
              for any future fee/finance screen that needs a currency picker
              rather than a hardcoded "$". Managed thereafter via the
              existing generic Masters Lookups tab (no schema/API changes
              needed — GET/POST/PUT/DELETE /masters/lookups/:categoryCode/values
              already handles any category).
  Notes     : Idempotent (MERGE).
==============================================================================*/
USE SIS_V1;
GO
SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

MERGE dbo.LookupCategory AS tgt
USING (VALUES
    (N'CURRENCY', N'Currency', 1)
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
        (N'OMR', N'Omani Rial (OMR)',  1),
        (N'SAR', N'Saudi Riyal (SAR)', 2),
        (N'USD', N'US Dollar (USD)',   3),
        (N'EUR', N'Euro (EUR)',        4),
        (N'GBP', N'British Pound (GBP)', 5)
      ) v (LookupCode, LookupValue, DisplayOrder)
     WHERE c.CategoryCode = N'CURRENCY'
) AS src (CategoryId, LookupCode, LookupValue, DisplayOrder)
ON tgt.CategoryId = src.CategoryId AND tgt.LookupCode = src.LookupCode
WHEN NOT MATCHED BY TARGET THEN
    INSERT (CategoryId, LookupCode, LookupValue, DisplayOrder, CreatedBy)
    VALUES (src.CategoryId, src.LookupCode, src.LookupValue, src.DisplayOrder, N'seed');
GO

PRINT N'[Seeds/11] Currency lookup category seeded.';
GO

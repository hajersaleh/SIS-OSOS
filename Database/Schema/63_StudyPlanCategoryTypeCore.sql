/*==============================================================================
  File      : 63_StudyPlanCategoryTypeCore.sql
  Module    : Academic Structure - Curriculum Management
  Database  : SIS_V1  (Microsoft SQL Server)
  Purpose   : dbo.StudyPlanCategory.CategoryType's CHECK constraint allowed
              'Track', which the Curriculum Management UI never exposed and no
              seeded data ever used. Replace it with 'Core' so the "Category
              Type" field on the Manage Plan modal can be a closed dropdown
              (Mandatory/Elective/General/Core/Graduation) instead of free
              text, matching how CategoryName values like "Core Requirements"
              already describe this category.
  Notes     : Idempotent. No existing rows use 'Track', so no data migration
              is needed. ASCII-only string literals (sqlcmd codepage rule).
==============================================================================*/
USE SIS_V1;
GO

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_StudyPlanCategory_Type')
BEGIN
    ALTER TABLE dbo.StudyPlanCategory DROP CONSTRAINT CK_StudyPlanCategory_Type;
END
GO

ALTER TABLE dbo.StudyPlanCategory ADD CONSTRAINT CK_StudyPlanCategory_Type
    CHECK (CategoryType IN (N'Mandatory', N'Elective', N'General', N'Core', N'Graduation'));
GO

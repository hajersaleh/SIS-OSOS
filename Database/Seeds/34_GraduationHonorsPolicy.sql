/*==============================================================================
  File      : Seeds/34_GraduationHonorsPolicy.sql
  Purpose   : W8-3 — CGPA thresholds for automatically-computed Latin honors
              at degree conferral. Resolved through the WP-4.3 scope cascade
              (SystemPolicyOverride > SystemPolicy > in-code default), so a
              specific program/faculty/campus can set a stricter threshold.
              Idempotent (MERGE) — never overwrites a value an admin already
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
    (N'graduation.honors.summaCumLaudeMinGPA', N'3.90', N'Decimal', N'Minimum CGPA for Summa Cum Laude at conferral.', N'Graduation'),
    (N'graduation.honors.magnaCumLaudeMinGPA', N'3.70', N'Decimal', N'Minimum CGPA for Magna Cum Laude at conferral.', N'Graduation'),
    (N'graduation.honors.cumLaudeMinGPA',      N'3.50', N'Decimal', N'Minimum CGPA for Cum Laude at conferral.',       N'Graduation')
) AS src (PolicyKey, PolicyValue, DataType, Description, Module)
ON tgt.PolicyKey = src.PolicyKey
WHEN NOT MATCHED BY TARGET THEN
    INSERT (PolicyKey, PolicyValue, DataType, Description, Module, CreatedBy)
    VALUES (src.PolicyKey, src.PolicyValue, src.DataType, src.Description, src.Module, N'seed');
GO

PRINT N'[Seeds/34] Graduation honors CGPA-threshold policy defaults seeded.';
GO

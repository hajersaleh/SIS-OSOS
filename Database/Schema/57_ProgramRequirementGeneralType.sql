/*==============================================================================
  File      : 57_ProgramRequirementGeneralType.sql
  Module    : Admission Management - acceptance conditions per posted program
  Database  : SIS_V1  (Microsoft SQL Server)
  Purpose   : Program-posting staff need to record admission conditions that
              don't fit the 5 machine-evaluable RequirementType values already
              on dbo.ProgramAdmissionRequirement (MinGPA / MinAge /
              RequiredDocument / EnglishScore / Interview) - e.g. "Portfolio
              review", "Foundation year completion", free-text acceptance
              conditions that are informational / manually reviewed. Widen the
              CHECK constraint to add 'General' for this case. No new
              evaluation code is required: evaluateRequirement()'s default
              branch (admission.service.js) already returns NeedsReview for
              any RequirementType it doesn't recognise, which is exactly the
              "manual review" behaviour a General condition needs.
  Notes     : Idempotent. ASCII-only string literals (sqlcmd codepage rule).
==============================================================================*/
USE SIS_V1;
GO

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_ProgramAdmissionRequirement_Type')
BEGIN
    ALTER TABLE dbo.ProgramAdmissionRequirement DROP CONSTRAINT CK_ProgramAdmissionRequirement_Type;
END
GO

ALTER TABLE dbo.ProgramAdmissionRequirement ADD CONSTRAINT CK_ProgramAdmissionRequirement_Type
    CHECK (RequirementType IN (N'MinGPA', N'MinAge', N'RequiredDocument', N'EnglishScore', N'Interview', N'General'));
GO

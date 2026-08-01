/*==============================================================================
  File      : Seeds/31_AdvisoryLoadBalancingPolicy.sql
  Purpose   : W7-4 — the cap `advisory.bulkAutoAssignAdvisors` (advisory.service.js)
              never lets a single advisor's active-advisee count exceed,
              resolved through the WP-4.3 SystemPolicy scope cascade so a
              Campus/Program override can raise or lower it later.
==============================================================================*/
USE SIS_V1;
GO
SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO
MERGE dbo.SystemPolicy AS tgt
USING (VALUES
    (N'advisory.maxAdviseesPerAdvisor', N'25', N'Int', N'Advisory',
     N'Maximum active advisees a single advisor may be auto-assigned before bulk auto-assignment moves on to the next least-loaded advisor.')
) AS src (PolicyKey, PolicyValue, DataType, Module, Description)
ON tgt.PolicyKey = src.PolicyKey
WHEN NOT MATCHED BY TARGET THEN
    INSERT (PolicyKey, PolicyValue, DataType, Module, Description, CreatedBy)
    VALUES (src.PolicyKey, src.PolicyValue, src.DataType, src.Module, src.Description, N'seed');
GO
PRINT N'[Seeds/31] advisory.maxAdviseesPerAdvisor seeded.';
GO

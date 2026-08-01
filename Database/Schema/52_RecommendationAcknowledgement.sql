/*==============================================================================
  File      : Schema/52_RecommendationAcknowledgement.sql
  Purpose   : W7-5 — track whether a STUDENT has actually seen an advisor's
              recommendation, distinct from the advisor's own Status
              (Open/InProgress/Completed/Dismissed) workflow.
==============================================================================*/
USE SIS_V1;
GO
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.AdvisorRecommendation') AND name = 'AcknowledgedDate')
BEGIN
    ALTER TABLE dbo.AdvisorRecommendation ADD AcknowledgedDate DATETIME2 NULL;
END
GO

PRINT N'[Schema/52] AdvisorRecommendation.AcknowledgedDate applied.';
GO

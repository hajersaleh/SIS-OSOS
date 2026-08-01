/*==============================================================================
  File      : Seeds/32_RecommendationCreatedNotification.sql
  Purpose   : W7-5 — notifies a student when an advisor creates a new
              recommendation (previously nothing told them one existed at
              all, so "acknowledgement" had no natural trigger). Idempotent
              MERGE, following Seeds/09's pattern for this same module.
==============================================================================*/
USE SIS_V1;
GO
SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

MERGE dbo.NotificationTemplate AS tgt
USING (VALUES
    (N'ADV-RECOMMENDATION', N'Advisor Recommendation', N'InSystem',
     N'New recommendation from your advisor',
     N'Your advisor has recommended: {{RecommendationType}} - {{Details}}')
) AS src (TemplateCode, TemplateName, Channel, Subject, Body)
ON tgt.TemplateCode = src.TemplateCode AND tgt.Channel = src.Channel AND tgt.Language = N'en'
WHEN NOT MATCHED BY TARGET THEN
    INSERT (TemplateCode, TemplateName, Channel, Language, Subject, Body, CreatedBy)
    VALUES (src.TemplateCode, src.TemplateName, src.Channel, N'en', src.Subject, src.Body, N'seed');
GO

MERGE dbo.NotificationRule AS tgt
USING (VALUES
    (N'ADVISOR_RECOMMENDATION_CREATED', N'ADV-RECOMMENDATION', N'["InSystem"]', N'EntityOwner', N'Advisory')
) AS src (EventCode, TemplateCode, Channels, RecipientResolver, Category)
ON tgt.EventCode = src.EventCode AND tgt.TemplateCode = src.TemplateCode
WHEN NOT MATCHED BY TARGET THEN
    INSERT (EventCode, TemplateCode, Channels, RecipientResolver, Category, CreatedBy)
    VALUES (src.EventCode, src.TemplateCode, src.Channels, src.RecipientResolver, src.Category, N'seed');
GO

PRINT N'[Seeds/32] ADVISOR_RECOMMENDATION_CREATED notification seeded.';
GO

/*==============================================================================
  File      : Seeds/30_ConditionalOfferNotification.sql
  Purpose   : W7-2 — notifies an applicant when a registrar resolves their
              Conditional offer's outstanding conditions (Met/NotMet).
  Notes     : Idempotent MERGE, following Seeds/29's pattern. EntityOwner
              resolver — the service passes an explicit recipients array.
              ASCII punctuation only (bug-039).
==============================================================================*/
USE SIS_V1;
GO
SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

MERGE dbo.NotificationTemplate AS tgt
USING (VALUES
    (N'ADM-OFFER-CONDITIONS-RESOLVED', N'Offer Conditions Resolved', N'InSystem',
     N'Your offer conditions have been reviewed',
     N'The conditions on your offer {{OfferNumber}} have been reviewed: {{ConditionsStatus}}. {{Notes}}'),
    (N'ADM-OFFER-CONDITIONS-RESOLVED', N'Offer Conditions Resolved', N'Email',
     N'Your offer conditions have been reviewed',
     N'<p>The conditions on your offer <strong>{{OfferNumber}}</strong> have been reviewed: <strong>{{ConditionsStatus}}</strong>.</p><p>{{Notes}}</p>')
) AS src (TemplateCode, TemplateName, Channel, Subject, Body)
ON tgt.TemplateCode = src.TemplateCode AND tgt.Channel = src.Channel AND tgt.Language = N'en'
WHEN NOT MATCHED BY TARGET THEN
    INSERT (TemplateCode, TemplateName, Channel, Language, Subject, Body, CreatedBy)
    VALUES (src.TemplateCode, src.TemplateName, src.Channel, N'en', src.Subject, src.Body, N'seed');
GO

MERGE dbo.NotificationRule AS tgt
USING (VALUES
    (N'ADM_OFFER_CONDITIONS_RESOLVED', N'ADM-OFFER-CONDITIONS-RESOLVED', N'["InSystem","Email"]', N'EntityOwner', N'Admissions')
) AS src (EventCode, TemplateCode, Channels, RecipientResolver, Category)
ON tgt.EventCode = src.EventCode AND tgt.TemplateCode = src.TemplateCode
WHEN NOT MATCHED BY TARGET THEN
    INSERT (EventCode, TemplateCode, Channels, RecipientResolver, Category, CreatedBy)
    VALUES (src.EventCode, src.TemplateCode, src.Channels, src.RecipientResolver, src.Category, N'seed');
GO

PRINT N'[Seeds/30] Conditional-offer conditions-resolved notification seeded.';
GO

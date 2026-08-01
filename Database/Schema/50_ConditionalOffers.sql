/*==============================================================================
  File      : Schema/50_ConditionalOffers.sql
  Purpose   : W7-2 — conditional admission offers. dbo.OfferLetter already had
              a ConditionalNotes text column (04_Admission.sql) that nothing
              ever wrote to; this adds the actual OfferType + resolution state
              so an offer can be conditional and the enrollment path can
              branch on whether its conditions have been cleared.
  Notes     : OfferType default 'Unconditional' preserves every existing real
              offer's behavior unchanged. ConditionsStatus is NULL for
              Unconditional offers (no condition to track) and 'Pending' at
              issuance for Conditional ones, resolved later to 'Met'/'NotMet'
              by a registrar via admission.service.js#resolveOfferConditions.
==============================================================================*/
USE SIS_V1;
GO
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.OfferLetter') AND name = 'OfferType')
BEGIN
    ALTER TABLE dbo.OfferLetter ADD
        OfferType NVARCHAR(20) NOT NULL
            CONSTRAINT DF_OfferLetter_OfferType DEFAULT (N'Unconditional')
            CONSTRAINT CK_OfferLetter_OfferType CHECK (OfferType IN (N'Unconditional', N'Conditional'));
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.OfferLetter') AND name = 'ConditionsStatus')
BEGIN
    ALTER TABLE dbo.OfferLetter ADD
        ConditionsStatus NVARCHAR(20) NULL
            CONSTRAINT CK_OfferLetter_ConditionsStatus CHECK (ConditionsStatus IN (N'Pending', N'Met', N'NotMet'));
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.OfferLetter') AND name = 'ConditionsResolvedDate')
BEGIN
    ALTER TABLE dbo.OfferLetter ADD ConditionsResolvedDate DATETIME2 NULL;
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.OfferLetter') AND name = 'ConditionsResolvedBy')
BEGIN
    ALTER TABLE dbo.OfferLetter ADD ConditionsResolvedBy NVARCHAR(100) NULL;
END
GO

PRINT N'[Schema/50] OfferLetter conditional-offer columns applied.';
GO

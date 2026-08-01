/*==============================================================================
  File      : Seeds/12_SystemPolicyDefaults.sql
  Purpose   : Default rows for dbo.SystemPolicy (System Configuration module).
              Two groups:
                - Organization branding (name/theme/locale/currency) — new,
                  purely additive.
                - Academic standing thresholds — these keys were already read
                  by grading.service.js's evaluateAcademicStanding() via
                  hardcoded in-code fallbacks; seeding them here just makes
                  the CURRENT effective values visible/editable instead of
                  only ever living as a magic number in application code.
  Notes     : Idempotent (MERGE) — never overwrites a value an admin already
              changed via the System Configuration screen.
==============================================================================*/
USE SIS_V1;
GO
SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

MERGE dbo.SystemPolicy AS tgt
USING (VALUES
    (N'org.name',               N'SIS University',  N'String',  N'Institution display name shown across the portal.',                    N'Organization'),
    (N'org.themePrimaryColor',  N'#1e3a5f',          N'String',  N'Primary brand color (hex). Applied to the sidebar and header.',        N'Organization'),
    (N'org.themeSecondaryColor',N'#c8922a',          N'String',  N'Secondary/accent brand color (hex).',                                 N'Organization'),
    (N'org.timezone',           N'Asia/Riyadh',      N'String',  N'Default institution timezone (IANA name).',                            N'Organization'),
    (N'org.dateFormat',         N'DD/MM/YYYY',       N'String',  N'Default date display format.',                                         N'Organization'),
    (N'org.defaultCurrency',    N'SAR',              N'String',  N'Default currency code, from the Masters > Lookups > Currency list.',   N'Organization'),
    (N'standing.warningCgpa',   N'2.25',             N'Decimal', N'CGPA at/above which a student is in Good Standing.',                   N'Academic'),
    (N'standing.probationCgpa',N'2.00',              N'Decimal', N'CGPA at/above which a student is on Warning rather than Probation.',   N'Academic'),
    (N'standing.suspensionAfter', N'2',              N'Int',     N'Consecutive terms in academic difficulty before Suspension.',          N'Academic'),
    (N'standing.dismissalAfter',  N'3',              N'Int',     N'Consecutive terms in academic difficulty before Dismissal.',           N'Academic')
) AS src (PolicyKey, PolicyValue, DataType, Description, Module)
ON tgt.PolicyKey = src.PolicyKey
WHEN NOT MATCHED BY TARGET THEN
    INSERT (PolicyKey, PolicyValue, DataType, Description, Module, CreatedBy)
    VALUES (src.PolicyKey, src.PolicyValue, src.DataType, src.Description, src.Module, N'seed');
GO

PRINT N'[Seeds/12] System policy defaults seeded.';
GO

/*==============================================================================
  File      : Seeds/13_SystemPolicyBrandingAssets.sql
  Purpose   : Additional dbo.SystemPolicy rows for uploaded branding assets
              (institution logo, login page background). Values start NULL —
              populated by POST /admin/system/branding/{logo,login-background}
              once an admin uploads an image via System Configuration.
  Notes     : Idempotent (MERGE) — never overwrites a value an admin already set.
==============================================================================*/
USE SIS_V1;
GO
SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

MERGE dbo.SystemPolicy AS tgt
USING (VALUES
    (N'org.logoUrl',            NULL, N'String', N'Institution logo - shown in the sidebar, login screen, and report headers.', N'Organization'),
    (N'org.loginBackgroundUrl', NULL, N'String', N'Background image for the login screen.',                                    N'Organization')
) AS src (PolicyKey, PolicyValue, DataType, Description, Module)
ON tgt.PolicyKey = src.PolicyKey
WHEN NOT MATCHED BY TARGET THEN
    INSERT (PolicyKey, PolicyValue, DataType, Description, Module, CreatedBy)
    VALUES (src.PolicyKey, src.PolicyValue, src.DataType, src.Description, src.Module, N'seed');
GO

PRINT N'[Seeds/13] Branding asset policy keys seeded.';
GO

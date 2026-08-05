/*==============================================================================
  File      : Seeds/45_UserAccountCreatedNotification.sql
  Purpose   : Template-driven notification for new AppUser account creation
              (System Administration module). Data-only: the engine resolves
              EventCode -> rule -> template at runtime; no notification is
              hardcoded. Delivers the one-time temporary password by Email so
              a newly created user (admin/staff/faculty) can log in without
              the creating admin having to relay the password out of band.
  Notes     : Idempotent (MERGE). Email channel; recipient is the ExplicitList
              email supplied by the caller (services/user-admin.service.js).
              Mirrors Seeds/02_AdmissionNotifications.sql's pattern.
==============================================================================*/
USE SIS_V1;
GO

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

MERGE dbo.NotificationTemplate AS tgt
USING (VALUES
    (N'USR-ACCOUNT-CREATED', N'User Account Created', N'Email', N'Your SIS account has been created',
     N'<p>Dear {{FullName}},</p><p>An account has been created for you on the Student Information System.</p><p>Username: <strong>{{Username}}</strong><br/>Temporary password: <strong>{{TemporaryPassword}}</strong></p><p>You will be required to change this password when you first log in.</p>')
) AS src (TemplateCode, TemplateName, Channel, Subject, Body)
ON tgt.TemplateCode = src.TemplateCode AND tgt.Channel = src.Channel AND tgt.Language = N'en'
WHEN NOT MATCHED BY TARGET THEN
    INSERT (TemplateCode, TemplateName, Channel, Language, Subject, Body, CreatedBy)
    VALUES (src.TemplateCode, src.TemplateName, src.Channel, N'en', src.Subject, src.Body, N'seed');
GO

MERGE dbo.NotificationRule AS tgt
USING (VALUES
    (N'USR_ACCOUNT_CREATED', N'USR-ACCOUNT-CREATED', N'["Email"]', N'ExplicitList', N'Users')
) AS src (EventCode, TemplateCode, Channels, RecipientResolver, Category)
ON tgt.EventCode = src.EventCode AND tgt.TemplateCode = src.TemplateCode
WHEN NOT MATCHED BY TARGET THEN
    INSERT (EventCode, TemplateCode, Channels, RecipientResolver, Category, CreatedBy)
    VALUES (src.EventCode, src.TemplateCode, src.Channels, src.RecipientResolver, src.Category, N'seed');
GO

PRINT N'[Seeds/45] User account-created notification template + rule seeded.';
GO

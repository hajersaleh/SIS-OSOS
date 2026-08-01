/*==============================================================================
  File      : Seeds/09_AdvisoryAppointmentNotifications.sql
  Purpose   : Template-driven notifications for Advisory (Phase 16) and
              Appointment (Phase 17) modules.
  Notes     : Idempotent (MERGE).
==============================================================================*/
USE SIS_V1;
GO
SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

MERGE dbo.NotificationTemplate AS tgt
USING (VALUES
    (N'ADV-ASSIGNED', N'Advisor Assigned', N'InSystem', N'Advisor assigned',
     N'An advisor has been assigned to you ({{Role}}).'),
    (N'ADV-SESSION',  N'Advising Session Logged', N'InSystem', N'Advising session recorded',
     N'A {{SessionType}} advising session with {{AdvisorName}} on {{SessionDate}} has been recorded.'),
    (N'APT-BOOKED',    N'Appointment Booked', N'InSystem', N'Appointment booked',
     N'Appointment {{AppointmentNumber}} on {{AppointmentDate}} has been requested and is pending confirmation.'),
    (N'APT-CONFIRMED', N'Appointment Confirmed', N'InSystem', N'Appointment confirmed',
     N'Your appointment {{AppointmentNumber}} with {{StaffName}} has been confirmed.'),
    (N'APT-CANCELLED', N'Appointment Cancelled', N'InSystem', N'Appointment cancelled',
     N'Your appointment {{AppointmentNumber}} with {{StaffName}} has been cancelled.')
) AS src (TemplateCode, TemplateName, Channel, Subject, Body)
ON tgt.TemplateCode = src.TemplateCode AND tgt.Channel = src.Channel AND tgt.Language = N'en'
WHEN NOT MATCHED BY TARGET THEN
    INSERT (TemplateCode, TemplateName, Channel, Language, Subject, Body, CreatedBy)
    VALUES (src.TemplateCode, src.TemplateName, src.Channel, N'en', src.Subject, src.Body, N'seed');
GO

MERGE dbo.NotificationRule AS tgt
USING (VALUES
    (N'ADVISOR_ASSIGNED',         N'ADV-ASSIGNED',   N'["InSystem"]', N'EntityOwner', N'Advisory'),
    (N'ADVISING_SESSION_LOGGED',  N'ADV-SESSION',    N'["InSystem"]', N'EntityOwner', N'Advisory'),
    (N'APPOINTMENT_BOOKED',       N'APT-BOOKED',     N'["InSystem"]', N'EntityOwner', N'Appointments'),
    (N'APPOINTMENT_CONFIRMED',    N'APT-CONFIRMED',  N'["InSystem"]', N'EntityOwner', N'Appointments'),
    (N'APPOINTMENT_CANCELLED',    N'APT-CANCELLED',  N'["InSystem"]', N'EntityOwner', N'Appointments')
) AS src (EventCode, TemplateCode, Channels, RecipientResolver, Category)
ON tgt.EventCode = src.EventCode AND tgt.TemplateCode = src.TemplateCode
WHEN NOT MATCHED BY TARGET THEN
    INSERT (EventCode, TemplateCode, Channels, RecipientResolver, Category, CreatedBy)
    VALUES (src.EventCode, src.TemplateCode, src.Channels, src.RecipientResolver, src.Category, N'seed');
GO

PRINT N'[Seeds/09] Advisory + Appointment notification templates/rules seeded.';
GO

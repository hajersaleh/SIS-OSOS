/*==============================================================================
  File      : Seeds/17_AppointmentReminderNotifications.sql
  Purpose   : Template-driven notifications for Appointment Reminders
              (WP-3.7 — T-24h / T-1h checkpoints fired by
              modules/appointments/appointmentReminder.job.js).
  Notes     : Idempotent (MERGE). Pattern copied from
              Seeds/09_AdvisoryAppointmentNotifications.sql.
==============================================================================*/
USE SIS_V1;
GO
SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

MERGE dbo.NotificationTemplate AS tgt
USING (VALUES
    (N'APT-REMIND-T24H', N'Appointment Reminder (24h)', N'InSystem', N'Appointment reminder — tomorrow',
     N'Reminder: your appointment {{AppointmentNumber}} with {{StaffName}} is scheduled for {{AppointmentDate}} at {{StartTime}} (in about 24 hours).'),
    (N'APT-REMIND-T1H',  N'Appointment Reminder (1h)',  N'InSystem', N'Appointment reminder — starting soon',
     N'Reminder: your appointment {{AppointmentNumber}} with {{StaffName}} starts at {{StartTime}} today (in about 1 hour).')
) AS src (TemplateCode, TemplateName, Channel, Subject, Body)
ON tgt.TemplateCode = src.TemplateCode AND tgt.Channel = src.Channel AND tgt.Language = N'en'
WHEN NOT MATCHED BY TARGET THEN
    INSERT (TemplateCode, TemplateName, Channel, Language, Subject, Body, CreatedBy)
    VALUES (src.TemplateCode, src.TemplateName, src.Channel, N'en', src.Subject, src.Body, N'seed');
GO

MERGE dbo.NotificationRule AS tgt
USING (VALUES
    (N'APT_REMINDER_T24H', N'APT-REMIND-T24H', N'["InSystem"]', N'ExplicitList', N'Appointments'),
    (N'APT_REMINDER_T1H',  N'APT-REMIND-T1H',  N'["InSystem"]', N'ExplicitList', N'Appointments')
) AS src (EventCode, TemplateCode, Channels, RecipientResolver, Category)
ON tgt.EventCode = src.EventCode AND tgt.TemplateCode = src.TemplateCode
WHEN NOT MATCHED BY TARGET THEN
    INSERT (EventCode, TemplateCode, Channels, RecipientResolver, Category, CreatedBy)
    VALUES (src.EventCode, src.TemplateCode, src.Channels, src.RecipientResolver, src.Category, N'seed');
GO

PRINT N'[Seeds/17] Appointment reminder (T-24h/T-1h) notification templates/rules seeded.';
GO

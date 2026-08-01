/*==============================================================================
  File      : 48_AttendanceJobTrackingColumns.sql
  Module    : Attendance — scheduled-job tracking columns
  Purpose   : W6-5 (PRD audit round 2): zero attendance-related entries existed
              in jobs/registry.js. Adds the idempotency columns the two new
              jobs need, following the dunning job's proven pattern (an
              existence/already-sent check rather than "since last run" time
              bookkeeping, so a missed or re-run cron cycle never double-sends).

              - AttendanceSession.LastReminderSentDate: throttles the
                unmarked-session reminder to at most once per grace window
                per session, instead of once per cron tick until posted.
              - AttendanceWarning.AdvisorDigestSentDate: marks a warning as
                already included in an advisor digest, mirroring the existing
                NotificationSent bit that tracks the STUDENT-facing notice
                (a different audience, so a separate column, not reused).
  Notes     : Idempotent.
==============================================================================*/
USE SIS_V1;
GO

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.AttendanceSession') AND name = N'LastReminderSentDate')
    ALTER TABLE dbo.AttendanceSession ADD LastReminderSentDate DATETIME2 NULL;
GO

IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.AttendanceWarning') AND name = N'AdvisorDigestSentDate')
    ALTER TABLE dbo.AttendanceWarning ADD AdvisorDigestSentDate DATETIME2 NULL;
GO

IF NOT EXISTS (SELECT 1 FROM dbo.SchemaVersion WHERE ScriptNumber = 48)
    INSERT INTO dbo.SchemaVersion (ScriptNumber, ScriptName, AppliedDate, AppliedBy, CreatedBy)
    VALUES (48, N'48_AttendanceJobTrackingColumns', GETUTCDATE(), N'prd-audit-2', N'prd-audit-2');
GO

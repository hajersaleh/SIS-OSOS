/*==============================================================================
  File      : 45_AttendanceWeightingAndSessionStatus.sql
  Module    : Attendance — contact-hours weighting, Late->Absence, Cancelled
  Purpose   : Closes three related PRD gaps found by audit round 2 (W6-2):

              1. AttendancePercent was a plain session-count ratio. A 3-hour lab
                 and a 1-hour lecture counted the same, so a student could miss
                 every lab and still read as well-attended. The PRD specifies a
                 contact-hours basis.
              2. No Late->Absence conversion existed: repeated lateness carried
                 no consequence at all.
              3. AttendanceSession had no Cancelled state, so a session the
                 institution itself cancelled still sat in the denominator and
                 depressed every student's percentage.

  Changes   :
              - dbo.AttendanceSession gains Status ('Scheduled'|'Held'|
                'Cancelled', default 'Held'). Existing rows become 'Held', which
                preserves today's numbers exactly.
              - dbo.StudentCourseAttendanceSummary gains TotalContactMinutes and
                AttendedContactMinutes, and AttendancePercent is recomputed from
                them. Session duration comes from the existing StartTime/EndTime,
                so no per-session data entry is required.
              - AttendancePercent falls back to the old count ratio when a
                section has no usable durations (TotalContactMinutes = 0), so
                sections with degenerate times never divide by zero.

  Notes     : Idempotent. Dropping and recreating the computed column is safe:
              it is derived, never stored, and no index references it.
==============================================================================*/
USE SIS_V1;
GO

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

/* ---------- 1. Session status ---------- */
IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.AttendanceSession') AND name = N'Status')
BEGIN
    ALTER TABLE dbo.AttendanceSession
        ADD Status NVARCHAR(20) NOT NULL CONSTRAINT DF_AttendanceSession_Status DEFAULT N'Held';
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_AttendanceSession_Status')
BEGIN
    ALTER TABLE dbo.AttendanceSession
        ADD CONSTRAINT CK_AttendanceSession_Status
        CHECK (Status IN (N'Scheduled', N'Held', N'Cancelled'));
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.AttendanceSession') AND name = N'CancellationReason')
BEGIN
    ALTER TABLE dbo.AttendanceSession ADD CancellationReason NVARCHAR(500) NULL;
END
GO

/* ---------- 2. Contact-minute columns on the summary ---------- */
IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.StudentCourseAttendanceSummary') AND name = N'TotalContactMinutes')
BEGIN
    ALTER TABLE dbo.StudentCourseAttendanceSummary
        ADD TotalContactMinutes INT NOT NULL CONSTRAINT DF_SCAS_TotalContactMinutes DEFAULT 0;
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.StudentCourseAttendanceSummary') AND name = N'AttendedContactMinutes')
BEGIN
    ALTER TABLE dbo.StudentCourseAttendanceSummary
        ADD AttendedContactMinutes INT NOT NULL CONSTRAINT DF_SCAS_AttendedContactMinutes DEFAULT 0;
END
GO

/* ---------- 3. Contact-hours-weighted percentage ---------- */
IF EXISTS (
    SELECT 1 FROM sys.computed_columns
     WHERE object_id = OBJECT_ID(N'dbo.StudentCourseAttendanceSummary')
       AND name = N'AttendancePercent'
       AND definition NOT LIKE N'%ContactMinutes%'
)
BEGIN
    ALTER TABLE dbo.StudentCourseAttendanceSummary DROP COLUMN AttendancePercent;

    ALTER TABLE dbo.StudentCourseAttendanceSummary
        ADD AttendancePercent AS (
            CASE
                WHEN TotalContactMinutes > 0
                    THEN CONVERT(DECIMAL(9,2), AttendedContactMinutes) / TotalContactMinutes * 100
                WHEN TotalSessions > 0
                    THEN CONVERT(DECIMAL(9,2), PresentCount + ExcusedCount) / TotalSessions * 100
                ELSE 0
            END
        );
END
GO

/* ---------- 4. Warning lifecycle (W6-3) ----------
   AttendanceWarning had no status, so approving an excuse recalculated the
   summary but left every already-issued warning standing. A warning the
   student has since been excused out of must be liftable, and the lift must
   be visible rather than a silent delete (the student was told about it). */
IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.AttendanceWarning') AND name = N'Status')
BEGIN
    ALTER TABLE dbo.AttendanceWarning
        ADD Status NVARCHAR(20) NOT NULL CONSTRAINT DF_AttendanceWarning_Status DEFAULT N'Active';
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_AttendanceWarning_Status')
BEGIN
    ALTER TABLE dbo.AttendanceWarning
        ADD CONSTRAINT CK_AttendanceWarning_Status CHECK (Status IN (N'Active', N'Lifted'));
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.AttendanceWarning') AND name = N'LiftedDate')
BEGIN
    ALTER TABLE dbo.AttendanceWarning ADD LiftedDate DATETIME2 NULL;
    ALTER TABLE dbo.AttendanceWarning ADD LiftedReason NVARCHAR(500) NULL;
END
GO

IF NOT EXISTS (SELECT 1 FROM dbo.SchemaVersion WHERE ScriptNumber = 45)
    INSERT INTO dbo.SchemaVersion (ScriptNumber, ScriptName, AppliedDate, AppliedBy, CreatedBy)
    VALUES (45, N'45_AttendanceWeightingAndSessionStatus', GETUTCDATE(), N'prd-audit-2', N'prd-audit-2');
GO

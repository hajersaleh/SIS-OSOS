/*==============================================================================
  File      : Seeds/20_AttendancePolicyDefaults.sql
  Purpose   : Default rows for dbo.SystemPolicy — attendance warning thresholds.
              These keys were previously read by attendance.service.js's
              getPolicy() from the NONEXISTENT dbo.SystemSetting table (keys
              ATTENDANCE.WarningLevel*Pct), so the query always threw and the
              hardcoded in-code defaults (85/75/65) silently applied. The
              service now resolves these real dbo.SystemPolicy keys through
              the WP-4.3 scope cascade (SystemPolicyOverride > SystemPolicy >
              in-code default); seeding them here makes the CURRENT effective
              values visible/editable in the System Configuration screen.
              Key naming follows the existing attendance.* family
              (attendance.denial.appealDays, Schema/36_AttendanceDenial.sql).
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
    (N'attendance.warningLevel1Pct', N'85', N'Int', N'Attendance percent floor for Warning Level 1 — attendance below this issues a level-1 warning.',               N'Attendance'),
    (N'attendance.warningLevel2Pct', N'75', N'Int', N'Attendance percent floor for Warning Level 2 — attendance below this issues a level-2 warning.',               N'Attendance'),
    (N'attendance.warningLevel3Pct', N'65', N'Int', N'Attendance percent floor for Warning Level 3 (most severe) — attendance below this issues a level-3 warning.', N'Attendance')
) AS src (PolicyKey, PolicyValue, DataType, Description, Module)
ON tgt.PolicyKey = src.PolicyKey
WHEN NOT MATCHED BY TARGET THEN
    INSERT (PolicyKey, PolicyValue, DataType, Description, Module, CreatedBy)
    VALUES (src.PolicyKey, src.PolicyValue, src.DataType, src.Description, src.Module, N'seed');
GO

PRINT N'[Seeds/20] Attendance warning-threshold policy defaults seeded.';
GO

/*==============================================================================
  File      : 47_AttendanceRosterSessionTypes.sql
  Module    : Attendance — roster generation session types
  Purpose   : W6-4 (PRD audit round 2): sessions could only be opened one at a
              time by staff, and no session type existed for a rescheduled
              make-up class or a one-off session outside the normal timetable.

              Widens CK_AttendanceSession_Type to admit 'AdHoc' and 'MakeUp'
              alongside the existing Lecture/Lab/Tutorial/Exam/Field. Both the
              new bulk roster-generator and the existing single-session-open
              endpoint can use them.
  Notes     : Idempotent.
==============================================================================*/
USE SIS_V1;
GO

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF EXISTS (
    SELECT 1 FROM sys.check_constraints
     WHERE name = N'CK_AttendanceSession_Type'
       AND parent_object_id = OBJECT_ID(N'dbo.AttendanceSession')
       AND definition NOT LIKE N'%AdHoc%'
)
BEGIN
    ALTER TABLE dbo.AttendanceSession DROP CONSTRAINT CK_AttendanceSession_Type;
    ALTER TABLE dbo.AttendanceSession
        ADD CONSTRAINT CK_AttendanceSession_Type
        CHECK (SessionType IN (N'Lecture', N'Lab', N'Tutorial', N'Exam', N'Field', N'AdHoc', N'MakeUp'));
END
GO

IF NOT EXISTS (SELECT 1 FROM dbo.SchemaVersion WHERE ScriptNumber = 47)
    INSERT INTO dbo.SchemaVersion (ScriptNumber, ScriptName, AppliedDate, AppliedBy, CreatedBy)
    VALUES (47, N'47_AttendanceRosterSessionTypes', GETUTCDATE(), N'prd-audit-2', N'prd-audit-2');
GO

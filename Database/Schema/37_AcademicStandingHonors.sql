/*==============================================================================
  File      : 37_AcademicStandingHonors.sql
  Module    : Assessment & Grading — Academic Standing: Honors List + Reinstated
              (WP-4.1)
  Database  : SIS_V1  (Microsoft SQL Server)
  Purpose   : Extends dbo.StudentStandingHistory.AcademicStanding (created by
              08_Assessment_Grading.sql) with two additional values consumed by
              backend/src/assessment/services/grading.service.js's
              evaluateAcademicStanding():
                - 'Honors'     : CumulativeGPA >= standing.honorsCgpa (new policy
                                 below), computed instead of 'GoodStanding'.
                - 'Reinstated' : one-time transitional marker stamped when a
                                 student climbs out of Probation/Suspension/
                                 Dismissal back to GoodStanding/Honors — the row
                                 for THIS evaluation records 'Reinstated' rather
                                 than the underlying GoodStanding/Honors value;
                                 the following semester, if still good, evaluates
                                 as GoodStanding/Honors again as normal.
              SQL Server has no ALTER CHECK, so the existing
              CK_StudentStandingHistory_Standing constraint is dropped and
              recreated with the expanded value list.
  Notes     : Idempotent (IF EXISTS / IF NOT MATCHED checks) — safe to re-run.
              Next free schema number at authoring time: 35 and 36 were both
              already claimed twice each this wave (GradeIncompleteDeadline /
              IntegrityException / TeachingLoadPolicy = 35; AttendanceDenial /
              ExamDepth = 36), so this file takes 37 per the WP-4.1 task brief.
              Seeds one new dbo.SystemPolicy row: 'standing.honorsCgpa' (3.5),
              following the exact MERGE pattern used by
              Seeds/12_SystemPolicyDefaults.sql so it never overwrites a value
              an admin already edited via System Configuration.
==============================================================================*/
USE SIS_V1;
GO

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

/*------------------------------------------------------------------------------
  Expand CK_StudentStandingHistory_Standing to allow 'Honors' and 'Reinstated'
  alongside the five existing values. Drop + recreate is required because SQL
  Server does not support ALTER CHECK on an existing constraint definition.
------------------------------------------------------------------------------*/
IF EXISTS (
    SELECT 1 FROM sys.check_constraints
     WHERE name = N'CK_StudentStandingHistory_Standing'
       AND parent_object_id = OBJECT_ID(N'dbo.StudentStandingHistory')
)
    ALTER TABLE dbo.StudentStandingHistory DROP CONSTRAINT CK_StudentStandingHistory_Standing;
GO

ALTER TABLE dbo.StudentStandingHistory
    ADD CONSTRAINT CK_StudentStandingHistory_Standing CHECK (AcademicStanding IN
        (N'GoodStanding',N'Warning',N'Probation',N'Suspension',N'Dismissal',N'Honors',N'Reinstated'));
GO

/*------------------------------------------------------------------------------
  Policy seed : CGPA threshold at/above which a student in Good Standing is
  instead classified 'Honors'. Read defensively (num() fallback) by
  evaluateAcademicStanding(), same pattern as the four pre-existing
  standing.* policy keys.
------------------------------------------------------------------------------*/
MERGE dbo.SystemPolicy AS tgt
USING (VALUES
    (N'standing.honorsCgpa', N'3.50', N'Decimal', N'CGPA at/above which a student in Good Standing is classified Honors.', N'Academic')
) AS src (PolicyKey, PolicyValue, DataType, Description, Module)
ON tgt.PolicyKey = src.PolicyKey
WHEN NOT MATCHED BY TARGET THEN
    INSERT (PolicyKey, PolicyValue, DataType, Description, Module, CreatedBy)
    VALUES (src.PolicyKey, src.PolicyValue, src.DataType, src.Description, src.Module, N'wp4.1-agent');
GO

/*==============================================================================
  VERSION STAMP
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM dbo.SchemaVersion WHERE ScriptNumber = 37)
    INSERT INTO dbo.SchemaVersion (ScriptNumber, ScriptName, AppliedDate, AppliedBy, CreatedBy)
    VALUES (37, N'37_AcademicStandingHonors', GETUTCDATE(), N'wp4.1-agent', N'wp4.1-agent');
GO

PRINT N'[Schema/37] Academic standing Honors/Reinstated values + standing.honorsCgpa policy seeded.';
GO

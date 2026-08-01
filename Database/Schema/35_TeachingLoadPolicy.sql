/*==============================================================================
  File      : 35_TeachingLoadPolicy.sql
  Module    : Timetable & Teaching-Load Depth (WP-3.3)
  Database  : SIS_V1  (Microsoft SQL Server)
  Purpose   : Policy defaults consumed by the teaching-load engine
              (registration.repository.js#recalcTeachingLoad):
                - load.standardCredits    : the target/standard teaching load.
                - load.maxOverloadCredits : the hard cap; assigning a lecturer
                  past this value is rejected unless the caller explicitly
                  passes approveOverload=true and holds TIMETABLE:APPROVE.
  Notes     : dbo.TeachingLoadRecord and dbo.Lecturer already exist (created by
              06_CourseOffering.sql) — verified column-by-column against the
              live database before writing the repository layer; nothing to
              create here. This script only adds the two SystemPolicy rows,
              idempotently (MERGE), following the exact pattern used by
              Seeds/12_SystemPolicyDefaults.sql so it never overwrites a value
              an admin already edited via System Configuration.
==============================================================================*/
USE SIS_V1;
GO

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

MERGE dbo.SystemPolicy AS tgt
USING (VALUES
    (N'load.standardCredits',    N'15', N'Int', N'Standard/target teaching load in credit hours per staff member per semester.', N'Timetable'),
    (N'load.maxOverloadCredits', N'21', N'Int', N'Maximum teaching load in credit hours a lecturer may be assigned without explicit overload approval (TIMETABLE:APPROVE).', N'Timetable')
) AS src (PolicyKey, PolicyValue, DataType, Description, Module)
ON tgt.PolicyKey = src.PolicyKey
WHEN NOT MATCHED BY TARGET THEN
    INSERT (PolicyKey, PolicyValue, DataType, Description, Module, CreatedBy)
    VALUES (src.PolicyKey, src.PolicyValue, src.DataType, src.Description, src.Module, N'db-designer');
GO

/*==============================================================================
  VERSION STAMP
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM dbo.SchemaVersion WHERE ScriptNumber = 35)
    INSERT INTO dbo.SchemaVersion (ScriptNumber, ScriptName, AppliedDate, AppliedBy, CreatedBy)
    VALUES (35, N'35_TeachingLoadPolicy', GETUTCDATE(), N'db-designer', N'db-designer');
GO

PRINT N'[35] Teaching load policy defaults seeded.';
GO

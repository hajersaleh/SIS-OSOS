/*==============================================================================
  File      : 49_ConcurrentPrerequisiteAutoDrop.sql
  Module    : Registration — in-progress prerequisites + auto-drop (W6-7)
  Purpose   : Audit round 2 found only "already-passed" prerequisites were
              supported, with no way for a student to enroll in a course while
              concurrently taking its prerequisite, and no safety net if that
              in-progress prerequisite is later failed.

  Changes   :
              - CoursePrerequisite.AllowConcurrent: per-relationship opt-in.
                Defaults to 0 (FALSE) so every existing curriculum keeps its
                current strict already-passed behaviour with zero migration
                risk; a registrar marks specific relationships concurrent-
                allowed deliberately, course by course.
              - StudentCourseEnrollment.PrerequisiteOverrideCourseId: set by
                usp_Registration_EnrollStudent only when a prerequisite gate
                was satisfied via the concurrent branch (an in-progress
                enrollment, not an already-passed one). NULL for every normal
                enrollment. This is what the auto-drop job scans for — it
                never has to re-derive "was this admitted provisionally",
                the enrollment row states it directly.

  Notes     : Idempotent. FK is ON DELETE NO ACTION (default) — a course that
              was once a concurrent prerequisite is not expected to be hard-
              deleted (this project soft-deletes throughout).
==============================================================================*/
USE SIS_V1;
GO

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.CoursePrerequisite') AND name = N'AllowConcurrent')
    ALTER TABLE dbo.CoursePrerequisite
        ADD AllowConcurrent BIT NOT NULL CONSTRAINT DF_CoursePrerequisite_AllowConcurrent DEFAULT 0;
GO

IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.StudentCourseEnrollment') AND name = N'PrerequisiteOverrideCourseId')
    ALTER TABLE dbo.StudentCourseEnrollment ADD PrerequisiteOverrideCourseId INT NULL;
GO

IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_StudentCourseEnrollment_PrereqOverride')
    ALTER TABLE dbo.StudentCourseEnrollment ADD CONSTRAINT FK_StudentCourseEnrollment_PrereqOverride
        FOREIGN KEY (PrerequisiteOverrideCourseId) REFERENCES dbo.Course (CourseId);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_StudentCourseEnrollment_PrereqOverride' AND object_id = OBJECT_ID(N'dbo.StudentCourseEnrollment'))
    CREATE NONCLUSTERED INDEX IX_StudentCourseEnrollment_PrereqOverride
        ON dbo.StudentCourseEnrollment (PrerequisiteOverrideCourseId)
        WHERE PrerequisiteOverrideCourseId IS NOT NULL;
GO

IF NOT EXISTS (SELECT 1 FROM dbo.SchemaVersion WHERE ScriptNumber = 49)
    INSERT INTO dbo.SchemaVersion (ScriptNumber, ScriptName, AppliedDate, AppliedBy, CreatedBy)
    VALUES (49, N'49_ConcurrentPrerequisiteAutoDrop', GETUTCDATE(), N'prd-audit-2', N'prd-audit-2');
GO

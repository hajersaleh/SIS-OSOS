/*==============================================================================
  File      : Seeds/24_ExamSchedulingPolicy.sql
  Purpose   : Policy default for the exam-scheduling conflict engine (W6-1).

              exams.maxPerDayPerStudent caps how many exams a single student may
              be scheduled to sit on one calendar day. Two is the common
              registrar rule; a faculty or program can tighten (or loosen) it
              through SystemPolicyOverride, since grading.service.js resolves the
              key via the scope cascade rather than reading SystemPolicy flat.

  Notes     : Idempotent MERGE, matching 12_SystemPolicyDefaults.sql's style.
              ASCII punctuation only (bug-039).
==============================================================================*/
USE SIS_V1;
GO
SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

MERGE dbo.SystemPolicy AS tgt
USING (VALUES
    (N'exams.maxPerDayPerStudent', N'2', N'Int', N'Assessment',
     N'Maximum number of exams a student may sit on one calendar day.')
) AS src (PolicyKey, PolicyValue, DataType, Module, Description)
ON tgt.PolicyKey = src.PolicyKey
WHEN NOT MATCHED BY TARGET THEN
    INSERT (PolicyKey, PolicyValue, DataType, Module, Description, CreatedBy)
    VALUES (src.PolicyKey, src.PolicyValue, src.DataType, src.Module, src.Description, N'seed');
GO

PRINT N'[Seeds/24] Exam scheduling policy default seeded.';
GO

/*==============================================================================
  File      : Seeds/43_StudyPlanCoreCourses.sql
  Purpose   : Real curriculum structure (StudyPlanCategory + StudyPlanCourse)
              for this dev DB's one IsCurrent StudyPlan (StudyPlanId 3, BSc
              Cyber Security). Every StudyPlanCourse row in this database was
              previously zero (table completely empty) — the cohort mandatory-
              course clash check (W6-6, registration.repository.js#findSlot
              Conflicts' cohortHit query) and the demand-forecast
              "cohortOnPlan" formula component (preregistration.service.js)
              both depend on real IsCore=1 rows at a shared SuggestedSemester
              and had no data to ever positively exercise (PRD TTB-A-04 /
              TTB-A-03 gap found during the 2026-07-30 regression-test round).
  Notes     : Idempotent. Categories via MERGE; courses via INSERT ... WHERE
              NOT EXISTS against the real UQ_StudyPlanCourse(StudyPlanId,
              CourseId) constraint. CS101(2)+MATH101(3) are deliberately both
              Core at SuggestedSemester=1 — this dev DB already has real
              CourseOffering/CourseSection/TimetableSlot rows for both in
              SemesterId=1 (OfferingId 1/2), giving the cohort-clash check a
              genuine already-scheduled fixture to test against.
==============================================================================*/
USE SIS_V1;
GO
SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

DECLARE @StudyPlanId INT = 3; -- BSc Cyber Security, IsCurrent = 1

MERGE dbo.StudyPlanCategory AS tgt
USING (VALUES
    (@StudyPlanId, N'Core Requirements', N'Mandatory', 15, 1),
    (@StudyPlanId, N'General Education',  N'General',    4, 2),
    (@StudyPlanId, N'Free Electives',     N'Elective',   7, 3)
) AS src (StudyPlanId, CategoryName, CategoryType, RequiredCreditHours, DisplayOrder)
ON tgt.StudyPlanId = src.StudyPlanId AND tgt.CategoryName = src.CategoryName
WHEN NOT MATCHED BY TARGET THEN
    INSERT (StudyPlanId, CategoryName, CategoryType, RequiredCreditHours, DisplayOrder, CreatedBy)
    VALUES (src.StudyPlanId, src.CategoryName, src.CategoryType, src.RequiredCreditHours, src.DisplayOrder, N'seed');
GO

DECLARE @StudyPlanId INT = 3;
DECLARE @CoreId INT = (SELECT CategoryId FROM dbo.StudyPlanCategory WHERE StudyPlanId = @StudyPlanId AND CategoryName = N'Core Requirements');
DECLARE @GenEdId INT = (SELECT CategoryId FROM dbo.StudyPlanCategory WHERE StudyPlanId = @StudyPlanId AND CategoryName = N'General Education');
DECLARE @ElectiveId INT = (SELECT CategoryId FROM dbo.StudyPlanCategory WHERE StudyPlanId = @StudyPlanId AND CategoryName = N'Free Electives');

INSERT INTO dbo.StudyPlanCourse (CategoryId, StudyPlanId, CourseId, SuggestedSemester, IsCore, CreatedBy)
SELECT x.CategoryId, @StudyPlanId, x.CourseId, x.SuggestedSemester, x.IsCore, N'seed'
FROM (VALUES
    -- CourseId 2 = CS101, 3 = MATH101, 4 = CS201, 5 = PHYS101, 6 = ENG101, 7 = STAT101, 8 = HIST101, 9 = GEO101, 10 = ART101
    (@CoreId,     2,  1, 1),  -- CS101   term 1, core
    (@CoreId,     3,  1, 1),  -- MATH101 term 1, core (deliberately same term as CS101 for the cohort-clash fixture)
    (@GenEdId,    6,  1, 1),  -- ENG101  term 1, core (required gen-ed)
    (@CoreId,     4,  2, 1),  -- CS201   term 2, core
    (@CoreId,     7,  2, 1),  -- STAT101 term 2, core
    (@CoreId,     5,  3, 1),  -- PHYS101 term 3, core
    (@ElectiveId, 8,  4, 0),  -- HIST101 term 4, elective
    (@ElectiveId, 9,  4, 0),  -- GEO101  term 4, elective
    (@ElectiveId, 10, 4, 0)   -- ART101  term 4, elective
) AS x (CategoryId, CourseId, SuggestedSemester, IsCore)
WHERE NOT EXISTS (
    SELECT 1 FROM dbo.StudyPlanCourse existing
     WHERE existing.StudyPlanId = @StudyPlanId AND existing.CourseId = x.CourseId
);
GO

PRINT N'[Seeds/43] StudyPlanCategory + StudyPlanCourse curriculum seeded for StudyPlanId 3 (BSc Cyber Security).';
GO

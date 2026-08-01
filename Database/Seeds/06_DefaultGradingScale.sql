/*==============================================================================
  File      : Seeds/06_DefaultGradingScale.sql
  Purpose   : Institution-wide default grading scale (standard US 4.0 letter
              scale) so the Assessment/Grading module (Phase 8) has a scale to
              resolve percentages against — computeAndSaveFinalGrades and
              approveGradeChange both hard-require at least one IsDefault=1 scale.
  Notes     : Idempotent (MERGE). Scoped scales (per faculty/program) can be
              added later via the admin UI without touching this seed.
==============================================================================*/
USE SIS_V1;
GO
SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

DECLARE @scaleId INT;

SELECT @scaleId = ScaleId FROM dbo.GradingScale WHERE IsDefault = 1 AND IsActive = 1;

IF @scaleId IS NULL
BEGIN
    INSERT INTO dbo.GradingScale (ScaleName, FacultyId, ProgramId, IsDefault, CreatedBy)
    VALUES (N'Standard 4.0 Scale', NULL, NULL, 1, N'seed');
    SET @scaleId = SCOPE_IDENTITY();
END

MERGE dbo.GradingScaleGrade AS tgt
USING (VALUES
    (N'A',  93.00, 100.00, 4.00, 1, N'Excellent',   1),
    (N'A-', 90.00,  92.99, 3.70, 1, N'Excellent',   2),
    (N'B+', 87.00,  89.99, 3.30, 1, N'Very Good',   3),
    (N'B',  83.00,  86.99, 3.00, 1, N'Good',        4),
    (N'B-', 80.00,  82.99, 2.70, 1, N'Good',        5),
    (N'C+', 77.00,  79.99, 2.30, 1, N'Satisfactory',6),
    (N'C',  73.00,  76.99, 2.00, 1, N'Satisfactory',7),
    (N'C-', 70.00,  72.99, 1.70, 1, N'Satisfactory',8),
    (N'D+', 67.00,  69.99, 1.30, 1, N'Poor',         9),
    (N'D',  63.00,  66.99, 1.00, 1, N'Poor',        10),
    (N'D-', 60.00,  62.99, 0.70, 1, N'Poor',        11),
    (N'F',   0.00,  59.99, 0.00, 0, N'Fail',        12)
) AS src (LetterGrade, MinPercent, MaxPercent, GradePoints, IsPassing, Description, DisplayOrder)
ON tgt.ScaleId = @scaleId AND tgt.LetterGrade = src.LetterGrade
WHEN NOT MATCHED BY TARGET THEN
    INSERT (ScaleId, LetterGrade, MinPercent, MaxPercent, GradePoints, IsPassing, Description, DisplayOrder, CreatedBy)
    VALUES (@scaleId, src.LetterGrade, src.MinPercent, src.MaxPercent, src.GradePoints, src.IsPassing, src.Description, src.DisplayOrder, N'seed');

PRINT N'[Seeds/06] Default grading scale seeded (ScaleId=' + CAST(@scaleId AS NVARCHAR(10)) + N').';
GO

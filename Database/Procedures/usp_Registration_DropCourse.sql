/*==============================================================================
  File      : usp_Registration_DropCourse.sql
  Purpose   : Window-aware drop (PRD Phase 5 §6): within the add/drop window the
              enrollment becomes 'Dropped' (no transcript trace); after add/drop
              but before the withdrawal deadline it becomes 'Withdrawn'
              (transcript W, grade handling in Phase 10); after the withdrawal
              deadline it is blocked. Seat is released in both cases.
              Null deadlines = window open (dev/config-pending semantics).
==============================================================================*/
USE SIS_V1;
GO
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

CREATE OR ALTER PROCEDURE dbo.usp_Registration_DropCourse
    @StudentId  INT,
    @SectionId  INT,
    @Actor      NVARCHAR(100),
    @Outcome    NVARCHAR(20) OUTPUT   -- 'Dropped' | 'Withdrawn'
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    BEGIN TRANSACTION;

    DECLARE @SemesterId INT, @AddDropDeadline DATE, @WithdrawalDeadline DATE,
            @Today DATE = CAST(GETUTCDATE() AS DATE), @Now DATETIME2 = GETUTCDATE();

    SELECT @SemesterId = e.SemesterId
      FROM dbo.StudentCourseEnrollment e
     WHERE e.StudentId = @StudentId AND e.CourseSectionId = @SectionId
       AND e.Status = N'Enrolled' AND e.IsActive = 1;

    IF @SemesterId IS NULL
    BEGIN
        ROLLBACK; RAISERROR(N'REG-E-011: No active enrollment found for this student and section.', 16, 1); RETURN;
    END

    SELECT @AddDropDeadline = AddDropDeadline, @WithdrawalDeadline = WithdrawalDeadline
      FROM dbo.Semester WHERE SemesterId = @SemesterId;

    IF @AddDropDeadline IS NULL OR @Today <= @AddDropDeadline
        SET @Outcome = N'Dropped';
    ELSE IF @WithdrawalDeadline IS NULL OR @Today <= @WithdrawalDeadline
        SET @Outcome = N'Withdrawn';
    ELSE
    BEGIN
        ROLLBACK; RAISERROR(N'REG-E-012: The withdrawal deadline for this semester has passed.', 16, 1); RETURN;
    END

    UPDATE dbo.StudentCourseEnrollment
       SET Status = @Outcome,
           WithdrawalDate = CASE WHEN @Outcome = N'Withdrawn' THEN @Now ELSE WithdrawalDate END,
           FinalGrade = CASE WHEN @Outcome = N'Withdrawn' THEN N'W' ELSE FinalGrade END,
           IsCountedInGPA = CASE WHEN @Outcome = N'Withdrawn' THEN 0 ELSE IsCountedInGPA END,
           ModifiedBy = @Actor, ModifiedDate = @Now
     WHERE StudentId = @StudentId AND CourseSectionId = @SectionId AND Status = N'Enrolled';

    /* Release the seat (never below zero) */
    UPDATE dbo.CourseSection
       SET EnrolledCount = CASE WHEN EnrolledCount > 0 THEN EnrolledCount - 1 ELSE 0 END,
           ModifiedBy = @Actor, ModifiedDate = @Now
     WHERE SectionId = @SectionId;

    COMMIT TRANSACTION;
END
GO

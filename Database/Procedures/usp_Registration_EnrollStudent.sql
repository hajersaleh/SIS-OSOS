/*==============================================================================
  File      : usp_Registration_EnrollStudent.sql
  Purpose   : Atomic course enrollment (PRD Phase 5 §6 hot path). One
              transaction performs every gate and the seat commit:
                1. student active + no registration-blocking hold
                2. section/offering open, semester registration window (if set)
                3. duplicate section / duplicate course in the term
                4. prerequisites passed OR (W6-7) in-progress where the
                   relationship is explicitly AllowConcurrent
                5. credit-load ceiling (Program.MaxCreditHoursPerSem)
                6. timetable clash against the student's enrolled sections
                7. seat check-and-increment (EnrolledCount < MaxCapacity)
                8. insert enrollment — or REACTIVATE a Dropped/Withdrawn row
                   (UQ_StudentCourseEnrollment makes re-insert impossible)
  Errors    : RAISERROR 16 with stable prefixes REG-E-xxx; the service maps
              them to HTTP problem responses.

  W6-7      : When gate 4 is satisfied ONLY via an in-progress (not yet
              graded) enrollment in an AllowConcurrent=1 prerequisite, the new
              enrollment's PrerequisiteOverrideCourseId records which course
              that was. jobs/modules/registration/inProgressPrerequisiteAutoDrop
              .job.js scans for exactly these rows and auto-drops the downstream
              enrollment if the prerequisite is later failed (IsPassed = 0).
==============================================================================*/
USE SIS_V1;
GO
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

CREATE OR ALTER PROCEDURE dbo.usp_Registration_EnrollStudent
    @StudentId      INT,
    @SectionId      INT,
    @Actor          NVARCHAR(100),
    @EnrollmentId   INT OUTPUT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    BEGIN TRANSACTION;

    DECLARE @CourseId INT, @SemesterId INT, @CourseCredits INT,
            @MaxCredits INT, @CurrentCredits INT, @Now DATETIME2 = GETUTCDATE(),
            @ConcurrentPrereqCourseId INT = NULL;

    /* 1. Student gate */
    IF NOT EXISTS (SELECT 1 FROM dbo.Student
                    WHERE StudentId = @StudentId AND IsActive = 1 AND CurrentStatus = N'Active')
    BEGIN
        ROLLBACK; RAISERROR(N'REG-E-001: Student is not active or does not exist.', 16, 1); RETURN;
    END
    IF EXISTS (SELECT 1 FROM dbo.StudentHold
                WHERE StudentId = @StudentId AND IsActive = 1
                  AND PreventRegistration = 1 AND ReleasedDate IS NULL)
    BEGIN
        ROLLBACK; RAISERROR(N'REG-E-002: A hold on the student record blocks registration.', 16, 1); RETURN;
    END

    /* 2. Section/offering/window gate */
    SELECT @CourseId = co.CourseId, @SemesterId = co.SemesterId
      FROM dbo.CourseSection cs
      JOIN dbo.CourseOffering co ON co.OfferingId = cs.OfferingId AND co.IsActive = 1 AND co.IsOpen = 1
     WHERE cs.SectionId = @SectionId AND cs.IsActive = 1;

    IF @CourseId IS NULL
    BEGIN
        ROLLBACK; RAISERROR(N'REG-E-003: Section not found, inactive, or its offering is closed.', 16, 1); RETURN;
    END

    IF EXISTS (SELECT 1 FROM dbo.Semester
                WHERE SemesterId = @SemesterId
                  AND (   (RegistrationOpenDate  IS NOT NULL AND @Now < RegistrationOpenDate)
                       OR (RegistrationCloseDate IS NOT NULL AND @Now > RegistrationCloseDate)))
    BEGIN
        ROLLBACK; RAISERROR(N'REG-E-004: The registration window for this semester is closed.', 16, 1); RETURN;
    END

    /* 3. Duplicate gates */
    IF EXISTS (SELECT 1 FROM dbo.StudentCourseEnrollment
                WHERE StudentId = @StudentId AND CourseSectionId = @SectionId
                  AND Status = N'Enrolled' AND IsActive = 1)
    BEGIN
        ROLLBACK; RAISERROR(N'REG-E-005: Student is already enrolled in this section.', 16, 1); RETURN;
    END
    IF EXISTS (SELECT 1
                 FROM dbo.StudentCourseEnrollment e
                 JOIN dbo.CourseSection cs2 ON cs2.SectionId = e.CourseSectionId
                 JOIN dbo.CourseOffering co2 ON co2.OfferingId = cs2.OfferingId
                WHERE e.StudentId = @StudentId AND e.SemesterId = @SemesterId
                  AND e.Status = N'Enrolled' AND e.IsActive = 1
                  AND co2.CourseId = @CourseId)
    BEGIN
        ROLLBACK; RAISERROR(N'REG-E-006: Student is already enrolled in another section of this course.', 16, 1); RETURN;
    END

    /* 4. Prerequisites: every active prerequisite must have a passed attempt,
          OR — where the relationship is explicitly AllowConcurrent — a
          currently in-progress (Enrolled, not yet graded) attempt. */
    IF EXISTS (SELECT 1
                 FROM dbo.CoursePrerequisite pr
                WHERE pr.CourseId = @CourseId AND pr.IsActive = 1
                  AND pr.PrerequisiteType = N'Prerequisite'
                  AND NOT EXISTS (SELECT 1
                                    FROM dbo.StudentCourseEnrollment pe
                                    JOIN dbo.CourseSection pcs ON pcs.SectionId = pe.CourseSectionId
                                    JOIN dbo.CourseOffering pco ON pco.OfferingId = pcs.OfferingId
                                   WHERE pe.StudentId = @StudentId AND pe.IsActive = 1
                                     AND pco.CourseId = pr.PrerequisiteCourseId
                                     AND ( pe.IsPassed = 1
                                           OR (pr.AllowConcurrent = 1 AND pe.Status = N'Enrolled') )))
    BEGIN
        ROLLBACK; RAISERROR(N'REG-E-007: Course prerequisites are not satisfied.', 16, 1); RETURN;
    END

    /* Record which prerequisite (if any) this enrollment relies on being
       in-progress rather than already passed, so the auto-drop job can act if
       it is later failed. Only true in-progress cases are tagged (IsPassed
       still NULL) — a prerequisite the student already passed never sets this,
       even when AllowConcurrent = 1 on that relationship. */
    SELECT TOP 1 @ConcurrentPrereqCourseId = pr.PrerequisiteCourseId
      FROM dbo.CoursePrerequisite pr
      JOIN dbo.StudentCourseEnrollment pe ON pe.StudentId = @StudentId AND pe.IsActive = 1
      JOIN dbo.CourseSection pcs ON pcs.SectionId = pe.CourseSectionId
      JOIN dbo.CourseOffering pco ON pco.OfferingId = pcs.OfferingId AND pco.CourseId = pr.PrerequisiteCourseId
     WHERE pr.CourseId = @CourseId AND pr.IsActive = 1 AND pr.PrerequisiteType = N'Prerequisite'
       AND pr.AllowConcurrent = 1 AND pe.Status = N'Enrolled' AND pe.IsPassed IS NULL;

    /* 5. Credit-load ceiling from the student's program */
    SELECT @CourseCredits = c.CreditHours FROM dbo.Course c WHERE c.CourseId = @CourseId;
    SELECT @MaxCredits = p.MaxCreditHoursPerSem
      FROM dbo.Student s JOIN dbo.Program p ON p.ProgramId = s.ProgramId
     WHERE s.StudentId = @StudentId;
    SELECT @CurrentCredits = COALESCE(SUM(c.CreditHours), 0)
      FROM dbo.StudentCourseEnrollment e
      JOIN dbo.CourseSection cs3 ON cs3.SectionId = e.CourseSectionId
      JOIN dbo.CourseOffering co3 ON co3.OfferingId = cs3.OfferingId
      JOIN dbo.Course c ON c.CourseId = co3.CourseId
     WHERE e.StudentId = @StudentId AND e.SemesterId = @SemesterId
       AND e.Status = N'Enrolled' AND e.IsActive = 1;

    IF @MaxCredits IS NOT NULL AND (@CurrentCredits + COALESCE(@CourseCredits, 0)) > @MaxCredits
    BEGIN
        ROLLBACK; RAISERROR(N'REG-E-008: Enrollment would exceed the maximum credit load for the term.', 16, 1); RETURN;
    END

    /* 6. Timetable clash: overlapping active slots on the same day */
    IF EXISTS (SELECT 1
                 FROM dbo.TimetableSlot new_s
                 JOIN dbo.StudentCourseEnrollment e ON e.StudentId = @StudentId
                        AND e.SemesterId = @SemesterId AND e.Status = N'Enrolled' AND e.IsActive = 1
                 JOIN dbo.TimetableSlot cur_s ON cur_s.SectionId = e.CourseSectionId AND cur_s.IsActive = 1
                WHERE new_s.SectionId = @SectionId AND new_s.IsActive = 1
                  AND cur_s.DayOfWeek = new_s.DayOfWeek
                  AND cur_s.StartTime < new_s.EndTime
                  AND new_s.StartTime < cur_s.EndTime)
    BEGIN
        ROLLBACK; RAISERROR(N'REG-E-009: The section clashes with the student''s current timetable.', 16, 1); RETURN;
    END

    /* 7. Seat check-and-increment (atomic; RCSI + UPDATE lock serialize takers) */
    UPDATE dbo.CourseSection
       SET EnrolledCount = EnrolledCount + 1,
           ModifiedBy = @Actor, ModifiedDate = @Now
     WHERE SectionId = @SectionId AND EnrolledCount < MaxCapacity;

    IF @@ROWCOUNT = 0
    BEGIN
        ROLLBACK; RAISERROR(N'REG-E-010: The section is full.', 16, 1); RETURN;
    END

    /* 8. Insert or reactivate (unique StudentId+SectionId) */
    IF EXISTS (SELECT 1 FROM dbo.StudentCourseEnrollment
                WHERE StudentId = @StudentId AND CourseSectionId = @SectionId)
    BEGIN
        UPDATE dbo.StudentCourseEnrollment
           SET Status = N'Enrolled', EnrollmentDate = @Now, WithdrawalDate = NULL,
               FinalGrade = NULL, GradePoints = NULL, IsPassed = NULL, IsActive = 1,
               PrerequisiteOverrideCourseId = @ConcurrentPrereqCourseId,
               ModifiedBy = @Actor, ModifiedDate = @Now
         WHERE StudentId = @StudentId AND CourseSectionId = @SectionId;
        SELECT @EnrollmentId = EnrollmentId FROM dbo.StudentCourseEnrollment
         WHERE StudentId = @StudentId AND CourseSectionId = @SectionId;
    END
    ELSE
    BEGIN
        INSERT INTO dbo.StudentCourseEnrollment
            (StudentId, CourseSectionId, SemesterId, Status, PrerequisiteOverrideCourseId, CreatedBy)
        VALUES (@StudentId, @SectionId, @SemesterId, N'Enrolled', @ConcurrentPrereqCourseId, @Actor);
        SET @EnrollmentId = SCOPE_IDENTITY();
    END

    COMMIT TRANSACTION;
END
GO

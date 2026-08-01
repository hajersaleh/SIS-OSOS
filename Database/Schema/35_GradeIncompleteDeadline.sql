/*==============================================================================
  File      : 35_GradeIncompleteDeadline.sql
  Module    : Admission / Academic Records — Offer + Incomplete-Grade
              Auto-Expiry Jobs (WP-3.6)
  Database  : SIS_V1  (Microsoft SQL Server)
  Purpose   : Additive migration supporting two scheduled jobs:
                1. Offer-letter auto-expiry (dbo.OfferLetter) — no schema
                   change required, see note below.
                2. Incomplete-grade ('I') auto-expiry on
                   dbo.StudentCourseEnrollment — adds the IncompleteDeadline
                   column the job reads/writes.
  Depends   : 04 (dbo.OfferLetter), 05 (dbo.StudentCourseEnrollment).
  Notes     : Idempotent. Every check is guarded so re-running this script is safe.

  WHY THIS IS NEEDED:
    dbo.OfferLetter.Status already carries CK_OfferLetter_Status allowing
    N'Issued', N'Accepted', N'Declined', N'Expired', N'Revoked' (see
    Schema/04_Admission.sql) — 'Expired' is already a valid status, so the
    offer-expiry job needs NO constraint change here. This file is a no-op
    for OfferLetter and is documented as such rather than silently omitted.

    dbo.StudentCourseEnrollment has no column to track when an 'I' (Incomplete)
    FinalGrade must resolve to a failing grade. Adding IncompleteDeadline lets
    the incomplete-grade-expiry job (a) backfill a deadline for existing
    Incomplete rows off a configurable dbo.SystemPolicy resolve-window, (b)
    warn students T-7 days out, and (c) auto-expire to 'F' after the deadline.
==============================================================================*/
USE SIS_V1;
GO

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

/*------------------------------------------------------------------------------
  dbo.OfferLetter.Status — CK_OfferLetter_Status already allows 'Expired'.
  No ALTER needed; guarded no-op check kept for documentation/traceability.
------------------------------------------------------------------------------*/
IF NOT EXISTS (
    SELECT 1
      FROM sys.check_constraints cc
      JOIN sys.tables t ON t.object_id = cc.parent_object_id
     WHERE t.name = N'OfferLetter'
       AND cc.name = N'CK_OfferLetter_Status'
       AND cc.definition LIKE N'%Expired%'
)
BEGIN
    RAISERROR(N'CK_OfferLetter_Status does not allow ''Expired'' — manual review required before running the offer-expiry job.', 16, 1);
END
ELSE
BEGIN
    PRINT N'[Schema/35] dbo.OfferLetter.Status already allows ''Expired'' — no ALTER required.';
END
GO

/*------------------------------------------------------------------------------
  dbo.StudentCourseEnrollment.IncompleteDeadline
------------------------------------------------------------------------------*/
IF NOT EXISTS (
    SELECT 1 FROM sys.columns
     WHERE object_id = OBJECT_ID(N'dbo.StudentCourseEnrollment')
       AND name = N'IncompleteDeadline'
)
BEGIN
    ALTER TABLE dbo.StudentCourseEnrollment ADD IncompleteDeadline DATE NULL;
    PRINT N'[Schema/35] Added dbo.StudentCourseEnrollment.IncompleteDeadline.';
END
ELSE
BEGIN
    PRINT N'[Schema/35] dbo.StudentCourseEnrollment.IncompleteDeadline already exists — skipped.';
END
GO

/*------------------------------------------------------------------------------
  Supporting index: the incomplete-grade-expiry job scans by FinalGrade +
  IncompleteDeadline on every run (backfill / warning / expiry passes).
------------------------------------------------------------------------------*/
IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
     WHERE name = N'IX_StudentCourseEnrollment_IncompleteDeadline'
       AND object_id = OBJECT_ID(N'dbo.StudentCourseEnrollment')
)
BEGIN
    CREATE NONCLUSTERED INDEX IX_StudentCourseEnrollment_IncompleteDeadline
        ON dbo.StudentCourseEnrollment (FinalGrade, IncompleteDeadline)
        INCLUDE (StudentId, SemesterId)
        WHERE IsActive = 1;
    PRINT N'[Schema/35] Created IX_StudentCourseEnrollment_IncompleteDeadline.';
END
ELSE
BEGIN
    PRINT N'[Schema/35] IX_StudentCourseEnrollment_IncompleteDeadline already exists — skipped.';
END
GO

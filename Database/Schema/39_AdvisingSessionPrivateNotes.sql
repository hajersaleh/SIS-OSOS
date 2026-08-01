/* ============================================================================
   39_AdvisingSessionPrivateNotes.sql
   PRD ADV-B-02: advising sessions must separate the student-visible summary
   from advisor-only private notes. The original 18_Notifications_Advisory_
   Appointments.sql collapsed both into a single Notes column that student
   self-service reads exposed. Notes stays as the student-visible summary;
   PrivateNotes is advisor/staff-only and is never projected on student reads.
   ============================================================================ */
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF NOT EXISTS (
  SELECT 1 FROM sys.columns
   WHERE object_id = OBJECT_ID(N'dbo.AdvisingSession') AND name = N'PrivateNotes'
)
BEGIN
  ALTER TABLE dbo.AdvisingSession ADD PrivateNotes NVARCHAR(MAX) NULL;
END
GO

/*
  24_DocumentReview.sql
  Adds a tri-state review workflow to dbo.ApplicantDocument so staff can
  reject an inappropriate document (with a reason) in addition to the
  existing verify/pending states, and soft-delete a document (IsActive
  already exists on the table for this).
*/
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF COL_LENGTH('dbo.ApplicantDocument', 'ReviewStatus') IS NULL
BEGIN
    ALTER TABLE dbo.ApplicantDocument ADD ReviewStatus NVARCHAR(20) NOT NULL
        CONSTRAINT DF_ApplicantDocument_ReviewStatus DEFAULT ('Pending');
END
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.check_constraints WHERE name = 'CK_ApplicantDocument_ReviewStatus'
)
BEGIN
    ALTER TABLE dbo.ApplicantDocument ADD CONSTRAINT CK_ApplicantDocument_ReviewStatus
        CHECK (ReviewStatus IN ('Pending', 'Verified', 'Rejected'));
END
GO

IF COL_LENGTH('dbo.ApplicantDocument', 'RejectionReason') IS NULL
BEGIN
    ALTER TABLE dbo.ApplicantDocument ADD RejectionReason NVARCHAR(500) NULL;
END
GO

-- Backfill: rows already marked IsVerified = 1 become ReviewStatus = 'Verified'.
UPDATE dbo.ApplicantDocument SET ReviewStatus = 'Verified' WHERE IsVerified = 1 AND ReviewStatus = 'Pending';
GO

/*
  28_TranscriptVerification.sql
  WP-1.7 — Transcript Public QR Verification (STU-A-04)

  dbo.TranscriptIssueLog records every transcript issuance but has no
  verification-code column, so there is no way for a third party (employer,
  another institution) to confirm a printed/PDF transcript was genuinely
  issued by scanning a QR code. This adds a unique, sparsely-populated
  VerificationCode and backfills existing rows so already-issued transcripts
  become verifiable too.
*/
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF COL_LENGTH('dbo.TranscriptIssueLog', 'VerificationCode') IS NULL
BEGIN
    ALTER TABLE dbo.TranscriptIssueLog ADD VerificationCode NVARCHAR(40) NULL;
END
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes WHERE name = N'UQ_TranscriptIssueLog_VerificationCode'
      AND object_id = OBJECT_ID(N'dbo.TranscriptIssueLog')
)
BEGIN
    -- Filtered unique index: NULLs (rows issued before this migration that
    -- haven't been backfilled yet, if any slip through) don't collide.
    CREATE UNIQUE NONCLUSTERED INDEX UQ_TranscriptIssueLog_VerificationCode
        ON dbo.TranscriptIssueLog (VerificationCode)
        WHERE VerificationCode IS NOT NULL;
END
GO

-- Backfill: every existing active log row gets a code so past issuances are
-- verifiable too. Uses NEWID() for a cheap, collision-safe one-time backfill;
-- new rows going forward get a crypto-random code from the application layer.
UPDATE dbo.TranscriptIssueLog
   SET VerificationCode = N'TRX-' + UPPER(REPLACE(CONVERT(NVARCHAR(36), NEWID()), '-', ''))
 WHERE VerificationCode IS NULL AND IsActive = 1;
GO

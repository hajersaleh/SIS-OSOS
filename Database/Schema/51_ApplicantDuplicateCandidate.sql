/*==============================================================================
  File      : Schema/51_ApplicantDuplicateCandidate.sql
  Purpose   : W7-3 — a review queue of suspected duplicate applicants,
              detected by a shared NationalId/PassportNumber (04_Admission.sql
              already indexes NationalId for exactly this lookup, but nothing
              read it until now).
  Notes     : ApplicantId/MatchedApplicantId are always written in canonical
              (lower id, higher id) order by the application layer, so the
              unique constraint below can't be bypassed by flagging the same
              pair in reverse.
==============================================================================*/
USE SIS_V1;
GO
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF OBJECT_ID(N'dbo.ApplicantDuplicateCandidate', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.ApplicantDuplicateCandidate
    (
        CandidateId         INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_ApplicantDuplicateCandidate PRIMARY KEY,
        ApplicantId          INT             NOT NULL,
        MatchedApplicantId   INT             NOT NULL,
        MatchReason          NVARCHAR(50)    NOT NULL,
        Status               NVARCHAR(20)    NOT NULL
                              CONSTRAINT DF_ApplicantDuplicateCandidate_Status DEFAULT (N'Pending')
                              CONSTRAINT CK_ApplicantDuplicateCandidate_Status CHECK (Status IN (N'Pending', N'Merged', N'Dismissed')),
        DetectedDate         DATETIME2       NOT NULL CONSTRAINT DF_ApplicantDuplicateCandidate_DetectedDate DEFAULT (GETUTCDATE()),
        ResolvedBy           NVARCHAR(100)   NULL,
        ResolvedDate         DATETIME2       NULL,
        ResolutionNotes      NVARCHAR(500)   NULL,
        CreatedBy            NVARCHAR(100)   NOT NULL,
        CreatedDate          DATETIME2       NOT NULL CONSTRAINT DF_ApplicantDuplicateCandidate_CreatedDate DEFAULT (GETUTCDATE()),
        ModifiedBy           NVARCHAR(100)   NULL,
        ModifiedDate         DATETIME2       NULL,
        IsActive             BIT             NOT NULL CONSTRAINT DF_ApplicantDuplicateCandidate_IsActive DEFAULT (1),
        CONSTRAINT FK_ApplicantDuplicateCandidate_Applicant FOREIGN KEY (ApplicantId) REFERENCES dbo.Applicant (ApplicantId),
        CONSTRAINT FK_ApplicantDuplicateCandidate_MatchedApplicant FOREIGN KEY (MatchedApplicantId) REFERENCES dbo.Applicant (ApplicantId),
        CONSTRAINT UQ_ApplicantDuplicateCandidate_Pair UNIQUE (ApplicantId, MatchedApplicantId)
    );
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_ApplicantDuplicateCandidate_Status' AND object_id = OBJECT_ID(N'dbo.ApplicantDuplicateCandidate'))
    CREATE NONCLUSTERED INDEX IX_ApplicantDuplicateCandidate_Status ON dbo.ApplicantDuplicateCandidate (Status) WHERE IsActive = 1;
GO

PRINT N'[Schema/51] ApplicantDuplicateCandidate table applied.';
GO

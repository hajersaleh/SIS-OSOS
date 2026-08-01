/*==============================================================================
  File      : Seeds/26_PrivacyRegistryAndConsentTypes.sql
  Purpose   : Populate dbo.SensitiveColumn - the single list of which columns
              carry PII and how erasure must treat each one (W5-2).

              ErasureAction is dictated by the real schema, not by preference:
                Null      - the column is nullable, so erasure clears it.
                Overwrite - the column is NOT NULL, so erasure must write a
                            non-identifying placeholder instead.
                Retain    - deliberately kept: needed for statutory records or
                            for the row to remain linkable.

              Student.FullName and Applicant.FullName are COMPUTED columns and
              are therefore absent from this list entirely: they cannot be
              written, and they re-derive automatically once FirstName/LastName
              are overwritten (attempting an UPDATE on them throws Msg 271).

  Notes     : Idempotent MERGE. ASCII punctuation only (bug-039).
==============================================================================*/
USE SIS_V1;
GO
SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

MERGE dbo.SensitiveColumn AS tgt
USING (VALUES
    -- Student: FirstName/LastName/DateOfBirth/Email/Phone are NOT NULL.
    (N'Student', N'NationalId',      N'Identifier',  N'Null',      NULL),
    (N'Student', N'PassportNumber',  N'Identifier',  N'Null',      NULL),
    (N'Student', N'FirstName',       N'Identifier',  N'Overwrite', N'Erased'),
    (N'Student', N'LastName',        N'Identifier',  N'Overwrite', N'Record'),
    (N'Student', N'FirstNameAr',     N'Identifier',  N'Null',      NULL),
    (N'Student', N'LastNameAr',      N'Identifier',  N'Null',      NULL),
    (N'Student', N'DateOfBirth',     N'Demographic', N'Overwrite', N'1900-01-01'),
    (N'Student', N'Email',           N'Contact',     N'Overwrite', N'erased@invalid.local'),
    (N'Student', N'PersonalEmail',   N'Contact',     N'Null',      NULL),
    (N'Student', N'Phone',           N'Contact',     N'Overwrite', N'000000000'),
    (N'Student', N'Photo',           N'Identifier',  N'Null',      NULL),
    -- Retained on purpose: the academic record must stay attributable and
    -- reportable in aggregate after the person is de-identified.
    (N'Student', N'StudentNumber',   N'Identifier',  N'Retain',    NULL),
    (N'Student', N'Gender',          N'Demographic', N'Retain',    NULL),
    (N'Student', N'NationalityId',   N'Demographic', N'Retain',    NULL),

    -- Applicant: same NOT NULL shape as Student for the core identity fields.
    (N'Applicant', N'NationalId',       N'Identifier',  N'Null',      NULL),
    (N'Applicant', N'PassportNumber',   N'Identifier',  N'Null',      NULL),
    (N'Applicant', N'FirstName',        N'Identifier',  N'Overwrite', N'Erased'),
    (N'Applicant', N'LastName',         N'Identifier',  N'Overwrite', N'Record'),
    (N'Applicant', N'FirstNameAr',      N'Identifier',  N'Null',      NULL),
    (N'Applicant', N'LastNameAr',       N'Identifier',  N'Null',      NULL),
    (N'Applicant', N'DateOfBirth',      N'Demographic', N'Overwrite', N'1900-01-01'),
    (N'Applicant', N'Email',            N'Contact',     N'Overwrite', N'erased@invalid.local'),
    (N'Applicant', N'Phone',            N'Contact',     N'Overwrite', N'000000000'),
    (N'Applicant', N'Address',          N'Contact',     N'Null',      NULL),
    (N'Applicant', N'DisabilityDetails',N'Demographic', N'Null',      NULL)
) AS src (TableName, ColumnName, Classification, ErasureAction, ErasureValue)
ON tgt.TableName = src.TableName AND tgt.ColumnName = src.ColumnName
WHEN NOT MATCHED BY TARGET THEN
    INSERT (TableName, ColumnName, Classification, ErasureAction, ErasureValue, CreatedBy)
    VALUES (src.TableName, src.ColumnName, src.Classification, src.ErasureAction, src.ErasureValue, N'seed');
GO

PRINT N'[Seeds/26] PII column registry seeded.';
GO

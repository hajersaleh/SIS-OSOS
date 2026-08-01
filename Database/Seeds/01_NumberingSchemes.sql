/*==============================================================================
  File      : Seeds/01_NumberingSchemes.sql
  Purpose   : Standard document numbering schemes ([Prefix]-[Root]-[Serial]).
              Prefix/Root/Padding are configuration — adjust per institution.
              Root is typically the admission/fiscal year and is updated by the
              year-rollover procedure in a later phase.
  Notes     : Idempotent (MERGE on SchemeCode).
==============================================================================*/
USE SIS_V1;
GO

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

MERGE dbo.NumberingScheme AS tgt
USING (VALUES
    (N'STUDENT',     N'Student Number',        N'STU', N'2026', 6, N'Students'),
    (N'APPLICATION', N'Application Number',    N'APP', N'2026', 6, N'Admissions'),
    (N'OFFER',       N'Offer Letter Number',   N'OFR', N'2026', 6, N'Admissions'),
    (N'INVOICE',     N'Invoice Number',        N'INV', N'2026', 6, N'Finance'),
    (N'RECEIPT',     N'Receipt Number',        N'RCP', N'2026', 6, N'Finance'),
    (N'CREDITNOTE',  N'Credit Note Number',    N'CRN', N'2026', 6, N'Finance'),
    (N'DEBITNOTE',   N'Debit Note Number',     N'DBN', N'2026', 6, N'Finance'),
    (N'REFUND',      N'Refund Number',         N'RFD', N'2026', 6, N'Finance'),
    (N'SPONSORINV',  N'Sponsor Invoice Number',N'SPI', N'2026', 6, N'Sponsorship'),
    (N'TRANSCRIPT',  N'Transcript Number',     N'TRN', N'2026', 6, N'Students'),
    (N'CERTIFICATE', N'Certificate Number',    N'CRT', N'2026', 6, N'Graduation'),
    (N'GRADUATION',  N'Graduation Application Number', N'GRAD', N'2026', 6, N'Graduation'),
    (N'SERVICEREQ',  N'Service Request Number',N'SRQ', N'2026', 6, N'Students'),
    (N'APPOINTMENT', N'Appointment Number',    N'APT', N'2026', 6, N'Appointments'),
    (N'CREDITTRANSFER', N'Credit Transfer Request Number', N'XFER', N'2026', 6, N'CreditTransfer'),
    (N'COMMITTEE_CASE', N'Committee Case Number', N'CASE', N'2026', 6, N'Advisory')
) AS src (SchemeCode, SchemeName, Prefix, Root, Padding, Module)
ON tgt.SchemeCode = src.SchemeCode
WHEN NOT MATCHED BY TARGET THEN
    INSERT (SchemeCode, SchemeName, Prefix, Root, CurrentSerial, Padding, Separator, Module, CreatedBy)
    VALUES (src.SchemeCode, src.SchemeName, src.Prefix, src.Root, 0, src.Padding, N'-', src.Module, N'seed');
GO

PRINT N'[Seeds/01] NumberingScheme seeded.';
GO

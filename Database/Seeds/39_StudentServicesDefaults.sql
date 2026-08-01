/*==============================================================================
  File      : 39_StudentServicesDefaults.sql
  Purpose   : Seed defaults for the Student Services module (60_StudentServices.sql):
              a GL account + FeeCategory for document/service fees, and the
              ServiceType catalogue itself (enrollment letter, GPA certificate,
              name-change request, ID card replacement).
  Notes     : Idempotent (MERGE). Depends on 59_GLAccount.sql, 11_Finance_Billing.sql,
              60_StudentServices.sql.
==============================================================================*/
USE SIS_V1;
GO

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

/* GL account for document/service-fee revenue. */
MERGE dbo.GLAccount AS tgt
USING (VALUES
    (N'4030-DOCFEE', N'Document & Service Fee Revenue', N'Revenue', N'Credit', N'Revenue from student service requests (letters, certificates, ID replacement, etc.)')
) AS src (AccountCode, AccountName, AccountType, NormalBalance, Description)
ON tgt.AccountCode = src.AccountCode
WHEN NOT MATCHED BY TARGET THEN
    INSERT (AccountCode, AccountName, AccountType, NormalBalance, Description, CreatedBy)
    VALUES (src.AccountCode, src.AccountName, src.AccountType, src.NormalBalance, src.Description, N'seed');
GO

/* Fee category priced per-service, billed via ServiceRequest submission. */
MERGE dbo.FeeCategory AS tgt
USING (VALUES
    (N'DOCFEE', N'Document/Service Fee', N'PerService', N'4030-DOCFEE', CAST(1 AS BIT), CAST(0 AS BIT), CAST(0 AS BIT))
) AS src (FeeCategoryCode, FeeCategoryName, FeeNature, GLAccountCode, IsRefundable, IsDiscountable, IsSponsorCoverable)
ON tgt.FeeCategoryCode = src.FeeCategoryCode
WHEN NOT MATCHED BY TARGET THEN
    INSERT (FeeCategoryCode, FeeCategoryName, FeeNature, GLAccountCode, IsRefundable, IsDiscountable, IsSponsorCoverable, CreatedBy)
    VALUES (src.FeeCategoryCode, src.FeeCategoryName, src.FeeNature, src.GLAccountCode, src.IsRefundable, src.IsDiscountable, src.IsSponsorCoverable, N'seed');
GO

/* Service catalogue (PRD Phase 5 §12 examples). */
MERGE dbo.ServiceType AS tgt
USING (VALUES
    (N'ENROLL_LETTER', N'Enrollment Letter', N'Official letter confirming current enrollment status.', CAST(0 AS BIT), NULL, NULL, NULL, 2, 1),
    (N'GPA_CERT',      N'GPA Certificate',   N'Official certificate stating cumulative GPA.',           CAST(1 AS BIT), N'DOCFEE', 15.00, NULL, 3, 2),
    (N'NAME_CHANGE',   N'Name Change Request', N'Update the name on record.',                           CAST(0 AS BIT), NULL, NULL, N'Legal document evidencing the name change (court order, marriage certificate, updated ID).', 7, 3),
    (N'ID_REPLACE',    N'ID Card Replacement', N'Reissue a lost or damaged student ID card.',           CAST(1 AS BIT), N'DOCFEE', 10.00, N'Police report or affidavit if the card was lost/stolen (policy-dependent).', 3, 4)
) AS src (Code, Name, Description, HasFee, FeeCategoryCode, Amount, RequiredDocumentsNote, SLADays, DisplayOrder)
ON tgt.Code = src.Code
WHEN NOT MATCHED BY TARGET THEN
    INSERT (Code, Name, Description, HasFee, FeeCategoryId, Amount, RequiredDocumentsNote, SLADays, DisplayOrder, CreatedBy)
    VALUES (
        src.Code, src.Name, src.Description, src.HasFee,
        (SELECT FeeCategoryId FROM dbo.FeeCategory WHERE FeeCategoryCode = src.FeeCategoryCode),
        src.Amount, src.RequiredDocumentsNote, src.SLADays, src.DisplayOrder, N'seed'
    )
WHEN MATCHED AND tgt.Amount IS NULL AND src.Amount IS NOT NULL THEN
    UPDATE SET Amount = src.Amount, ModifiedBy = N'seed', ModifiedDate = GETUTCDATE();
GO

/*==============================================================================
  File      : Seeds/03_FinanceSponsorship.sql
  Purpose   : Dev seed data for the Finance & Sponsorship module — fee
              categories, a fee structure for the seeded BSCS program, and a
              sponsor/contract so the TechCorp 60% coverage already declared on
              APP-2026-000001 (Phase 4) can be exercised end-to-end.
  Notes     : Idempotent (MERGE / guarded INSERT). Assumes dev seed data from
              earlier sessions exists (BSCS program, AY2026, campus 1, Domestic
              default) — this file no-ops harmlessly if it doesn't.
==============================================================================*/
USE SIS_V1;
GO
SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

-- 2026-07-30 (FIN-A-04 finding): TUITION was seeded IsRefundable=0, which
-- meant no tuition drop could ever produce a credit note — an unintentional
-- default, not a deliberate institutional policy (near-universal higher-ed
-- practice is a full refund for a drop within the add/drop window). Flipped
-- to 1; the real drop-vs-withdraw refund boundary is now enforced at the
-- point of use (registration.service.js#drop only calls
-- generateCreditNoteForDrop when usp_Registration_DropCourse's outcome is
-- 'Dropped' — within the add/drop window — never for a 'Withdrawn' post-
-- deadline outcome, which gets a W grade and no automatic refund).
MERGE dbo.FeeCategory AS tgt
USING (VALUES
    (N'TUITION', N'Tuition Fee', N'Recurring', N'4000-TUITION', 1, 1, 1),
    (N'REGFEE',  N'Registration Fee', N'OneTime', N'4010-REGFEE', 0, 0, 1),
    (N'LABFEE',  N'Lab Fee', N'PerService', N'4020-LABFEE', 0, 1, 1),
    (N'LATEFEE', N'Late Payment Fine', N'Penalty', N'4900-LATEFEE', 0, 0, 0)
) AS src (Code, Name, Nature, GL, Refundable, Discountable, SponsorCoverable)
ON tgt.FeeCategoryCode = src.Code
WHEN NOT MATCHED BY TARGET THEN
    INSERT (FeeCategoryCode, FeeCategoryName, FeeNature, GLAccountCode, IsRefundable, IsDiscountable, IsSponsorCoverable, CreatedBy)
    VALUES (src.Code, src.Name, src.Nature, src.GL, src.Refundable, src.Discountable, src.SponsorCoverable, N'seed')
WHEN MATCHED AND tgt.IsRefundable <> src.Refundable THEN
    UPDATE SET IsRefundable = src.Refundable, ModifiedBy = N'seed', ModifiedDate = GETUTCDATE();
GO

/* Fee structure for BSCS @ AY2026 @ campus 1 @ Domestic: $500/credit tuition + $200 flat registration */
DECLARE @ProgramId INT = (SELECT TOP 1 ProgramId FROM dbo.Program WHERE ProgramCode = N'BSCS');
DECLARE @YearId INT = (SELECT TOP 1 AcademicYearId FROM dbo.AcademicYear WHERE YearCode = N'AY2026');
DECLARE @CampusId INT = (SELECT TOP 1 CampusId FROM dbo.Campus WHERE CampusCode = N'MAIN');

IF @ProgramId IS NOT NULL AND @YearId IS NOT NULL AND @CampusId IS NOT NULL
BEGIN
    IF NOT EXISTS (SELECT 1 FROM dbo.FeeStructure WHERE StructureCode = N'BSCS-2026-MAIN-DOM')
        INSERT INTO dbo.FeeStructure (StructureCode, ProgramId, AcademicYearId, CampusId, StudentCategory, CreatedBy)
        VALUES (N'BSCS-2026-MAIN-DOM', @ProgramId, @YearId, @CampusId, N'Domestic', N'seed');

    DECLARE @StructureId INT = (SELECT FeeStructureId FROM dbo.FeeStructure WHERE StructureCode = N'BSCS-2026-MAIN-DOM');
    DECLARE @TuitionCatId INT = (SELECT FeeCategoryId FROM dbo.FeeCategory WHERE FeeCategoryCode = N'TUITION');
    DECLARE @RegCatId INT = (SELECT FeeCategoryId FROM dbo.FeeCategory WHERE FeeCategoryCode = N'REGFEE');

    IF NOT EXISTS (SELECT 1 FROM dbo.FeeStructureItem WHERE FeeStructureId = @StructureId AND FeeCategoryId = @TuitionCatId AND Basis = N'PerCreditHour')
        INSERT INTO dbo.FeeStructureItem (FeeStructureId, FeeCategoryId, Basis, Amount, TriggerEvent, CreatedBy)
        VALUES (@StructureId, @TuitionCatId, N'PerCreditHour', 500.00, N'Registration', N'seed');

    IF NOT EXISTS (SELECT 1 FROM dbo.FeeStructureItem WHERE FeeStructureId = @StructureId AND FeeCategoryId = @RegCatId AND Basis = N'PerTerm')
        INSERT INTO dbo.FeeStructureItem (FeeStructureId, FeeCategoryId, Basis, Amount, TriggerEvent, CreatedBy)
        VALUES (@StructureId, @RegCatId, N'PerTerm', 200.00, N'Registration', N'seed');

    UPDATE dbo.Batch SET FeeStructureId = @StructureId
     WHERE ProgramId = @ProgramId AND FeeStructureId IS NULL;

    PRINT N'[Seeds/03] Fee structure BSCS-2026-MAIN-DOM ready.';
END
ELSE
    PRINT N'[Seeds/03] SKIP fee structure — BSCS/AY2026/MAIN not found (run after masters seed data exists).';
GO

/* Sponsor + contract matching the TechCorp 60% declared on APP-2026-000001 */
IF NOT EXISTS (SELECT 1 FROM dbo.Sponsor WHERE SponsorCode = N'TECHCORP')
    INSERT INTO dbo.Sponsor (SponsorCode, SponsorName, SponsorType, ContactPerson, Email, CreditLimit, Status, CreatedBy)
    VALUES (N'TECHCORP', N'TechCorp', N'Corporate', N'HR Sponsorship Desk', N'sponsorship@techcorp.example.test', 1000000.00, N'Active', N'seed');

DECLARE @SponsorId INT = (SELECT SponsorId FROM dbo.Sponsor WHERE SponsorCode = N'TECHCORP');
IF @SponsorId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM dbo.SponsorContract WHERE ContractNumber = N'TECHCORP-2026-01')
    INSERT INTO dbo.SponsorContract (SponsorId, ContractNumber, StartDate, EndDate, MaxStudents, MaxAmount, BillingFrequency, Status, CreatedBy)
    VALUES (@SponsorId, N'TECHCORP-2026-01', N'2026-01-01', N'2027-12-31', 50, 500000.00, N'Term', N'Active', N'seed');
GO

PRINT N'[Seeds/03] Finance & Sponsorship seed complete.';
GO

/*==============================================================================
  File      : Seeds/35_StaffNumberingScheme.sql
  Purpose   : Numbering scheme for dbo.StaffMember (Lecturers/Advisors/staff
              master), so new staff can be onboarded through the Masters ->
              Admission Requirements -> Staff tab instead of only via seed data.
              Same [Prefix]-[Root]-[Serial] pattern as STUDENT (Seeds/01).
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
    (N'STAFF', N'Staff Number', N'EMP', N'2026', 6, N'Masters')
) AS src (SchemeCode, SchemeName, Prefix, Root, Padding, Module)
ON tgt.SchemeCode = src.SchemeCode
WHEN NOT MATCHED BY TARGET THEN
    INSERT (SchemeCode, SchemeName, Prefix, Root, CurrentSerial, Padding, Separator, Module, CreatedBy)
    VALUES (src.SchemeCode, src.SchemeName, src.Prefix, src.Root, 0, src.Padding, N'-', src.Module, N'seed');
GO

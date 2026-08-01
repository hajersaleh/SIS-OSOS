/*==============================================================================
  File      : Seeds/14_Nationalities.sql
  Purpose   : dbo.Nationality had no seed data anywhere in the codebase, so the
              Nationality dropdown on the New Student / New Application forms
              was always empty (user-reported bug). Seeds a starting list of
              common nationalities, weighted toward the Gulf/Middle East given
              the institution's location, plus major world nationalities.
              Managed thereafter via Academic Structure & Masters ->
              Nationalities (full CRUD added alongside this seed).
  Notes     : Idempotent (MERGE). ASCII-only string literals (sqlcmd reads
              BOM-less UTF-8 as cp1252 otherwise, corrupting NVARCHAR data).
==============================================================================*/
USE SIS_V1;
GO
SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

MERGE dbo.Nationality AS tgt
USING (VALUES
    (N'OMN', N'Omani'),
    (N'SAU', N'Saudi Arabian'),
    (N'ARE', N'Emirati'),
    (N'QAT', N'Qatari'),
    (N'KWT', N'Kuwaiti'),
    (N'BHR', N'Bahraini'),
    (N'YEM', N'Yemeni'),
    (N'JOR', N'Jordanian'),
    (N'LBN', N'Lebanese'),
    (N'SYR', N'Syrian'),
    (N'IRQ', N'Iraqi'),
    (N'EGY', N'Egyptian'),
    (N'PSE', N'Palestinian'),
    (N'SDN', N'Sudanese'),
    (N'LBY', N'Libyan'),
    (N'TUN', N'Tunisian'),
    (N'DZA', N'Algerian'),
    (N'MAR', N'Moroccan'),
    (N'IRN', N'Iranian'),
    (N'TUR', N'Turkish'),
    (N'PAK', N'Pakistani'),
    (N'IND', N'Indian'),
    (N'BGD', N'Bangladeshi'),
    (N'LKA', N'Sri Lankan'),
    (N'NPL', N'Nepali'),
    (N'PHL', N'Filipino'),
    (N'IDN', N'Indonesian'),
    (N'MYS', N'Malaysian'),
    (N'CHN', N'Chinese'),
    (N'JPN', N'Japanese'),
    (N'KOR', N'South Korean'),
    (N'GBR', N'British'),
    (N'USA', N'American'),
    (N'CAN', N'Canadian'),
    (N'AUS', N'Australian'),
    (N'FRA', N'French'),
    (N'DEU', N'German'),
    (N'ITA', N'Italian'),
    (N'ESP', N'Spanish'),
    (N'NLD', N'Dutch'),
    (N'RUS', N'Russian'),
    (N'ZAF', N'South African'),
    (N'NGA', N'Nigerian'),
    (N'KEN', N'Kenyan'),
    (N'ETH', N'Ethiopian'),
    (N'GHA', N'Ghanaian'),
    (N'BRA', N'Brazilian'),
    (N'MEX', N'Mexican'),
    (N'ARG', N'Argentinian'),
    (N'AFG', N'Afghan'),
    (N'OTH', N'Other')
) AS src (NationalityCode, NationalityName)
ON tgt.NationalityCode = src.NationalityCode
WHEN NOT MATCHED BY TARGET THEN
    INSERT (NationalityCode, NationalityName, CreatedBy)
    VALUES (src.NationalityCode, src.NationalityName, N'seed');
GO

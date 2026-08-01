/*==============================================================================
  File      : usp_Numbering_GetNext.sql
  Purpose   : Atomic, gap-tolerant allocation of the next document number for a
              NumberingScheme (StudentNumber, InvoiceNumber, ApplicationNumber…).
              Single UPDATE with OUTPUT — safe under concurrent registration load
              (no SELECT-then-UPDATE race).
  Contract  : EXEC usp_Numbering_GetNext @SchemeCode = N'STUDENT',
                                         @NextNumber = @out OUTPUT;
              Format resolution:
                1. NumberingScheme.Format, when set, is a template with
                   {PREFIX} {ROOT} {SERIAL} placeholders.
                2. Otherwise: Prefix + Separator + Root + Separator + padded serial,
                   skipping null/empty segments (e.g. 'STU-2026-000001').
==============================================================================*/
USE SIS_V1;
GO

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

CREATE OR ALTER PROCEDURE dbo.usp_Numbering_GetNext
    @SchemeCode  NVARCHAR(50),
    @NextNumber  NVARCHAR(100) OUTPUT,
    @NextSerial  INT           = NULL OUTPUT
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @Prefix NVARCHAR(20), @Root NVARCHAR(20), @Separator NVARCHAR(5),
            @Padding INT, @Format NVARCHAR(200), @Serial INT;

    DECLARE @out_table TABLE
    (
        CurrentSerial INT,
        Prefix        NVARCHAR(20),
        Root          NVARCHAR(20),
        Separator     NVARCHAR(5),
        Padding       INT,
        Format        NVARCHAR(200)
    );

    -- Atomic increment + read-back in one statement; row lock held only for the
    -- duration of this UPDATE. Gap-tolerant: a rolled-back caller wastes a serial.
    UPDATE dbo.NumberingScheme
       SET CurrentSerial = CurrentSerial + 1,
           ModifiedDate  = GETUTCDATE()
    OUTPUT inserted.CurrentSerial, inserted.Prefix, inserted.Root,
           inserted.Separator, inserted.Padding, inserted.Format
      INTO @out_table
     WHERE SchemeCode = @SchemeCode AND IsActive = 1;

    IF @@ROWCOUNT = 0
    BEGIN
        RAISERROR(N'Numbering scheme ''%s'' not found or inactive.', 16, 1, @SchemeCode);
        RETURN;
    END

    SELECT TOP 1 @Serial = CurrentSerial, @Prefix = Prefix, @Root = Root,
                 @Separator = Separator, @Padding = Padding, @Format = Format
      FROM @out_table;

    DECLARE @PaddedSerial NVARCHAR(30) =
        RIGHT(REPLICATE(N'0', ISNULL(@Padding, 6)) + CAST(@Serial AS NVARCHAR(20)), ISNULL(@Padding, 6));

    IF @Format IS NOT NULL AND LEN(@Format) > 0
        SET @NextNumber = REPLACE(REPLACE(REPLACE(@Format,
                            N'{PREFIX}', ISNULL(@Prefix, N'')),
                            N'{ROOT}',   ISNULL(@Root, N'')),
                            N'{SERIAL}', @PaddedSerial);
    ELSE
    BEGIN
        DECLARE @Sep NVARCHAR(5) = ISNULL(@Separator, N'-');
        SET @NextNumber =
            CASE WHEN @Prefix IS NULL OR @Prefix = N'' THEN N'' ELSE @Prefix + @Sep END
          + CASE WHEN @Root   IS NULL OR @Root   = N'' THEN N'' ELSE @Root + @Sep END
          + @PaddedSerial;
    END

    SET @NextSerial = @Serial;
END
GO

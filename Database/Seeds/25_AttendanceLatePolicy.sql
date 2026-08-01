USE SIS_V1;
GO
SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO
MERGE dbo.SystemPolicy AS tgt
USING (VALUES
    (N'attendance.lateToAbsenceRatio', N'3', N'Int', N'Attendance',
     N'Number of Late marks that count as one missed session for attendance percentage.')
) AS src (PolicyKey, PolicyValue, DataType, Module, Description)
ON tgt.PolicyKey = src.PolicyKey
WHEN NOT MATCHED BY TARGET THEN
    INSERT (PolicyKey, PolicyValue, DataType, Module, Description, CreatedBy)
    VALUES (src.PolicyKey, src.PolicyValue, src.DataType, src.Module, src.Description, N'seed');
GO
PRINT N'[Seeds/25] attendance.lateToAbsenceRatio seeded.';
GO

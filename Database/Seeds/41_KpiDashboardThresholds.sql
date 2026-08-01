/*==============================================================================
  File      : Seeds/41_KpiDashboardThresholds.sql
  Purpose   : PRD 12 §3.5 — KPI Dashboard cards need configured target
              thresholds, not just raw counts. Backlog-style KPIs (pending
              queues, outstanding receivables) get a policy-driven cap so the
              dashboard can flag "within target" vs "needs attention" instead
              of showing a bare number with no institutional context.
              Resolved through the existing SystemPolicy scope cascade
              (WP-4.3) — a Campus override can tighten/loosen these later.
==============================================================================*/
USE SIS_V1;
GO
SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO
MERGE dbo.SystemPolicy AS tgt
USING (VALUES
    (N'kpi.maxPendingApplications', N'50', N'Int', N'Reporting',
     N'Target ceiling for admission applications sitting in Submitted/UnderReview at once — above this, the dashboard flags the review queue as needing attention.'),
    (N'kpi.maxPendingWorkflowApprovals', N'30', N'Int', N'Reporting',
     N'Target ceiling for workflow instances awaiting approval across all modules.'),
    (N'kpi.maxOutstandingReceivable', N'50000', N'Decimal', N'Reporting',
     N'Target ceiling for total unpaid Invoice balance (TotalAmount - PaidAmount) across all active students.'),
    (N'kpi.maxPendingGraduationApplications', N'20', N'Int', N'Reporting',
     N'Target ceiling for graduation applications sitting in Submitted/UnderReview at once.'),
    (N'kpi.maxPendingCreditTransferRequests', N'15', N'Int', N'Reporting',
     N'Target ceiling for credit-transfer requests sitting in Submitted/UnderReview at once.')
) AS src (PolicyKey, PolicyValue, DataType, Module, Description)
ON tgt.PolicyKey = src.PolicyKey
WHEN NOT MATCHED BY TARGET THEN
    INSERT (PolicyKey, PolicyValue, DataType, Module, Description, CreatedBy)
    VALUES (src.PolicyKey, src.PolicyValue, src.DataType, src.Module, src.Description, N'seed');
GO
PRINT N'[Seeds/41] KPI dashboard target thresholds seeded.';
GO

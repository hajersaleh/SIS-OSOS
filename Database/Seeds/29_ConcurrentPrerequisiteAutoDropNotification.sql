/*==============================================================================
  File      : Seeds/29_ConcurrentPrerequisiteAutoDropNotification.sql
  Purpose   : Template + rule for the W6-7 auto-drop notice, telling a student
              exactly why they were dropped from a course they were only ever
              provisionally allowed into.
  Notes     : Idempotent MERGE, following Seeds/28's pattern. EntityOwner
              resolver — the job passes an explicit recipients array. ASCII
              punctuation only (bug-039).
==============================================================================*/
USE SIS_V1;
GO
SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

MERGE dbo.NotificationTemplate AS tgt
USING (VALUES
    (N'REG-CONCURRENT-PREREQ-AUTODROP', N'Concurrent Prerequisite Auto-Drop', N'InSystem',
     N'You have been dropped from a course',
     N'You were allowed to take {{DownstreamCourseCode}} - {{DownstreamCourseName}} while {{PrereqCourseCode}} was still in progress. Since {{PrereqCourseCode}} was not passed (grade {{PrereqFinalGrade}}), you have been {{Outcome}} from {{DownstreamCourseCode}}. Please contact your advisor.'),
    (N'REG-CONCURRENT-PREREQ-AUTODROP', N'Concurrent Prerequisite Auto-Drop', N'Email',
     N'You have been dropped from a course',
     N'<p>You were allowed to take <strong>{{DownstreamCourseCode}} - {{DownstreamCourseName}}</strong> while <strong>{{PrereqCourseCode}}</strong> was still in progress.</p><p>Since {{PrereqCourseCode}} was not passed (grade {{PrereqFinalGrade}}), you have been <strong>{{Outcome}}</strong> from {{DownstreamCourseCode}}.</p><p>Please contact your advisor to discuss your options.</p>')
) AS src (TemplateCode, TemplateName, Channel, Subject, Body)
ON tgt.TemplateCode = src.TemplateCode AND tgt.Channel = src.Channel AND tgt.Language = N'en'
WHEN NOT MATCHED BY TARGET THEN
    INSERT (TemplateCode, TemplateName, Channel, Language, Subject, Body, CreatedBy)
    VALUES (src.TemplateCode, src.TemplateName, src.Channel, N'en', src.Subject, src.Body, N'seed');
GO

MERGE dbo.NotificationRule AS tgt
USING (VALUES
    (N'REG_CONCURRENT_PREREQ_AUTODROP', N'REG-CONCURRENT-PREREQ-AUTODROP', N'["InSystem","Email"]', N'EntityOwner', N'Academic')
) AS src (EventCode, TemplateCode, Channels, RecipientResolver, Category)
ON tgt.EventCode = src.EventCode AND tgt.TemplateCode = src.TemplateCode
WHEN NOT MATCHED BY TARGET THEN
    INSERT (EventCode, TemplateCode, Channels, RecipientResolver, Category, CreatedBy)
    VALUES (src.EventCode, src.TemplateCode, src.Channels, src.RecipientResolver, src.Category, N'seed');
GO

PRINT N'[Seeds/29] Concurrent-prerequisite auto-drop notification seeded.';
GO

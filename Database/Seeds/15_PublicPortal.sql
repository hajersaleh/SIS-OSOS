/*==============================================================================
  File      : Seeds/15_PublicPortal.sql
  Purpose   : Public-portal content — Program marketing copy, admission
              criteria (eligibility + required documents), and the OTP
              email-verification notification template/rule used by the
              public online-registration flow.
  Notes     : Idempotent. Depends on Schema/23_PublicPortal.sql.
==============================================================================*/
USE SIS_V1;
GO

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

/*------------------------------------------------------------------------------
  Program marketing copy — only fills rows that are still NULL, so it never
  clobbers content a staff member has since edited via the admin UI.
------------------------------------------------------------------------------*/
UPDATE dbo.Program
SET PublicDescription = N'The BSc in Computer Science prepares graduates for careers across software engineering, systems architecture, and applied AI. The curriculum blends rigorous theoretical foundations - algorithms, data structures, computation theory - with hands-on studio courses in modern software practice, culminating in a capstone project built with an industry or research partner.',
    PublicEligibility = N'Applicants must hold a recognized secondary-school certificate (or equivalent) with a strong record in Mathematics and Science subjects. A minimum overall average of 70% is required; competitive applicants typically present 80%+. English proficiency is required for instruction delivered in English.'
WHERE ProgramCode = N'BSCS' AND PublicDescription IS NULL;

UPDATE dbo.Program
SET PublicDescription = N'The BSc in Information Technology focuses on the practical design, deployment, and management of information systems - networks, databases, cloud infrastructure, and cybersecurity - for real organizations. Students complete a supervised industry placement before graduating, entering the workforce with genuine operational experience.',
    PublicEligibility = N'Applicants must hold a recognized secondary-school certificate (or equivalent) with a minimum overall average of 65%. No specific subject prerequisites beyond a pass in Mathematics; applicants with prior IT coursework or certifications are given preference where places are competitive.'
WHERE ProgramCode = N'BSCIT' AND PublicDescription IS NULL;
GO

/*------------------------------------------------------------------------------
  AdmissionCriteria — documents required at application time, surfaced on the
  public program-detail page so an applicant knows what to prepare/upload
  before starting the online registration form.
------------------------------------------------------------------------------*/
MERGE dbo.AdmissionCriteria AS tgt
USING (VALUES
    (N'BSCS',  N'Documents', N'High school certificate (attested), academic transcript, passport or national ID copy, one passport-sized photo.'),
    (N'BSCIT', N'Documents', N'High school certificate (attested), academic transcript, passport or national ID copy, one passport-sized photo, English proficiency certificate if applicable.')
) AS src (ProgramCode, CriteriaType, RequiredDocuments)
JOIN dbo.Program p ON p.ProgramCode = src.ProgramCode
ON tgt.ProgramId = p.ProgramId AND tgt.CriteriaType = src.CriteriaType
WHEN NOT MATCHED BY TARGET THEN
    INSERT (ProgramId, CriteriaType, RequiredDocuments, IsRequired, Description, CreatedBy)
    VALUES (p.ProgramId, src.CriteriaType, src.RequiredDocuments, 1, N'Documents required to complete online registration.', N'seed');
GO

/*------------------------------------------------------------------------------
  OTP email-verification notification (public online-registration flow).
------------------------------------------------------------------------------*/
MERGE dbo.NotificationTemplate AS tgt
USING (VALUES
    (N'PORTAL-OTP', N'Portal Email Verification Code', N'Email', N'Your verification code: {{Code}}',
     N'<p>Hello,</p><p>Your verification code for the online application is:</p><p style="font-size:28px;font-weight:700;letter-spacing:4px;">{{Code}}</p><p>This code expires in {{ExpiryMinutes}} minutes. If you did not request this, you can safely ignore this email.</p>')
) AS src (TemplateCode, TemplateName, Channel, Subject, Body)
ON tgt.TemplateCode = src.TemplateCode AND tgt.Channel = src.Channel AND tgt.Language = N'en'
WHEN NOT MATCHED BY TARGET THEN
    INSERT (TemplateCode, TemplateName, Channel, Language, Subject, Body, CreatedBy)
    VALUES (src.TemplateCode, src.TemplateName, src.Channel, N'en', src.Subject, src.Body, N'seed');
GO

MERGE dbo.NotificationRule AS tgt
USING (VALUES
    (N'PORTAL_OTP_REQUESTED', N'PORTAL-OTP', N'["Email"]', N'EntityOwner', N'Admissions')
) AS src (EventCode, TemplateCode, Channels, RecipientResolver, Category)
ON tgt.EventCode = src.EventCode AND tgt.TemplateCode = src.TemplateCode
WHEN NOT MATCHED BY TARGET THEN
    INSERT (EventCode, TemplateCode, Channels, RecipientResolver, Category, CreatedBy)
    VALUES (src.EventCode, src.TemplateCode, src.Channels, src.RecipientResolver, src.Category, N'seed');
GO

PRINT N'[Seeds/15] Public portal content + OTP notification template/rule seeded.';
GO

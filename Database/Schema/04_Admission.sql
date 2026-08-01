/*==============================================================================
  File      : 04_Admission.sql
  Module    : Admission Management
  Database  : SIS_V1  (Microsoft SQL Server)
  Purpose   : Applicant records, admission applications, program choices,
              documents, sponsorship declarations, offer letters and criteria.
  Notes     : Idempotent. Depends on 00 (Country/City/Nationality),
              02 (Campus) and 03 (Program/Major/Batch/Semester/AcademicYear).
              WorkflowInstanceId / SponsorId columns exist without FK here;
              those FKs are added by the Workflow (20) / Sponsorship (14)
              module scripts.
==============================================================================*/
USE SIS_V1;
GO

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

/*------------------------------------------------------------------------------
  Applicant : Person applying for admission (pre-student master).
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.Applicant', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.Applicant
    (
        ApplicantId     INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_Applicant PRIMARY KEY,
        NationalId      NVARCHAR(50)     NULL,
        PassportNumber  NVARCHAR(50)     NULL,
        FirstName       NVARCHAR(100)    NOT NULL,
        LastName        NVARCHAR(100)    NOT NULL,
        FullName        AS (FirstName + N' ' + LastName) PERSISTED,
        FirstNameAr     NVARCHAR(100)    NULL,
        LastNameAr      NVARCHAR(100)    NULL,
        DateOfBirth     DATE             NOT NULL,
        Gender          NVARCHAR(10)     NOT NULL
                        CONSTRAINT CK_Applicant_Gender CHECK (Gender IN (N'Male',N'Female')),
        NationalityId   INT              NOT NULL,
        Email           NVARCHAR(200)    NOT NULL CONSTRAINT UQ_Applicant_Email UNIQUE,
        Phone           NVARCHAR(50)     NOT NULL,
        CountryId       INT              NOT NULL,
        CityId          INT              NULL,
        Address         NVARCHAR(500)    NULL,
        HasDisability   BIT              NOT NULL CONSTRAINT DF_Applicant_HasDisability DEFAULT 0,
        DisabilityDetails NVARCHAR(500)  NULL,
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_Applicant_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_Applicant_IsActive DEFAULT 1
    );
END
GO

/*------------------------------------------------------------------------------
  AdmissionApplication : Application submitted by an applicant for a term.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.AdmissionApplication', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.AdmissionApplication
    (
        ApplicationId       INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_AdmissionApplication PRIMARY KEY,
        ApplicationNumber   NVARCHAR(50)    NOT NULL CONSTRAINT UQ_AdmissionApplication_Number UNIQUE,
        ApplicantId         INT             NOT NULL,
        AcademicYearId      INT             NOT NULL,
        SemesterId          INT             NULL,
        ApplicationDate     DATETIME2       NOT NULL CONSTRAINT DF_AdmissionApplication_AppDate DEFAULT GETUTCDATE(),
        Status              NVARCHAR(30)    NOT NULL
                            CONSTRAINT CK_AdmissionApplication_Status CHECK (Status IN (N'Draft',N'Submitted',N'UnderReview',N'Approved',N'Rejected',N'Waitlisted',N'Cancelled',N'Enrolled')),
        SubmittedDate       DATETIME2       NULL,
        ReviewedDate        DATETIME2       NULL,
        ReviewedBy          NVARCHAR(100)   NULL,
        CampusId            INT             NOT NULL,
        AdmissionType       NVARCHAR(30)    NOT NULL
                            CONSTRAINT CK_AdmissionApplication_Type CHECK (AdmissionType IN (N'Regular',N'Transfer',N'International',N'Readmission')),
        HasSponsorship      BIT             NOT NULL CONSTRAINT DF_AdmissionApplication_HasSponsorship DEFAULT 0,
        WorkflowInstanceId  INT             NULL,
        Notes               NVARCHAR(MAX)   NULL,
        CreatedBy           NVARCHAR(100)   NOT NULL,
        CreatedDate         DATETIME2       NOT NULL CONSTRAINT DF_AdmissionApplication_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy          NVARCHAR(100)   NULL,
        ModifiedDate        DATETIME2       NULL,
        IsActive            BIT             NOT NULL CONSTRAINT DF_AdmissionApplication_IsActive DEFAULT 1
    );
END
GO

/*------------------------------------------------------------------------------
  ApplicationProgramChoice : Ranked program/major preferences per application.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.ApplicationProgramChoice', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.ApplicationProgramChoice
    (
        ChoiceId        INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_ApplicationProgramChoice PRIMARY KEY,
        ApplicationId   INT              NOT NULL,
        ProgramId       INT              NOT NULL,
        MajorId         INT              NULL,
        ChoiceOrder     INT              NOT NULL CONSTRAINT DF_ApplicationProgramChoice_Order DEFAULT 1,
        Status          NVARCHAR(20)     NOT NULL CONSTRAINT DF_ApplicationProgramChoice_Status DEFAULT N'Pending',
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_ApplicationProgramChoice_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_ApplicationProgramChoice_IsActive DEFAULT 1,
        CONSTRAINT UQ_ApplicationProgramChoice UNIQUE (ApplicationId, ChoiceOrder)
    );
END
GO

/*------------------------------------------------------------------------------
  ApplicantDocument : Uploaded supporting documents with verification state.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.ApplicantDocument', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.ApplicantDocument
    (
        DocumentId      INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_ApplicantDocument PRIMARY KEY,
        ApplicationId   INT              NOT NULL,
        DocumentType    NVARCHAR(100)    NOT NULL,
        FileName        NVARCHAR(500)    NOT NULL,
        FilePath        NVARCHAR(1000)   NOT NULL,
        FileSize        INT              NULL,
        UploadDate      DATETIME2        NOT NULL CONSTRAINT DF_ApplicantDocument_UploadDate DEFAULT GETUTCDATE(),
        IsVerified      BIT              NOT NULL CONSTRAINT DF_ApplicantDocument_IsVerified DEFAULT 0,
        VerifiedBy      NVARCHAR(100)    NULL,
        VerifiedDate    DATETIME2        NULL,
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_ApplicantDocument_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_ApplicantDocument_IsActive DEFAULT 1
    );
END
GO

/*------------------------------------------------------------------------------
  ApplicationSponsorship : Sponsorship declaration attached to an application.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.ApplicationSponsorship', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.ApplicationSponsorship
    (
        SponsorshipId       INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_ApplicationSponsorship PRIMARY KEY,
        ApplicationId       INT             NOT NULL CONSTRAINT UQ_ApplicationSponsorship_Application UNIQUE,
        SponsorId           INT             NULL,
        SponsorName         NVARCHAR(200)   NULL,
        SponsorContractId   INT             NULL,
        CoverageType        NVARCHAR(20)    NOT NULL
                            CONSTRAINT CK_ApplicationSponsorship_Coverage CHECK (CoverageType IN (N'Full',N'Percent',N'Amount',N'CategoryMatrix')),
        CoveragePercent     DECIMAL(5,2)    NULL,
        CoverageAmount      DECIMAL(18,2)   NULL,
        Notes               NVARCHAR(MAX)   NULL,
        CreatedBy           NVARCHAR(100)   NOT NULL,
        CreatedDate         DATETIME2       NOT NULL CONSTRAINT DF_ApplicationSponsorship_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy          NVARCHAR(100)   NULL,
        ModifiedDate        DATETIME2       NULL,
        IsActive            BIT             NOT NULL CONSTRAINT DF_ApplicationSponsorship_IsActive DEFAULT 1
    );
END
GO

/*------------------------------------------------------------------------------
  OfferLetter : Admission offer issued for an approved application.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.OfferLetter', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.OfferLetter
    (
        OfferId         INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_OfferLetter PRIMARY KEY,
        OfferNumber     NVARCHAR(50)     NOT NULL CONSTRAINT UQ_OfferLetter_Number UNIQUE,
        ApplicationId   INT              NOT NULL CONSTRAINT UQ_OfferLetter_Application UNIQUE,
        ProgramId       INT              NOT NULL,
        MajorId         INT              NULL,
        BatchId         INT              NULL,
        CampusId        INT              NOT NULL,
        OfferDate       DATE             NOT NULL,
        ExpiryDate      DATE             NOT NULL,
        Status          NVARCHAR(20)     NOT NULL
                        CONSTRAINT CK_OfferLetter_Status CHECK (Status IN (N'Issued',N'Accepted',N'Declined',N'Expired',N'Revoked')),
        AcceptedDate    DATETIME2        NULL,
        StartSemesterId INT              NULL,
        ConditionalNotes NVARCHAR(MAX)   NULL,
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_OfferLetter_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_OfferLetter_IsActive DEFAULT 1
    );
END
GO

/*------------------------------------------------------------------------------
  AdmissionCriteria : Configurable admission requirements per program.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.AdmissionCriteria', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.AdmissionCriteria
    (
        CriteriaId          INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_AdmissionCriteria PRIMARY KEY,
        ProgramId           INT             NOT NULL,
        CriteriaType        NVARCHAR(50)    NOT NULL,
        MinValue            DECIMAL(10,2)   NULL,
        RequiredDocuments   NVARCHAR(MAX)   NULL,
        IsRequired          BIT             NOT NULL CONSTRAINT DF_AdmissionCriteria_IsRequired DEFAULT 1,
        Description         NVARCHAR(500)   NULL,
        CreatedBy           NVARCHAR(100)   NOT NULL,
        CreatedDate         DATETIME2       NOT NULL CONSTRAINT DF_AdmissionCriteria_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy          NVARCHAR(100)   NULL,
        ModifiedDate        DATETIME2       NULL,
        IsActive            BIT             NOT NULL CONSTRAINT DF_AdmissionCriteria_IsActive DEFAULT 1
    );
END
GO

/*==============================================================================
  FOREIGN KEYS
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_Applicant_Nationality')
    ALTER TABLE dbo.Applicant ADD CONSTRAINT FK_Applicant_Nationality
        FOREIGN KEY (NationalityId) REFERENCES dbo.Nationality (NationalityId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_Applicant_Country')
    ALTER TABLE dbo.Applicant ADD CONSTRAINT FK_Applicant_Country
        FOREIGN KEY (CountryId) REFERENCES dbo.Country (CountryId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_Applicant_City')
    ALTER TABLE dbo.Applicant ADD CONSTRAINT FK_Applicant_City
        FOREIGN KEY (CityId) REFERENCES dbo.City (CityId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_AdmissionApplication_Applicant')
    ALTER TABLE dbo.AdmissionApplication ADD CONSTRAINT FK_AdmissionApplication_Applicant
        FOREIGN KEY (ApplicantId) REFERENCES dbo.Applicant (ApplicantId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_AdmissionApplication_AcademicYear')
    ALTER TABLE dbo.AdmissionApplication ADD CONSTRAINT FK_AdmissionApplication_AcademicYear
        FOREIGN KEY (AcademicYearId) REFERENCES dbo.AcademicYear (AcademicYearId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_AdmissionApplication_Semester')
    ALTER TABLE dbo.AdmissionApplication ADD CONSTRAINT FK_AdmissionApplication_Semester
        FOREIGN KEY (SemesterId) REFERENCES dbo.Semester (SemesterId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_AdmissionApplication_Campus')
    ALTER TABLE dbo.AdmissionApplication ADD CONSTRAINT FK_AdmissionApplication_Campus
        FOREIGN KEY (CampusId) REFERENCES dbo.Campus (CampusId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_ApplicationProgramChoice_Application')
    ALTER TABLE dbo.ApplicationProgramChoice ADD CONSTRAINT FK_ApplicationProgramChoice_Application
        FOREIGN KEY (ApplicationId) REFERENCES dbo.AdmissionApplication (ApplicationId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_ApplicationProgramChoice_Program')
    ALTER TABLE dbo.ApplicationProgramChoice ADD CONSTRAINT FK_ApplicationProgramChoice_Program
        FOREIGN KEY (ProgramId) REFERENCES dbo.Program (ProgramId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_ApplicationProgramChoice_Major')
    ALTER TABLE dbo.ApplicationProgramChoice ADD CONSTRAINT FK_ApplicationProgramChoice_Major
        FOREIGN KEY (MajorId) REFERENCES dbo.Major (MajorId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_ApplicantDocument_Application')
    ALTER TABLE dbo.ApplicantDocument ADD CONSTRAINT FK_ApplicantDocument_Application
        FOREIGN KEY (ApplicationId) REFERENCES dbo.AdmissionApplication (ApplicationId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_ApplicationSponsorship_Application')
    ALTER TABLE dbo.ApplicationSponsorship ADD CONSTRAINT FK_ApplicationSponsorship_Application
        FOREIGN KEY (ApplicationId) REFERENCES dbo.AdmissionApplication (ApplicationId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_OfferLetter_Application')
    ALTER TABLE dbo.OfferLetter ADD CONSTRAINT FK_OfferLetter_Application
        FOREIGN KEY (ApplicationId) REFERENCES dbo.AdmissionApplication (ApplicationId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_OfferLetter_Program')
    ALTER TABLE dbo.OfferLetter ADD CONSTRAINT FK_OfferLetter_Program
        FOREIGN KEY (ProgramId) REFERENCES dbo.Program (ProgramId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_OfferLetter_Major')
    ALTER TABLE dbo.OfferLetter ADD CONSTRAINT FK_OfferLetter_Major
        FOREIGN KEY (MajorId) REFERENCES dbo.Major (MajorId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_OfferLetter_Batch')
    ALTER TABLE dbo.OfferLetter ADD CONSTRAINT FK_OfferLetter_Batch
        FOREIGN KEY (BatchId) REFERENCES dbo.Batch (BatchId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_OfferLetter_Campus')
    ALTER TABLE dbo.OfferLetter ADD CONSTRAINT FK_OfferLetter_Campus
        FOREIGN KEY (CampusId) REFERENCES dbo.Campus (CampusId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_OfferLetter_StartSemester')
    ALTER TABLE dbo.OfferLetter ADD CONSTRAINT FK_OfferLetter_StartSemester
        FOREIGN KEY (StartSemesterId) REFERENCES dbo.Semester (SemesterId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_AdmissionCriteria_Program')
    ALTER TABLE dbo.AdmissionCriteria ADD CONSTRAINT FK_AdmissionCriteria_Program
        FOREIGN KEY (ProgramId) REFERENCES dbo.Program (ProgramId);
GO

/*==============================================================================
  INDEXES
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Applicant_NationalId' AND object_id = OBJECT_ID(N'dbo.Applicant'))
    CREATE NONCLUSTERED INDEX IX_Applicant_NationalId ON dbo.Applicant (NationalId) WHERE NationalId IS NOT NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_AdmissionApplication_Applicant' AND object_id = OBJECT_ID(N'dbo.AdmissionApplication'))
    CREATE NONCLUSTERED INDEX IX_AdmissionApplication_Applicant ON dbo.AdmissionApplication (ApplicantId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_AdmissionApplication_Status' AND object_id = OBJECT_ID(N'dbo.AdmissionApplication'))
    CREATE NONCLUSTERED INDEX IX_AdmissionApplication_Status ON dbo.AdmissionApplication (Status, AcademicYearId) INCLUDE (ApplicationNumber, CampusId) WHERE IsActive = 1;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_ApplicationProgramChoice_Application' AND object_id = OBJECT_ID(N'dbo.ApplicationProgramChoice'))
    CREATE NONCLUSTERED INDEX IX_ApplicationProgramChoice_Application ON dbo.ApplicationProgramChoice (ApplicationId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_ApplicantDocument_Application' AND object_id = OBJECT_ID(N'dbo.ApplicantDocument'))
    CREATE NONCLUSTERED INDEX IX_ApplicantDocument_Application ON dbo.ApplicantDocument (ApplicationId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_AdmissionCriteria_Program' AND object_id = OBJECT_ID(N'dbo.AdmissionCriteria'))
    CREATE NONCLUSTERED INDEX IX_AdmissionCriteria_Program ON dbo.AdmissionCriteria (ProgramId) WHERE IsActive = 1;
GO

/*==============================================================================
  VERSION STAMP
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM dbo.SchemaVersion WHERE ScriptNumber = 4)
    INSERT INTO dbo.SchemaVersion (ScriptNumber, ScriptName, AppliedDate, AppliedBy, CreatedBy)
    VALUES (4, N'04_Admission', GETUTCDATE(), N'db-designer', N'db-designer');
GO

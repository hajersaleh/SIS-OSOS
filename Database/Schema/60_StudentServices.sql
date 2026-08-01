/*==============================================================================
  File      : 60_StudentServices.sql
  Module    : Student Services (PRD Phase 5 §12 — Student Services)
  Database  : SIS_V1  (Microsoft SQL Server)
  Purpose   : Closes a PRD gap found during a traceability review (2026-07-29):
              dbo.ServiceRequest already existed (05_Student.sql) but had no
              ServiceType catalogue, no fee/invoice linkage, and zero backend
              or frontend code wired to it. This script adds the data-driven
              ServiceType catalogue the PRD specifies (enrollment letter, GPA
              certificate, name-change, ID replacement...) and extends the
              existing ServiceRequest table with the fee/document/SLA columns
              the PRD requires, WITHOUT altering its existing shape.
  Notes     : Idempotent. Depends on 05 (Student/ServiceRequest), 11 (FeeCategory,
              Invoice), 59 (GLAccount).
==============================================================================*/
USE SIS_V1;
GO

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

/*------------------------------------------------------------------------------
  ServiceType : Data-driven catalogue of requestable services. Each row
  carries whether it bears a fee (and which FeeCategory prices it), a
  free-text note on required supporting documents, and a fulfillment SLA
  in days used to compute ServiceRequest.SLADueAt at submission time.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.ServiceType', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.ServiceType
    (
        ServiceTypeId           INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_ServiceType PRIMARY KEY,
        Code                     NVARCHAR(30)    NOT NULL CONSTRAINT UQ_ServiceType_Code UNIQUE,
        Name                     NVARCHAR(150)   NOT NULL,
        Description              NVARCHAR(500)   NULL,
        HasFee                   BIT             NOT NULL CONSTRAINT DF_ServiceType_HasFee DEFAULT 0,
        FeeCategoryId            INT             NULL,
        -- Flat institution-wide amount (not FeeStructure-tiered by program/campus/
        -- year like tuition — a document/service fee is normally a single flat
        -- price). Only meaningful when HasFee = 1.
        Amount                   DECIMAL(10,2)   NULL,
        RequiredDocumentsNote    NVARCHAR(500)   NULL,
        SLADays                  INT             NOT NULL CONSTRAINT DF_ServiceType_SLADays DEFAULT 5,
        DisplayOrder             INT             NOT NULL CONSTRAINT DF_ServiceType_DisplayOrder DEFAULT 0,
        CreatedBy                NVARCHAR(100)   NOT NULL,
        CreatedDate              DATETIME2       NOT NULL CONSTRAINT DF_ServiceType_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy               NVARCHAR(100)   NULL,
        ModifiedDate             DATETIME2       NULL,
        IsActive                 BIT             NOT NULL CONSTRAINT DF_ServiceType_IsActive DEFAULT 1
    );
END
GO

-- Idempotent add-column guard: covers both a fresh CREATE TABLE run above
-- (which already includes Amount) and re-running this script after the table
-- was created by an earlier version of this file that predated Amount.
IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.ServiceType') AND name = 'Amount')
    ALTER TABLE dbo.ServiceType ADD Amount DECIMAL(10,2) NULL;
GO

IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_ServiceType_FeeCategory')
    ALTER TABLE dbo.ServiceType ADD CONSTRAINT FK_ServiceType_FeeCategory
        FOREIGN KEY (FeeCategoryId) REFERENCES dbo.FeeCategory (FeeCategoryId);
GO

/*------------------------------------------------------------------------------
  ServiceRequest extensions : links a request to its catalogue entry, an
  optional fee invoice, the fulfilled document reference (reuses the existing
  document-upload infra — staff attaches the generated/signed document), and
  the computed SLA due date.
------------------------------------------------------------------------------*/
IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.ServiceRequest') AND name = 'ServiceTypeId')
    ALTER TABLE dbo.ServiceRequest ADD ServiceTypeId INT NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.ServiceRequest') AND name = 'FeeInvoiceId')
    ALTER TABLE dbo.ServiceRequest ADD FeeInvoiceId INT NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.ServiceRequest') AND name = 'FulfilledDocumentRef')
    ALTER TABLE dbo.ServiceRequest ADD FulfilledDocumentRef NVARCHAR(500) NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.ServiceRequest') AND name = 'SLADueAt')
    ALTER TABLE dbo.ServiceRequest ADD SLADueAt DATETIME2 NULL;
GO

IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_ServiceRequest_ServiceType')
    ALTER TABLE dbo.ServiceRequest ADD CONSTRAINT FK_ServiceRequest_ServiceType
        FOREIGN KEY (ServiceTypeId) REFERENCES dbo.ServiceType (ServiceTypeId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_ServiceRequest_Invoice')
    ALTER TABLE dbo.ServiceRequest ADD CONSTRAINT FK_ServiceRequest_Invoice
        FOREIGN KEY (FeeInvoiceId) REFERENCES dbo.Invoice (InvoiceId);
GO

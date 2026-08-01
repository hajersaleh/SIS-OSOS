/*==============================================================================
  File      : 33_AdvisoryCommitteeCase.sql
  Module    : Advisory Management — Advisory Committees (Case/Decision) (WP-3.2)
  Database  : SIS_V1  (Microsoft SQL Server)
  Purpose   : Wires the already-existing dbo.AdvisoryCommittee /
              dbo.AdvisoryCommitteeMember tables (created but unused in
              18_Notifications_Advisory_Appointments.sql, Section 2) into a
              committee case workflow: a committee opens a Case against a
              Student (AcademicProbation / DismissalRisk / AppealReview /
              Other), tracks it through Open -> UnderReview -> Decided ->
              Closed, and records one or more Decisions. A Decision may flag
              StatusChangeRequired = 1 with a target NewStatus — the service
              layer applies that transition exclusively via the existing
              StudentService.changeStudentStatus state machine
              (backend/src/services/student.service.js), never a raw UPDATE,
              so the normal audit trail / notification side-effects fire.
  Notes     : Idempotent (IF OBJECT_ID checks). Depends on 05_Student.sql
              (dbo.Student) and 18_Notifications_Advisory_Appointments.sql
              (dbo.AdvisoryCommittee). Does NOT recreate AdvisoryCommittee /
              AdvisoryCommitteeMember — those already exist.
              Next free schema number at authoring time: 29 (OrganizationDiscount),
              30 (PaymentPlan), 31 (PaymentCheckout / RefundDunning) were
              already claimed by parallel WP-2.x agents in this wave, and 32
              was reserved for ERPPostingBatch per the WP-3.2 task brief, so
              this file takes 33 to avoid any collision. Adds a COMMITTEE_CASE
              numbering scheme (CASE-2026-NNNNNN) to Seeds/01_NumberingSchemes.sql.
==============================================================================*/
USE SIS_V1;
GO

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

/*------------------------------------------------------------------------------
  CommitteeCase : A case opened by an Advisory Committee against a Student.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.CommitteeCase', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.CommitteeCase
    (
        CaseId          INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_CommitteeCase PRIMARY KEY,
        CaseNumber      NVARCHAR(30)     NOT NULL CONSTRAINT UQ_CommitteeCase_Number UNIQUE,
        CommitteeId     INT              NOT NULL,
        StudentId       INT              NOT NULL,
        CaseType        NVARCHAR(30)     NOT NULL
                        CONSTRAINT CK_CommitteeCase_Type
                        CHECK (CaseType IN (N'AcademicProbation',N'DismissalRisk',N'AppealReview',N'Other')),
        OpenedBy        NVARCHAR(100)    NOT NULL,
        OpenedDate      DATETIME2        NOT NULL CONSTRAINT DF_CommitteeCase_OpenedDate DEFAULT GETUTCDATE(),
        Status          NVARCHAR(20)     NOT NULL
                        CONSTRAINT DF_CommitteeCase_Status DEFAULT N'Open'
                        CONSTRAINT CK_CommitteeCase_Status CHECK (Status IN (N'Open',N'UnderReview',N'Decided',N'Closed')),
        Summary         NVARCHAR(MAX)    NULL,
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_CommitteeCase_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_CommitteeCase_IsActive DEFAULT 1,
        CONSTRAINT FK_CommitteeCase_Committee FOREIGN KEY (CommitteeId) REFERENCES dbo.AdvisoryCommittee (CommitteeId),
        CONSTRAINT FK_CommitteeCase_Student FOREIGN KEY (StudentId) REFERENCES dbo.Student (StudentId)
    );

    CREATE NONCLUSTERED INDEX IX_CommitteeCase_Student ON dbo.CommitteeCase (StudentId);
    CREATE NONCLUSTERED INDEX IX_CommitteeCase_Committee ON dbo.CommitteeCase (CommitteeId);
    CREATE NONCLUSTERED INDEX IX_CommitteeCase_Status ON dbo.CommitteeCase (Status);
END
GO

/*------------------------------------------------------------------------------
  CommitteeDecision : One or more decisions recorded against a CommitteeCase.
  NewStatus is the target dbo.Student.CurrentStatus when StatusChangeRequired
  = 1; validated at the service layer against StudentService's transition
  table and applied only through StudentService.changeStudentStatus — never
  written directly here.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.CommitteeDecision', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.CommitteeDecision
    (
        DecisionId              INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_CommitteeDecision PRIMARY KEY,
        CaseId                  INT             NOT NULL,
        DecisionText            NVARCHAR(MAX)   NOT NULL,
        DecidedBy                NVARCHAR(100)  NOT NULL,
        DecidedDate               DATETIME2     NOT NULL CONSTRAINT DF_CommitteeDecision_DecidedDate DEFAULT GETUTCDATE(),
        StatusChangeRequired       BIT           NOT NULL CONSTRAINT DF_CommitteeDecision_StatusChangeRequired DEFAULT 0,
        NewStatus                   NVARCHAR(20) NULL,
        StatusChangeReason            NVARCHAR(500) NULL,
        CreatedBy                      NVARCHAR(100) NOT NULL,
        CreatedDate                     DATETIME2    NOT NULL CONSTRAINT DF_CommitteeDecision_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy                      NVARCHAR(100) NULL,
        ModifiedDate                     DATETIME2    NULL,
        IsActive                         BIT          NOT NULL CONSTRAINT DF_CommitteeDecision_IsActive DEFAULT 1,
        CONSTRAINT FK_CommitteeDecision_Case FOREIGN KEY (CaseId) REFERENCES dbo.CommitteeCase (CaseId),
        CONSTRAINT CK_CommitteeDecision_NewStatus CHECK (StatusChangeRequired = 0 OR NewStatus IS NOT NULL)
    );

    CREATE NONCLUSTERED INDEX IX_CommitteeDecision_Case ON dbo.CommitteeDecision (CaseId);
END
GO

PRINT N'[Schema/33] CommitteeCase / CommitteeDecision created.';
GO

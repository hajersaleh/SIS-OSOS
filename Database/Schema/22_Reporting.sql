/*==============================================================================
  File      : 22_Reporting.sql
  Module    : Reporting & Analytics
  Database  : SIS_V1  (Microsoft SQL Server)
  Purpose   : Governed reporting layer over all modules — report catalog,
              export audit, pre-computed aggregate tables for dashboards, and
              read-optimised views. Isolated from OLTP write paths.
  Notes     : Idempotent. Run as part of ordered build (00 -> 22).
              PascalCase singular table names. Soft delete via IsActive.

              CROSS-MODULE DEPENDENCY: the views and aggregate-refresh logic in
              this script read from tables owned by other modules (Student,
              Program, Major, Batch, Campus, Faculty, Department, StaffMember,
              Semester, Course, CourseSection, Enrollment, Invoice, Payment,
              AttendanceSession, AttendanceRecord, StudentCourseAttendanceSummary,
              Application, WorkflowInstance, WorkflowStep, WorkflowDefinition,
              AppUser). Views are created with SCHEMABINDING-free definitions and
              guarded so this script is safe to re-run; if a referenced base
              table is not yet present the individual view create is skipped and
              a warning is printed rather than failing the whole build.
==============================================================================*/
USE SIS_V1;
GO

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

/*==============================================================================
  1. REPORT CATALOG
==============================================================================*/
IF OBJECT_ID(N'dbo.ReportCatalog', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.ReportCatalog
    (
        ReportId            INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_ReportCatalog PRIMARY KEY,
        ReportCode          NVARCHAR(100)   NOT NULL CONSTRAINT UQ_ReportCatalog_Code UNIQUE,
        ReportName          NVARCHAR(200)   NOT NULL,
        Description         NVARCHAR(1000)  NULL,
        Module              NVARCHAR(50)    NOT NULL,
        ReportType          NVARCHAR(20)    NOT NULL
                            CONSTRAINT CK_ReportCatalog_Type
                            CHECK (ReportType IN (N'Operational', N'Management', N'Statistical', N'SSRS')),
        RequiredPermission  NVARCHAR(200)   NULL,
        Parameters          NVARCHAR(MAX)   NULL,   -- JSON schema describing parameters
        IsSSRS              BIT             NOT NULL CONSTRAINT DF_ReportCatalog_IsSSRS DEFAULT 0,
        SSRSPath            NVARCHAR(500)   NULL,
        CreatedBy           NVARCHAR(100)   NOT NULL CONSTRAINT DF_ReportCatalog_CreatedBy DEFAULT (SUSER_SNAME()),
        CreatedDate         DATETIME2       NOT NULL CONSTRAINT DF_ReportCatalog_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy          NVARCHAR(100)   NULL,
        ModifiedDate        DATETIME2       NULL,
        IsActive            BIT             NOT NULL CONSTRAINT DF_ReportCatalog_IsActive DEFAULT 1,
        CONSTRAINT CK_ReportCatalog_SSRSPath CHECK (IsSSRS = 0 OR SSRSPath IS NOT NULL)
    );
END
GO

/*==============================================================================
  2. REPORT EXPORT LOG  (personal-data export audit trail)
==============================================================================*/
IF OBJECT_ID(N'dbo.ReportExportLog', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.ReportExportLog
    (
        ExportId        BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_ReportExportLog PRIMARY KEY,
        ReportCode      NVARCHAR(100)   NOT NULL,
        ExportedBy      INT             NULL,
        ExportedByName  NVARCHAR(100)   NULL,
        ExportedDate    DATETIME2       NOT NULL CONSTRAINT DF_ReportExportLog_Date DEFAULT GETUTCDATE(),
        Parameters      NVARCHAR(MAX)   NULL,
        Format          NVARCHAR(20)    NOT NULL
                        CONSTRAINT CK_ReportExportLog_Format
                        CHECK (Format IN (N'Excel', N'PDF', N'CSV', N'JSON')),
        RecordCount     INT             NULL,
        FileSizeBytes   INT             NULL,
        ClientIp        NVARCHAR(50)    NULL,
        CorrelationId   NVARCHAR(200)   NULL,
        CreatedBy       NVARCHAR(100)   NOT NULL CONSTRAINT DF_ReportExportLog_CreatedBy DEFAULT (SUSER_SNAME()),
        CreatedDate     DATETIME2       NOT NULL CONSTRAINT DF_ReportExportLog_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)   NULL,
        ModifiedDate    DATETIME2       NULL,
        IsActive        BIT             NOT NULL CONSTRAINT DF_ReportExportLog_IsActive DEFAULT 1
    );
END
GO

/*==============================================================================
  3. AGGREGATE TABLES  (pre-computed; refreshed incrementally + nightly)
==============================================================================*/

/*------------------------------------------------------------------------------
  agg_EnrollmentBySemester
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.agg_EnrollmentBySemester', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.agg_EnrollmentBySemester
    (
        AggId           BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_agg_EnrollmentBySemester PRIMARY KEY,
        SemesterId      INT             NOT NULL,
        ProgramId       INT             NULL,
        CampusId        INT             NULL,
        TotalEnrolled   INT             NOT NULL CONSTRAINT DF_aggEnr_TotalEnrolled DEFAULT 0,
        TotalActive     INT             NOT NULL CONSTRAINT DF_aggEnr_TotalActive DEFAULT 0,
        NewStudents     INT             NOT NULL CONSTRAINT DF_aggEnr_NewStudents DEFAULT 0,
        Transfers       INT             NOT NULL CONSTRAINT DF_aggEnr_Transfers DEFAULT 0,
        Withdrawals     INT             NOT NULL CONSTRAINT DF_aggEnr_Withdrawals DEFAULT 0,
        RefreshDate     DATETIME2       NOT NULL CONSTRAINT DF_aggEnr_RefreshDate DEFAULT GETUTCDATE(),
        CONSTRAINT UQ_agg_EnrollmentBySemester UNIQUE (SemesterId, ProgramId, CampusId)
    );
END
GO

/*------------------------------------------------------------------------------
  agg_AttendanceBySemester
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.agg_AttendanceBySemester', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.agg_AttendanceBySemester
    (
        AggId               BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_agg_AttendanceBySemester PRIMARY KEY,
        SemesterId          INT             NOT NULL,
        SectionId           INT             NULL,
        AvgAttendancePercent DECIMAL(5,2)   NOT NULL CONSTRAINT DF_aggAtt_Avg DEFAULT 0,
        AtRiskCount         INT             NOT NULL CONSTRAINT DF_aggAtt_AtRisk DEFAULT 0,
        RefreshDate         DATETIME2       NOT NULL CONSTRAINT DF_aggAtt_RefreshDate DEFAULT GETUTCDATE(),
        CONSTRAINT UQ_agg_AttendanceBySemester UNIQUE (SemesterId, SectionId)
    );
END
GO

/*------------------------------------------------------------------------------
  agg_GradeBySemester
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.agg_GradeBySemester', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.agg_GradeBySemester
    (
        AggId       BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_agg_GradeBySemester PRIMARY KEY,
        SemesterId  INT             NOT NULL,
        SectionId   INT             NULL,
        CourseId    INT             NULL,
        AvgGrade    DECIMAL(4,2)    NOT NULL CONSTRAINT DF_aggGrd_Avg DEFAULT 0,
        PassRate    DECIMAL(5,2)    NOT NULL CONSTRAINT DF_aggGrd_Pass DEFAULT 0,
        FailRate    DECIMAL(5,2)    NOT NULL CONSTRAINT DF_aggGrd_Fail DEFAULT 0,
        RefreshDate DATETIME2       NOT NULL CONSTRAINT DF_aggGrd_RefreshDate DEFAULT GETUTCDATE(),
        CONSTRAINT UQ_agg_GradeBySemester UNIQUE (SemesterId, SectionId, CourseId)
    );
END
GO

/*------------------------------------------------------------------------------
  agg_FinanceBySemester
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.agg_FinanceBySemester', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.agg_FinanceBySemester
    (
        AggId           BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_agg_FinanceBySemester PRIMARY KEY,
        SemesterId      INT             NOT NULL,
        CampusId        INT             NULL,
        ProgramId       INT             NULL,
        TotalBilled     DECIMAL(18,2)   NOT NULL CONSTRAINT DF_aggFin_Billed DEFAULT 0,
        TotalCollected  DECIMAL(18,2)   NOT NULL CONSTRAINT DF_aggFin_Collected DEFAULT 0,
        TotalOutstanding DECIMAL(18,2)  NOT NULL CONSTRAINT DF_aggFin_Outstanding DEFAULT 0,
        CollectionRate  DECIMAL(5,2)    NOT NULL CONSTRAINT DF_aggFin_Rate DEFAULT 0,
        RefreshDate     DATETIME2       NOT NULL CONSTRAINT DF_aggFin_RefreshDate DEFAULT GETUTCDATE(),
        CONSTRAINT UQ_agg_FinanceBySemester UNIQUE (SemesterId, CampusId, ProgramId)
    );
END
GO

/*------------------------------------------------------------------------------
  agg_AdmissionBySemester
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.agg_AdmissionBySemester', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.agg_AdmissionBySemester
    (
        AggId               BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_agg_AdmissionBySemester PRIMARY KEY,
        SemesterId          INT             NOT NULL,
        ProgramId           INT             NULL,
        CampusId            INT             NULL,
        TotalApplications   INT             NOT NULL CONSTRAINT DF_aggAdm_Apps DEFAULT 0,
        TotalApproved       INT             NOT NULL CONSTRAINT DF_aggAdm_Approved DEFAULT 0,
        TotalRejected       INT             NOT NULL CONSTRAINT DF_aggAdm_Rejected DEFAULT 0,
        TotalEnrolled       INT             NOT NULL CONSTRAINT DF_aggAdm_Enrolled DEFAULT 0,
        ConversionRate      DECIMAL(5,2)    NOT NULL CONSTRAINT DF_aggAdm_Conversion DEFAULT 0,
        RefreshDate         DATETIME2       NOT NULL CONSTRAINT DF_aggAdm_RefreshDate DEFAULT GETUTCDATE(),
        CONSTRAINT UQ_agg_AdmissionBySemester UNIQUE (SemesterId, ProgramId, CampusId)
    );
END
GO

/*==============================================================================
  4. INDEXES on aggregate & catalog tables
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_ReportCatalog_Module' AND object_id = OBJECT_ID(N'dbo.ReportCatalog'))
    CREATE NONCLUSTERED INDEX IX_ReportCatalog_Module ON dbo.ReportCatalog (Module, ReportType) WHERE IsActive = 1;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_ReportExportLog_Report_Date' AND object_id = OBJECT_ID(N'dbo.ReportExportLog'))
    CREATE NONCLUSTERED INDEX IX_ReportExportLog_Report_Date ON dbo.ReportExportLog (ReportCode, ExportedDate DESC);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_ReportExportLog_User_Date' AND object_id = OBJECT_ID(N'dbo.ReportExportLog'))
    CREATE NONCLUSTERED INDEX IX_ReportExportLog_User_Date ON dbo.ReportExportLog (ExportedBy, ExportedDate DESC);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_aggEnr_Semester' AND object_id = OBJECT_ID(N'dbo.agg_EnrollmentBySemester'))
    CREATE NONCLUSTERED INDEX IX_aggEnr_Semester ON dbo.agg_EnrollmentBySemester (SemesterId) INCLUDE (ProgramId, CampusId, TotalEnrolled, TotalActive);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_aggAtt_Semester' AND object_id = OBJECT_ID(N'dbo.agg_AttendanceBySemester'))
    CREATE NONCLUSTERED INDEX IX_aggAtt_Semester ON dbo.agg_AttendanceBySemester (SemesterId) INCLUDE (SectionId, AvgAttendancePercent, AtRiskCount);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_aggGrd_Semester' AND object_id = OBJECT_ID(N'dbo.agg_GradeBySemester'))
    CREATE NONCLUSTERED INDEX IX_aggGrd_Semester ON dbo.agg_GradeBySemester (SemesterId) INCLUDE (SectionId, CourseId, AvgGrade, PassRate, FailRate);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_aggFin_Semester' AND object_id = OBJECT_ID(N'dbo.agg_FinanceBySemester'))
    CREATE NONCLUSTERED INDEX IX_aggFin_Semester ON dbo.agg_FinanceBySemester (SemesterId) INCLUDE (CampusId, ProgramId, TotalBilled, TotalCollected, TotalOutstanding, CollectionRate);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_aggAdm_Semester' AND object_id = OBJECT_ID(N'dbo.agg_AdmissionBySemester'))
    CREATE NONCLUSTERED INDEX IX_aggAdm_Semester ON dbo.agg_AdmissionBySemester (SemesterId) INCLUDE (ProgramId, CampusId, TotalApplications, TotalApproved, TotalEnrolled, ConversionRate);
GO

/*==============================================================================
  5. VIEWS
  Each view is (re)created only when its base tables exist, so this script is
  safe to run before the owning modules' scripts. Re-run 22 after modules 02-21
  to materialise any views that were skipped on an earlier pass.
==============================================================================*/

/*------------------------------------------------------------------------------
  vw_StudentProfile : Student + Program + Major + Batch + Campus + Advisor
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.Student', N'U') IS NOT NULL
BEGIN
    EXEC(N'
    CREATE OR ALTER VIEW dbo.vw_StudentProfile
    AS
    SELECT
        s.StudentId,
        s.StudentNumber,
        s.FirstName,
        s.LastName,
        (s.FirstName + N'' '' + s.LastName)          AS FullName,
        s.Email,
        s.Gender,
        s.NationalityId,
        s.NationalId,
        s.PassportNumber,
        s.Phone,
        s.DateOfBirth,
        s.UserId,
        s.ApplicationId,
        s.CurrentSemesterId,
        s.TotalCreditHoursEarned,
        s.TotalCreditHoursAttempted,
        s.AdvisorId,
        s.SponsorId,
        s.FirstNameAr,
        s.LastNameAr,
        s.PersonalEmail,
        s.Photo,
        s.ExpectedGraduationYear,
        s.CardIssueDate,
        s.CardRenewalCount,
        s.CreatedBy,
        s.CreatedDate,
        s.ModifiedBy,
        s.ModifiedDate,
        s.IsActive,
        s.CurrentStatus,
        s.CurrentStatus                              AS StudentStatus,
        s.EnrollmentDate,
        s.CumulativeGPA,
        s.CumulativeGPA                              AS CurrentCGPA,
        p.ProgramId,
        p.ProgramCode,
        p.ProgramName,
        p.ProgramType                                AS DegreeLevel,
        m.MajorId,
        m.MajorName,
        b.BatchId,
        b.BatchCode,
        b.AcademicYearId                             AS AdmissionYearId,
        c.CampusId,
        c.CampusName,
        d.DepartmentId,
        d.DepartmentName,
        f.FacultyId,
        f.FacultyName,
        sp.StudyPlanId,
        sp.PlanName                                  AS StudyPlanName,
        adv.StaffId                                 AS AdvisorStaffId,
        (adv.FirstName + N'' '' + adv.LastName)      AS AdvisorName
    FROM dbo.Student s
    LEFT JOIN dbo.Program    p   ON p.ProgramId    = s.ProgramId
    LEFT JOIN dbo.Major      m   ON m.MajorId      = s.MajorId
    LEFT JOIN dbo.Batch      b   ON b.BatchId      = s.BatchId
    LEFT JOIN dbo.Campus     c   ON c.CampusId     = s.CampusId
    LEFT JOIN dbo.Department  d  ON d.DepartmentId = p.DepartmentId
    LEFT JOIN dbo.Faculty     f  ON f.FacultyId    = d.FacultyId
    LEFT JOIN dbo.StudyPlan  sp  ON sp.StudyPlanId = s.StudyPlanId
    LEFT JOIN dbo.StaffMember adv ON adv.StaffId   = s.AdvisorId
    WHERE s.IsActive = 1;');
END
ELSE
    PRINT N'[22_Reporting] SKIP vw_StudentProfile — base table dbo.Student not present yet.';
GO

/*------------------------------------------------------------------------------
  vw_CourseEnrollmentDetail : Enrollment + Section + Course + Student
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.Enrollment', N'U') IS NOT NULL
   AND OBJECT_ID(N'dbo.CourseSection', N'U') IS NOT NULL
   AND OBJECT_ID(N'dbo.Course', N'U') IS NOT NULL
   AND OBJECT_ID(N'dbo.Student', N'U') IS NOT NULL
BEGIN
    EXEC(N'
    CREATE OR ALTER VIEW dbo.vw_CourseEnrollmentDetail
    AS
    SELECT
        e.EnrollmentId,
        e.SemesterId,
        e.StudentId,
        s.StudentNumber,
        (s.FirstName + N'' '' + s.LastName)          AS StudentName,
        s.ProgramId,
        s.CampusId,
        e.SectionId,
        sec.SectionCode,
        sec.Capacity,
        sec.InstructorStaffId,
        cr.CourseId,
        cr.CourseCode,
        cr.CourseName,
        cr.CreditHours,
        cr.DepartmentId,
        e.EnrollmentStatus,
        e.LetterGrade,
        e.GradePoints,
        e.EnrollmentDate
    FROM dbo.Enrollment e
    JOIN dbo.CourseSection sec ON sec.SectionId = e.SectionId
    JOIN dbo.Course cr         ON cr.CourseId   = sec.CourseId
    JOIN dbo.Student s         ON s.StudentId   = e.StudentId
    WHERE e.IsActive = 1;');
END
ELSE
    PRINT N'[22_Reporting] SKIP vw_CourseEnrollmentDetail — base tables not present yet.';
GO

/*------------------------------------------------------------------------------
  vw_StudentFinancialSummary : Student + Invoice aggregates
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.Student', N'U') IS NOT NULL
   AND OBJECT_ID(N'dbo.Invoice', N'U') IS NOT NULL
BEGIN
    EXEC(N'
    CREATE OR ALTER VIEW dbo.vw_StudentFinancialSummary
    AS
    SELECT
        s.StudentId,
        s.StudentNumber,
        (s.FirstName + N'' '' + s.LastName)          AS StudentName,
        s.ProgramId,
        s.CampusId,
        COUNT(i.InvoiceId)                           AS InvoiceCount,
        ISNULL(SUM(i.TotalAmount), 0)                AS TotalBilled,
        ISNULL(SUM(i.PaidAmount), 0)                 AS TotalPaid,
        ISNULL(SUM(i.BalanceAmount), 0)              AS TotalOutstanding,
        SUM(CASE WHEN i.BalanceAmount > 0 AND i.DueDate < CAST(GETUTCDATE() AS DATE)
                 THEN 1 ELSE 0 END)                  AS OverdueInvoiceCount,
        MAX(i.DueDate)                               AS LatestDueDate
    FROM dbo.Student s
    LEFT JOIN dbo.Invoice i ON i.StudentId = s.StudentId AND i.IsActive = 1
    WHERE s.IsActive = 1
    GROUP BY s.StudentId, s.StudentNumber, s.FirstName, s.LastName, s.ProgramId, s.CampusId;');
END
ELSE
    PRINT N'[22_Reporting] SKIP vw_StudentFinancialSummary — base tables not present yet.';
GO

/*------------------------------------------------------------------------------
  vw_SectionAttendanceSummary : Section + Attendance summary
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.CourseSection', N'U') IS NOT NULL
   AND OBJECT_ID(N'dbo.AttendanceSession', N'U') IS NOT NULL
   AND OBJECT_ID(N'dbo.AttendanceRecord', N'U') IS NOT NULL
BEGIN
    EXEC(N'
    CREATE OR ALTER VIEW dbo.vw_SectionAttendanceSummary
    AS
    SELECT
        sec.SectionId,
        sec.SectionCode,
        co.SemesterId,
        co.CourseId,
        co.CampusId,
        COUNT(DISTINCT ses.SessionId)                AS SessionCount,
        COUNT(ar.RecordId)                           AS TotalMarks,
        SUM(CASE WHEN ar.Status = N''Present'' THEN 1 ELSE 0 END) AS PresentCount,
        SUM(CASE WHEN ar.Status = N''Absent''  THEN 1 ELSE 0 END) AS AbsentCount,
        SUM(CASE WHEN ar.Status = N''Late''    THEN 1 ELSE 0 END) AS LateCount,
        CAST(CASE WHEN COUNT(ar.RecordId) = 0 THEN 0
             ELSE 100.0 * SUM(CASE WHEN ar.Status IN (N''Present'', N''Late'') THEN 1 ELSE 0 END)
                  / COUNT(ar.RecordId) END AS DECIMAL(5,2))                 AS AttendancePercent
    FROM dbo.CourseSection sec
    JOIN dbo.CourseOffering co          ON co.OfferingId = sec.OfferingId
    LEFT JOIN dbo.AttendanceSession ses ON ses.SectionId = sec.SectionId AND ses.IsActive = 1
    LEFT JOIN dbo.AttendanceRecord  ar  ON ar.SessionId  = ses.SessionId  AND ar.IsActive = 1
    WHERE sec.IsActive = 1
    GROUP BY sec.SectionId, sec.SectionCode, co.SemesterId, co.CourseId, co.CampusId;');
END
ELSE
    PRINT N'[22_Reporting] SKIP vw_SectionAttendanceSummary — base tables not present yet.';
GO

/*------------------------------------------------------------------------------
  vw_WorkflowPendingApprovals : Pending workflow instances by actor
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.WorkflowInstance', N'U') IS NOT NULL
   AND OBJECT_ID(N'dbo.WorkflowStep', N'U') IS NOT NULL
BEGIN
    EXEC(N'
    CREATE OR ALTER VIEW dbo.vw_WorkflowPendingApprovals
    AS
    SELECT
        wi.InstanceId,
        wi.WorkflowCode,
        wd.WorkflowName,
        wd.Module,
        wi.EntityType,
        wi.EntityId,
        wi.CurrentStepId,
        ws.StepName,
        ws.StepOrder,
        ws.AssignedRoleId,
        ws.AssignedUserId,
        wi.InstanceStatus,
        wi.SubmittedDate,
        DATEDIFF(HOUR, wi.SubmittedDate, GETUTCDATE()) AS PendingHours,
        ws.SLAHours,
        CASE WHEN ws.SLAHours IS NOT NULL
              AND DATEDIFF(HOUR, wi.SubmittedDate, GETUTCDATE()) > ws.SLAHours
             THEN 1 ELSE 0 END                        AS IsSLABreached
    FROM dbo.WorkflowInstance wi
    JOIN dbo.WorkflowStep ws ON ws.StepId = wi.CurrentStepId
    LEFT JOIN dbo.WorkflowDefinition wd ON wd.WorkflowCode = wi.WorkflowCode
    WHERE wi.IsActive = 1
      AND wi.InstanceStatus IN (N''Submitted'', N''UnderReview'');');
END
ELSE
    PRINT N'[22_Reporting] SKIP vw_WorkflowPendingApprovals — base tables not present yet.';
GO

/*==============================================================================
  6. SEED — ReportCatalog (standard reports across all modules)
==============================================================================*/
MERGE dbo.ReportCatalog AS tgt
USING (VALUES
    -- Admissions
    (N'OPR-ADM-01', N'Applications Register', N'Applications by status, program, funding and SLA age.', N'Admissions', N'Operational', N'REPORTS.READ', 0, NULL),
    (N'OPR-ADM-03', N'Offer Expiry & Waitlist Monitor', N'Pending offers approaching expiry and waitlist positions.', N'Admissions', N'Operational', N'REPORTS.READ', 0, NULL),
    (N'MGT-ADM-01', N'Admission Funnel', N'Applications to enrolled conversion by program and campus.', N'Admissions', N'Management', N'REPORTS.READ', 0, NULL),
    (N'STA-ADM-01', N'Admissions by Nationality', N'Applicant demographic distribution.', N'Admissions', N'Statistical', N'REPORTS.READ', 0, NULL),
    -- Students / Enrollment
    (N'MGT-ENR-01', N'Enrollment Trend', N'Enrolled, new, active and withdrawn students over recent semesters.', N'Students', N'Management', N'REPORTS.READ', 0, NULL),
    (N'STA-ENR-01', N'Enrollment by Program', N'Active enrollment broken down by program.', N'Students', N'Statistical', N'REPORTS.READ', 0, NULL),
    (N'STA-ENR-02', N'Retention Cohort', N'Year-on-year cohort retention rate.', N'Students', N'Statistical', N'REPORTS.READ', 0, NULL),
    (N'SSRS-STU-01', N'Official Transcript', N'Official academic transcript (SSRS/RDL).', N'Students', N'SSRS', N'REPORTS.READ', 1, N'/SIS/Student/OfficialTranscript'),
    -- Registration / Academic
    (N'OPR-REG-01', N'Registration Progress Live', N'Per-program registration fill rates.', N'Registration', N'Operational', N'REPORTS.READ', 0, NULL),
    (N'MGT-ACA-01', N'Grade Distribution', N'Letter-grade distribution by section, course or department.', N'Grades', N'Management', N'REPORTS.READ', 0, NULL),
    (N'MGT-ACA-02', N'Pass Rate by Program', N'Pass and fail rates by program per semester.', N'Grades', N'Management', N'REPORTS.READ', 0, NULL),
    (N'STA-ACA-01', N'GPA Distribution', N'GPA bucket distribution for a cohort.', N'Grades', N'Statistical', N'REPORTS.READ', 0, NULL),
    (N'OPR-ACA-01', N'At-Risk Students', N'Students below GPA or attendance thresholds.', N'Grades', N'Operational', N'REPORTS.READ', 0, NULL),
    -- Attendance
    (N'OPR-ATT-01', N'Section Attendance Register', N'Signed attendance register for a section.', N'Attendance', N'Operational', N'REPORTS.READ', 0, NULL),
    (N'MGT-ATT-01', N'Attendance Trend', N'Weekly average attendance percentage.', N'Attendance', N'Management', N'REPORTS.READ', 0, NULL),
    (N'STA-ATT-01', N'Attendance by Department', N'Department attendance comparison.', N'Attendance', N'Statistical', N'REPORTS.READ', 0, NULL),
    -- Finance
    (N'OPR-FIN-01', N'Daily Collection', N'Collections by method, cashier and campus.', N'Finance', N'Operational', N'REPORTS.READ', 0, NULL),
    (N'OPR-FIN-02', N'Invoice Register / Open Items', N'Outstanding and overdue invoices.', N'Finance', N'Operational', N'REPORTS.READ', 0, NULL),
    (N'MGT-FIN-01', N'Collection Summary', N'Billed, collected and outstanding by semester.', N'Finance', N'Management', N'REPORTS.READ', 0, NULL),
    (N'STA-FIN-01', N'AR Aging', N'Outstanding receivables aged 0-30/31-60/61-90/90+.', N'Finance', N'Statistical', N'REPORTS.READ', 0, NULL),
    (N'SSRS-FIN-01', N'Official Fee Invoice', N'Official student fee invoice (SSRS/RDL).', N'Finance', N'SSRS', N'REPORTS.READ', 1, N'/SIS/Finance/OfficialInvoice'),
    -- Workflow
    (N'OPR-WFL-01', N'Pending Approvals Aging', N'Pending approvals across all modules with SLA aging.', N'Workflow', N'Operational', N'REPORTS.READ', 0, NULL),
    -- Executive
    (N'MGT-EXE-01', N'Institution KPI Dashboard', N'Executive KPI dashboard across all modules.', N'Executive', N'Management', N'REPORTS.READ', 0, NULL)
) AS src (ReportCode, ReportName, Description, Module, ReportType, RequiredPermission, IsSSRS, SSRSPath)
ON tgt.ReportCode = src.ReportCode
WHEN NOT MATCHED BY TARGET THEN
    INSERT (ReportCode, ReportName, Description, Module, ReportType, RequiredPermission, IsSSRS, SSRSPath, CreatedBy)
    VALUES (src.ReportCode, src.ReportName, src.Description, src.Module, src.ReportType, src.RequiredPermission, src.IsSSRS, src.SSRSPath, N'db-designer');
GO

/*==============================================================================
  VERSION STAMP
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM dbo.SchemaVersion WHERE ScriptNumber = 22)
    INSERT INTO dbo.SchemaVersion (ScriptNumber, ScriptName, AppliedDate, AppliedBy, CreatedBy)
    VALUES (22, N'22_Reporting', GETUTCDATE(), N'reporting-agent', N'reporting-agent');
GO

/*==============================================================================
  File      : 18_Notifications_Advisory_Appointments.sql
  Module    : Notification Center, Advisory Management, Appointment Management
  Database  : SIS_V1  (Microsoft SQL Server)
  Purpose   : Template-driven notification engine (templates, rules, delivery
              log, in-system inbox), academic advisory (committees, advisor
              assignments, advising sessions, recommendations) and appointment
              scheduling (recurring schedules, generated slots, bookings).
  Notes     : Idempotent. StudentId columns reference dbo.Student (owned by the
              Student Management module) and are intentionally left without a
              hard FK so this script can deploy independently of module load
              order. UserNotificationPreference already lives in 01_Security.sql.
==============================================================================*/
USE SIS_V1;
GO

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

/*==============================================================================
  SECTION 1 — NOTIFICATION CENTER
==============================================================================*/

/*------------------------------------------------------------------------------
  NotificationTemplate : Channel/language-specific message templates with
  {{Placeholder}} tokens. Versioned; TemplateCode is the stable business key.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.NotificationTemplate', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.NotificationTemplate
    (
        TemplateId      INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_NotificationTemplate PRIMARY KEY,
        TemplateCode    NVARCHAR(100)    NOT NULL,
        TemplateName    NVARCHAR(200)    NOT NULL,
        Channel         NVARCHAR(20)     NOT NULL
                        CONSTRAINT CK_NotificationTemplate_Channel CHECK (Channel IN (N'Email',N'SMS',N'InSystem')),
        Language        NVARCHAR(10)     NOT NULL CONSTRAINT DF_NotificationTemplate_Language DEFAULT N'en',
        Subject         NVARCHAR(500)    NULL,
        Body            NVARCHAR(MAX)    NOT NULL,
        Placeholders    NVARCHAR(MAX)    NULL,   -- JSON array of placeholder names
        Version         INT              NOT NULL CONSTRAINT DF_NotificationTemplate_Version DEFAULT 1,
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_NotificationTemplate_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_NotificationTemplate_IsActive DEFAULT 1,
        CONSTRAINT UQ_NotificationTemplate UNIQUE (TemplateCode, Channel, Language)
    );
END
GO

/*------------------------------------------------------------------------------
  NotificationRule : Maps a business EventCode to a template + channels +
  recipient resolution strategy. Data-driven; no event is hardcoded.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.NotificationRule', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.NotificationRule
    (
        RuleId              INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_NotificationRule PRIMARY KEY,
        EventCode           NVARCHAR(100)   NOT NULL,
        TemplateCode        NVARCHAR(100)   NOT NULL,
        Channels            NVARCHAR(100)   NOT NULL,   -- JSON array e.g. ["Email","InSystem"]
        RecipientResolver   NVARCHAR(50)    NOT NULL
                            CONSTRAINT CK_NotificationRule_Resolver
                            CHECK (RecipientResolver IN (N'EntityOwner',N'RoleMembers',N'PositionHolder',N'ExplicitList')),
        RecipientRoleCode   NVARCHAR(50)    NULL,
        Category            NVARCHAR(50)     NOT NULL CONSTRAINT DF_NotificationRule_Category DEFAULT N'General',
        CreatedBy           NVARCHAR(100)   NOT NULL,
        CreatedDate         DATETIME2       NOT NULL CONSTRAINT DF_NotificationRule_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy          NVARCHAR(100)   NULL,
        ModifiedDate        DATETIME2       NULL,
        IsActive            BIT             NOT NULL CONSTRAINT DF_NotificationRule_IsActive DEFAULT 1
    );

    CREATE NONCLUSTERED INDEX IX_NotificationRule_Event
        ON dbo.NotificationRule (EventCode) WHERE IsActive = 1;
END
GO

/*------------------------------------------------------------------------------
  NotificationLog : Per-recipient, per-channel delivery record with retry
  bookkeeping and dead-letter status. BIGINT identity for high volume.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.NotificationLog', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.NotificationLog
    (
        LogId           BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_NotificationLog PRIMARY KEY,
        TemplateCode    NVARCHAR(100)   NULL,
        Channel         NVARCHAR(20)    NOT NULL
                        CONSTRAINT CK_NotificationLog_Channel CHECK (Channel IN (N'Email',N'SMS',N'InSystem')),
        RecipientUserId INT             NULL,
        RecipientEmail  NVARCHAR(200)   NULL,
        RecipientPhone  NVARCHAR(50)    NULL,
        Subject         NVARCHAR(500)   NULL,
        BodyPreview     NVARCHAR(1000)  NULL,
        Status          NVARCHAR(20)    NOT NULL
                        CONSTRAINT CK_NotificationLog_Status
                        CHECK (Status IN (N'Queued',N'Sent',N'Failed',N'Retried',N'DeadLetter')),
        SentDate        DATETIME2       NULL,
        ErrorMessage    NVARCHAR(MAX)   NULL,
        RetryCount      INT             NOT NULL CONSTRAINT DF_NotificationLog_RetryCount DEFAULT 0,
        CorrelationId   NVARCHAR(200)   NULL,
        EntityType      NVARCHAR(100)   NULL,
        EntityId        INT             NULL,
        CreatedBy       NVARCHAR(100)   NOT NULL CONSTRAINT DF_NotificationLog_CreatedBy DEFAULT (SUSER_SNAME()),
        CreatedDate     DATETIME2       NOT NULL CONSTRAINT DF_NotificationLog_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)   NULL,
        ModifiedDate    DATETIME2       NULL,
        IsActive        BIT             NOT NULL CONSTRAINT DF_NotificationLog_IsActive DEFAULT 1
    );

    CREATE NONCLUSTERED INDEX IX_NotificationLog_Status
        ON dbo.NotificationLog (Status, CreatedDate DESC);
    CREATE NONCLUSTERED INDEX IX_NotificationLog_Recipient
        ON dbo.NotificationLog (RecipientUserId, CreatedDate DESC);
END
GO

/*------------------------------------------------------------------------------
  UserNotification : In-system inbox item (bell/notifications).
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.UserNotification', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.UserNotification
    (
        NotificationId  BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_UserNotification PRIMARY KEY,
        UserId          INT             NOT NULL,
        Title           NVARCHAR(500)   NOT NULL,
        Body            NVARCHAR(MAX)    NULL,
        IsRead          BIT             NOT NULL CONSTRAINT DF_UserNotification_IsRead DEFAULT 0,
        ReadDate        DATETIME2       NULL,
        Category        NVARCHAR(50)     NOT NULL CONSTRAINT DF_UserNotification_Category DEFAULT N'General',
        EntityType      NVARCHAR(100)   NULL,
        EntityId        INT             NULL,
        ActionUrl       NVARCHAR(500)   NULL,
        CreatedDate     DATETIME2       NOT NULL CONSTRAINT DF_UserNotification_CreatedDate DEFAULT GETUTCDATE(),
        CONSTRAINT FK_UserNotification_AppUser FOREIGN KEY (UserId) REFERENCES dbo.AppUser (UserId)
    );

    CREATE NONCLUSTERED INDEX IX_UserNotification_User_Unread
        ON dbo.UserNotification (UserId, IsRead, CreatedDate DESC);
END
GO

/*==============================================================================
  SECTION 2 — ADVISORY MANAGEMENT
==============================================================================*/

/*------------------------------------------------------------------------------
  AdvisoryCommittee : Academic/Career/Disciplinary committee.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.AdvisoryCommittee', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.AdvisoryCommittee
    (
        CommitteeId     INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_AdvisoryCommittee PRIMARY KEY,
        CommitteeCode   NVARCHAR(50)     NOT NULL CONSTRAINT UQ_AdvisoryCommittee_Code UNIQUE,
        CommitteeName   NVARCHAR(200)    NOT NULL,
        ProgramId       INT              NULL,
        FacultyId       INT              NULL,
        Type            NVARCHAR(30)     NOT NULL
                        CONSTRAINT CK_AdvisoryCommittee_Type CHECK (Type IN (N'Academic',N'Career',N'Disciplinary')),
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_AdvisoryCommittee_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_AdvisoryCommittee_IsActive DEFAULT 1
    );
END
GO

/*------------------------------------------------------------------------------
  AdvisoryCommitteeMember : Staff membership in a committee (time-bounded).
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.AdvisoryCommitteeMember', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.AdvisoryCommitteeMember
    (
        MemberId        INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_AdvisoryCommitteeMember PRIMARY KEY,
        CommitteeId     INT              NOT NULL,
        StaffId         INT              NOT NULL,
        Role            NVARCHAR(30)     NOT NULL
                        CONSTRAINT CK_AdvisoryCommitteeMember_Role CHECK (Role IN (N'Chair',N'Member')),
        EffectiveFrom   DATE             NOT NULL,
        EffectiveTo     DATE             NULL,
        CONSTRAINT FK_AdvCommMember_Committee FOREIGN KEY (CommitteeId) REFERENCES dbo.AdvisoryCommittee (CommitteeId),
        CONSTRAINT FK_AdvCommMember_Staff FOREIGN KEY (StaffId) REFERENCES dbo.StaffMember (StaffId)
    );
END
GO

/*------------------------------------------------------------------------------
  StudentAdvisorAssignment : Student ↔ advisor (staff) relationship.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.StudentAdvisorAssignment', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.StudentAdvisorAssignment
    (
        AssignmentId    INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_StudentAdvisorAssignment PRIMARY KEY,
        StudentId       INT              NOT NULL,   -- FK → dbo.Student (Student Management module)
        StaffId         INT              NOT NULL,
        Role            NVARCHAR(30)     NOT NULL
                        CONSTRAINT CK_StudentAdvisorAssignment_Role
                        CHECK (Role IN (N'PrimaryAdvisor',N'Secondary',N'Counselor')),
        AssignedDate    DATE             NOT NULL CONSTRAINT DF_StudentAdvisorAssignment_AssignedDate DEFAULT (CAST(GETUTCDATE() AS DATE)),
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_StudentAdvisorAssignment_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_StudentAdvisorAssignment_IsActive DEFAULT 1,
        CONSTRAINT FK_StudentAdvisorAssignment_Staff FOREIGN KEY (StaffId) REFERENCES dbo.StaffMember (StaffId)
    );

    CREATE NONCLUSTERED INDEX IX_StudentAdvisorAssignment_Student
        ON dbo.StudentAdvisorAssignment (StudentId) WHERE IsActive = 1;
    CREATE NONCLUSTERED INDEX IX_StudentAdvisorAssignment_Staff
        ON dbo.StudentAdvisorAssignment (StaffId) WHERE IsActive = 1;
END
GO

/*------------------------------------------------------------------------------
  AdvisingSession : A recorded advising meeting (notes are rich text/HTML).
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.AdvisingSession', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.AdvisingSession
    (
        SessionId       INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_AdvisingSession PRIMARY KEY,
        StudentId       INT              NOT NULL,   -- FK → dbo.Student
        StaffId         INT              NOT NULL,   -- advisor
        SessionDate     DATETIME2        NOT NULL,
        Duration        INT              NULL,       -- minutes
        SessionType     NVARCHAR(30)     NOT NULL
                        CONSTRAINT CK_AdvisingSession_Type
                        CHECK (SessionType IN (N'Academic',N'Financial',N'Personal',N'Career')),
        Mode            NVARCHAR(20)     NOT NULL
                        CONSTRAINT CK_AdvisingSession_Mode CHECK (Mode IN (N'InPerson',N'Online',N'Phone')),
        Notes           NVARCHAR(MAX)    NULL,       -- rich text (HTML)
        Recommendations NVARCHAR(MAX)    NULL,
        NextSessionDate DATE             NULL,
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_AdvisingSession_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_AdvisingSession_IsActive DEFAULT 1,
        CONSTRAINT FK_AdvisingSession_Staff FOREIGN KEY (StaffId) REFERENCES dbo.StaffMember (StaffId)
    );

    CREATE NONCLUSTERED INDEX IX_AdvisingSession_Student
        ON dbo.AdvisingSession (StudentId, SessionDate DESC);
END
GO

/*------------------------------------------------------------------------------
  AdvisorRecommendation : Actionable follow-up produced by a session.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.AdvisorRecommendation', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.AdvisorRecommendation
    (
        RecommendationId    INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_AdvisorRecommendation PRIMARY KEY,
        SessionId           INT          NULL,
        StudentId           INT          NOT NULL,
        StaffId             INT          NOT NULL,
        RecommendationType  NVARCHAR(50) NOT NULL,
        Details             NVARCHAR(MAX) NOT NULL,
        Status              NVARCHAR(20) NOT NULL
                            CONSTRAINT CK_AdvisorRecommendation_Status
                            CHECK (Status IN (N'Open',N'InProgress',N'Completed',N'Dismissed')),
        DueDate             DATE         NULL,
        CreatedBy           NVARCHAR(100) NOT NULL,
        CreatedDate         DATETIME2    NOT NULL CONSTRAINT DF_AdvisorRecommendation_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy          NVARCHAR(100) NULL,
        ModifiedDate        DATETIME2    NULL,
        IsActive            BIT          NOT NULL CONSTRAINT DF_AdvisorRecommendation_IsActive DEFAULT 1,
        CONSTRAINT FK_AdvisorRecommendation_Session FOREIGN KEY (SessionId) REFERENCES dbo.AdvisingSession (SessionId),
        CONSTRAINT FK_AdvisorRecommendation_Staff FOREIGN KEY (StaffId) REFERENCES dbo.StaffMember (StaffId)
    );

    CREATE NONCLUSTERED INDEX IX_AdvisorRecommendation_Status
        ON dbo.AdvisorRecommendation (Status, DueDate) WHERE IsActive = 1;
END
GO

/*==============================================================================
  SECTION 3 — APPOINTMENT MANAGEMENT
==============================================================================*/

/*------------------------------------------------------------------------------
  AppointmentSchedule : Recurring availability template for a staff member.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.AppointmentSchedule', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.AppointmentSchedule
    (
        ScheduleId      INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_AppointmentSchedule PRIMARY KEY,
        StaffId         INT              NOT NULL,
        SemesterId      INT              NULL,
        DayOfWeek       INT              NOT NULL
                        CONSTRAINT CK_AppointmentSchedule_DayOfWeek CHECK (DayOfWeek BETWEEN 1 AND 7),
        StartTime       TIME(0)          NOT NULL,
        EndTime         TIME(0)          NOT NULL,
        SlotDuration    INT              NOT NULL,   -- minutes
        Location        NVARCHAR(200)    NULL,
        Mode            NVARCHAR(20)     NOT NULL
                        CONSTRAINT CK_AppointmentSchedule_Mode CHECK (Mode IN (N'InPerson',N'Online')),
        IsRecurring     BIT              NOT NULL CONSTRAINT DF_AppointmentSchedule_IsRecurring DEFAULT 1,
        EffectiveFrom   DATE             NOT NULL,
        EffectiveTo     DATE             NULL,
        CreatedBy       NVARCHAR(100)    NOT NULL,
        CreatedDate     DATETIME2        NOT NULL CONSTRAINT DF_AppointmentSchedule_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy      NVARCHAR(100)    NULL,
        ModifiedDate    DATETIME2        NULL,
        IsActive        BIT              NOT NULL CONSTRAINT DF_AppointmentSchedule_IsActive DEFAULT 1,
        CONSTRAINT FK_AppointmentSchedule_Staff FOREIGN KEY (StaffId) REFERENCES dbo.StaffMember (StaffId)
    );
END
GO

/*------------------------------------------------------------------------------
  AppointmentSlot : Materialised bookable slot generated from a schedule.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.AppointmentSlot', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.AppointmentSlot
    (
        SlotId          INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_AppointmentSlot PRIMARY KEY,
        ScheduleId      INT              NOT NULL,
        StaffId         INT              NOT NULL,
        SlotDate        DATE             NOT NULL,
        StartTime       TIME(0)          NOT NULL,
        EndTime         TIME(0)          NOT NULL,
        IsAvailable     BIT              NOT NULL CONSTRAINT DF_AppointmentSlot_IsAvailable DEFAULT 1,
        IsBlocked       BIT              NOT NULL CONSTRAINT DF_AppointmentSlot_IsBlocked DEFAULT 0,
        BlockReason     NVARCHAR(200)    NULL,
        CONSTRAINT FK_AppointmentSlot_Schedule FOREIGN KEY (ScheduleId) REFERENCES dbo.AppointmentSchedule (ScheduleId),
        CONSTRAINT FK_AppointmentSlot_Staff FOREIGN KEY (StaffId) REFERENCES dbo.StaffMember (StaffId),
        CONSTRAINT UQ_AppointmentSlot UNIQUE (StaffId, SlotDate, StartTime)
    );

    CREATE NONCLUSTERED INDEX IX_AppointmentSlot_Lookup
        ON dbo.AppointmentSlot (StaffId, SlotDate, IsAvailable);
END
GO

/*------------------------------------------------------------------------------
  Appointment : A student's booking against a slot.
------------------------------------------------------------------------------*/
IF OBJECT_ID(N'dbo.Appointment', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.Appointment
    (
        AppointmentId       INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_Appointment PRIMARY KEY,
        AppointmentNumber   NVARCHAR(50)     NOT NULL CONSTRAINT UQ_Appointment_Number UNIQUE,
        SlotId              INT              NOT NULL,
        StudentId           INT              NOT NULL,   -- FK → dbo.Student
        StaffId             INT              NOT NULL,
        AppointmentDate     DATE             NOT NULL,
        StartTime           TIME(0)          NOT NULL,
        EndTime             TIME(0)          NOT NULL,
        Mode                NVARCHAR(20)     NOT NULL
                            CONSTRAINT CK_Appointment_Mode CHECK (Mode IN (N'InPerson',N'Online')),
        Purpose             NVARCHAR(500)    NULL,
        Status              NVARCHAR(20)     NOT NULL
                            CONSTRAINT CK_Appointment_Status
                            CHECK (Status IN (N'Pending',N'Confirmed',N'Cancelled',N'Completed',N'NoShow')),
        ConfirmedDate       DATETIME2        NULL,
        CancelledDate       DATETIME2        NULL,
        CancellationReason  NVARCHAR(500)    NULL,
        SessionId           INT              NULL,   -- links to AdvisingSession on completion
        CreatedBy           NVARCHAR(100)    NOT NULL,
        CreatedDate         DATETIME2        NOT NULL CONSTRAINT DF_Appointment_CreatedDate DEFAULT GETUTCDATE(),
        ModifiedBy          NVARCHAR(100)    NULL,
        ModifiedDate        DATETIME2        NULL,
        IsActive            BIT              NOT NULL CONSTRAINT DF_Appointment_IsActive DEFAULT 1,
        CONSTRAINT FK_Appointment_Slot FOREIGN KEY (SlotId) REFERENCES dbo.AppointmentSlot (SlotId),
        CONSTRAINT FK_Appointment_Staff FOREIGN KEY (StaffId) REFERENCES dbo.StaffMember (StaffId),
        CONSTRAINT FK_Appointment_Session FOREIGN KEY (SessionId) REFERENCES dbo.AdvisingSession (SessionId)
    );

    CREATE NONCLUSTERED INDEX IX_Appointment_Staff_Date
        ON dbo.Appointment (StaffId, AppointmentDate, Status);
    CREATE NONCLUSTERED INDEX IX_Appointment_Student
        ON dbo.Appointment (StudentId, AppointmentDate DESC);
END
GO

PRINT N'18_Notifications_Advisory_Appointments.sql applied.';
GO

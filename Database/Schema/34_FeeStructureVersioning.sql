/*==============================================================================
  File      : 34_FeeStructureVersioning.sql
  Module    : Finance & Billing — Fee Structure Versioning (WP-2.6)
  Database  : SIS_V1  (Microsoft SQL Server)
  Purpose   : Additive migration enabling a publish/version workflow on top of
              the existing dbo.FeeStructure table (owned by 11_Finance_Billing.sql).
  Depends   : 11 (dbo.FeeStructure).
  Notes     : Idempotent. Every check is guarded so re-running this script is safe.

  WHY THIS IS NEEDED (gap found while implementing WP-2.6):
    dbo.FeeStructure originally carries a *table-wide* UNIQUE constraint
    (UQ_FeeStructure_Scope) on (ProgramId, AcademicYearId, CampusId,
    StudentCategory) — unfiltered, i.e. it applies to EVERY row regardless of
    IsActive. That means once a FeeStructure for a given scope is soft-deleted
    (IsActive = 0), the scope tuple is permanently burned: no new FeeStructure
    can ever be created for that same Program/Year/Campus/Category again. That
    makes a "publish a revised version" workflow impossible by construction.

    dbo.finance.repository.js's findFeeStructureForStudent() (READ-ONLY,
    untouched by this work package) resolves a student's billing structure by
    matching Program/AcademicYear/Campus/StudentCategory AND fs.IsActive = 1,
    and takes the first row. For that query to keep working correctly (never
    resolving to more than one candidate row), AT MOST ONE row per scope may
    ever have IsActive = 1 at a time — that invariant must be enforced by the
    database, not the application, since two sibling services could otherwise
    race past an application-level check.

  FIX: replace the unfiltered table-wide UNIQUE constraint with a FILTERED
  UNIQUE INDEX that only applies to IsActive = 1 rows. This:
    - Preserves the "exactly one resolvable structure per scope" invariant
      findFeeStructureForStudent() already depends on (regression-safe).
    - Allows retired/superseded versions (IsActive = 0) to keep occupying the
      table without blocking a new version's INSERT into the same scope.
    - Requires no change to Batch.FeeStructureId — it stores a specific
      FeeStructureId by value (immutable FK reference), so a Batch bound to an
      older, now-retired version is completely unaffected by this migration or
      by any future "publish a new version" call (grandfathering holds by
      construction; verified, not just asserted, by inspecting the FK shape).

  Also adds:
    - Version INT — the Nth structure ever created for a given scope (service-
      computed as MAX(Version)+1 for that scope), so the admin UI can show
      "Version 2 of BSc-CS / 2026 / Main Campus / Domestic" and history.
    - Status NVARCHAR(20) Draft/Published/Archived — a structure is created as
      Draft, becomes Published (IsActive flips to 1) only via the
      FEE_STRUCTURE:APPROVE-gated /activate endpoint, and a superseded
      Published structure is marked Archived when a new version is activated
      for the same scope. IsActive stays a pure "is this the currently
      resolvable version" flag; Status is presentation/audit history on top.
==============================================================================*/
USE SIS_V1;
GO

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

/* ---- Version column ---- */
IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.FeeStructure') AND name = N'Version')
    ALTER TABLE dbo.FeeStructure ADD Version INT NOT NULL CONSTRAINT DF_FeeStructure_Version DEFAULT 1;
GO

/* ---- Status column (Draft/Published/Archived publish workflow) ---- */
IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.FeeStructure') AND name = N'Status')
    ALTER TABLE dbo.FeeStructure ADD Status NVARCHAR(20) NOT NULL CONSTRAINT DF_FeeStructure_Status DEFAULT N'Draft';
GO
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_FeeStructure_Status')
    ALTER TABLE dbo.FeeStructure ADD CONSTRAINT CK_FeeStructure_Status CHECK (Status IN (N'Draft', N'Published', N'Archived'));
GO

/* Backfill pre-existing rows (created before this migration ran) as Published,
   since their IsActive = 1 already means "the resolvable structure" under the
   pre-migration unfiltered-unique-constraint semantics. */
UPDATE dbo.FeeStructure SET Status = N'Published' WHERE IsActive = 1 AND Status = N'Draft';
GO

/* ---- Replace the table-wide unique constraint with a filtered unique index ---- */
IF EXISTS (SELECT 1 FROM sys.key_constraints WHERE name = N'UQ_FeeStructure_Scope' AND parent_object_id = OBJECT_ID(N'dbo.FeeStructure'))
    ALTER TABLE dbo.FeeStructure DROP CONSTRAINT UQ_FeeStructure_Scope;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UQ_FeeStructure_ActiveScope' AND object_id = OBJECT_ID(N'dbo.FeeStructure'))
    CREATE UNIQUE NONCLUSTERED INDEX UQ_FeeStructure_ActiveScope
        ON dbo.FeeStructure (ProgramId, AcademicYearId, CampusId, StudentCategory)
        WHERE IsActive = 1;
GO

/* Non-unique lookup index for "all versions of this scope" (version history UI/service). */
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_FeeStructure_ScopeVersions' AND object_id = OBJECT_ID(N'dbo.FeeStructure'))
    CREATE NONCLUSTERED INDEX IX_FeeStructure_ScopeVersions
        ON dbo.FeeStructure (ProgramId, AcademicYearId, CampusId, StudentCategory, Version DESC);
GO

/*==============================================================================
  VERSION STAMP
==============================================================================*/
IF NOT EXISTS (SELECT 1 FROM dbo.SchemaVersion WHERE ScriptNumber = 34)
    INSERT INTO dbo.SchemaVersion (ScriptNumber, ScriptName, AppliedDate, AppliedBy, CreatedBy)
    VALUES (34, N'34_FeeStructureVersioning', GETUTCDATE(), N'orchestrator', N'orchestrator');
GO

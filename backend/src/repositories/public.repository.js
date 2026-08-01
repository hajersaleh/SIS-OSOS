/**
 * @file repositories/public.repository.js
 * @description Read-only data access for the anonymous public admissions
 * portal (/apply) — open programs, program detail + admission criteria, and
 * aggregate institution stats. No writes live here; application/document
 * creation reuses `admission.repository.js`/`admission.service.js` directly
 * (see services/public.service.js) rather than duplicating that SQL.
 */
import db from '../infra/db.js';

const { sql } = db;

export class PublicRepository {
  /** Programs open for public registration, with faculty/department + duration for card display. */
  async listOpenPrograms() {
    const result = await db.query(
      `SELECT p.ProgramId, p.ProgramCode, p.ProgramName, p.ProgramNameAr, p.ProgramType,
              p.DurationYears, p.CreditHoursRequired, p.PublicDescription, p.PublicEligibility,
              f.FacultyName, d.DepartmentName
       FROM dbo.Program p
       LEFT JOIN dbo.Department d ON d.DepartmentId = p.DepartmentId
       LEFT JOIN dbo.Faculty f ON f.FacultyId = p.FacultyId
       WHERE p.IsActive = 1 AND p.IsOpenForRegistration = 1
       ORDER BY p.ProgramName;`,
    );
    return result.recordset;
  }

  /** Single open program + its admission criteria (documents/eligibility rows). */
  async findOpenProgramById(programId) {
    const result = await db.query(
      `SELECT p.ProgramId, p.ProgramCode, p.ProgramName, p.ProgramNameAr, p.ProgramType,
              p.DurationYears, p.CreditHoursRequired, p.MinGPA, p.PublicDescription, p.PublicEligibility,
              f.FacultyName, d.DepartmentName
       FROM dbo.Program p
       LEFT JOIN dbo.Department d ON d.DepartmentId = p.DepartmentId
       LEFT JOIN dbo.Faculty f ON f.FacultyId = p.FacultyId
       WHERE p.ProgramId = @programId AND p.IsActive = 1 AND p.IsOpenForRegistration = 1;`,
      { programId: { type: sql.Int, value: programId } },
    );
    const program = result.recordset[0];
    if (!program) return null;

    // dbo.AdmissionCriteria is the older free-text criteria list (superseded
    // by the structured requirements below for anything entered through the
    // Admission Requirements admin tab) — kept for now since a couple of
    // legacy rows still exist and the drawer only reads RequiredDocuments off it.
    const criteria = await db.query(
      `SELECT CriteriaType, MinValue, RequiredDocuments, IsRequired, Description
       FROM dbo.AdmissionCriteria WHERE ProgramId = @programId AND IsActive = 1;`,
      { programId: { type: sql.Int, value: programId } },
    );
    const requirements = await db.query(
      `SELECT RequirementType, RequirementValue, DocumentType, Description, IsMandatory
       FROM dbo.ProgramAdmissionRequirement WHERE ProgramId = @programId AND IsActive = 1
       ORDER BY IsMandatory DESC, RequirementId;`,
      { programId: { type: sql.Int, value: programId } },
    );
    return { ...program, criteria: criteria.recordset, requirements: requirements.recordset };
  }

  /** Currently active academic year — the public form doesn't ask the applicant to pick one. */
  async getDefaultAcademicYearId() {
    const result = await db.query(
      `SELECT TOP 1 AcademicYearId FROM dbo.AcademicYear WHERE IsActive = 1 ORDER BY AcademicYearId DESC;`,
    );
    return result.recordset[0]?.AcademicYearId ?? null;
  }

  /** Default campus for applications that don't specify one (single-campus install today). */
  async getDefaultCampusId() {
    const result = await db.query(`SELECT TOP 1 CampusId FROM dbo.Campus WHERE IsActive = 1 ORDER BY CampusId;`);
    return result.recordset[0]?.CampusId ?? null;
  }

  /** Locked system AppUser used as the workflow/audit "initiator of record" for public submissions. */
  async getPortalServiceUserId() {
    const result = await db.query(
      `SELECT UserId FROM dbo.AppUser WHERE Username = N'public-portal-service';`,
    );
    return result.recordset[0]?.UserId ?? null;
  }

  /** Small reference lists the public application form needs (no auth required, non-sensitive). */
  async getCountries() {
    const result = await db.query(`SELECT CountryId, CountryName FROM dbo.Country WHERE IsActive = 1 ORDER BY CountryName;`);
    return result.recordset;
  }

  async getNationalities() {
    const result = await db.query(`SELECT NationalityId, NationalityName FROM dbo.Nationality WHERE IsActive = 1 ORDER BY NationalityName;`);
    return result.recordset;
  }

  /**
   * Public-safe lookup of an issued transcript by its verification code
   * (QR-scan verification, STU-A-04). Returns only enough to confirm
   * authenticity — student name, program, issue date, official/unofficial —
   * never grades or transcript contents.
   * @param {string} code
   * @returns {Promise<object|null>}
   */
  async getTranscriptVerification(code) {
    const result = await db.query(
      `SELECT til.IssuedDate, til.IsOfficial,
              s.FullName AS StudentFullName, s.StudentNumber,
              p.ProgramName
       FROM dbo.TranscriptIssueLog til
       INNER JOIN dbo.Student s ON s.StudentId = til.StudentId
       LEFT JOIN dbo.Program p ON p.ProgramId = s.ProgramId
       WHERE til.VerificationCode = @code AND til.IsActive = 1;`,
      { code: { type: sql.NVarChar(40), value: code } },
    );
    return result.recordset[0] ?? null;
  }

  /** Aggregate public-facing institution stats — no named/identifiable student data. */
  async getPublicStats() {
    const result = await db.query(
      `SELECT
         (SELECT COUNT(*) FROM dbo.Student WHERE IsActive = 1 AND CurrentStatus = N'Active') AS ActiveStudents,
         (SELECT COUNT(*) FROM dbo.Student WHERE IsActive = 1 AND CurrentStatus = N'Graduated') AS TotalGraduates,
         (SELECT COUNT(*) FROM dbo.Student WHERE IsActive = 1) AS TotalStudentsEver,
         (SELECT COUNT(*) FROM dbo.Program WHERE IsActive = 1 AND IsOpenForRegistration = 1) AS OpenPrograms,
         (SELECT COUNT(*) FROM dbo.Faculty WHERE IsActive = 1) AS TotalFaculties,
         (SELECT COUNT(*) FROM dbo.Campus WHERE IsActive = 1) AS TotalCampuses;`,
    );
    const row = result.recordset[0];
    const graduationRate = row.TotalStudentsEver > 0
      ? Math.round((row.TotalGraduates / row.TotalStudentsEver) * 1000) / 10
      : 0;
    return { ...row, GraduationRatePercent: graduationRate };
  }
}

export default new PublicRepository();

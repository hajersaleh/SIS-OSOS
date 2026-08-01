/**
 * @file repositories/admission.repository.js
 * @description Data access for Admission Management: applicants, applications
 * (+program choices, documents, sponsorship declaration) and offer letters.
 * Numbering comes from usp_Numbering_GetNext via the numbering service — never
 * hand-rolled here.
 */

import { query, transaction, sql } from '../infra/db.js';
import { buildMetaResponse } from '../shared/pagination.js';

const P = {
  int: (v) => ({ type: sql.Int, value: v ?? null }),
  bit: (v) => ({ type: sql.Bit, value: v == null ? null : v ? 1 : 0 }),
  dec: (p, s) => (v) => ({ type: sql.Decimal(p, s), value: v ?? null }),
  date: (v) => ({ type: sql.Date, value: v ?? null }),
  str: (n) => (v) => ({ type: sql.NVarChar(n), value: v ?? null }),
};
const nv50 = P.str(50);
const nv100 = P.str(100);
const nv200 = P.str(200);
const nvMax = P.str(sql.MAX);

/* ========================================================================= */
/* APPLICANTS                                                                */
/* ========================================================================= */

export async function findApplicantByEmail(email) {
  const r = await query(`SELECT * FROM dbo.Applicant WHERE Email = @email`, { email: nv200(email) });
  return r.recordset[0] ?? null;
}

export async function findApplicantById(id) {
  const r = await query(`SELECT * FROM dbo.Applicant WHERE ApplicantId = @id`, { id: P.int(id) });
  return r.recordset[0] ?? null;
}

export async function createApplicant(d, actor) {
  const r = await query(
    `INSERT INTO dbo.Applicant
       (NationalId, PassportNumber, FirstName, LastName, FirstNameAr, LastNameAr,
        DateOfBirth, Gender, NationalityId, Email, Phone, CountryId, CityId, Address, CreatedBy)
     OUTPUT INSERTED.ApplicantId
     VALUES (@nationalId, @passport, @firstName, @lastName, @firstNameAr, @lastNameAr,
             @dob, @gender, @nationalityId, @email, @phone, @countryId, @cityId, @address, @actor)`,
    {
      nationalId: nv50(d.nationalId),
      passport: nv50(d.passportNumber),
      firstName: nv100(d.firstName),
      lastName: nv100(d.lastName),
      firstNameAr: nv100(d.firstNameAr),
      lastNameAr: nv100(d.lastNameAr),
      dob: P.date(d.dateOfBirth),
      gender: P.str(10)(d.gender),
      nationalityId: P.int(d.nationalityId),
      email: nv200(d.email),
      phone: nv50(d.phone),
      countryId: P.int(d.countryId),
      cityId: P.int(d.cityId),
      address: P.str(500)(d.address),
      actor: nv100(actor),
    }
  );
  return findApplicantById(r.recordset[0].ApplicantId);
}

/* ========================================================================= */
/* DUPLICATE DETECTION (W7-3)                                                */
/* ========================================================================= */

/** Other active applicants sharing this applicant's NationalId or PassportNumber. */
export async function findPotentialDuplicates(applicantId, nationalId, passportNumber) {
  if (!nationalId && !passportNumber) return [];
  const r = await query(
    `SELECT ApplicantId, FullName, Email, NationalId, PassportNumber,
            CASE WHEN @nationalId IS NOT NULL AND NationalId = @nationalId THEN N'NationalId'
                 ELSE N'PassportNumber' END AS MatchReason
       FROM dbo.Applicant
      WHERE ApplicantId <> @applicantId AND IsActive = 1
        AND ( (@nationalId IS NOT NULL AND NationalId = @nationalId)
           OR (@passport IS NOT NULL AND PassportNumber = @passport) )`,
    { applicantId: P.int(applicantId), nationalId: nv50(nationalId), passport: nv50(passportNumber) }
  );
  return r.recordset;
}

/** Idempotent: a (ApplicantId, MatchedApplicantId) pair is flagged at most once, ever. */
export async function createDuplicateCandidate({ applicantId, matchedApplicantId, matchReason }, actor) {
  const [lo, hi] = applicantId < matchedApplicantId ? [applicantId, matchedApplicantId] : [matchedApplicantId, applicantId];
  await query(
    `IF NOT EXISTS (SELECT 1 FROM dbo.ApplicantDuplicateCandidate WHERE ApplicantId = @lo AND MatchedApplicantId = @hi)
     INSERT INTO dbo.ApplicantDuplicateCandidate (ApplicantId, MatchedApplicantId, MatchReason, CreatedBy)
     VALUES (@lo, @hi, @reason, @actor)`,
    { lo: P.int(lo), hi: P.int(hi), reason: P.str(50)(matchReason), actor: nv100(actor) }
  );
}

export async function listDuplicateCandidates({ page, size, offset, status }) {
  const clauses = ['d.IsActive = 1'];
  const params = {};
  if (status) { clauses.push('d.Status = @status'); params.status = P.str(20)(status); }

  const fromWhere = `
    FROM dbo.ApplicantDuplicateCandidate d
    JOIN dbo.Applicant a1 ON a1.ApplicantId = d.ApplicantId
    JOIN dbo.Applicant a2 ON a2.ApplicantId = d.MatchedApplicantId
    WHERE ${clauses.join(' AND ')}`;

  const [count, rows] = await Promise.all([
    query(`SELECT COUNT(*) AS Total ${fromWhere}`, params).then((r) => r.recordset[0].Total),
    query(
      `SELECT d.CandidateId, d.MatchReason, d.Status, d.DetectedDate, d.ResolvedBy, d.ResolvedDate, d.ResolutionNotes,
              d.ApplicantId, a1.FullName AS ApplicantName, a1.Email AS ApplicantEmail,
              a1.NationalId AS ApplicantNationalId, a1.PassportNumber AS ApplicantPassportNumber,
              d.MatchedApplicantId, a2.FullName AS MatchedApplicantName, a2.Email AS MatchedApplicantEmail,
              a2.NationalId AS MatchedNationalId, a2.PassportNumber AS MatchedPassportNumber
         ${fromWhere}
        ORDER BY d.DetectedDate DESC, d.CandidateId DESC
        OFFSET @offset ROWS FETCH NEXT @size ROWS ONLY`,
      { ...params, offset: P.int(offset), size: P.int(size) }
    ).then((r) => r.recordset),
  ]);
  return { rows, meta: buildMetaResponse(count, page, size) };
}

export async function findDuplicateCandidateById(id) {
  const r = await query(
    `SELECT d.*, a1.FullName AS ApplicantName, a1.Email AS ApplicantEmail,
            a2.FullName AS MatchedApplicantName, a2.Email AS MatchedApplicantEmail
       FROM dbo.ApplicantDuplicateCandidate d
       JOIN dbo.Applicant a1 ON a1.ApplicantId = d.ApplicantId
       JOIN dbo.Applicant a2 ON a2.ApplicantId = d.MatchedApplicantId
      WHERE d.CandidateId = @id`,
    { id: P.int(id) }
  );
  return r.recordset[0] ?? null;
}

export async function resolveDuplicateCandidate(id, status, notes, actor) {
  await query(
    `UPDATE dbo.ApplicantDuplicateCandidate SET
       Status = @status, ResolvedBy = @actor, ResolvedDate = GETUTCDATE(), ResolutionNotes = @notes,
       ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
     WHERE CandidateId = @id`,
    { id: P.int(id), status: P.str(20)(status), notes: P.str(500)(notes), actor: nv100(actor) }
  );
  return findDuplicateCandidateById(id);
}

/**
 * Merge two applicant records: every AdmissionApplication under
 * `mergeApplicantId` is re-pointed to `keepApplicantId`, then the losing
 * Applicant row is soft-deactivated. Applications themselves are never
 * touched beyond the FK — statuses, offers, documents all stay exactly as
 * they were, just now correctly grouped under one applicant.
 */
export async function mergeApplicants(keepApplicantId, mergeApplicantId, actor) {
  return transaction(async (_tx, makeRequest) => {
    await makeRequest()
      .input('keep', sql.Int, keepApplicantId)
      .input('merge', sql.Int, mergeApplicantId)
      .input('actor', sql.NVarChar(100), actor)
      .query(
        `UPDATE dbo.AdmissionApplication
            SET ApplicantId = @keep, ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
          WHERE ApplicantId = @merge`
      );
    await makeRequest()
      .input('merge', sql.Int, mergeApplicantId)
      .input('actor', sql.NVarChar(100), actor)
      .query(
        `UPDATE dbo.Applicant
            SET IsActive = 0, ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
          WHERE ApplicantId = @merge`
      );
  });
}

/* ========================================================================= */
/* APPLICATIONS                                                              */
/* ========================================================================= */

export async function listApplications({ page, size, offset, search, status, academicYearId, campusId, admissionType }) {
  const clauses = ['app.IsActive = 1'];
  const params = {};
  if (status) { clauses.push('app.Status = @status'); params.status = P.str(30)(status); }
  if (academicYearId) { clauses.push('app.AcademicYearId = @yearId'); params.yearId = P.int(academicYearId); }
  if (campusId) { clauses.push('app.CampusId = @campusId'); params.campusId = P.int(campusId); }
  if (admissionType) { clauses.push('app.AdmissionType = @admType'); params.admType = P.str(30)(admissionType); }
  if (search) {
    clauses.push('(app.ApplicationNumber LIKE @search OR a.FirstName LIKE @search OR a.LastName LIKE @search OR a.Email LIKE @search)');
    params.search = nv200(`%${search}%`);
  }

  const baseFrom = `
    FROM dbo.AdmissionApplication app
    JOIN dbo.Applicant a ON a.ApplicantId = app.ApplicantId
    LEFT JOIN dbo.Campus c ON c.CampusId = app.CampusId`;
  const where = `WHERE ${clauses.join(' AND ')}`;

  const [count, rows] = await Promise.all([
    query(`SELECT COUNT(*) AS Total ${baseFrom} ${where}`, params).then((r) => r.recordset[0].Total),
    query(
      `SELECT app.ApplicationId, app.ApplicationNumber, app.Status, app.AdmissionType,
              app.HasSponsorship, app.ApplicationDate, app.SubmittedDate, app.CampusId,
              c.CampusName, app.AcademicYearId, app.WorkflowInstanceId,
              a.ApplicantId, a.FullName, a.Email, a.Phone,
              choice1.ProgramName AS FirstChoiceProgram
         ${baseFrom}
        OUTER APPLY (
          SELECT TOP 1 p.ProgramName
            FROM dbo.ApplicationProgramChoice pc
            JOIN dbo.Program p ON p.ProgramId = pc.ProgramId
           WHERE pc.ApplicationId = app.ApplicationId AND pc.IsActive = 1
           ORDER BY pc.ChoiceOrder
        ) choice1
        ${where}
        ORDER BY app.ApplicationDate DESC
        OFFSET @offset ROWS FETCH NEXT @size ROWS ONLY`,
      { ...params, offset: P.int(offset), size: P.int(size) }
    ).then((r) => r.recordset),
  ]);
  return { rows, meta: buildMetaResponse(count, page, size) };
}

export async function findApplicationById(id) {
  const r = await query(
    `SELECT app.*, a.FullName, a.FirstName, a.LastName, a.Email AS ApplicantEmail,
            a.Phone AS ApplicantPhone, a.NationalId, a.PassportNumber, a.DateOfBirth,
            a.Gender, a.NationalityId, a.CountryId, a.CityId, c.CampusName
       FROM dbo.AdmissionApplication app
       JOIN dbo.Applicant a ON a.ApplicantId = app.ApplicantId
       LEFT JOIN dbo.Campus c ON c.CampusId = app.CampusId
      WHERE app.ApplicationId = @id`,
    { id: P.int(id) }
  );
  return r.recordset[0] ?? null;
}

/**
 * Ownership-proving lookup for the public "check my status" flow: resolves
 * an application only when BOTH the application number and the applicant's
 * registered email match — this is the gate before an OTP is ever sent.
 */
export async function findApplicationByNumberAndEmail(applicationNumber, email) {
  const r = await query(
    `SELECT app.*, a.FullName, a.FirstName, a.LastName, a.Email AS ApplicantEmail,
            a.Phone AS ApplicantPhone, a.NationalId, a.PassportNumber, a.DateOfBirth,
            a.Gender, a.NationalityId, a.CountryId, a.CityId, c.CampusName
       FROM dbo.AdmissionApplication app
       JOIN dbo.Applicant a ON a.ApplicantId = app.ApplicantId
       LEFT JOIN dbo.Campus c ON c.CampusId = app.CampusId
      WHERE app.ApplicationNumber = @number AND a.Email = @email AND app.IsActive = 1`,
    { number: nv50(applicationNumber), email: nv200(email) }
  );
  return r.recordset[0] ?? null;
}

/**
 * Create application header + ranked program choices (+ optional sponsorship
 * declaration) atomically.
 * @returns {Promise<number>} new ApplicationId
 */
export async function createApplication({ applicationNumber, applicantId, academicYearId, semesterId, campusId, admissionType, notes, choices, sponsorship }, actor) {
  return transaction(async (_tx, makeRequest) => {
    const ins = await makeRequest()
      .input('number', sql.NVarChar(50), applicationNumber)
      .input('applicantId', sql.Int, applicantId)
      .input('yearId', sql.Int, academicYearId)
      .input('semesterId', sql.Int, semesterId ?? null)
      .input('campusId', sql.Int, campusId)
      .input('admType', sql.NVarChar(30), admissionType)
      .input('hasSponsorship', sql.Bit, sponsorship ? 1 : 0)
      .input('notes', sql.NVarChar(sql.MAX), notes ?? null)
      .input('actor', sql.NVarChar(100), actor)
      .query(
        `INSERT INTO dbo.AdmissionApplication
           (ApplicationNumber, ApplicantId, AcademicYearId, SemesterId, Status, CampusId,
            AdmissionType, HasSponsorship, Notes, CreatedBy)
         OUTPUT INSERTED.ApplicationId
         VALUES (@number, @applicantId, @yearId, @semesterId, N'Draft', @campusId,
                 @admType, @hasSponsorship, @notes, @actor)`
      );
    const applicationId = ins.recordset[0].ApplicationId;

    for (const [i, choice] of choices.entries()) {
      // eslint-disable-next-line no-await-in-loop
      await makeRequest()
        .input('applicationId', sql.Int, applicationId)
        .input('programId', sql.Int, choice.programId)
        .input('majorId', sql.Int, choice.majorId ?? null)
        .input('order', sql.Int, i + 1)
        .input('actor', sql.NVarChar(100), actor)
        .query(
          `INSERT INTO dbo.ApplicationProgramChoice (ApplicationId, ProgramId, MajorId, ChoiceOrder, CreatedBy)
           VALUES (@applicationId, @programId, @majorId, @order, @actor)`
        );
    }

    if (sponsorship) {
      await makeRequest()
        .input('applicationId', sql.Int, applicationId)
        .input('sponsorName', sql.NVarChar(200), sponsorship.sponsorName ?? null)
        .input('coverageType', sql.NVarChar(20), sponsorship.coverageType)
        .input('coveragePercent', sql.Decimal(5, 2), sponsorship.coveragePercent ?? null)
        .input('coverageAmount', sql.Decimal(18, 2), sponsorship.coverageAmount ?? null)
        .input('notes', sql.NVarChar(sql.MAX), sponsorship.notes ?? null)
        .input('actor', sql.NVarChar(100), actor)
        .query(
          `INSERT INTO dbo.ApplicationSponsorship
             (ApplicationId, SponsorName, CoverageType, CoveragePercent, CoverageAmount, Notes, CreatedBy)
           VALUES (@applicationId, @sponsorName, @coverageType, @coveragePercent, @coverageAmount, @notes, @actor)`
        );
    }

    return applicationId;
  });
}

export async function updateApplicationStatus(id, { status, workflowInstanceId, reviewedBy, submitted }, actor) {
  await query(
    `UPDATE dbo.AdmissionApplication SET
       Status = @status,
       WorkflowInstanceId = COALESCE(@wfId, WorkflowInstanceId),
       SubmittedDate = CASE WHEN @submitted = 1 THEN GETUTCDATE() ELSE SubmittedDate END,
       ReviewedDate = CASE WHEN @reviewedBy IS NOT NULL THEN GETUTCDATE() ELSE ReviewedDate END,
       ReviewedBy = COALESCE(@reviewedBy, ReviewedBy),
       -- Any move away from Waitlisted (workflow decision, cancel, ...) drops
       -- the queue slot; waitlist entry/renumbering has its own functions below.
       WaitlistPosition = CASE WHEN @status <> N'Waitlisted' THEN NULL ELSE WaitlistPosition END,
       WaitlistedDate = CASE WHEN @status <> N'Waitlisted' THEN NULL ELSE WaitlistedDate END,
       ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
     WHERE ApplicationId = @id`,
    {
      id: P.int(id),
      status: P.str(30)(status),
      wfId: P.int(workflowInstanceId),
      submitted: P.bit(submitted ?? false),
      reviewedBy: nv100(reviewedBy),
      actor: nv100(actor),
    }
  );
}

export async function getChoices(applicationId) {
  const r = await query(
    `SELECT pc.ChoiceId, pc.ProgramId, p.ProgramCode, p.ProgramName, pc.MajorId, m.MajorName,
            pc.ChoiceOrder, pc.Status
       FROM dbo.ApplicationProgramChoice pc
       JOIN dbo.Program p ON p.ProgramId = pc.ProgramId
       LEFT JOIN dbo.Major m ON m.MajorId = pc.MajorId
      WHERE pc.ApplicationId = @id AND pc.IsActive = 1
      ORDER BY pc.ChoiceOrder`,
    { id: P.int(applicationId) }
  );
  return r.recordset;
}

export async function getSponsorship(applicationId) {
  const r = await query(
    `SELECT * FROM dbo.ApplicationSponsorship WHERE ApplicationId = @id AND IsActive = 1`,
    { id: P.int(applicationId) }
  );
  return r.recordset[0] ?? null;
}

/* ========================================================================= */
/* DOCUMENTS                                                                 */
/* ========================================================================= */

export async function getDocuments(applicationId) {
  const r = await query(
    `SELECT DocumentId, DocumentType, FileName, FilePath, FileSize, UploadDate,
            IsVerified, VerifiedBy, VerifiedDate, ReviewStatus, RejectionReason
       FROM dbo.ApplicantDocument
      WHERE ApplicationId = @id AND IsActive = 1
      ORDER BY UploadDate`,
    { id: P.int(applicationId) }
  );
  return r.recordset;
}

export async function addDocument(applicationId, d, actor) {
  const r = await query(
    `INSERT INTO dbo.ApplicantDocument (ApplicationId, DocumentType, FileName, FilePath, FileSize, CreatedBy)
     OUTPUT INSERTED.DocumentId
     VALUES (@applicationId, @type, @fileName, @filePath, @fileSize, @actor)`,
    {
      applicationId: P.int(applicationId),
      type: nv100(d.documentType),
      fileName: P.str(500)(d.fileName),
      filePath: P.str(1000)(d.filePath),
      fileSize: P.int(d.fileSize),
      actor: nv100(actor),
    }
  );
  return r.recordset[0].DocumentId;
}

export async function reviewDocument(documentId, { status, reason }, actor) {
  const r = await query(
    `UPDATE dbo.ApplicantDocument SET
       ReviewStatus = @status,
       RejectionReason = CASE WHEN @status = 'Rejected' THEN @reason ELSE NULL END,
       IsVerified = CASE WHEN @status = 'Verified' THEN 1 ELSE 0 END,
       VerifiedBy = CASE WHEN @status = 'Verified' THEN @actor ELSE NULL END,
       VerifiedDate = CASE WHEN @status = 'Verified' THEN GETUTCDATE() ELSE NULL END,
       ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
     OUTPUT INSERTED.DocumentId, INSERTED.ApplicationId, INSERTED.ReviewStatus, INSERTED.RejectionReason
     WHERE DocumentId = @id AND IsActive = 1`,
    { id: P.int(documentId), status: nv50(status), reason: P.str(500)(reason ?? null), actor: nv100(actor) }
  );
  return r.recordset[0] ?? null;
}

export async function softDeleteDocument(documentId, actor) {
  const r = await query(
    `UPDATE dbo.ApplicantDocument SET
       IsActive = 0, ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
     OUTPUT INSERTED.DocumentId, INSERTED.ApplicationId
     WHERE DocumentId = @id AND IsActive = 1`,
    { id: P.int(documentId), actor: nv100(actor) }
  );
  return r.recordset[0] ?? null;
}

/* ========================================================================= */
/* OFFERS                                                                    */
/* ========================================================================= */

export async function createOffer(d, actor) {
  const offerType = d.offerType === 'Conditional' ? 'Conditional' : 'Unconditional';
  const r = await query(
    `INSERT INTO dbo.OfferLetter
       (OfferNumber, ApplicationId, ProgramId, MajorId, BatchId, CampusId,
        OfferDate, ExpiryDate, Status, StartSemesterId, ConditionalNotes,
        OfferType, ConditionsStatus, CreatedBy)
     OUTPUT INSERTED.OfferId
     VALUES (@number, @applicationId, @programId, @majorId, @batchId, @campusId,
             @offerDate, @expiryDate, N'Issued', @startSemesterId, @notes,
             @offerType, @conditionsStatus, @actor)`,
    {
      number: nv50(d.offerNumber),
      applicationId: P.int(d.applicationId),
      programId: P.int(d.programId),
      majorId: P.int(d.majorId),
      batchId: P.int(d.batchId),
      campusId: P.int(d.campusId),
      offerDate: P.date(d.offerDate),
      expiryDate: P.date(d.expiryDate),
      startSemesterId: P.int(d.startSemesterId),
      notes: nvMax(d.conditionalNotes),
      offerType: P.str(20)(offerType),
      conditionsStatus: P.str(20)(offerType === 'Conditional' ? 'Pending' : null),
      actor: nv100(actor),
    }
  );
  return findOfferById(r.recordset[0].OfferId);
}

/** Resolve a Conditional offer's outstanding conditions to Met/NotMet. */
export async function resolveOfferConditions(offerId, status, notes, actor) {
  await query(
    `UPDATE dbo.OfferLetter SET
       ConditionsStatus = @status,
       ConditionalNotes = COALESCE(@notes, ConditionalNotes),
       ConditionsResolvedDate = GETUTCDATE(),
       ConditionsResolvedBy = @actor,
       ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
     WHERE OfferId = @id`,
    { id: P.int(offerId), status: P.str(20)(status), notes: nvMax(notes), actor: nv100(actor) }
  );
  return findOfferById(offerId);
}

export async function findOfferById(id) {
  const r = await query(
    `SELECT o.*, app.ApplicationNumber, app.ApplicantId, a.FullName, a.Email AS ApplicantEmail,
            p.ProgramName, c.CampusName
       FROM dbo.OfferLetter o
       JOIN dbo.AdmissionApplication app ON app.ApplicationId = o.ApplicationId
       JOIN dbo.Applicant a ON a.ApplicantId = app.ApplicantId
       JOIN dbo.Program p ON p.ProgramId = o.ProgramId
       LEFT JOIN dbo.Campus c ON c.CampusId = o.CampusId
      WHERE o.OfferId = @id`,
    { id: P.int(id) }
  );
  return r.recordset[0] ?? null;
}

export async function findOfferByApplication(applicationId) {
  const r = await query(
    `SELECT * FROM dbo.OfferLetter WHERE ApplicationId = @id AND IsActive = 1`,
    { id: P.int(applicationId) }
  );
  return r.recordset[0] ?? null;
}

/**
 * Full applicant communication log for one application (PRD ADM-F-14): every
 * NotificationLog row tied either directly to the application (submission,
 * waitlist, decision events all carry EntityType='AdmissionApplication') or
 * to its 1:1 offer letter (offer-issued/conditions/response events carry
 * EntityType='OfferLetter', keyed by OfferId, not ApplicationId).
 */
export async function getCommunicationLog(applicationId) {
  const r = await query(
    `SELECT nl.LogId, nl.TemplateCode, nl.Channel, nl.RecipientEmail, nl.RecipientPhone,
            nl.Subject, nl.BodyPreview, nl.Status, nl.SentDate, nl.ErrorMessage, nl.CreatedDate
       FROM dbo.NotificationLog nl
      WHERE (nl.EntityType = N'AdmissionApplication' AND nl.EntityId = @id)
         OR (nl.EntityType = N'OfferLetter' AND nl.EntityId IN (
              SELECT OfferId FROM dbo.OfferLetter WHERE ApplicationId = @id
            ))
      ORDER BY nl.CreatedDate DESC`,
    { id: P.int(applicationId) }
  );
  return r.recordset;
}

export async function listOffers({ page, size, offset, status }) {
  const clauses = ['o.IsActive = 1'];
  const params = {};
  if (status) { clauses.push('o.Status = @status'); params.status = P.str(20)(status); }

  const fromWhere = `
    FROM dbo.OfferLetter o
    JOIN dbo.AdmissionApplication app ON app.ApplicationId = o.ApplicationId
    JOIN dbo.Applicant a ON a.ApplicantId = app.ApplicantId
    JOIN dbo.Program p ON p.ProgramId = o.ProgramId
    WHERE ${clauses.join(' AND ')}`;

  const [count, rows] = await Promise.all([
    query(`SELECT COUNT(*) AS Total ${fromWhere}`, params).then((r) => r.recordset[0].Total),
    query(
      `SELECT o.OfferId, o.OfferNumber, o.Status, o.OfferDate, o.ExpiryDate, o.AcceptedDate,
              o.OfferType, o.ConditionsStatus,
              app.ApplicationId, app.ApplicationNumber, a.FullName, a.Email, p.ProgramName
         ${fromWhere}
        ORDER BY o.OfferDate DESC, o.OfferId DESC
        OFFSET @offset ROWS FETCH NEXT @size ROWS ONLY`,
      { ...params, offset: P.int(offset), size: P.int(size) }
    ).then((r) => r.recordset),
  ]);
  return { rows, meta: buildMetaResponse(count, page, size) };
}

export async function updateOfferStatus(id, status, actor) {
  await query(
    `UPDATE dbo.OfferLetter SET
       Status = @status,
       AcceptedDate = CASE WHEN @status = N'Accepted' THEN GETUTCDATE() ELSE AcceptedDate END,
       ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
     WHERE OfferId = @id`,
    { id: P.int(id), status: P.str(20)(status), actor: nv100(actor) }
  );
}

/* ========================================================================= */
/* REQUIREMENT EVALUATION (PRD ADM-F-04)                                     */
/* ========================================================================= */

/** Active machine-evaluable requirements for a program. */
export async function getProgramRequirements(programId) {
  const r = await query(
    `SELECT RequirementId, ProgramId, RequirementType, RequirementValue, DocumentType,
            Description, IsMandatory
       FROM dbo.ProgramAdmissionRequirement
      WHERE ProgramId = @programId AND IsActive = 1
      ORDER BY RequirementId`,
    { programId: P.int(programId) }
  );
  return r.recordset;
}

/** Current (active) evaluation snapshot rows for an application. */
export async function getEvaluation(applicationId) {
  const r = await query(
    `SELECT EvaluationId, RequirementId, RequirementType, Description, IsMandatory,
            Result, Detail, EvaluatedDate
       FROM dbo.ApplicationRequirementEvaluation
      WHERE ApplicationId = @id AND IsActive = 1
      ORDER BY EvaluationId`,
    { id: P.int(applicationId) }
  );
  return r.recordset;
}

/**
 * Replace the evaluation snapshot atomically: soft-delete the previous rows,
 * insert the new per-requirement results and stamp the overall
 * EligibilityStatus onto the application header.
 * @param {number} applicationId
 * @param {'Eligible'|'NotEligible'|'NeedsReview'} overall
 * @param {Array<{requirementId:number|null, requirementType:string, description:string,
 *                isMandatory:boolean, result:string, detail:string|null}>} items
 */
export async function saveEvaluation(applicationId, overall, items, actor) {
  await transaction(async (_tx, makeRequest) => {
    await makeRequest()
      .input('id', sql.Int, applicationId)
      .input('actor', sql.NVarChar(100), actor)
      .query(
        `UPDATE dbo.ApplicationRequirementEvaluation
            SET IsActive = 0, ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
          WHERE ApplicationId = @id AND IsActive = 1`
      );

    for (const item of items) {
      // eslint-disable-next-line no-await-in-loop
      await makeRequest()
        .input('id', sql.Int, applicationId)
        .input('reqId', sql.Int, item.requirementId ?? null)
        .input('type', sql.NVarChar(30), item.requirementType)
        .input('description', sql.NVarChar(300), item.description)
        .input('mandatory', sql.Bit, item.isMandatory ? 1 : 0)
        .input('result', sql.NVarChar(20), item.result)
        .input('detail', sql.NVarChar(500), item.detail ?? null)
        .input('actor', sql.NVarChar(100), actor)
        .query(
          `INSERT INTO dbo.ApplicationRequirementEvaluation
             (ApplicationId, RequirementId, RequirementType, Description, IsMandatory, Result, Detail, CreatedBy)
           VALUES (@id, @reqId, @type, @description, @mandatory, @result, @detail, @actor)`
        );
    }

    await makeRequest()
      .input('id', sql.Int, applicationId)
      .input('overall', sql.NVarChar(20), overall)
      .input('actor', sql.NVarChar(100), actor)
      .query(
        `UPDATE dbo.AdmissionApplication
            SET EligibilityStatus = @overall, ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
          WHERE ApplicationId = @id`
      );
  });
}

/* ========================================================================= */
/* WAITLIST (PRD ADM-F-12) - FIFO per first-choice program + academic year   */
/* ========================================================================= */

/** Next FIFO position on a program+year waitlist (1-based). */
export async function getNextWaitlistPosition(programId, academicYearId) {
  const r = await query(
    `SELECT ISNULL(MAX(app.WaitlistPosition), 0) + 1 AS NextPosition
       FROM dbo.AdmissionApplication app
      WHERE app.Status = N'Waitlisted' AND app.IsActive = 1
        AND app.AcademicYearId = @yearId
        AND EXISTS (
          SELECT 1 FROM dbo.ApplicationProgramChoice pc
           WHERE pc.ApplicationId = app.ApplicationId
             AND pc.ChoiceOrder = 1 AND pc.IsActive = 1
             AND pc.ProgramId = @programId
        )`,
    { programId: P.int(programId), yearId: P.int(academicYearId) }
  );
  return r.recordset[0].NextPosition;
}

/** Place an application on the waitlist at the given position. */
export async function setWaitlisted(id, position, actor) {
  await query(
    `UPDATE dbo.AdmissionApplication SET
       Status = N'Waitlisted',
       WaitlistPosition = @position,
       WaitlistedDate = GETUTCDATE(),
       ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
     WHERE ApplicationId = @id`,
    { id: P.int(id), position: P.int(position), actor: nv100(actor) }
  );
}

/**
 * Waitlist register: ordered queue for one program (+ optional year filter).
 * Bare ordered array - waitlists are short by nature; no pagination.
 */
export async function listWaitlist({ programId, academicYearId }) {
  const clauses = [`app.Status = N'Waitlisted'`, 'app.IsActive = 1'];
  const params = { programId: P.int(programId) };
  if (academicYearId) { clauses.push('app.AcademicYearId = @yearId'); params.yearId = P.int(academicYearId); }

  const r = await query(
    `SELECT app.ApplicationId, app.ApplicationNumber, app.WaitlistPosition, app.WaitlistedDate,
            app.AcademicYearId, app.EligibilityStatus, app.AdmissionType,
            a.FullName, a.Email, a.Phone,
            p.ProgramId, p.ProgramCode, p.ProgramName
       FROM dbo.AdmissionApplication app
       JOIN dbo.Applicant a ON a.ApplicantId = app.ApplicantId
       JOIN dbo.ApplicationProgramChoice pc
         ON pc.ApplicationId = app.ApplicationId AND pc.ChoiceOrder = 1 AND pc.IsActive = 1
       JOIN dbo.Program p ON p.ProgramId = pc.ProgramId
      WHERE ${clauses.join(' AND ')} AND pc.ProgramId = @programId
      ORDER BY app.WaitlistPosition, app.WaitlistedDate`,
    params
  );
  return r.recordset;
}

/**
 * Close ranking gaps after a departure (promotion, workflow decision, cancel):
 * renumber the remaining program+year waitlist 1..n preserving order.
 */
export async function resequenceWaitlist(programId, academicYearId, actor) {
  await query(
    `WITH q AS (
       SELECT app.ApplicationId,
              ROW_NUMBER() OVER (ORDER BY app.WaitlistPosition, app.WaitlistedDate, app.ApplicationId) AS NewPosition
         FROM dbo.AdmissionApplication app
        WHERE app.Status = N'Waitlisted' AND app.IsActive = 1
          AND app.AcademicYearId = @yearId
          AND EXISTS (
            SELECT 1 FROM dbo.ApplicationProgramChoice pc
             WHERE pc.ApplicationId = app.ApplicationId
               AND pc.ChoiceOrder = 1 AND pc.IsActive = 1
               AND pc.ProgramId = @programId
          )
     )
     UPDATE app
        SET app.WaitlistPosition = q.NewPosition,
            app.ModifiedBy = @actor, app.ModifiedDate = GETUTCDATE()
       FROM dbo.AdmissionApplication app
       JOIN q ON q.ApplicationId = app.ApplicationId
      WHERE app.WaitlistPosition <> q.NewPosition`,
    { programId: P.int(programId), yearId: P.int(academicYearId), actor: nv100(actor) }
  );
}

/** Link the created student back to the application/applicant records. */
export async function markEnrolled(applicationId, actor) {
  await query(
    `UPDATE dbo.AdmissionApplication SET Status = N'Enrolled', ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
      WHERE ApplicationId = @id`,
    { id: P.int(applicationId), actor: nv100(actor) }
  );
}

export default {
  findApplicantByEmail,
  findApplicantById,
  createApplicant,
  findPotentialDuplicates,
  createDuplicateCandidate,
  listDuplicateCandidates,
  findDuplicateCandidateById,
  resolveDuplicateCandidate,
  mergeApplicants,
  listApplications,
  findApplicationById,
  findApplicationByNumberAndEmail,
  createApplication,
  updateApplicationStatus,
  getChoices,
  getSponsorship,
  getDocuments,
  addDocument,
  reviewDocument,
  softDeleteDocument,
  createOffer,
  resolveOfferConditions,
  findOfferById,
  findOfferByApplication,
  getCommunicationLog,
  listOffers,
  updateOfferStatus,
  markEnrolled,
  getProgramRequirements,
  getEvaluation,
  saveEvaluation,
  getNextWaitlistPosition,
  setWaitlisted,
  listWaitlist,
  resequenceWaitlist,
};

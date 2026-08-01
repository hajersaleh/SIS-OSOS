/**
 * @file test/regression/admissions.regression.test.js
 * @description Automated regression coverage for PRD 04-Phase4-Admissions.md
 * §15 acceptance criteria (ADM-A-01..05), closing the "no automated test
 * suite exists" Untested row in the PRD traceability matrix.
 *
 * ADM-A-01 (mobile-browser completion time ≤15min) is a UX/UAT timing metric
 * that cannot be meaningfully regression-tested from a backend suite — no
 * test for it here, by design, not by oversight.
 *
 * All fixtures are synthetic (freshly created applicants/applications), never
 * a real seeded student's data — mirrors this project's established
 * "synthetic dependency chain over real seeded rows" testing discipline.
 */
import 'dotenv/config';
import { query, sql, closePool } from '../../src/infra/db.js';
import * as admissionService from '../../src/services/admission.service.js';
import * as wfService from '../../src/engine/workflow/workflow.service.js';
import offerExpiryJob from '../../src/modules/admissions/offerExpiry.job.js';
import { adminCtx } from '../helpers/auth.js';

const AY_ID = 1; // AY2026
const SEMESTER_ID = 1;
const CAMPUS_ID = 1;
const PROGRAM_ID = 3; // BScCS — has an active Batch (BatchId 3)
const BATCH_ID = 3;
const NATIONALITY_ID = 1;
const COUNTRY_ID = 1;
const ADMINISTRATOR_USER_ID = 3; // test.registrar — real ADMINISTRATOR-role account, holds the assigned role for WF-ADM-APP step 1
const SUPER_ADMIN_USER_ID = 1; // sysadmin — real SUPER_ADMIN-role account, holds the assigned role for WF-ADM-APP step 2

function uniqueEmail(tag) {
  return `regtest.${tag}.${Date.now()}.${Math.floor(Math.random() * 1e6)}@example.test`;
}

function freshApplicantDto(tag) {
  return {
    applicant: {
      firstName: 'Regression',
      lastName: `Test${tag}`,
      email: uniqueEmail(tag),
      phone: '+96550000000',
      dateOfBirth: '2003-01-01',
      gender: 'Male',
      nationalityId: NATIONALITY_ID,
      countryId: COUNTRY_ID,
    },
    academicYearId: AY_ID,
    semesterId: SEMESTER_ID,
    campusId: CAMPUS_ID,
    admissionType: 'Regular',
    choices: [{ programId: PROGRAM_ID }],
  };
}

// Fixture cleanup: every test in this file tracks the ApplicationIds it
// creates here, and a final afterAll soft-deactivates the whole dependency
// chain (AdmissionApplication -> OfferLetter -> Student/AppUser) — this file
// previously left all of it as real accumulated dev-DB history, unlike
// Timetable/Appointments/Academic-Records's regression tests, which already
// clean up after themselves.
const createdApplicationIds = [];

afterAll(async () => {
  if (createdApplicationIds.length > 0) {
    const offers = await query(
      `SELECT OfferId FROM dbo.OfferLetter WHERE ApplicationId IN (${createdApplicationIds.map((_, i) => `@id${i}`).join(',')})`,
      Object.fromEntries(createdApplicationIds.map((id, i) => [`id${i}`, { type: sql.Int, value: id }]))
    );
    for (const { OfferId } of offers.recordset) {
      // eslint-disable-next-line no-await-in-loop
      await query(`UPDATE dbo.OfferLetter SET IsActive = 0 WHERE OfferId = @id`, { id: { type: sql.Int, value: OfferId } });
    }

    const students = await query(
      `SELECT StudentId FROM dbo.Student WHERE ApplicationId IN (${createdApplicationIds.map((_, i) => `@id${i}`).join(',')})`,
      Object.fromEntries(createdApplicationIds.map((id, i) => [`id${i}`, { type: sql.Int, value: id }]))
    );
    for (const { StudentId } of students.recordset) {
      // eslint-disable-next-line no-await-in-loop
      await query(`UPDATE dbo.AppUser SET IsActive = 0 WHERE LinkedEntityId = @id AND LinkedEntityType = N'Student'`, { id: { type: sql.Int, value: StudentId } });
      // eslint-disable-next-line no-await-in-loop
      await query(`UPDATE dbo.Student SET IsActive = 0 WHERE StudentId = @id`, { id: { type: sql.Int, value: StudentId } });
    }

    for (const id of createdApplicationIds) {
      // eslint-disable-next-line no-await-in-loop
      await query(`UPDATE dbo.AdmissionApplication SET IsActive = 0 WHERE ApplicationId = @id`, { id: { type: sql.Int, value: id } });
    }
  }
  await closePool();
});

describe('ADM-A-02: submission generates APP number, starts WF-ADM-APP, immediately visible in officer queue', () => {
  test('submit -> real APP number format, workflow instance, and appears in the assigned officer\'s pending queue', async () => {
    const app = await admissionService.createApplication(freshApplicantDto('A02'), adminCtx());
    createdApplicationIds.push(app.ApplicationId);
    expect(app.ApplicationNumber).toMatch(/^APP-\d{4}-\d{6}$/);

    const result = await admissionService.submitApplication(app.ApplicationId, adminCtx());
    expect(result.status).toBe('Submitted');
    expect(result.workflowInstanceId).toEqual(expect.any(Number));

    // "Visible in officer queue" — no artificial delay, this IS the ≤5s bar:
    // the same request that submits also leaves the instance immediately
    // queryable via myPending() for the step-1 assigned role (ADMINISTRATOR).
    const pending = await wfService.myPending(ADMINISTRATOR_USER_ID, { offset: 0, size: 100 });
    const rows = pending.rows ?? pending;
    const found = rows.find((r) => r.InstanceId === result.workflowInstanceId);
    expect(found).toBeDefined();
  }, 15000);
});

describe('ADM-A-03: sponsored-application Manager-step sponsorship gate', () => {
  // FIXED 2026-07-30 (was a KNOWN GAP): WF-ADM-APP now has a real second step
  // ("Sponsorship Verification (Manager Review)", role SUPER_ADMIN, seeded by
  // Database/Seeds/44_AdmissionsSponsorshipManagerStep.sql) whose
  // SkipConditionJson ({"field":"hasSponsorship","equals":false}) is
  // evaluated by a genuinely new engine capability —
  // engine/workflow/workflow.service.js#resolveNextStep/shouldSkipStep —
  // wired into both submit() and act()'s Approve branch. This is the first
  // real use of the WorkflowStep.SkipConditionJson column, which existed in
  // the schema since early in this project but was never evaluated anywhere.
  test('a sponsored application requires a second Manager approval; a non-sponsored one is approved after step 1 alone', async () => {
    // Sponsored branch: officer approval must NOT reach Approved directly —
    // it must land on the Manager step instead.
    const sponsored = await admissionService.createApplication(
      { ...freshApplicantDto('A03sponsored'), sponsorship: { coverageType: 'Full' } },
      adminCtx()
    );
    createdApplicationIds.push(sponsored.ApplicationId);
    const sponsoredSubmit = await admissionService.submitApplication(sponsored.ApplicationId, adminCtx());
    const officerDecision = await wfService.act(sponsoredSubmit.workflowInstanceId, 'Approve', {
      userId: ADMINISTRATOR_USER_ID,
      auditCtx: adminCtx(),
    });
    expect(officerDecision.status).toBe('UnderReview');
    expect(officerDecision.nextStep?.StepName).toBe('Sponsorship Verification (Manager Review)');

    const stillSubmitted = await admissionService.getApplicationDetail(sponsored.ApplicationId);
    expect(stillSubmitted.Status).not.toBe('Approved'); // one officer approval alone must not finalize a sponsored application

    const managerDecision = await wfService.act(sponsoredSubmit.workflowInstanceId, 'Approve', {
      userId: SUPER_ADMIN_USER_ID,
      auditCtx: adminCtx(),
    });
    expect(managerDecision.status).toBe('Approved');
    const approved = await admissionService.getApplicationDetail(sponsored.ApplicationId);
    expect(approved.Status).toBe('Approved');

    // Non-sponsored branch: the Manager step must be skipped — one officer
    // approval alone reaches Approved directly, exactly as before this change.
    const plain = await admissionService.createApplication(freshApplicantDto('A03plain'), adminCtx());
    createdApplicationIds.push(plain.ApplicationId);
    const plainSubmit = await admissionService.submitApplication(plain.ApplicationId, adminCtx());
    const plainDecision = await wfService.act(plainSubmit.workflowInstanceId, 'Approve', {
      userId: ADMINISTRATOR_USER_ID,
      auditCtx: adminCtx(),
    });
    expect(plainDecision.status).toBe('Approved');
    expect(plainDecision.nextStep).toBeNull();
  }, 25000);
});

describe('ADM-A-04: offer-expiry job expires stale offers and promotes waitlist rank 1', () => {
  test('an Issued offer past its ExpiryDate is auto-expired, and the top-ranked Waitlisted applicant for the same program+year is promoted to UnderReview', async () => {
    // Applicant #1: gets an offer that will be force-expired.
    const holder = await admissionService.createApplication(freshApplicantDto('A04holder'), adminCtx());
    createdApplicationIds.push(holder.ApplicationId);
    await query(
      `UPDATE dbo.AdmissionApplication SET Status = N'Approved' WHERE ApplicationId = @id`,
      { id: { type: sql.Int, value: holder.ApplicationId } }
    );
    const offerNumber = `OFR-TEST-${Date.now()}`;
    const offerInsert = await query(
      `INSERT INTO dbo.OfferLetter
         (OfferNumber, ApplicationId, ProgramId, CampusId, OfferDate, ExpiryDate, Status, CreatedBy)
       OUTPUT INSERTED.OfferId
       VALUES (@offerNumber, @appId, @programId, @campusId, GETUTCDATE(), @expiry, N'Issued', N'regression-test')`,
      {
        offerNumber: { type: sql.NVarChar(50), value: offerNumber },
        appId: { type: sql.Int, value: holder.ApplicationId },
        programId: { type: sql.Int, value: PROGRAM_ID },
        campusId: { type: sql.Int, value: CAMPUS_ID },
        expiry: { type: sql.Date, value: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000) }, // 2 days ago
      }
    );
    const offerId = offerInsert.recordset[0].OfferId;

    // Applicant #2: waitlisted rank 1 for the SAME program+year.
    const waiting = await admissionService.createApplication(freshApplicantDto('A04waiting'), adminCtx());
    createdApplicationIds.push(waiting.ApplicationId);
    await query(
      `UPDATE dbo.AdmissionApplication SET Status = N'Submitted' WHERE ApplicationId = @id`,
      { id: { type: sql.Int, value: waiting.ApplicationId } }
    );
    await admissionService.waitlistApplication(waiting.ApplicationId, adminCtx());

    const before = await admissionService.getApplicationDetail(waiting.ApplicationId);
    expect(before.Status).toBe('Waitlisted');
    expect(before.WaitlistPosition).toBe(1);

    const result = await offerExpiryJob({});
    expect(result.itemsProcessed).toBeGreaterThanOrEqual(1);
    expect(result.waitlistPromotions).toBeGreaterThanOrEqual(1);

    const offerRow = await query(`SELECT Status FROM dbo.OfferLetter WHERE OfferId = @id`, { id: { type: sql.Int, value: offerId } });
    expect(offerRow.recordset[0].Status).toBe('Expired');

    const after = await admissionService.getApplicationDetail(waiting.ApplicationId);
    expect(after.Status).toBe('UnderReview');
  }, 20000);
});

describe('ADM-A-05: conversion creates a properly-numbered student + provisions a login', () => {
  test('Approved application + Accepted offer converts to a Student with a matching-format number and a working portal login', async () => {
    const app = await admissionService.createApplication(freshApplicantDto('A05'), adminCtx());
    createdApplicationIds.push(app.ApplicationId);
    await query(
      `UPDATE dbo.AdmissionApplication SET Status = N'Approved' WHERE ApplicationId = @id`,
      { id: { type: sql.Int, value: app.ApplicationId } }
    );
    const offerNumber = `OFR-TEST-${Date.now()}`;
    const offerInsert = await query(
      `INSERT INTO dbo.OfferLetter
         (OfferNumber, ApplicationId, ProgramId, CampusId, OfferDate, ExpiryDate, Status, CreatedBy)
       OUTPUT INSERTED.OfferId
       VALUES (@offerNumber, @appId, @programId, @campusId, GETUTCDATE(), @expiry, N'Accepted', N'regression-test')`,
      {
        offerNumber: { type: sql.NVarChar(50), value: offerNumber },
        appId: { type: sql.Int, value: app.ApplicationId },
        programId: { type: sql.Int, value: PROGRAM_ID },
        campusId: { type: sql.Int, value: CAMPUS_ID },
        expiry: { type: sql.Date, value: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000) },
      }
    );

    const result = await admissionService.convertToStudent(app.ApplicationId, { batchId: BATCH_ID }, adminCtx());
    expect(result.student.StudentNumber).toMatch(/^STU-\d{4}-\d{6}$/);
    expect(result.portalAccountCreated).toBe(true);

    const loginRow = await query(
      `SELECT u.UserId, u.Username, u.UserType FROM dbo.AppUser u WHERE u.LinkedEntityId = @studentId AND u.LinkedEntityType = N'Student'`,
      { studentId: { type: sql.Int, value: result.student.StudentId } }
    );
    expect(loginRow.recordset.length).toBe(1);
    expect(loginRow.recordset[0].Username).toBe(result.student.StudentNumber);
    expect(loginRow.recordset[0].UserType).toBe('Student');
  }, 20000);
});

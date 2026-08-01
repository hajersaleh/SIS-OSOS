/**
 * @file services/masters.service.js
 * @description Business rules for organizational masters and lookups: code
 * uniqueness, dependent-blocking deactivation (PRD Phase 3 standard
 * validations), and audit emission. Academic masters are served by
 * academic.service.js; the masters API composes both.
 */

import repo from '../repositories/masters.repository.js';
import { AppError } from '../shared/errors.js';
import { emitAudit } from '../shared/audit/audit.service.js';
import { getNextNumber } from './numbering.service.js';
import hrAdapter from '../infra/hr.js';

/**
 * Best-effort HR sync (WP-9 scaffolding) — an HR outage must never block a
 * StaffMember save that already succeeded. On success, persists the
 * external system's own reference into StaffMember.HRSystemId — a column
 * that already existed in the schema (02_Organization.sql) but was never
 * populated by anything until this adapter.
 */
async function syncStaffToHr(staff, action) {
  try {
    const result = await hrAdapter.syncStaffRecord({
      staffId: staff.StaffId, staffNumber: staff.StaffNumber, fullName: staff.FullName,
      departmentId: staff.DepartmentId, jobTitle: staff.StaffType, action,
    });
    if (result.ok) {
      await repo.setStaffHrSystemId(staff.StaffId, result.hrEmployeeRef);
    }
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error(`[masters] HR sync failed for StaffMember ${staff.StaffId}:`, err.message);
  }
}

const MODULE = 'Masters';

/** @param {object} ctx @param {string} action @param {string} entityType @param {number|null} entityId @param {{before?:any, after?:any}} [snap] */
function audit(ctx, action, entityType, entityId, snap = {}) {
  return emitAudit({
    correlationId: ctx?.correlationId,
    userId: ctx?.actorId,
    username: ctx?.actorName,
    userType: ctx?.userType,
    entityType,
    entityId,
    action,
    module: MODULE,
    before: snap.before ?? null,
    after: snap.after ?? null,
    clientIp: ctx?.clientIp,
    userAgent: ctx?.userAgent,
  });
}

/**
 * Factory producing the standard master-entity service methods so Campus /
 * Faculty / Department share identical semantics (unique code, not-found
 * handling, dependent-blocked deactivation, full audit).
 */
function masterCrud({ entity, list, findById, findByCode, create, update, softDelete, hasDependents, codeField }) {
  return {
    list,
    async get(id) {
      const row = await findById(id);
      if (!row) throw AppError.notFound(entity, id);
      return row;
    },
    async create(dto, ctx) {
      if (await findByCode(dto[codeField])) {
        throw AppError.conflict(`${entity} code '${dto[codeField]}' already exists`);
      }
      const created = await create(dto, ctx.actorName);
      await audit(ctx, 'Create', entity, created[`${entity}Id`], { after: created });
      return created;
    },
    async update(id, dto, ctx) {
      const before = await findById(id);
      if (!before) throw AppError.notFound(entity, id);
      const updated = await update(id, dto, ctx.actorName);
      await audit(ctx, 'Update', entity, id, { before, after: updated });
      return updated;
    },
    async deactivate(id, ctx) {
      const before = await findById(id);
      if (!before) throw AppError.notFound(entity, id);
      if (hasDependents && (await hasDependents(id))) {
        throw AppError.conflict(
          `${entity} cannot be deactivated while active dependent records reference it`
        );
      }
      await softDelete(id, ctx.actorName);
      await audit(ctx, 'Delete', entity, id, { before });
    },
  };
}

export const campusService = masterCrud({
  entity: 'Campus',
  codeField: 'campusCode',
  list: repo.listCampuses,
  findById: repo.findCampusById,
  findByCode: repo.findCampusByCode,
  create: repo.createCampus,
  update: repo.updateCampus,
  softDelete: repo.softDeleteCampus,
  hasDependents: repo.campusHasDependents,
});

export const facultyService = masterCrud({
  entity: 'Faculty',
  codeField: 'facultyCode',
  list: repo.listFaculties,
  findById: repo.findFacultyById,
  findByCode: repo.findFacultyByCode,
  create: repo.createFaculty,
  update: repo.updateFaculty,
  softDelete: repo.softDeleteFaculty,
  hasDependents: repo.facultyHasDependents,
});

export const departmentService = masterCrud({
  entity: 'Department',
  codeField: 'departmentCode',
  list: repo.listDepartments,
  findById: repo.findDepartmentById,
  findByCode: repo.findDepartmentByCode,
  create: async (dto, actor) => {
    const faculty = await repo.findFacultyById(dto.facultyId);
    if (!faculty || !faculty.IsActive) throw AppError.badRequest(`Faculty '${dto.facultyId}' does not exist or is inactive`);
    return repo.createDepartment(dto, actor);
  },
  update: repo.updateDepartment,
  softDelete: repo.softDeleteDepartment,
  hasDependents: repo.departmentHasDependents,
});

/* ------------------------------- Staff ---------------------------------- */

/**
 * Staff master (lecturers/advisors/admin staff). StaffNumber is always
 * system-generated via the 'STAFF' numbering scheme — never user-supplied —
 * mirroring how Student creation allocates StudentNumber.
 */
export const staffService = {
  list: repo.listStaff,
  async get(id) {
    const row = await repo.findStaffById(id);
    if (!row) throw AppError.notFound('StaffMember', id);
    return row;
  },
  async create(dto, ctx) {
    const dept = await repo.findDepartmentById(dto.departmentId);
    if (!dept || !dept.IsActive) throw AppError.badRequest(`Department '${dto.departmentId}' does not exist or is inactive`);
    const { number: staffNumber } = await getNextNumber('STAFF');
    const created = await repo.createStaff({ ...dto, staffNumber }, ctx.actorName);
    await audit(ctx, 'Create', 'StaffMember', created.StaffId, { after: created });
    await syncStaffToHr(created, 'create');
    return created;
  },
  async update(id, dto, ctx) {
    const before = await repo.findStaffById(id);
    if (!before) throw AppError.notFound('StaffMember', id);
    const dept = await repo.findDepartmentById(dto.departmentId);
    if (!dept || !dept.IsActive) throw AppError.badRequest(`Department '${dto.departmentId}' does not exist or is inactive`);
    const updated = await repo.updateStaff(id, dto, ctx.actorName);
    await audit(ctx, 'Update', 'StaffMember', id, { before, after: updated });
    await syncStaffToHr(updated, 'update');
    return updated;
  },
  async deactivate(id, ctx) {
    const before = await repo.findStaffById(id);
    if (!before) throw AppError.notFound('StaffMember', id);
    if (await repo.staffHasDependents(id)) {
      throw AppError.conflict('StaffMember cannot be deactivated while they have active section-teaching assignments or advisees — reassign them first');
    }
    await repo.softDeleteStaff(id, ctx.actorName);
    await audit(ctx, 'Delete', 'StaffMember', id, { before });
  },
};

/* ------------------------------ Lookups --------------------------------- */

export const nationalityService = masterCrud({
  entity: 'Nationality',
  codeField: 'nationalityCode',
  list: repo.listNationalities,
  findById: repo.findNationalityById,
  findByCode: repo.findNationalityByCode,
  create: repo.createNationality,
  update: repo.updateNationality,
  softDelete: repo.softDeleteNationality,
  hasDependents: repo.nationalityHasDependents,
});

export const countryService = masterCrud({
  entity: 'Country',
  codeField: 'countryCode',
  list: repo.listCountries,
  findById: repo.findCountryById,
  findByCode: repo.findCountryByCode,
  create: repo.createCountry,
  update: repo.updateCountry,
  softDelete: repo.softDeleteCountry,
  hasDependents: repo.countryHasDependents,
});

export const lookupService = {
  listCountries: repo.listCountries,
  listCities: repo.listCities,
  listNationalities: repo.listNationalities,
  listCategories: repo.listLookupCategories,
  listValues: repo.listLookupValues,

  async createCity(dto, ctx) {
    const id = await repo.createCity(dto, ctx.actorName);
    await audit(ctx, 'Create', 'City', id, { after: dto });
    return { CityId: id, ...dto };
  },

  async createValue(categoryCode, dto, ctx) {
    const category = await repo.findLookupCategoryByCode(categoryCode);
    if (!category) throw AppError.notFound('LookupCategory', categoryCode);
    if (await repo.findLookupValue(category.CategoryId, dto.lookupCode)) {
      throw AppError.conflict(`Lookup code '${dto.lookupCode}' already exists in '${categoryCode}'`);
    }
    const id = await repo.createLookupValue(category.CategoryId, dto, ctx.actorName);
    await audit(ctx, 'Create', 'LookupValue', id, { after: { categoryCode, ...dto } });
    return { LookupId: id, categoryCode, ...dto };
  },

  async updateValue(lookupId, dto, ctx) {
    await repo.updateLookupValue(lookupId, dto, ctx.actorName);
    await audit(ctx, 'Update', 'LookupValue', lookupId, { after: dto });
  },

  async deactivateValue(lookupId, categoryCode, ctx) {
    const category = await repo.findLookupCategoryByCode(categoryCode);
    if (category?.IsSystem) {
      throw AppError.conflict(`Values of system category '${categoryCode}' cannot be deactivated`);
    }
    await repo.softDeleteLookupValue(lookupId, ctx.actorName);
    await audit(ctx, 'Delete', 'LookupValue', lookupId);
  },
};

export default { campusService, facultyService, departmentService, staffService, nationalityService, countryService, lookupService };

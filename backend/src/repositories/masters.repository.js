/**
 * @file repositories/masters.repository.js
 * @description Data access for organizational masters (Campus, Faculty,
 * Department, StaffMember reads) and shared lookups (Country, City,
 * Nationality, LookupCategory/LookupValue). Academic-structure masters live in
 * academic.repository.js — this file deliberately does not duplicate them.
 */

import { query, sql } from '../infra/db.js';
import { buildMetaResponse } from '../shared/pagination.js';

const P = {
  int: (v) => ({ type: sql.Int, value: v ?? null }),
  bit: (v) => ({ type: sql.Bit, value: v == null ? null : v ? 1 : 0 }),
  str: (n) => (v) => ({ type: sql.NVarChar(n), value: v ?? null }),
};
const nv20 = P.str(20);
const nv50 = P.str(50);
const nv100 = P.str(100);
const nv200 = P.str(200);
const nv500 = P.str(500);

/**
 * Generic paged list over a single-table master.
 * @param {object} args
 * @returns {Promise<{ rows: any[], meta: object }>}
 */
async function pagedList({ select, from, where, order, params, page, size, offset }) {
  const [count, rows] = await Promise.all([
    query(`SELECT COUNT(*) AS Total ${from} ${where}`, params).then((r) => r.recordset[0].Total),
    query(
      `SELECT ${select} ${from} ${where} ${order}
        OFFSET @offset ROWS FETCH NEXT @size ROWS ONLY`,
      { ...params, offset: P.int(offset), size: P.int(size) }
    ).then((r) => r.recordset),
  ]);
  return { rows, meta: buildMetaResponse(count, page, size) };
}

/* ========================================================================= */
/* CAMPUS                                                                    */
/* ========================================================================= */

export async function listCampuses({ page, size, offset, search, isActive }) {
  const clauses = ['1 = 1'];
  const params = {};
  if (isActive !== undefined && isActive !== null) {
    clauses.push('c.IsActive = @isActive');
    params.isActive = P.bit(isActive);
  }
  if (search) {
    clauses.push('(c.CampusCode LIKE @search OR c.CampusName LIKE @search)');
    params.search = nv200(`%${search}%`);
  }
  return pagedList({
    select: `c.CampusId, c.CampusCode, c.CampusName, c.CampusNameAr, c.Address, c.CityId,
             ct.CityName, c.Phone, c.Email, c.IsDefault, c.IsActive`,
    from: 'FROM dbo.Campus c LEFT JOIN dbo.City ct ON ct.CityId = c.CityId',
    where: `WHERE ${clauses.join(' AND ')}`,
    order: 'ORDER BY c.CampusName',
    params,
    page,
    size,
    offset,
  });
}

export async function findCampusById(id) {
  const r = await query(
    `SELECT c.*, ct.CityName FROM dbo.Campus c
      LEFT JOIN dbo.City ct ON ct.CityId = c.CityId
     WHERE c.CampusId = @id`,
    { id: P.int(id) }
  );
  return r.recordset[0] ?? null;
}

export async function findCampusByCode(code) {
  const r = await query(`SELECT CampusId FROM dbo.Campus WHERE CampusCode = @code`, { code: nv20(code) });
  return r.recordset[0] ?? null;
}

export async function createCampus(d, actor) {
  const r = await query(
    `INSERT INTO dbo.Campus (CampusCode, CampusName, CampusNameAr, Address, CityId, Phone, Email, IsDefault, CreatedBy)
     OUTPUT INSERTED.CampusId
     VALUES (@code, @name, @nameAr, @address, @cityId, @phone, @email, @isDefault, @actor)`,
    {
      code: nv20(d.campusCode),
      name: nv200(d.campusName),
      nameAr: nv200(d.campusNameAr),
      address: nv500(d.address),
      cityId: P.int(d.cityId),
      phone: nv50(d.phone),
      email: nv200(d.email),
      isDefault: P.bit(d.isDefault ?? false),
      actor: nv200(actor),
    }
  );
  return findCampusById(r.recordset[0].CampusId);
}

export async function updateCampus(id, d, actor) {
  await query(
    `UPDATE dbo.Campus SET
       CampusName = @name, CampusNameAr = @nameAr, Address = @address, CityId = @cityId,
       Phone = @phone, Email = @email, ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
     WHERE CampusId = @id`,
    {
      id: P.int(id),
      name: nv200(d.campusName),
      nameAr: nv200(d.campusNameAr),
      address: nv500(d.address),
      cityId: P.int(d.cityId),
      phone: nv50(d.phone),
      email: nv200(d.email),
      actor: nv200(actor),
    }
  );
  return findCampusById(id);
}

export async function softDeleteCampus(id, actor) {
  await query(
    `UPDATE dbo.Campus SET IsActive = 0, ModifiedBy = @actor, ModifiedDate = GETUTCDATE() WHERE CampusId = @id`,
    { id: P.int(id), actor: nv200(actor) }
  );
}

/** Active dependents that block campus deactivation. */
export async function campusHasDependents(id) {
  const r = await query(
    `SELECT (SELECT COUNT(*) FROM dbo.Student WHERE CampusId = @id AND IsActive = 1)
          + (SELECT COUNT(*) FROM dbo.CourseOffering WHERE CampusId = @id AND IsActive = 1)
          + (SELECT COUNT(*) FROM dbo.Batch WHERE CampusId = @id AND IsActive = 1) AS Total`,
    { id: P.int(id) }
  );
  return (r.recordset[0]?.Total ?? 0) > 0;
}

/* ========================================================================= */
/* FACULTY                                                                   */
/* ========================================================================= */

export async function listFaculties({ page, size, offset, search, isActive }) {
  const clauses = ['1 = 1'];
  const params = {};
  if (isActive !== undefined && isActive !== null) {
    clauses.push('f.IsActive = @isActive');
    params.isActive = P.bit(isActive);
  }
  if (search) {
    clauses.push('(f.FacultyCode LIKE @search OR f.FacultyName LIKE @search)');
    params.search = nv200(`%${search}%`);
  }
  return pagedList({
    select: `f.FacultyId, f.FacultyCode, f.FacultyName, f.FacultyNameAr, f.DeanName, f.Email, f.IsActive,
             (SELECT COUNT(*) FROM dbo.Department d WHERE d.FacultyId = f.FacultyId AND d.IsActive = 1) AS DepartmentCount`,
    from: 'FROM dbo.Faculty f',
    where: `WHERE ${clauses.join(' AND ')}`,
    order: 'ORDER BY f.FacultyName',
    params,
    page,
    size,
    offset,
  });
}

export async function findFacultyById(id) {
  const r = await query(`SELECT * FROM dbo.Faculty WHERE FacultyId = @id`, { id: P.int(id) });
  return r.recordset[0] ?? null;
}

export async function findFacultyByCode(code) {
  const r = await query(`SELECT FacultyId FROM dbo.Faculty WHERE FacultyCode = @code`, { code: nv20(code) });
  return r.recordset[0] ?? null;
}

export async function createFaculty(d, actor) {
  const r = await query(
    `INSERT INTO dbo.Faculty (FacultyCode, FacultyName, FacultyNameAr, DeanName, Email, CreatedBy)
     OUTPUT INSERTED.FacultyId
     VALUES (@code, @name, @nameAr, @dean, @email, @actor)`,
    {
      code: nv20(d.facultyCode),
      name: nv200(d.facultyName),
      nameAr: nv200(d.facultyNameAr),
      dean: nv200(d.deanName),
      email: nv200(d.email),
      actor: nv200(actor),
    }
  );
  return findFacultyById(r.recordset[0].FacultyId);
}

export async function updateFaculty(id, d, actor) {
  await query(
    `UPDATE dbo.Faculty SET
       FacultyName = @name, FacultyNameAr = @nameAr, DeanName = @dean, Email = @email,
       ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
     WHERE FacultyId = @id`,
    {
      id: P.int(id),
      name: nv200(d.facultyName),
      nameAr: nv200(d.facultyNameAr),
      dean: nv200(d.deanName),
      email: nv200(d.email),
      actor: nv200(actor),
    }
  );
  return findFacultyById(id);
}

export async function softDeleteFaculty(id, actor) {
  await query(
    `UPDATE dbo.Faculty SET IsActive = 0, ModifiedBy = @actor, ModifiedDate = GETUTCDATE() WHERE FacultyId = @id`,
    { id: P.int(id), actor: nv200(actor) }
  );
}

export async function facultyHasDependents(id) {
  const r = await query(
    `SELECT COUNT(*) AS Total FROM dbo.Department WHERE FacultyId = @id AND IsActive = 1`,
    { id: P.int(id) }
  );
  return (r.recordset[0]?.Total ?? 0) > 0;
}

/* ========================================================================= */
/* DEPARTMENT                                                                */
/* ========================================================================= */

export async function listDepartments({ page, size, offset, search, facultyId, isActive }) {
  const clauses = ['1 = 1'];
  const params = {};
  if (isActive !== undefined && isActive !== null) {
    clauses.push('d.IsActive = @isActive');
    params.isActive = P.bit(isActive);
  }
  if (facultyId) {
    clauses.push('d.FacultyId = @facultyId');
    params.facultyId = P.int(facultyId);
  }
  if (search) {
    clauses.push('(d.DepartmentCode LIKE @search OR d.DepartmentName LIKE @search)');
    params.search = nv200(`%${search}%`);
  }
  return pagedList({
    select: `d.DepartmentId, d.FacultyId, f.FacultyName, d.DepartmentCode, d.DepartmentName,
             d.DepartmentNameAr, d.HeadName, d.Email, d.IsActive,
             (SELECT COUNT(*) FROM dbo.Program p WHERE p.DepartmentId = d.DepartmentId AND p.IsActive = 1) AS ProgramCount`,
    from: 'FROM dbo.Department d LEFT JOIN dbo.Faculty f ON f.FacultyId = d.FacultyId',
    where: `WHERE ${clauses.join(' AND ')}`,
    order: 'ORDER BY d.DepartmentName',
    params,
    page,
    size,
    offset,
  });
}

export async function findDepartmentById(id) {
  const r = await query(
    `SELECT d.*, f.FacultyName FROM dbo.Department d
      LEFT JOIN dbo.Faculty f ON f.FacultyId = d.FacultyId
     WHERE d.DepartmentId = @id`,
    { id: P.int(id) }
  );
  return r.recordset[0] ?? null;
}

export async function findDepartmentByCode(code) {
  const r = await query(`SELECT DepartmentId FROM dbo.Department WHERE DepartmentCode = @code`, { code: nv20(code) });
  return r.recordset[0] ?? null;
}

export async function createDepartment(d, actor) {
  const r = await query(
    `INSERT INTO dbo.Department (FacultyId, DepartmentCode, DepartmentName, DepartmentNameAr, HeadName, Email, CreatedBy)
     OUTPUT INSERTED.DepartmentId
     VALUES (@facultyId, @code, @name, @nameAr, @head, @email, @actor)`,
    {
      facultyId: P.int(d.facultyId),
      code: nv20(d.departmentCode),
      name: nv200(d.departmentName),
      nameAr: nv200(d.departmentNameAr),
      head: nv200(d.headName),
      email: nv200(d.email),
      actor: nv200(actor),
    }
  );
  return findDepartmentById(r.recordset[0].DepartmentId);
}

export async function updateDepartment(id, d, actor) {
  await query(
    `UPDATE dbo.Department SET
       FacultyId = @facultyId, DepartmentName = @name, DepartmentNameAr = @nameAr,
       HeadName = @head, Email = @email, ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
     WHERE DepartmentId = @id`,
    {
      id: P.int(id),
      facultyId: P.int(d.facultyId),
      name: nv200(d.departmentName),
      nameAr: nv200(d.departmentNameAr),
      head: nv200(d.headName),
      email: nv200(d.email),
      actor: nv200(actor),
    }
  );
  return findDepartmentById(id);
}

export async function softDeleteDepartment(id, actor) {
  await query(
    `UPDATE dbo.Department SET IsActive = 0, ModifiedBy = @actor, ModifiedDate = GETUTCDATE() WHERE DepartmentId = @id`,
    { id: P.int(id), actor: nv200(actor) }
  );
}

export async function departmentHasDependents(id) {
  const r = await query(
    `SELECT (SELECT COUNT(*) FROM dbo.Program WHERE DepartmentId = @id AND IsActive = 1)
          + (SELECT COUNT(*) FROM dbo.Course WHERE DepartmentId = @id AND IsActive = 1) AS Total`,
    { id: P.int(id) }
  );
  return (r.recordset[0]?.Total ?? 0) > 0;
}

/* ========================================================================= */
/* STAFF                                                                     */
/* ========================================================================= */

export async function listStaff({ page, size, offset, search, departmentId, isLecturer }) {
  const clauses = ['s.IsActive = 1'];
  const params = {};
  if (departmentId) {
    clauses.push('s.DepartmentId = @departmentId');
    params.departmentId = P.int(departmentId);
  }
  if (isLecturer !== undefined && isLecturer !== null) {
    clauses.push('s.IsLecturer = @isLecturer');
    params.isLecturer = P.bit(isLecturer);
  }
  if (search) {
    clauses.push('(s.StaffNumber LIKE @search OR s.FirstName LIKE @search OR s.LastName LIKE @search OR s.Email LIKE @search)');
    params.search = nv200(`%${search}%`);
  }
  return pagedList({
    select: `s.StaffId, s.StaffNumber, s.FirstName, s.LastName, s.FullName, s.Email, s.Phone,
             s.DepartmentId, d.DepartmentName, s.StaffType, s.IsLecturer, s.UserId, s.IsActive`,
    from: 'FROM dbo.StaffMember s LEFT JOIN dbo.Department d ON d.DepartmentId = s.DepartmentId',
    where: `WHERE ${clauses.join(' AND ')}`,
    order: 'ORDER BY s.LastName, s.FirstName',
    params,
    page,
    size,
    offset,
  });
}

export async function findStaffById(id) {
  const r = await query(
    `SELECT s.*, d.DepartmentName
       FROM dbo.StaffMember s LEFT JOIN dbo.Department d ON d.DepartmentId = s.DepartmentId
      WHERE s.StaffId = @id`,
    { id: P.int(id) }
  );
  return r.recordset[0] ?? null;
}

export async function createStaff(d, actor) {
  const r = await query(
    `INSERT INTO dbo.StaffMember
       (StaffNumber, DepartmentId, FirstName, LastName, Email, Phone, StaffType, IsLecturer, JoinDate, IsActive, CreatedBy)
     OUTPUT INSERTED.StaffId
     VALUES (@staffNumber, @departmentId, @firstName, @lastName, @email, @phone, @staffType, @isLecturer, @joinDate, 1, @actor)`,
    {
      staffNumber: nv50(d.staffNumber),
      departmentId: P.int(d.departmentId),
      firstName: nv200(d.firstName),
      lastName: nv200(d.lastName),
      email: nv200(d.email),
      phone: nv50(d.phone),
      staffType: nv50(d.staffType),
      isLecturer: P.bit(d.isLecturer ?? false),
      joinDate: { type: sql.Date, value: d.joinDate },
      actor: nv200(actor),
    }
  );
  return findStaffById(r.recordset[0].StaffId);
}

export async function updateStaff(id, d, actor) {
  await query(
    `UPDATE dbo.StaffMember SET
       DepartmentId = @departmentId, FirstName = @firstName, LastName = @lastName,
       Email = @email, Phone = @phone, StaffType = @staffType, IsLecturer = @isLecturer,
       JoinDate = @joinDate, ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
     WHERE StaffId = @id`,
    {
      id: P.int(id),
      departmentId: P.int(d.departmentId),
      firstName: nv200(d.firstName),
      lastName: nv200(d.lastName),
      email: nv200(d.email),
      phone: nv50(d.phone),
      staffType: nv50(d.staffType),
      isLecturer: P.bit(d.isLecturer ?? false),
      joinDate: { type: sql.Date, value: d.joinDate },
      actor: nv200(actor),
    }
  );
  return findStaffById(id);
}

/** Persist the external HR system's own reference after a successful sync (WP-9 scaffolding). */
export async function setStaffHrSystemId(id, hrSystemId) {
  await query(
    `UPDATE dbo.StaffMember SET HRSystemId = @hrSystemId WHERE StaffId = @id`,
    { id: P.int(id), hrSystemId: nv100(hrSystemId) }
  );
}

export async function softDeleteStaff(id, actor) {
  await query(
    `UPDATE dbo.StaffMember SET IsActive = 0, ModifiedBy = @actor, ModifiedDate = GETUTCDATE() WHERE StaffId = @id`,
    { id: P.int(id), actor: nv200(actor) }
  );
}

/** Active dependents that block staff deactivation: live lecturer assignments or advisees. */
export async function staffHasDependents(id) {
  const r = await query(
    `SELECT (SELECT COUNT(*) FROM dbo.Lecturer WHERE StaffId = @id AND IsActive = 1)
          + (SELECT COUNT(*) FROM dbo.Student WHERE AdvisorId = @id AND IsActive = 1) AS Total`,
    { id: P.int(id) }
  );
  return (r.recordset[0]?.Total ?? 0) > 0;
}

/* ========================================================================= */
/* LOOKUPS                                                                   */
/* ========================================================================= */

export async function listCountries({ page, size, offset, search, isActive } = {}) {
  if (page === undefined) {
    const r = await query(
      `SELECT CountryId, CountryCode, CountryName, IsDefault FROM dbo.Country WHERE IsActive = 1 ORDER BY CountryName`
    );
    return r.recordset;
  }
  const clauses = ['1 = 1'];
  const params = {};
  if (isActive !== undefined && isActive !== null) {
    clauses.push('IsActive = @isActive');
    params.isActive = P.bit(isActive);
  }
  if (search) {
    clauses.push('(CountryCode LIKE @search OR CountryName LIKE @search)');
    params.search = nv200(`%${search}%`);
  }
  return pagedList({
    select: 'CountryId, CountryCode, CountryName, IsDefault, IsActive',
    from: 'FROM dbo.Country',
    where: `WHERE ${clauses.join(' AND ')}`,
    order: 'ORDER BY CountryName',
    params,
    page,
    size,
    offset,
  });
}

export async function findCountryById(id) {
  const r = await query(`SELECT * FROM dbo.Country WHERE CountryId = @id`, { id: P.int(id) });
  return r.recordset[0] ?? null;
}

export async function findCountryByCode(code) {
  const r = await query(`SELECT CountryId FROM dbo.Country WHERE CountryCode = @code`, { code: P.str(3)(code) });
  return r.recordset[0] ?? null;
}

export async function createCountry(d, actor) {
  const r = await query(
    `INSERT INTO dbo.Country (CountryCode, CountryName, CreatedBy)
     OUTPUT INSERTED.CountryId
     VALUES (@code, @name, @actor)`,
    { code: P.str(3)(d.countryCode), name: nv200(d.countryName), actor: nv200(actor) }
  );
  return findCountryById(r.recordset[0].CountryId);
}

export async function updateCountry(id, d, actor) {
  await query(
    `UPDATE dbo.Country SET CountryName = @name, ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
     WHERE CountryId = @id`,
    { id: P.int(id), name: nv200(d.countryName), actor: nv200(actor) }
  );
  return findCountryById(id);
}

export async function softDeleteCountry(id, actor) {
  await query(
    `UPDATE dbo.Country SET IsActive = 0, ModifiedBy = @actor, ModifiedDate = GETUTCDATE() WHERE CountryId = @id`,
    { id: P.int(id), actor: nv200(actor) }
  );
}

/** Active dependents that block country deactivation. */
export async function countryHasDependents(id) {
  const r = await query(
    `SELECT (SELECT COUNT(*) FROM dbo.Applicant WHERE CountryId = @id AND IsActive = 1)
          + (SELECT COUNT(*) FROM dbo.City WHERE CountryId = @id AND IsActive = 1) AS Total`,
    { id: P.int(id) }
  );
  return (r.recordset[0]?.Total ?? 0) > 0;
}

export async function listCities(countryId) {
  const r = await query(
    `SELECT CityId, CountryId, CityName, IsDefault FROM dbo.City
      WHERE IsActive = 1 AND (@countryId IS NULL OR CountryId = @countryId)
      ORDER BY CityName`,
    { countryId: P.int(countryId) }
  );
  return r.recordset;
}

export async function createCity(d, actor) {
  const r = await query(
    `INSERT INTO dbo.City (CountryId, CityName, CreatedBy)
     OUTPUT INSERTED.CityId
     VALUES (@countryId, @name, @actor)`,
    { countryId: P.int(d.countryId), name: P.str(150)(d.cityName), actor: nv200(actor) }
  );
  return r.recordset[0].CityId;
}

export async function listNationalities({ page, size, offset, search, isActive } = {}) {
  if (page === undefined) {
    const r = await query(
      `SELECT NationalityId, NationalityCode, NationalityName FROM dbo.Nationality WHERE IsActive = 1 ORDER BY NationalityName`
    );
    return r.recordset;
  }
  const clauses = ['1 = 1'];
  const params = {};
  if (isActive !== undefined && isActive !== null) {
    clauses.push('IsActive = @isActive');
    params.isActive = P.bit(isActive);
  }
  if (search) {
    clauses.push('(NationalityCode LIKE @search OR NationalityName LIKE @search)');
    params.search = nv200(`%${search}%`);
  }
  return pagedList({
    select: 'NationalityId, NationalityCode, NationalityName, IsActive',
    from: 'FROM dbo.Nationality',
    where: `WHERE ${clauses.join(' AND ')}`,
    order: 'ORDER BY NationalityName',
    params,
    page,
    size,
    offset,
  });
}

export async function findNationalityById(id) {
  const r = await query(`SELECT * FROM dbo.Nationality WHERE NationalityId = @id`, { id: P.int(id) });
  return r.recordset[0] ?? null;
}

export async function findNationalityByCode(code) {
  const r = await query(`SELECT NationalityId FROM dbo.Nationality WHERE NationalityCode = @code`, { code: P.str(3)(code) });
  return r.recordset[0] ?? null;
}

export async function createNationality(d, actor) {
  const r = await query(
    `INSERT INTO dbo.Nationality (NationalityCode, NationalityName, CreatedBy)
     OUTPUT INSERTED.NationalityId
     VALUES (@code, @name, @actor)`,
    { code: P.str(3)(d.nationalityCode), name: nv200(d.nationalityName), actor: nv200(actor) }
  );
  return findNationalityById(r.recordset[0].NationalityId);
}

export async function updateNationality(id, d, actor) {
  await query(
    `UPDATE dbo.Nationality SET NationalityName = @name, ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
     WHERE NationalityId = @id`,
    { id: P.int(id), name: nv200(d.nationalityName), actor: nv200(actor) }
  );
  return findNationalityById(id);
}

export async function softDeleteNationality(id, actor) {
  await query(
    `UPDATE dbo.Nationality SET IsActive = 0, ModifiedBy = @actor, ModifiedDate = GETUTCDATE() WHERE NationalityId = @id`,
    { id: P.int(id), actor: nv200(actor) }
  );
}

/** Active dependents that block nationality deactivation. */
export async function nationalityHasDependents(id) {
  const r = await query(
    `SELECT (SELECT COUNT(*) FROM dbo.Student WHERE NationalityId = @id AND IsActive = 1)
          + (SELECT COUNT(*) FROM dbo.Applicant WHERE NationalityId = @id AND IsActive = 1) AS Total`,
    { id: P.int(id) }
  );
  return (r.recordset[0]?.Total ?? 0) > 0;
}

export async function listLookupCategories() {
  const r = await query(
    `SELECT CategoryId, CategoryCode, CategoryName, IsSystem FROM dbo.LookupCategory WHERE IsActive = 1 ORDER BY CategoryName`
  );
  return r.recordset;
}

export async function findLookupCategoryByCode(code) {
  const r = await query(
    `SELECT CategoryId, CategoryCode, IsSystem FROM dbo.LookupCategory WHERE CategoryCode = @code AND IsActive = 1`,
    { code: nv50(code) }
  );
  return r.recordset[0] ?? null;
}

export async function listLookupValues(categoryCode) {
  const r = await query(
    `SELECT lv.LookupId, lv.CategoryId, lc.CategoryCode, lv.LookupCode, lv.LookupValue,
            lv.DisplayOrder, lv.ParentLookupId, lv.IsActive
       FROM dbo.LookupValue lv
       JOIN dbo.LookupCategory lc ON lc.CategoryId = lv.CategoryId
      WHERE lc.CategoryCode = @code AND lv.IsActive = 1
      ORDER BY lv.DisplayOrder, lv.LookupValue`,
    { code: nv50(categoryCode) }
  );
  return r.recordset;
}

export async function findLookupValue(categoryId, lookupCode) {
  const r = await query(
    `SELECT LookupId FROM dbo.LookupValue WHERE CategoryId = @categoryId AND LookupCode = @code`,
    { categoryId: P.int(categoryId), code: nv50(lookupCode) }
  );
  return r.recordset[0] ?? null;
}

export async function createLookupValue(categoryId, d, actor) {
  const r = await query(
    `INSERT INTO dbo.LookupValue (CategoryId, LookupCode, LookupValue, DisplayOrder, ParentLookupId, CreatedBy)
     OUTPUT INSERTED.LookupId
     VALUES (@categoryId, @code, @value, @order, @parentId, @actor)`,
    {
      categoryId: P.int(categoryId),
      code: nv50(d.lookupCode),
      value: nv200(d.lookupValue),
      order: P.int(d.displayOrder ?? 0),
      parentId: P.int(d.parentLookupId),
      actor: nv200(actor),
    }
  );
  return r.recordset[0].LookupId;
}

export async function updateLookupValue(lookupId, d, actor) {
  await query(
    `UPDATE dbo.LookupValue SET
       LookupValue = @value, DisplayOrder = @order, ParentLookupId = @parentId,
       ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
     WHERE LookupId = @id`,
    {
      id: P.int(lookupId),
      value: nv200(d.lookupValue),
      order: P.int(d.displayOrder),
      parentId: P.int(d.parentLookupId),
      actor: nv200(actor),
    }
  );
}

export async function softDeleteLookupValue(lookupId, actor) {
  await query(
    `UPDATE dbo.LookupValue SET IsActive = 0, ModifiedBy = @actor, ModifiedDate = GETUTCDATE() WHERE LookupId = @id`,
    { id: P.int(lookupId), actor: nv200(actor) }
  );
}

export default {
  listCampuses, findCampusById, findCampusByCode, createCampus, updateCampus, softDeleteCampus, campusHasDependents,
  listFaculties, findFacultyById, findFacultyByCode, createFaculty, updateFaculty, softDeleteFaculty, facultyHasDependents,
  listDepartments, findDepartmentById, findDepartmentByCode, createDepartment, updateDepartment, softDeleteDepartment, departmentHasDependents,
  listStaff, findStaffById, createStaff, updateStaff, softDeleteStaff, staffHasDependents, setStaffHrSystemId,
  listCountries, findCountryById, findCountryByCode, createCountry, updateCountry, softDeleteCountry, countryHasDependents,
  listCities, createCity,
  listNationalities, findNationalityById, findNationalityByCode, createNationality, updateNationality, softDeleteNationality, nationalityHasDependents,
  listLookupCategories, findLookupCategoryByCode, listLookupValues, findLookupValue,
  createLookupValue, updateLookupValue, softDeleteLookupValue,
};

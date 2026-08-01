/**
 * @file api/masters/masters.org.controller.js
 * @description Controllers for organizational masters (Campus / Faculty /
 * Department / Staff reads) and shared lookups. Thin: parse → service → envelope.
 */

import { asyncHandler } from '../../shared/errors.js';
import { parsePagination } from '../../shared/pagination.js';
import { actorContext, ok, toInt, toBool } from '../_helpers.js';
import {
  campusService,
  facultyService,
  departmentService,
  staffService,
  nationalityService,
  countryService,
  lookupService,
} from '../../services/masters.service.js';

/** Build the common list-filter object from a validated query. */
function listArgs(req, extra = {}) {
  const pg = parsePagination(req.query, {});
  return {
    page: pg.page,
    size: pg.size,
    offset: pg.offset,
    search: req.query.search,
    isActive: req.query.isActive,
    ...extra,
  };
}

/** Generic CRUD controller factory over a masterCrud service. */
function crudHandlers(service, extraListArgs = () => ({})) {
  return {
    list: asyncHandler(async (req, res) => {
      const { rows, meta } = await service.list(listArgs(req, extraListArgs(req)));
      ok(res, rows, meta);
    }),
    get: asyncHandler(async (req, res) => ok(res, await service.get(req.params.id))),
    create: asyncHandler(async (req, res) =>
      ok(res, await service.create(req.body, actorContext(req)), null, 201)
    ),
    update: asyncHandler(async (req, res) =>
      ok(res, await service.update(req.params.id, req.body, actorContext(req)))
    ),
    deactivate: asyncHandler(async (req, res) => {
      await service.deactivate(req.params.id, actorContext(req));
      ok(res, { deactivated: true });
    }),
  };
}

export const campuses = crudHandlers(campusService);
export const faculties = crudHandlers(facultyService);
export const departments = crudHandlers(departmentService, (req) => ({
  facultyId: toInt(req.query.facultyId),
}));

/** Staff directory (lecturer/advisor pickers) + full CRUD for onboarding new staff. */
export const staff = crudHandlers(staffService, (req) => ({
  departmentId: toInt(req.query.departmentId),
  isLecturer: toBool(req.query.isLecturer),
}));

/* ------------------------------ Lookups --------------------------------- */

export const countries = crudHandlers(countryService);
export const cities = asyncHandler(async (req, res) => ok(res, await lookupService.listCities(toInt(req.query.countryId))));
export const createCity = asyncHandler(async (req, res) =>
  ok(res, await lookupService.createCity(req.body, actorContext(req)), null, 201)
);
export const nationalities = crudHandlers(nationalityService);
export const lookupCategories = asyncHandler(async (_req, res) => ok(res, await lookupService.listCategories()));
export const lookupValues = asyncHandler(async (req, res) =>
  ok(res, await lookupService.listValues(req.params.categoryCode))
);
export const createLookupValue = asyncHandler(async (req, res) =>
  ok(res, await lookupService.createValue(req.params.categoryCode, req.body, actorContext(req)), null, 201)
);
export const updateLookupValue = asyncHandler(async (req, res) => {
  await lookupService.updateValue(req.params.id, req.body, actorContext(req));
  ok(res, { updated: true });
});
export const deactivateLookupValue = asyncHandler(async (req, res) => {
  await lookupService.deactivateValue(req.params.id, req.params.categoryCode, actorContext(req));
  ok(res, { deactivated: true });
});

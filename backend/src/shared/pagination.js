/**
 * @file shared/pagination.js
 * @description Query parsing for list endpoints and the response `meta` builder.
 *
 * Query conventions (per API standards):
 *   ?page=1&size=20&sort=field:asc,other:desc&filter[status]=ACTIVE&filter[campusId]=3
 *
 * parsePagination guarantees safe, clamped values and a whitelist-checked sort so callers
 * can compose SQL `ORDER BY` / `OFFSET … FETCH` without exposure to injection. Sort fields
 * are validated against an allow-list supplied by the caller.
 */

const DEFAULT_PAGE = 1;
const DEFAULT_SIZE = 20;
const MAX_SIZE = 200;

/**
 * @typedef {object} Pagination
 * @property {number} page
 * @property {number} size
 * @property {number} offset
 * @property {Array<{ field: string, dir: 'ASC'|'DESC' }>} sort
 * @property {Record<string, string>} filters
 */

/**
 * Parse and sanitise pagination/sort/filter query parameters.
 * @param {Record<string, any>} query - Express `req.query`
 * @param {object} [opts]
 * @param {string[]} [opts.allowedSort] - whitelist of sortable field names
 * @param {string[]} [opts.allowedFilters] - whitelist of filterable field names
 * @param {{ field: string, dir: 'ASC'|'DESC' }[]} [opts.defaultSort]
 * @returns {Pagination}
 */
export function parsePagination(query = {}, opts = {}) {
  const { allowedSort = [], allowedFilters = [], defaultSort = [] } = opts;

  let page = Number.parseInt(query.page, 10);
  if (!Number.isInteger(page) || page < 1) page = DEFAULT_PAGE;

  let size = Number.parseInt(query.size, 10);
  if (!Number.isInteger(size) || size < 1) size = DEFAULT_SIZE;
  if (size > MAX_SIZE) size = MAX_SIZE;

  const offset = (page - 1) * size;

  // ---- sort ----
  const sort = [];
  if (typeof query.sort === 'string' && query.sort.trim()) {
    for (const clause of query.sort.split(',')) {
      const [field, dirRaw] = clause.split(':').map((s) => s.trim());
      if (!field || !allowedSort.includes(field)) continue;
      const dir = dirRaw && dirRaw.toLowerCase() === 'desc' ? 'DESC' : 'ASC';
      sort.push({ field, dir });
    }
  }
  if (sort.length === 0 && defaultSort.length) sort.push(...defaultSort);

  // ---- filters ----
  const filters = {};
  const rawFilters = query.filter && typeof query.filter === 'object' ? query.filter : {};
  for (const [key, value] of Object.entries(rawFilters)) {
    if (allowedFilters.length === 0 || allowedFilters.includes(key)) {
      if (value !== undefined && value !== '') filters[key] = String(value);
    }
  }

  return { page, size, offset, sort, filters };
}

/**
 * Build a validated `ORDER BY` clause from parsed sort against an allow-list.
 * Returns an empty string when there is nothing safe to sort by.
 * @param {Array<{ field: string, dir: 'ASC'|'DESC' }>} sort
 * @param {string[]} allowedSort
 * @returns {string}
 */
export function buildOrderBy(sort, allowedSort) {
  const parts = sort
    .filter((s) => allowedSort.includes(s.field))
    .map((s) => `${s.field} ${s.dir === 'DESC' ? 'DESC' : 'ASC'}`);
  return parts.length ? `ORDER BY ${parts.join(', ')}` : '';
}

/**
 * Build the standard `meta` object for a paginated response.
 * @param {number} total - total matching rows (before pagination)
 * @param {number} page
 * @param {number} size
 * @returns {{ page: number, size: number, total: number, totalPages: number }}
 */
export function buildMetaResponse(total, page, size) {
  const safeSize = size > 0 ? size : DEFAULT_SIZE;
  return {
    page,
    size: safeSize,
    total,
    totalPages: Math.max(1, Math.ceil(total / safeSize)),
  };
}

export const PAGINATION_LIMITS = Object.freeze({ DEFAULT_PAGE, DEFAULT_SIZE, MAX_SIZE });

export default { parsePagination, buildOrderBy, buildMetaResponse, PAGINATION_LIMITS };

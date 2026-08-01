# SIS — Interface Contracts (v1)

**Owner:** Orchestrator (System Architecture) · **Audience:** all module agents
**Status:** authoritative for the current build. Every module MUST follow these conventions so the
layers compose without integration friction. If you need to deviate, raise it with the Orchestrator first.

Layering: `React → API Controller → Service → Repository → SQL Server`, with cross-cutting
auth (JWT), RBAC, audit, validation (Zod), and error handling.

---

## 1. Database access — `infra/db.js`

Import the pool helpers; never create your own `mssql` connection.

```js
import { query, execute, transaction, sql } from '../infra/db.js';

// Parameterized read — pass params as an object; NEVER concatenate SQL.
const res = await query(
  'SELECT * FROM Student WHERE StudentId = @id AND IsActive = 1',
  { id: studentId }
);
const rows = res.recordset;

// Explicit typing when needed:
await query('INSERT INTO Student (Code) VALUES (@code)', {
  code: { type: sql.NVarChar(20), value: 'STU-2026-000001' },
});

// Stored procedure with output params (hot-path writes):
const result = await execute('usp_Registration_EnrollStudent',
  { StudentId: sid, SectionId: sec },
  { OutSeatTaken: sql.Bit }
);

// Multi-statement atomic work:
await transaction(async (tx, makeRequest) => {
  const r = makeRequest();
  r.input('id', id);
  await r.query('UPDATE ...');
  // throw to roll back; return to commit
});
```

**Rules**
- Hot-path writes (enrollment, payment, GPA batch, workflow advance) go through stored procedures
  (`usp_<Module>_<Action>`). Reads use parameterized queries/views (`vw_*`).
- No `SELECT *` in list endpoints — select explicit columns and page server-side.
- No dynamic SQL. If unavoidable, `sp_executesql` with parameters only.

---

## 2. Error handling — `shared/errors.js`

Throw `AppError`; the global handler serialises it. Never `res.status(...).json(...)` an error yourself.

```js
import { AppError, ErrorCodes } from '../shared/errors.js';

throw new AppError(404, ErrorCodes.NOT_FOUND, `Student '${id}' was not found`);
throw AppError.conflict('Course section is full');           // factory helpers exist
throw AppError.badRequest('Invalid term', [{ field: 'term', message: 'required' }]);
```

- Module-specific codes are allowed as the `code` argument, catalogued per module as
  `ADM-E-001`, `FIN-E-014`, etc. Use `ErrorCodes.*` for cross-cutting cases.
- Wrap async controllers/middleware with `asyncHandler(fn)` so rejections reach the handler.
- Errors ≥ 500 are logged with the correlation id and hidden from clients in production.

Response shape (problem+json + standard envelope):
```json
{ "type": "about:blank#NOT_FOUND", "title": "NOT_FOUND", "status": 404,
  "detail": "Student '5' was not found", "instance": "/api/v1/students/5",
  "data": null, "error": { "code": "NOT_FOUND", "message": "...", "details": [], "correlationId": "..." }, "meta": null }
```

---

## 3. Repository pattern — `repositories/<module>.repository.js`

Data access only. No business rules, no HTTP concepts. One class per aggregate.

```js
export class StudentRepository {
  async findById(id) { /* → row | null */ }
  async findAll({ offset, size, sort, filters }) { /* → { rows, total } */ }
  async create(data) { /* → created row (or id) */ }
  async update(id, data) { /* → updated row */ }
  async softDelete(id, actorId) { /* set IsActive = 0, stamp ModifiedBy/Date */ }
}
```

- Soft delete only (`IsActive = 0`) — never physical `DELETE`.
- Always set audit columns on writes: `CreatedBy/CreatedDate` on insert,
  `ModifiedBy/ModifiedDate` on update.
- `findAll` returns `{ rows, total }` so the service can build pagination meta.

---

## 4. Service pattern — `services/<module>.service.js`

Business rules, orchestration, transactions, cross-module calls, audit emission.

```js
export class StudentService {
  constructor(repo = new StudentRepository()) { this.repo = repo; }

  async getById(id) {
    const row = await this.repo.findById(id);
    if (!row) throw AppError.notFound('Student', id);
    return row;
  }

  async create(dto, ctx) {                 // ctx = req.audit
    const created = await this.repo.create(dto);
    await auditEmit(ctx, { action: 'CREATE', entityType: 'Student', entityId: created.StudentId, after: created });
    return created;
  }
}
```

- Services throw `AppError`; they do not touch `req`/`res`.
- Numbering (StudentNumber, InvoiceNumber, …) comes from `usp_Numbering_GetNext` — never
  hand-roll sequence logic.
- Workflow-governed processes call the workflow engine; do not hardcode approval steps.

---

## 5. Controller pattern — `api/<module>/<module>.controller.js`

Thin: read validated input → call service → return the envelope. No SQL, no business logic.

```js
import { asyncHandler } from '../../shared/errors.js';
import { parsePagination, buildMetaResponse } from '../../shared/pagination.js';

export const list = asyncHandler(async (req, res) => {
  const pg = parsePagination(req.query, { allowedSort: ['LastName', 'CreatedDate'], allowedFilters: ['status', 'campusId'] });
  const { rows, total } = await service.list(pg);
  res.json({ data: rows, error: null, meta: buildMetaResponse(total, pg.page, pg.size) });
});

export const getById = asyncHandler(async (req, res) => {
  res.json({ data: await service.getById(req.params.id), error: null, meta: null });
});

export const create = asyncHandler(async (req, res) => {
  res.status(201).json({ data: await service.create(req.body, req.audit), error: null, meta: null });
});
```

**Success envelope:** `{ data, error: null, meta }` — `meta` is `null` for single items,
`{ page, size, total, totalPages }` for lists.

---

## 6. Routes & validation — `api/<module>/<module>.routes.js`

Default-export an Express router named `<module>.routes.js` and it auto-mounts (see §8).
Apply `authenticate`, then `requirePermission`, then `validate`, then the controller.

```js
import { Router } from 'express';
import { authenticate, requirePermission } from '../../shared/auth/middleware.js';
import { validate } from '../../shared/validation.js';
import { createStudentSchema, listQuerySchema } from './students.schemas.js';
import * as ctrl from './students.controller.js';

const router = Router();
router.use(authenticate);                                     // whole module requires auth
router.get('/',    requirePermission('STUDENTS', 'READ'),   validate(listQuerySchema, 'query'), ctrl.list);
router.get('/:id', requirePermission('STUDENTS', 'READ'),   ctrl.getById);
router.post('/',   requirePermission('STUDENTS', 'CREATE'), validate(createStudentSchema), ctrl.create);
router.put('/:id', requirePermission('STUDENTS', 'UPDATE'), validate(updateStudentSchema), ctrl.update);
router.delete('/:id', requirePermission('STUDENTS', 'DELETE'), ctrl.remove);
export default router;
```

- Schemas live in `<module>.schemas.js` (Zod). `validate(schema, target)` replaces
  `req.body|query|params` with the parsed value.
- Public routes (login, application-status lookup) simply omit `authenticate`.

---

## 7. RBAC — `shared/rbac/permissions.js` + `shared/auth/middleware.js`

Permissions are `RESOURCE:ACTION` strings. Guard every route with
`requirePermission(resource, action)`. Actions: `CREATE, READ, UPDATE, DELETE, APPROVE, EXPORT`.

- The full resource catalogue for all 22 modules is in `shared/rbac/permissions.js` — use those
  resource names exactly. If your module needs a new resource, add it there (single source of truth;
  it also seeds the `Permission` table and the admin permission matrix).
- Wildcards: `RESOURCE:*` (all actions on a resource), `*:*` (super admin).
- Effective permissions are Redis-cached (`perm:user:<id>`, 300s). After any role/permission change,
  call `invalidatePermissions(userId)`.
- Permission table columns used by the guard query: `Permission(Resource, Action)`
  (computed `PermissionCode = Resource + '.' + Action`), joined via `RolePermission → UserRole`.
  These are the deployed 01_Security.sql names — do not use ResourceCode/ActionCode.

---

## 8. API surface & module mounting — `api/index.js`

- Base path: `/api/v1`. Each module owns `src/api/<module>/<module>.routes.js` with a
  **default-exported router**. The aggregator imports them tolerantly and mounts automatically —
  no edits to `app.js` needed. Missing modules are skipped with a warning, so agents land
  independently.
- Mount paths (declared in `api/index.js`):
  `/auth, /admin/users, /admin/roles, /admin/workflows, /admin/numbering, /masters, /admissions,
   /students, /registration, /timetable, /attendance, /assessments, /grades, /finance,
   /sponsorship, /scholarship, /advisory, /appointments, /notifications, /reports, /audit, /credit-transfer`.

**Endpoint naming (REST):**
| Verb | Path | Purpose |
|------|------|---------|
| GET | `/api/v1/{module}` | list (paged) |
| POST | `/api/v1/{module}` | create → 201 |
| GET | `/api/v1/{module}/:id` | fetch one |
| PUT | `/api/v1/{module}/:id` | full update |
| PATCH | `/api/v1/{module}/:id` | partial update (optional) |
| DELETE | `/api/v1/{module}/:id` | soft delete → 204/200 |
| POST | `/api/v1/{module}/:id/{action}` | domain actions (e.g. `/approve`, `/submit`) |

**Pagination/sort/filter:** `?page=1&size=20&sort=field:asc,other:desc&filter[field]=value`
(max size 200). Parse with `parsePagination`; build `meta` with `buildMetaResponse`.

**Idempotency:** all financial and enrollment `POST`/`PUT` MUST honor the `Idempotency-Key` header.
Store the key + response; replay returns the original result.

---

## 9. Audit — `shared/audit/middleware.js`

`auditContext` runs globally and stamps `req.correlationId` and `req.audit`
(`{ correlationId, actorId, actorType, clientIp, userAgent }`). Emit business audit events from
services:

```js
import { auditEmit } from '../shared/audit/middleware.js';
await auditEmit(req.audit, {
  action: 'APPROVE', entityType: 'Invoice', entityId: invoiceId, before, after, metadata: { reason }
});
```

- Always audit: login/logout, create/update/delete, approve/reject, financial transactions, exports.
- `auditEmit` never throws into the request path (a logging outage cannot block a transaction).
- Backed by `usp_Audit_Write` (append-only). DB Designer owns that proc + `AuditLog` table.

---

## 10. Response envelope (canonical)

```json
{ "data": {}, "error": { "code": "", "message": "", "details": [] }, "meta": { "page": 1, "size": 20, "total": 0, "totalPages": 1 } }
```
- Success: `error: null`. Failure: `data: null` + populated `error` (see §2).
- Frontend `src/api/client.js` unwraps `data` (via `request`) or returns `{ data, meta }`
  (via `requestWithMeta`) and normalises errors to `{ code, message, details, status }`.

---

## 11. Security baseline (technical)

Argon2id password hashing; JWT access 15m + rotating refresh 7d (refresh delivered as the
`sis_refresh` HttpOnly/Secure/SameSite=Strict cookie scoped to `/api/v1/auth`; only its SHA-256
hash is persisted — see `jwt.hashToken`; reuse of a rotated token revokes the whole session family);
CSRF double-submit (`XSRF-TOKEN` cookie ↔ `X-XSRF-TOKEN` header) on state-changing requests;
Zod validation at the boundary + service re-validation; parameterized SQL only; secrets via
`process.env` only; step-up re-auth for permission grants, workflow overrides, period close, and
impersonation.

---

## 12. Conventions checklist (per module PR)

- [ ] `repositories/<m>.repository.js` — CRUD + `findAll → {rows,total}`, soft delete, audit columns
- [ ] `services/<m>.service.js` — business rules, throws `AppError`, emits audit, uses numbering/workflow engines
- [ ] `api/<m>/<m>.routes.js` (default export) + `.controller.js` (thin) + `.schemas.js` (Zod)
- [ ] Every route guarded by `authenticate` + `requirePermission`
- [ ] Lists paginated server-side; no `SELECT *`
- [ ] Idempotency-Key honored on financial/enrollment writes
- [ ] Resource added to `shared/rbac/permissions.js` if new
- [ ] Frontend API calls go through `src/api/client.js`

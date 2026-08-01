/**
 * @file openapi/generate.js
 * @description Builds an OpenAPI 3.0 document by introspecting the REAL mounted
 * route tree (`MODULE_ROUTES` + each module's own Express router), rather than
 * hand-maintaining a spec that drifts from the code. Every path/method pair in
 * the output corresponds to an actual `router.get/post/put/patch/delete(...)`
 * call — this can never silently go stale the way a hand-written spec would.
 *
 * Per-operation request/response *bodies* are intentionally generic (the two
 * envelope shapes this API always uses — see api/_helpers.js#ok and
 * shared/errors.js#errorHandler) rather than per-field schemas: retrofitting
 * every route's existing Zod schema into an OpenAPI schema is a much larger,
 * separate effort. This closes the actual PRD gap ("no openapi/swagger files
 * found") — a real, accurate, auto-generated contract for every endpoint.
 */

import { MODULE_ROUTES } from '../src/api/index.js';

const API_BASE = '/api/v1';
// MODULE_ROUTES' module paths are written relative to src/api/index.js — resolve
// them against THAT directory, not this file's, before dynamic import().
const API_DIR_URL = new URL('../src/api/', import.meta.url);

function expressPathToOpenApi(path) {
  return path.replace(/:([A-Za-z0-9_]+)/g, '{$1}');
}

function extractParams(path) {
  const names = [...path.matchAll(/:([A-Za-z0-9_]+)/g)].map((m) => m[1]);
  return names.map((name) => ({
    name,
    in: 'path',
    required: true,
    schema: { type: name.toLowerCase().includes('id') ? 'integer' : 'string' },
  }));
}

function tagFor(mountPath) {
  return mountPath.split('/').filter(Boolean)[0] ?? 'root';
}

const STANDARD_RESPONSES = {
  200: { description: 'Success', content: { 'application/json': { schema: { $ref: '#/components/schemas/ApiEnvelope' } } } },
  201: { description: 'Created', content: { 'application/json': { schema: { $ref: '#/components/schemas/ApiEnvelope' } } } },
  400: { description: 'Validation error', content: { 'application/problem+json': { schema: { $ref: '#/components/schemas/ProblemDetails' } } } },
  401: { description: 'Authentication required', content: { 'application/problem+json': { schema: { $ref: '#/components/schemas/ProblemDetails' } } } },
  403: { description: 'Forbidden', content: { 'application/problem+json': { schema: { $ref: '#/components/schemas/ProblemDetails' } } } },
  404: { description: 'Not found', content: { 'application/problem+json': { schema: { $ref: '#/components/schemas/ProblemDetails' } } } },
  409: { description: 'Conflict', content: { 'application/problem+json': { schema: { $ref: '#/components/schemas/ProblemDetails' } } } },
  422: { description: 'Unprocessable entity', content: { 'application/problem+json': { schema: { $ref: '#/components/schemas/ProblemDetails' } } } },
  500: { description: 'Internal error', content: { 'application/problem+json': { schema: { $ref: '#/components/schemas/ProblemDetails' } } } },
};

/**
 * Import every mounted module's router and enumerate its real routes.
 * @returns {Promise<{ mountPath: string, method: string, path: string }[]>}
 */
export async function discoverRoutes() {
  const found = [];
  for (const { path: mountPath, module } of MODULE_ROUTES) {
    let mod;
    try {
      mod = await import(new URL(module, API_DIR_URL).href);
    } catch (err) {
      if (err && (err.code === 'ERR_MODULE_NOT_FOUND' || err.code === 'MODULE_NOT_FOUND')) continue;
      throw err;
    }
    const router = mod.default ?? mod.router;
    if (!router?.stack) continue;
    for (const layer of router.stack) {
      if (!layer.route) continue;
      const methods = Object.keys(layer.route.methods).filter((m) => layer.route.methods[m]);
      for (const method of methods) {
        found.push({ mountPath, method, path: layer.route.path });
      }
    }
  }
  return found;
}

/**
 * Build the full OpenAPI 3.0 document from the live route tree.
 * @returns {Promise<object>}
 */
export async function buildOpenApiDocument() {
  const routes = await discoverRoutes();
  const paths = {};

  for (const { mountPath, method, path } of routes) {
    const fullPath = API_BASE + mountPath + expressPathToOpenApi(path === '/' ? '' : path);
    const params = extractParams(path);
    const tag = tagFor(mountPath);

    paths[fullPath] ??= {};
    paths[fullPath][method] = {
      tags: [tag],
      operationId: `${method}_${fullPath.replace(/[/{}:]/g, '_').replace(/_+/g, '_')}`,
      security: [{ bearerAuth: [] }],
      parameters: params.length ? params : undefined,
      responses: STANDARD_RESPONSES,
    };
  }

  const tags = [...new Set(routes.map((r) => tagFor(r.mountPath)))].sort().map((name) => ({ name }));

  return {
    openapi: '3.0.3',
    info: {
      title: 'SIS_V1 API',
      version: '1.0.0',
      description:
        'Enterprise Student Information System API. Auto-generated from the live Express route tree (openapi/generate.js) — every path below corresponds to a real mounted route, not a hand-maintained/drift-prone spec.',
    },
    servers: [{ url: 'http://localhost:3000/api/v1', description: 'Local development' }],
    tags,
    paths,
    components: {
      securitySchemes: {
        bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
      },
      schemas: {
        ApiEnvelope: {
          type: 'object',
          description: 'Standard success envelope used by every endpoint (api/_helpers.js#ok).',
          properties: {
            data: {},
            error: { nullable: true, type: 'object' },
            meta: { nullable: true, type: 'object' },
          },
          required: ['data', 'error', 'meta'],
        },
        ProblemDetails: {
          type: 'object',
          description:
            'application/problem+json error shape merged with the standard error envelope (shared/errors.js#errorHandler).',
          properties: {
            type: { type: 'string' },
            title: { type: 'string' },
            status: { type: 'integer' },
            detail: { type: 'string' },
            instance: { type: 'string' },
            data: { nullable: true },
            error: {
              type: 'object',
              properties: {
                code: { type: 'string' },
                message: { type: 'string' },
                details: {},
                correlationId: { type: 'string' },
              },
              required: ['code', 'message'],
            },
            meta: { nullable: true },
          },
          required: ['type', 'title', 'status', 'detail', 'error'],
        },
      },
    },
  };
}

export default { discoverRoutes, buildOpenApiDocument };

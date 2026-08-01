/**
 * @file scripts/generate-openapi.js
 * @description CLI: regenerate openapi/sis-api.openapi.json from the live route
 * tree. Run after adding/removing any route so the committed spec never drifts.
 *   npm run openapi:generate
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { buildOpenApiDocument } from '../openapi/generate.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outFile = path.join(__dirname, '..', 'openapi', 'sis-api.openapi.json');

const doc = await buildOpenApiDocument();
writeFileSync(outFile, JSON.stringify(doc, null, 2) + '\n', 'utf8');

const pathCount = Object.keys(doc.paths).length;
const opCount = Object.values(doc.paths).reduce((n, ops) => n + Object.keys(ops).length, 0);
// eslint-disable-next-line no-console
console.log(`[openapi] wrote ${outFile}`);
// eslint-disable-next-line no-console
console.log(`[openapi] ${pathCount} paths, ${opCount} operations, ${doc.tags.length} tags`);

// Importing every route module for introspection transitively pulls in modules
// that open background handles at import time (e.g. BullMQ queue clients that
// keep retrying Redis) — none of which this script needs once the doc is
// written. Exit explicitly rather than waiting for an event loop that will
// otherwise never naturally empty.
process.exit(0);

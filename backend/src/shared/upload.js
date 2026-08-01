/**
 * @file shared/upload.js
 * @description Disk-storage multer configuration for admin-uploaded image
 * assets (institution logo, login background). Files land in
 * `backend/uploads/<subdir>/`, served statically by app.js at `/uploads/*`.
 * Image-only, 5MB cap — this app has no cloud object storage configured, so
 * local disk is the pragmatic dev/single-instance choice; swap the storage
 * engine here if a multi-instance deployment ever needs shared storage.
 */

import multer from 'multer';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { AppError } from './errors.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const UPLOADS_ROOT = path.join(__dirname, '../../uploads');

const ALLOWED_MIME = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml', 'image/gif']);
const EXT_BY_MIME = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/svg+xml': '.svg', 'image/gif': '.gif' };

/**
 * Build a multer instance that stores into `uploads/<subdir>/` with a
 * collision-proof filename. `fieldPrefix` names the file (e.g. "logo-<ts>.png").
 */
export function imageUpload(subdir, fieldPrefix) {
  const dest = path.join(UPLOADS_ROOT, subdir);
  fs.mkdirSync(dest, { recursive: true });

  return multer({
    storage: multer.diskStorage({
      destination: dest,
      filename: (_req, file, cb) => {
        const ext = EXT_BY_MIME[file.mimetype] ?? path.extname(file.originalname) ?? '';
        cb(null, `${fieldPrefix}-${Date.now()}${ext}`);
      },
    }),
    limits: { fileSize: 5 * 1024 * 1024 },
    fileFilter: (_req, file, cb) => {
      if (!ALLOWED_MIME.has(file.mimetype)) {
        cb(AppError.badRequest(`Unsupported image type: ${file.mimetype}`));
        return;
      }
      cb(null, true);
    },
  });
}

const DOC_ALLOWED_MIME = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/webp']);
const DOC_EXT_BY_MIME = { 'application/pdf': '.pdf', 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp' };

/**
 * Build a multer instance for supporting-document uploads (admission
 * transcripts, ID copies, certificates — PDF or a photo of the document),
 * same disk-storage/collision-proof-filename shape as `imageUpload`, just a
 * wider (still explicit) allowlist and a slightly larger cap for scanned PDFs.
 */
export function documentUpload(subdir, fieldPrefix) {
  const dest = path.join(UPLOADS_ROOT, subdir);
  fs.mkdirSync(dest, { recursive: true });

  return multer({
    storage: multer.diskStorage({
      destination: dest,
      filename: (_req, file, cb) => {
        const ext = DOC_EXT_BY_MIME[file.mimetype] ?? path.extname(file.originalname) ?? '';
        cb(null, `${fieldPrefix}-${Date.now()}${ext}`);
      },
    }),
    limits: { fileSize: 10 * 1024 * 1024 },
    fileFilter: (_req, file, cb) => {
      if (!DOC_ALLOWED_MIME.has(file.mimetype)) {
        cb(AppError.badRequest(`Unsupported document type: ${file.mimetype}`));
        return;
      }
      cb(null, true);
    },
  });
}

/** Remove a previously-uploaded file given its served /uploads/... URL path (no-ops for anything else, e.g. an external URL). */
export function removeUploadedFile(urlPath) {
  if (!urlPath || !urlPath.startsWith('/uploads/')) return;
  const abs = path.join(UPLOADS_ROOT, urlPath.replace(/^\/uploads\//, ''));
  fs.unlink(abs, () => {}); // best-effort; a missing file is not an error here
}

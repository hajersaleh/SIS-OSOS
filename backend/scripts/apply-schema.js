/**
 * @file scripts/apply-schema.js
 * @description Bootstraps a SQL Server database from scratch by applying
 * every script under Database/Schema, Database/Procedures, and
 * Database/Seeds (each glob sorted lexically, which matches the numeric
 * prefixes already used throughout this project) via `sqlcmd`.
 *
 * This is the prerequisite the CI workflow (.github/workflows/test.yml)
 * needs to stand up a database before `npm test` can run the regression
 * suite against it — no such bootstrap script previously existed; this
 * project's real dev DB was built incrementally, file by file, across many
 * sessions rather than from a single fresh pass. Every schema/seed script
 * is written idempotently (IF OBJECT_ID(...) IS NULL / MERGE), so re-running
 * this against an already-populated database is also safe.
 *
 * IMPORTANT: 105 of the 110 scripts hardcode `USE SIS_V1;` at the top (this
 * project's own long-standing convention, not something this script can work
 * around) — the target database MUST be literally named `SIS_V1`, or every
 * one of those scripts will silently apply to whatever database happens to
 * be named SIS_V1 on the target server instead of your intended target. This
 * is why there is no `--database` override: pass a fresh/dedicated SQL
 * Server INSTANCE (e.g. a throwaway Docker container in CI) rather than
 * trying to isolate by database name on a shared instance.
 *
 * Usage:
 *   node scripts/apply-schema.js --server localhost [--windows-auth | --user sa --password ...]
 *
 * Exits non-zero on the first script that fails, printing which file failed.
 */
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..'); // repo root

const DATABASE = 'SIS_V1'; // fixed — see the hardcoded `USE SIS_V1;` note above

function parseArgs(argv) {
  const args = { server: 'localhost', windowsAuth: true, user: null, password: null };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--server') args.server = argv[++i];
    else if (a === '--windows-auth') args.windowsAuth = true;
    else if (a === '--user') { args.user = argv[++i]; args.windowsAuth = false; }
    else if (a === '--password') args.password = argv[++i];
  }
  return args;
}

function listSqlFiles(dir) {
  try {
    return readdirSync(dir)
      .filter((f) => f.endsWith('.sql'))
      .sort() // numeric-prefixed filenames sort in the intended apply order
      .map((f) => path.join(dir, f));
  } catch {
    return [];
  }
}

function runSqlcmd(file, args) {
  const baseArgs = ['-S', args.server, '-C', '-b']; // -b: stop batch on error (non-zero exit)
  if (args.windowsAuth) baseArgs.push('-E');
  else baseArgs.push('-U', args.user, '-P', args.password);
  baseArgs.push('-i', file);
  execFileSync('sqlcmd', baseArgs, { stdio: 'inherit' });
}

function ensureDatabaseExists(args) {
  const createSql = `IF NOT EXISTS (SELECT 1 FROM sys.databases WHERE name = N'${DATABASE}') CREATE DATABASE [${DATABASE}];`;
  const baseArgs = ['-S', args.server, '-C'];
  if (args.windowsAuth) baseArgs.push('-E');
  else baseArgs.push('-U', args.user, '-P', args.password);
  baseArgs.push('-Q', createSql);
  execFileSync('sqlcmd', baseArgs, { stdio: 'inherit' });
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  console.log(`[apply-schema] target: ${args.server}/${DATABASE} (${args.windowsAuth ? 'Windows Auth' : 'SQL Auth'})`);

  ensureDatabaseExists(args);

  const groups = [
    ['Schema', listSqlFiles(path.join(ROOT, 'Database', 'Schema'))],
    ['Procedures', listSqlFiles(path.join(ROOT, 'Database', 'Procedures'))],
    ['Seeds', listSqlFiles(path.join(ROOT, 'Database', 'Seeds'))],
  ];

  for (const [label, files] of groups) {
    console.log(`[apply-schema] ${label}: ${files.length} script(s)`);
    for (const file of files) {
      process.stdout.write(`  ${path.basename(file)} ... `);
      try {
        runSqlcmd(file, args);
        console.log('ok');
      } catch (err) {
        console.log('FAILED');
        console.error(`[apply-schema] stopped at ${file}`);
        process.exit(1);
      }
    }
  }

  console.log('[apply-schema] done.');
}

main();

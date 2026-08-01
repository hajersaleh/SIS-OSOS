/**
 * @file infra/db.js
 * @description Microsoft SQL Server connection pool and data-access helpers.
 *
 * Two authentication modes, selected by DB_WINDOWS_AUTH:
 *   - Windows Auth (dev)  : true  → trusted connection via the `msnodesqlv8` driver.
 *                                    The driver is loaded through the `mssql/msnodesqlv8`
 *                                    entry point (dynamic import so prod boxes need not
 *                                    install the native driver).
 *   - SQL Auth   (prod)   : false → standard tedious driver with DB_USER / DB_PASSWORD.
 *
 * Public API:
 *   getPool()                          → Promise<ConnectionPool> (singleton)
 *   query(text, params)                → Promise<IResult>
 *   execute(procName, params, outputs) → Promise<IProcedureResult> (stored procedures)
 *   transaction(work, isolation?)      → Promise<T>  (work(tx, makeRequest) runs inside a TX)
 *   request()                          → Promise<Request> (ad-hoc)
 *   closePool()                        → Promise<void>
 *
 * All parameters MUST be passed via the params object (parameterized) — never
 * string-concatenate user input into SQL text.
 */

import sql from 'mssql';

/** @type {import('mssql').ConnectionPool | null} */
let pool = null;
/** @type {Promise<import('mssql').ConnectionPool> | null} */
let poolPromise = null;
/**
 * The driver module the pool was created from (tedious `mssql` or
 * `mssql/msnodesqlv8`). Transaction/Request instances MUST come from the same
 * module as the pool — mixing them throws `_acquiredConnection.on is not a function`.
 * @type {typeof sql}
 */
let activeDriver = sql;

const useWindowsAuth = String(process.env.DB_WINDOWS_AUTH).toLowerCase() === 'true';

/**
 * Shared options block applied to both driver configurations.
 * @returns {object}
 */
function commonOptions() {
  return {
    database: process.env.DB_NAME,
    pool: {
      max: Number(process.env.DB_POOL_MAX) || 20,
      min: Number(process.env.DB_POOL_MIN) || 2,
      idleTimeoutMillis: Number(process.env.DB_POOL_IDLE_TIMEOUT_MS) || 30000,
    },
    requestTimeout: Number(process.env.DB_REQUEST_TIMEOUT_MS) || 30000,
    options: {
      encrypt: String(process.env.DB_ENCRYPT).toLowerCase() === 'true',
      trustServerCertificate: String(process.env.DB_TRUST_SERVER_CERT).toLowerCase() === 'true',
      enableArithAbort: true,
      appName: 'SIS-API',
    },
  };
}

/**
 * Resolve the driver module (tedious vs. msnodesqlv8) and its config.
 * @returns {Promise<{ driver: typeof sql, config: import('mssql').config }>}
 */
async function resolveDriver() {
  if (useWindowsAuth) {
    // The msnodesqlv8 entry point exports an mssql-compatible surface bound to the
    // native ODBC driver. Trusted connection => no username/password.
    const { default: mssql } = await import('mssql/msnodesqlv8.js');
    const config = {
      ...commonOptions(),
      server: process.env.DB_SERVER,
      options: {
        ...commonOptions().options,
        trustedConnection: true,
      },
    };
    return { driver: mssql, config };
  }

  const config = {
    ...commonOptions(),
    server: process.env.DB_SERVER,
    port: Number(process.env.DB_PORT) || 1433,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
  };
  return { driver: sql, config };
}

/**
 * Lazily create (or return the existing) connection pool.
 * @returns {Promise<import('mssql').ConnectionPool>}
 */
export async function getPool() {
  if (pool && pool.connected) return pool;
  if (poolPromise) return poolPromise;

  poolPromise = (async () => {
    const { driver, config } = await resolveDriver();
    activeDriver = driver;
    const p = new driver.ConnectionPool(config);
    p.on('error', (err) => {
      // eslint-disable-next-line no-console
      console.error('[db] pool error:', err.message);
    });
    await p.connect();
    pool = p;
    poolPromise = null;
    return pool;
  })();

  return poolPromise;
}

/**
 * Bind a params object onto a request.
 * Accepts `{ name: value }` or `{ name: { type, value } }` for explicit typing.
 * @param {import('mssql').Request} req
 * @param {Record<string, any>} [params]
 */
function bindInputs(req, params = {}) {
  for (const [name, raw] of Object.entries(params)) {
    if (raw !== null && typeof raw === 'object' && 'type' in raw) {
      req.input(name, raw.type, raw.value);
    } else {
      req.input(name, raw);
    }
  }
}

/**
 * Run a parameterized SQL statement.
 * @param {string} text - SQL using @named parameters.
 * @param {Record<string, any>} [params]
 * @returns {Promise<import('mssql').IResult<any>>}
 */
export async function query(text, params = {}) {
  const p = await getPool();
  const req = p.request();
  bindInputs(req, params);
  return req.query(text);
}

/**
 * Execute a stored procedure with input and (optional) output parameters.
 * @param {string} procName
 * @param {Record<string, any>} [params]
 * @param {Record<string, any>} [outputs] - output name → mssql type
 * @returns {Promise<import('mssql').IProcedureResult<any>>}
 */
export async function execute(procName, params = {}, outputs = {}) {
  const p = await getPool();
  const req = p.request();
  bindInputs(req, params);
  for (const [name, type] of Object.entries(outputs)) {
    req.output(name, type);
  }
  return req.execute(procName);
}

/**
 * Get a raw request bound to the pool (streaming/advanced scenarios).
 * @returns {Promise<import('mssql').Request>}
 */
export async function request() {
  const p = await getPool();
  return p.request();
}

/**
 * Run `work` inside a database transaction. Commits on success, rolls back on throw.
 * The callback receives the active transaction and a factory for bound requests.
 *
 * @template T
 * @param {(tx: import('mssql').Transaction, makeRequest: () => import('mssql').Request) => Promise<T>} work
 * @param {any} [isolationLevel] - defaults to READ_COMMITTED
 * @returns {Promise<T>}
 */
export async function transaction(work, isolationLevel = undefined) {
  const p = await getPool();
  const tx = new activeDriver.Transaction(p);
  await tx.begin(isolationLevel ?? activeDriver.ISOLATION_LEVEL.READ_COMMITTED);
  try {
    const makeRequest = () => new activeDriver.Request(tx);
    const result = await work(tx, makeRequest);
    await tx.commit();
    return result;
  } catch (err) {
    try {
      await tx.rollback();
    } catch {
      // rollback failure is swallowed; the original error is the actionable one
    }
    throw err;
  }
}

/**
 * Close the pool (graceful shutdown).
 * @returns {Promise<void>}
 */
export async function closePool() {
  if (pool) {
    await pool.close();
    pool = null;
  }
}

export { sql };
export default { getPool, query, execute, request, transaction, closePool, sql };

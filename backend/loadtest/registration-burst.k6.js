/**
 * k6 load test — course registration burst (PRD: "high concurrent user
 * activity during registration periods").
 *
 * Exercises the two traffic shapes that dominate a real registration window:
 *   1. catalog_browse — students browsing open sections / checking their own
 *      schedule (read-heavy, the bulk of real traffic).
 *   2. enroll_burst    — many concurrent enroll/drop attempts racing for a
 *      small, fixed number of seats, verifying the seat-capacity guard
 *      (REG-E-010) and the duplicate-enrollment guard (REG-E-005) hold under
 *      contention and the section is never oversold.
 *
 * Run:
 *   k6 run -e BASE_URL=http://localhost:3000/api/v1 \
 *          -e ADMIN_TOKEN=<bearer token> \
 *          registration-burst.k6.js
 *
 * ADMIN_TOKEN must belong to a user holding OFFERINGS/SECTIONS:CREATE and
 * REGISTRATION:CREATE (e.g. an Administrator). setup() uses it once to create
 * a dedicated, disposable low-capacity section — the real per-request load
 * never touches the login endpoint (which is intentionally rate-limited to
 * 10 attempts / 15 min per IP, see auth.routes.js's loginLimiter, and would
 * skew results if hit on every iteration).
 *
 * Sandbox data-scale note: this dev database (as of this run) has only 4
 * Active students seeded, so STUDENT_IDS defaults to that pool. A real
 * 100,000-student deployment should override STUDENT_IDS with a much larger
 * comma-separated pool (or generate one via the Student export) — the seat
 * contention this script measures is driven by LOADTEST_CAPACITY relative to
 * the size of the student pool, not by an assumption of exactly 4 students.
 *
 * Each run creates one throwaway CourseSection (SectionCode LIKE
 * 'LOADTEST-%'); there is no API to hard-delete a section, so an operator
 * running this repeatedly should periodically soft-deactivate old rows:
 *   UPDATE CourseSection SET IsActive = 0 WHERE SectionCode LIKE 'LOADTEST-%'
 *
 * Global rate limiter interaction: app.js applies a 300 req/15min per-IP
 * limiter ahead of every route (see RATE_LIMIT_MAX in .env). A k6 run from a
 * single machine shares one source IP, so anything beyond ~25 total VUs
 * across both scenarios will start seeing 429s that reflect the limiter, not
 * the registration logic itself — that's a real, correct security control,
 * not a bug in this script, but it does mean the numbers from a single-IP
 * k6 run under-represent a real deployment where load is spread across many
 * distinct student IPs. Raise RATE_LIMIT_MAX for a same-IP diagnostic run
 * if you specifically want registration-logic latency in isolation.
 */
import http from 'k6/http';
import { check, sleep, fail } from 'k6';
import { Counter, Rate } from 'k6/metrics';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:3000/api/v1';
const ADMIN_TOKEN = __ENV.ADMIN_TOKEN || '';
const SEMESTER_ID = Number(__ENV.SEMESTER_ID || 1);
// CS201 (OfferingId 3) in the seeded dev DB — chosen as the default because
// none of the default STUDENT_IDS pool has any prior enrollment history in
// it, so REG-E-006 (duplicate course) and REG-E-008 (credit-load cap) don't
// mask the actual seat-capacity contention (REG-E-010/REG-E-005) this test
// exists to exercise. Override for a different dataset.
const OFFERING_ID = Number(__ENV.OFFERING_ID || 3);
const STUDENT_IDS = (__ENV.STUDENT_IDS || '2,6,7,8')
  .split(',')
  .map((s) => Number(s.trim()))
  .filter((n) => Number.isInteger(n) && n > 0);
const LOADTEST_CAPACITY = Number(__ENV.LOADTEST_CAPACITY || 2);

// REG-E-005 (duplicate) and REG-E-010 (section full) are correct outcomes
// under contention, not failures — only genuine 5xx/unexpected 4xx should
// count against http_req_failed, so classify the response ourselves instead
// of relying on k6's default "status >= 400 is a failure" behavior.
http.setResponseCallback(http.expectedStatuses(200, 201, 204, 409, 422));

const enrollSuccess = new Counter('enroll_success_total');
const enrollRejected = new Counter('enroll_rejected_total'); // full / duplicate — expected
const enrollUnexpected = new Rate('enroll_unexpected_error_rate');

export const options = {
  scenarios: {
    catalog_browse: {
      executor: 'ramping-vus',
      exec: 'browseCatalog',
      startVUs: 0,
      stages: [
        { duration: '20s', target: 25 },
        { duration: '40s', target: 25 },
        { duration: '10s', target: 0 },
      ],
      gracefulRampDown: '5s',
    },
    enroll_burst: {
      executor: 'constant-vus',
      exec: 'enrollDropCycle',
      vus: 8,
      duration: '45s',
      startTime: '15s', // overlap with the browse ramp — a real registration window mixes both
    },
  },
  thresholds: {
    http_req_duration: ['p(95)<800'],
    checks: ['rate>0.99'],
    enroll_unexpected_error_rate: ['rate<0.01'],
  },
};

function authHeaders() {
  return { headers: { Authorization: `Bearer ${ADMIN_TOKEN}`, 'Content-Type': 'application/json' } };
}

export function setup() {
  if (!ADMIN_TOKEN) fail('ADMIN_TOKEN env var is required (bearer token for a user with SECTIONS:CREATE + REGISTRATION:CREATE)');
  if (STUDENT_IDS.length < 2) fail('STUDENT_IDS must list at least 2 student IDs to generate real contention');

  const sectionCode = `LOADTEST-${Date.now().toString(36).toUpperCase()}`;
  const createRes = http.post(
    `${BASE_URL}/registration/offerings/${OFFERING_ID}/sections`,
    JSON.stringify({ sectionCode, maxCapacity: LOADTEST_CAPACITY, sectionType: 'Lecture' }),
    authHeaders()
  );
  if (createRes.status !== 201) {
    fail(`setup: failed to create load-test section (status ${createRes.status}): ${createRes.body}`);
  }
  const sectionId = createRes.json('data.SectionId') ?? createRes.json('data.sectionId');
  console.log(`[setup] created section ${sectionCode} (SectionId ${sectionId}, capacity ${LOADTEST_CAPACITY})`);
  return { sectionId, sectionCode };
}

export function browseCatalog() {
  const catalogRes = http.get(`${BASE_URL}/registration/catalog?semesterId=${SEMESTER_ID}&page=1&size=20`, authHeaders());
  check(catalogRes, { 'catalog: 200': (r) => r.status === 200 });

  const studentId = STUDENT_IDS[Math.floor(Math.random() * STUDENT_IDS.length)];
  const scheduleRes = http.get(
    `${BASE_URL}/registration/schedule?semesterId=${SEMESTER_ID}&studentId=${studentId}`,
    authHeaders()
  );
  check(scheduleRes, { 'schedule: 200': (r) => r.status === 200 });

  sleep(Math.random() * 1.5 + 0.5); // think-time — a real student pauses between page loads
}

export function enrollDropCycle(data) {
  const studentId = STUDENT_IDS[__VU % STUDENT_IDS.length];
  const idempotencyKey = `k6-${__VU}-${__ITER}-${Date.now()}`;

  const enrollRes = http.post(
    `${BASE_URL}/registration/enroll`,
    JSON.stringify({ studentId, sectionId: data.sectionId }),
    { headers: { ...authHeaders().headers, 'Idempotency-Key': idempotencyKey } }
  );

  const isSuccess = enrollRes.status === 201;
  // Any documented REG-E-xxx business rejection (full, duplicate-section,
  // duplicate-course, credit-load cap, etc. — see registration.service.js's
  // REG-E-xxx -> HTTP status map) is a correct outcome under concurrent load,
  // not a failure. Only an unstructured 5xx or an unmapped 4xx is a real bug.
  const isExpectedRejection =
    (enrollRes.status === 409 || enrollRes.status === 422 || enrollRes.status === 404) &&
    /REG-E-\d{3}/.test(enrollRes.body || '');

  check(enrollRes, {
    'enroll: 201 or expected REG-E-xxx business rejection': () => isSuccess || isExpectedRejection,
  });

  if (isSuccess) {
    enrollSuccess.add(1);
    enrollUnexpected.add(false);
    sleep(0.2);
    // Free the seat immediately so the tiny student pool keeps generating
    // fresh contention for the remaining VU-iterations instead of exhausting
    // itself after LOADTEST_CAPACITY successes.
    const dropRes = http.post(
      `${BASE_URL}/registration/drop`,
      JSON.stringify({ studentId, sectionId: data.sectionId }),
      authHeaders()
    );
    check(dropRes, { 'drop: 200': (r) => r.status === 200 });
  } else if (isExpectedRejection) {
    enrollRejected.add(1);
    enrollUnexpected.add(false);
  } else {
    enrollUnexpected.add(true);
    console.error(`[enroll_burst] unexpected status ${enrollRes.status} for student ${studentId}: ${enrollRes.body}`);
  }

  sleep(Math.random() * 0.5 + 0.1);
}

export function teardown(data) {
  const detailRes = http.get(`${BASE_URL}/registration/sections/${data.sectionId}`, authHeaders());
  if (detailRes.status === 200) {
    const section = detailRes.json('data');
    console.log(
      `[teardown] section ${data.sectionCode}: EnrolledCount=${section.EnrolledCount} MaxCapacity=${section.MaxCapacity} ` +
        `(no-oversell check: ${section.EnrolledCount <= section.MaxCapacity ? 'PASS' : 'FAIL — OVERSOLD'})`
    );
  } else {
    console.warn(`[teardown] could not re-fetch section ${data.sectionId} for final capacity check (status ${detailRes.status})`);
  }
}

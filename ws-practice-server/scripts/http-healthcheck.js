// Plain HTTP liveness check for the root endpoint — replaces the old
// newman/Postman collection runner, whose dependency tree (postman-runtime,
// postman-sandbox, handlebars, etc.) carried unfixable high/critical CVEs.
// Same assertions the collection used to make: status, timing, body, header.
//
// Usage:
//   node scripts/http-healthcheck.js                                  # checks https://ws-practice.gartland.me
//   BASE_URL=http://localhost:8080 node scripts/http-healthcheck.js   # checks a local instance

const BASE_URL = process.env.BASE_URL || 'https://ws-practice.gartland.me';
const TIMEOUT_MS = 3000;

async function main() {
  console.log(`HTTP health-checking ${BASE_URL}/\n`);

  const start = Date.now();
  const failures = [];

  let res;
  try {
    res = await fetch(`${BASE_URL}/`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (err) {
    console.log(`  FAIL  request — ${err.message}`);
    process.exit(1);
  }
  const elapsed = Date.now() - start;
  const body = await res.text();

  const checks = [
    ['status is 200', res.status === 200, `got ${res.status}`],
    [`responds within ${TIMEOUT_MS}ms`, elapsed < TIMEOUT_MS, `took ${elapsed}ms`],
    [
      'body mentions the ws endpoints',
      body.includes('ws-practice-server'),
      `body: ${body.slice(0, 80)}`,
    ],
    [
      'content-type is text/plain',
      (res.headers.get('content-type') || '').includes('text/plain'),
      `got ${res.headers.get('content-type')}`,
    ],
  ];

  for (const [name, passed, detail] of checks) {
    console.log(passed ? `  PASS  ${name}` : `  FAIL  ${name} — ${detail}`);
    if (!passed) failures.push(name);
  }

  console.log('');
  if (failures.length > 0) {
    console.log(`${failures.length} check(s) failed.`);
    process.exit(1);
  }
  console.log('All checks passed.');
}

main();

// Fast local health check for the real WebSocket behavior Newman can't
// exercise. Not a substitute for the Jest suite — just "is everything up
// and doing roughly the right thing" before you start writing real tests.
//
// Usage:
//   node scripts/smoke-test.js                          # checks wss://ws-practice.gartland.me
//   BASE_WS_URL=ws://localhost:8080 node scripts/smoke-test.js   # checks a local instance

const WebSocket = require('ws');

const BASE_WS_URL = process.env.BASE_WS_URL || 'wss://ws-practice.gartland.me';
const TIMEOUT_MS = 5000;

function withTimeout(promise, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${TIMEOUT_MS}ms`)), TIMEOUT_MS);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function checkEcho() {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${BASE_WS_URL}/echo`);
    ws.on('open', () => ws.send('healthcheck'));
    ws.on('message', (data) => {
      ws.close();
      data.toString() === 'healthcheck'
        ? resolve('echoed message unchanged')
        : reject(new Error(`unexpected echo: ${data}`));
    });
    ws.on('error', reject);
  });
}

function checkBroadcastJoin() {
  return new Promise((resolve, reject) => {
    const room = `healthcheck-${Date.now()}`;
    const ws = new WebSocket(`${BASE_WS_URL}/broadcast?room=${room}`);
    ws.on('message', (data) => {
      ws.close();
      const msg = JSON.parse(data.toString());
      msg.type === 'system' && msg.event === 'joined'
        ? resolve('join event received')
        : reject(new Error(`unexpected message: ${data}`));
    });
    ws.on('error', reject);
  });
}

function checkAuth() {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${BASE_WS_URL}/auth?token=letmein`);
    ws.on('message', (data) => {
      ws.close();
      const msg = JSON.parse(data.toString());
      msg.type === 'auth_ok'
        ? resolve('valid token accepted')
        : reject(new Error(`unexpected message: ${data}`));
    });
    ws.on('error', reject);
  });
}

function checkBinary() {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${BASE_WS_URL}/binary`);
    ws.on('open', () => ws.send(Buffer.from('healthcheck')));
    ws.on('message', (data, isBinary) => {
      ws.close();
      isBinary && data.toString() === 'healthcheck'
        ? resolve('binary frame echoed unchanged')
        : reject(new Error(`unexpected reply (binary=${isBinary}): ${data}`));
    });
    ws.on('error', reject);
  });
}

function checkFlakyAcceptsConnections() {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${BASE_WS_URL}/flaky`);
    ws.on('open', () => {
      ws.close();
      resolve('connection accepted');
    });
    ws.on('error', reject);
  });
}

const checks = [
  ['/echo', checkEcho],
  ['/broadcast', checkBroadcastJoin],
  ['/auth', checkAuth],
  ['/binary', checkBinary],
  ['/flaky', checkFlakyAcceptsConnections],
];

async function main() {
  console.log(`Health-checking ${BASE_WS_URL}\n`);
  let failures = 0;

  for (const [name, check] of checks) {
    try {
      const detail = await withTimeout(check(), name);
      console.log(`  PASS  ${name} — ${detail}`);
    } catch (err) {
      failures += 1;
      console.log(`  FAIL  ${name} — ${err.message}`);
    }
  }

  console.log('');
  if (failures > 0) {
    console.log(`${failures} check(s) failed.`);
    process.exit(1);
  }
  console.log('All checks passed.');
}

main();

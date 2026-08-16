# Brief: extending the Jest test suite for ws-practice-server

The full test suite for this project is written and passing. This doc
describes how it's built so anyone (human or agent) picking up more work
here — new test files, new endpoints — follows the same conventions.

## What this project is

A small local WebSocket server (`server.js`, plain Node + the `ws`
library) with five endpoints, each modeling a different real-world testing
scenario: connection lifecycle, message contracts, pub/sub concurrency,
resilience/failure handling, and binary framing. Full contract for each
endpoint (exact message shapes, close codes, behavior) is documented in
`README.md` — read that before writing assertions, don't guess at the
protocol.

The person you're working for is an experienced SDET with deep REST/SOAP
testing background, building this specifically to practice WebSocket
testing at a level they can discuss confidently with a senior engineer.
That means: prefer tests that demonstrate real understanding (ordering,
resilience, concurrency, security-adjacent behavior) over shallow
"did it connect" checks. Quality and clarity of assertions matters more
than raw count of tests.

## Environment

- Project root: this directory.
- Run the server locally: `npm start` → `ws://localhost:8080`.
- **Tests run against the local server, not the deployed one.** There's
  also a production deployment at `wss://ws-practice.gartland.me` (on a
  Linode, running via Docker Compose — reachable via `ssh linode` if you
  need to check logs — `cd /root/protocol-testing-practice && docker
  compose logs -f ws-practice`), but that's for manual practice and a
  smoke-test/canary script, not the automated suite. Don't modify
  anything on the Linode as part of test work.
- **Test runner: Jest + ts-jest, TypeScript throughout `tests/`.** The
  `server.js` app itself stays plain JS by design — only the tests are
  typed. `npx tsc --noEmit` (`npm run typecheck`) type-checks without
  running anything.
- `typescript` is aliased to `npm:@typescript/typescript6` in
  `package.json` — the plain `typescript` package (v7+) is a native
  compiler that doesn't expose the JS API `ts-jest` needs. Don't "fix"
  this back to a bare `typescript` version bump without confirming
  ts-jest supports the native compiler by then.

## How the suite is structured

- `tests/helpers.ts` — shared connection helpers. `connect(path)` returns
  a `TestSocket` (a `ws` socket with a message buffer attached, so a
  message that arrives before a test calls `nextMessage` isn't lost to an
  event-loop race). `nextMessageJSON<T>(ws)` is generic — pass a type from
  `types/messages.ts` and the parsed result is typed, not `any`.
- `types/messages.ts` — the message-contract types for the three
  JSON-envelope endpoints (`/broadcast`, `/auth`, `/flaky`). `/echo` and
  `/binary` pass raw text/binary through with no envelope, so they don't
  need contract types beyond the shared `ErrorMessage` (used by both
  `/auth` and `/binary` for their identical `{type:'error', message}`
  shape). These types are test-only — `server.js` isn't checked against
  them, so a genuine contract drift needs a human/agent to notice the
  test fails and update both sides, not a compiler to catch it
  automatically.
- One test file per endpoint: `echo.test.ts`, `broadcast.test.ts`,
  `auth.test.ts`, `flaky.test.ts`, `binary.test.ts`.

Follow this structure for any new endpoint: add its message shapes to
`types/messages.ts` if it uses a JSON envelope, add a test file named
after it, reuse `helpers.ts` rather than hand-rolling connection logic
again.

## Things worth getting right (already applied, keep applying)

- **Timeouts**: Jest's default per-test timeout is 5000ms. `/auth`'s
  no-auth-timeout case takes 2000ms by design; multi-client `/broadcast`
  tests and anything involving `/flaky`'s randomized ~500ms event loop
  need a longer per-test timeout (third arg to `test(...)` or
  `jest.setTimeout(...)` at the top of the file).
- **`/flaky` is randomized by design** — don't assert a specific event on
  a specific tick. Either loop until you've observed each behavior at
  least once (see `flaky.test.ts`), or test the aggregate property.
- **Clean up connections** in `afterEach` — dangling open sockets across
  tests cause cross-test interference, especially for `/broadcast`'s
  room/member-count logic.
- **`/broadcast` room isolation** — unique room name per test (see
  `uniqueRoom()` in `broadcast.test.ts`) so parallel traffic doesn't leak
  across tests.
- `jest.config.js` sets `maxWorkers: 1` (suites share one local server —
  don't parallelize file execution) and `forceExit: true` (a flaky test
  leaving a socket open shouldn't hang the whole run).

## Definition of done for new work here

- `npm run typecheck` passes.
- `npm test` passes reliably (run it more than once — flaky WebSocket
  tests are worse than no tests).
- New/changed tests assert on the actual documented message shapes via
  the typed contracts, not just "a message arrived."
- No changes to `server.js` unless you find and need to fix an actual bug
  in it — the server's documented behavior is the contract; deviations
  from `README.md` are suspicious, not bugs to quietly work around in a
  test.

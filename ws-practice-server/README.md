# ws-practice-server

A tiny local WebSocket server for practicing SDET-style tests. No auth
provider, no database — just five endpoints with different behaviors to
write assertions against.

## Setup

```bash
npm install
npm start        # listens on ws://localhost:8080
```

Run the test suite with `npm test` (TypeScript via ts-jest — see `tests/`
and `types/messages.ts` for the message-contract types, or
`AGENT_BRIEF.md` for the conventions behind the suite). Type-check without
running tests via `npm run typecheck`.

## Deployment

This app is containerized (see `Dockerfile`) and deployed as part of the
monorepo's `docker-compose.yml` at the repo root, alongside
rss-practice-server and a self-hosted observability stack (Tempo/Loki/
Grafana). See the [root README](../README.md#deploying-to-a-linode-ubuntudebian-with-docker--caddy)
for the full deployment and redeploy instructions — there's nothing
`ws-practice-server`-specific beyond its own `Dockerfile` and the
`ws-practice.gartland.me` Caddy site block.

Live at `wss://ws-practice.gartland.me`.

## Endpoints

### `ws://localhost:8080/echo`

Echoes back exactly what you send (text or binary framing preserved).
Optional `?delay=<ms>` adds artificial latency before the echo.

### `ws://localhost:8080/broadcast?room=<name>`

Pub/sub. Clients in the same `room` receive each other's messages.

- On join: sender gets `{"type":"system","event":"joined","count":N}`;
  others in the room get `{"type":"system","event":"user_joined","count":N}`.
- Any text message a client sends is relayed to the _other_ members as
  `{"type":"message","payload":"..."}` (sender does not get their own
  message echoed back).
- On disconnect, remaining members get
  `{"type":"system","event":"user_left","count":N}`.
- Default room is `"default"` if `room` is omitted.

### `ws://localhost:8080/auth`

Requires authentication before anything else works.

- Authenticate either via `?token=letmein` on connect, or by sending
  `{"type":"auth","token":"letmein"}` as the first message.
- Success → `{"type":"auth_ok"}`.
- Wrong token → `{"type":"auth_failed"}`, then the socket is closed with
  code `4003`.
- No auth within 2s of connecting → socket closed with code `4001`.
- Any message sent before auth completes (other than the auth message)
  gets `{"type":"error","message":"not authenticated"}`.
- After auth, every message is echoed as `{"type":"echo","payload":"..."}`.

### `ws://localhost:8080/flaky`

Simulates an unreliable server. Every ~500ms it randomly sends one of:

- `{"type":"tick","count":N}` — a normal message
- a malformed, non-JSON frame (`{not valid json`)
- an oversized payload (~200KB `{"type":"blob",...}`)
- an abrupt `terminate()` — connection drops with **no** close handshake

Any message you send gets acknowledged as `{"type":"ack","payload":"..."}`
before the next random event fires. Good for resilience/reconnect/error-
handling tests.

### `ws://localhost:8080/binary`

Echoes binary frames back as binary. Sending a text frame instead returns
`{"type":"error","message":"expected binary frame"}`.

## Suggested exercises

**Connection lifecycle**

- Assert a normal open/close completes cleanly on `/echo`.
- Assert `/auth` closes with code `4001` if you never authenticate.
- Assert `/auth` closes with code `4003` on a bad token.
- Assert query-param auth (`?token=letmein`) works without sending a
  message.

**Message contracts**

- Assert `/echo` round-trips text and binary frames unchanged.
- Assert `/echo?delay=500` actually takes ~500ms, not less.
- Assert `/binary` rejects a text frame with the documented error shape.

**Concurrency**

- Open 3+ clients on the same `/broadcast?room=x` and assert everyone
  except the sender receives each message, and that a 4th client in a
  different room never sees it.
- Assert `count` in `system` events matches actual connected clients as
  clients join/leave.

**Failure & edge cases**

- Against `/flaky`, assert your client survives a malformed frame without
  crashing (i.e., you handle a JSON.parse failure gracefully in your test
  client too).
- Assert your test detects the abrupt `terminate()` (no close frame) as a
  disconnect, not a hang.
- Try sending garbage/huge payloads into `/echo` and `/auth` and see how
  the server (and your assertions) behave.

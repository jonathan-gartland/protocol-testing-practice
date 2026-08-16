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

## Deploying to a Linode (Ubuntu/Debian) with wss:// via Caddy

This gets you a real `wss://ws-practice.gartland.me/...` endpoint —
useful for practicing TLS handshake / cert edge cases too, not just app
logic.

**1. DNS** — create an A record for your subdomain (e.g.
`ws-practice.gartland.me`) pointing at the Linode's public IP. Wait for
it to propagate (`dig ws-practice.gartland.me` should return the IP).

**2. Clone the repo onto the server** (this project lives in the
[protocol-testing-practice](https://github.com/jonathan-gartland/protocol-testing-practice)
monorepo alongside rss-practice-server):
```bash
sudo git clone https://github.com/jonathan-gartland/protocol-testing-practice.git /opt/protocol-testing-practice
```

**3. On the Linode** — install Node.js and a dedicated user:
```bash
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt-get install -y nodejs
sudo useradd --system --no-create-home ws-practice
cd /opt/protocol-testing-practice/ws-practice-server && sudo npm install --omit=dev
sudo chown -R ws-practice:ws-practice /opt/protocol-testing-practice/ws-practice-server
```

**4. Install Caddy** (auto-provisions Let's Encrypt certs):
```bash
sudo apt install -y debian-keyring debian-archive-keyring apt-transport-https curl
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | \
  sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | \
  sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo apt update && sudo apt install -y caddy
```

Edit `deploy/Caddyfile` (replace `ws-practice.gartland.me` with your
real subdomain), then:
```bash
sudo cp /opt/protocol-testing-practice/ws-practice-server/deploy/Caddyfile /etc/caddy/Caddyfile
sudo systemctl reload caddy
```
Caddy proxies WebSocket upgrade requests transparently — no extra config
needed beyond `reverse_proxy`.

**5. Run the app as a service** so it survives logout/reboot. The unit in
`deploy/ws-practice.service` binds the app to `127.0.0.1:8080` (only
reachable via Caddy, not directly from the internet):
```bash
sudo cp /opt/protocol-testing-practice/ws-practice-server/deploy/ws-practice.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now ws-practice
sudo systemctl status ws-practice   # should be active (running)
```

**6. Firewall** — only 22 (ssh), 80, and 443 need to be open (Caddy needs
80 for the ACME HTTP challenge, then serves 443). If you're using Linode's
Cloud Firewall, open those there; if using `ufw` on the box:
```bash
sudo ufw allow 22,80,443/tcp
sudo ufw enable
```
Do **not** expose 8080 externally — the app should only be reachable
through Caddy.

**7. Verify:**
```bash
npx wscat -c wss://ws-practice.gartland.me/echo
```
Then point your test suite's base URL at `wss://ws-practice.gartland.me`
instead of `ws://localhost:8080`.

**Redeploying after pushing changes to GitHub:**
```bash
ssh linode "cd /opt/protocol-testing-practice && git pull && \
  cd ws-practice-server && npm install --omit=dev && \
  chown -R ws-practice:ws-practice . && \
  systemctl restart ws-practice"
```

## Endpoints

### `ws://localhost:8080/echo`
Echoes back exactly what you send (text or binary framing preserved).
Optional `?delay=<ms>` adds artificial latency before the echo.

### `ws://localhost:8080/broadcast?room=<name>`
Pub/sub. Clients in the same `room` receive each other's messages.
- On join: sender gets `{"type":"system","event":"joined","count":N}`;
  others in the room get `{"type":"system","event":"user_joined","count":N}`.
- Any text message a client sends is relayed to the *other* members as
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

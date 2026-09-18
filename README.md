# protocol-testing-practice

Deliberate practice for testing protocols beyond REST — small,
purpose-built local servers with realistic, documented edge cases, plus
TypeScript test suites written against them.

## Projects

- **[ws-practice-server](./ws-practice-server)** — a WebSocket server with
  five endpoints modeling connection lifecycle, message contracts,
  pub/sub concurrency, resilience/failure handling, and binary framing.
  Deployed live at `wss://ws-practice.gartland.me`.
- **[rss-practice-server](./rss-practice-server)** — an RSS/Atom feed
  server modeling conditional GET/caching, pagination, malformed XML,
  flaky responses, and encoding mismatches. Deployed live at
  `https://rss-practice.gartland.me`.

Each project is self-contained — see its own README for setup, the exact
contract of every endpoint, and suggested exercises. `ws-practice-server`
also has an `AGENT_BRIEF.md` describing the test suite's conventions for
anyone (human or agent) extending it.

More protocols may get added here over time as practice targets.

## Development tooling

This is an npm workspaces monorepo — `npm install` at the root installs
both projects. Root-level scripts run across every workspace:

```bash
npm run lint        # eslint
npm run format       # prettier --write
npm run typecheck    # tsc --noEmit in each workspace
npm test             # jest in each workspace (needs the target server running)
```

Husky hooks enforce these on the way out: `pre-commit` runs `lint-staged`
(prettier + eslint on staged files), `commit-msg` checks for a
[conventional commit](https://www.conventionalcommits.org/) subject, and
`pre-push` runs `typecheck` and `test` against local Docker instances of
both app servers — it starts whichever of `ws-practice`/`rss-practice`/
`tempo` aren't already running (via `docker compose up -d --build`),
waits for them to answer on `localhost:8080`/`8081`, runs the suites,
then stops only the services it started. This keeps tests independent of
the deployed Linode instance and of remembering to start anything by
hand; it does need `.env` set up (see below) since Compose validates the
whole file.

GitHub Actions (`.github/workflows/ci.yml`) runs the same lint/format/
typecheck/test sequence on every push and PR to `main`, bringing up
`ws-practice`/`rss-practice` via Compose the same way the `pre-push`
hook does. Node version is pinned via `.nvmrc`/`engines` — both CI and
local hooks read it, so they stay in sync with each other.

## Observability

Both apps are instrumented with OpenTelemetry (auto HTTP instrumentation
plus manual spans for interesting behavior — auth outcomes, broadcast
join/leave, which `/flaky` variant fired, conditional-GET cache hits) and
structured (pino) logging that mixes in the active span's `trace_id`.

Locally or on the server, `docker-compose.yml` at this root brings up
both apps plus a small self-hosted observability stack:

- **Tempo** — receives traces via OTLP directly (no separate collector;
  Tempo accepts OTLP natively, which keeps the stack smaller while still
  being a legitimate architecture, not a hack).
- **Loki** — receives logs via **Promtail**, which reads the apps'
  structured JSON stdout straight from the Docker container logs.
- **Grafana** — provisioned with both datasources and trace↔log
  correlation via `trace_id` already wired up (jump from a trace in
  Tempo straight to its logs in Loki, or vice versa).

```bash
cp .env.example .env   # then set a real GRAFANA_ADMIN_PASSWORD
docker compose up -d --build
```

Grafana: http://localhost:3000 locally, or `https://grafana.gartland.me`
(behind Caddy basic auth) on the deployed instance.

**Note for snap-installed Docker** (e.g. Ubuntu's default `docker.io` via
snap): its data root isn't the standard `/var/lib/docker`, which breaks
Promtail's log-file mount. Check with
`docker info --format '{{.DockerRootDir}}'` and set `DOCKER_DATA_ROOT` in
`.env` if it differs — see the comment in `.env.example`.

## Deploying to a Linode (Ubuntu/Debian) with Docker + Caddy

**1. DNS** — A records for each subdomain you want
(`ws-practice`, `rss-practice`, `grafana`, or whatever you name them)
pointing at the server's public IP.

**2. Clone the repo:**

```bash
sudo git clone https://github.com/jonathan-gartland/protocol-testing-practice.git /root/protocol-testing-practice
```

This needs to live somewhere Docker can actually bind-mount from. If
Docker is snap-installed, that's restricted to paths under `$HOME` (i.e.
`/root` when working as root over SSH) — `/opt` and similar will fail
with a "read-only file system" error on bind mounts.

**3. Install Docker + Compose** (if not already present):

```bash
curl -fsSL https://get.docker.com | sudo sh
sudo apt-get install -y docker-compose-v2   # if `docker compose version` doesn't already work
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

Copy `deploy/Caddyfile` to `/etc/caddy/Caddyfile`, replacing the
placeholder domains/hash with real ones — generate the Grafana basic-auth
hash with `caddy hash-password --plaintext '<password>'` **on the
server**, never commit a real hash to this public repo. Then
`sudo systemctl reload caddy`.

**5. Set up `.env` and bring up the stack:**

```bash
cd /root/protocol-testing-practice
cp .env.example .env
# edit .env: set a real GRAFANA_ADMIN_PASSWORD, and DOCKER_DATA_ROOT if needed
docker compose up -d --build
```

**6. Firewall** — only 22, 80, 443 need to be open externally. Every app
port (8080, 8081, 3000, and Tempo/Loki's query ports) is published to
`127.0.0.1` only in `docker-compose.yml` — Caddy is the sole public
ingress.

**Redeploying after pushing changes to GitHub:**

```bash
ssh linode "cd /root/protocol-testing-practice && git pull && docker compose up -d --build"
```

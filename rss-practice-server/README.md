# rss-practice-server

A tiny local RSS/Atom feed server for practicing SDET-style tests, in the
same spirit as [ws-practice-server](../ws-practice-server) but for
XML/HTTP feed consumption instead of WebSockets.

## Setup

```bash
npm install
npm start        # listens on http://localhost:8081
```

Run tests with `npm test` (TypeScript via ts-jest — `npm run typecheck` to
type-check without running). One example test is in
`tests/feed.example.test.ts` — copy the pattern, don't rely on it for
coverage. See `types/feed.ts` for the parsed-feed shape and two
fast-xml-parser quirks worth knowing about.

## Deployment

Deployed the same way as
[ws-practice-server](../ws-practice-server/README.md#deploying-to-a-linode-ubuntudebian-with-wss-via-caddy)
— same Linode, same Caddy instance, same git-clone-based setup, just on
port 8081 with its own `rss-practice` service user and
`rss-practice.gartland.me` Caddy site block. See that README for the
initial-setup steps.

**Redeploying after pushing changes to GitHub:**
```bash
ssh linode "cd /opt/protocol-testing-practice && git pull && \
  cd rss-practice-server && npm install --omit=dev && \
  chown -R rss-practice:rss-practice . && \
  systemctl restart rss-practice"
```

## Endpoints

### `GET /feed.xml`
Valid RSS 2.0, 3 items. Supports conditional GET:
- Send `If-None-Match: <etag-from-a-previous-response>` → `304` with no
  body if it matches.
- Send `If-Modified-Since: <date>` → `304` if the date is on or after the
  feed's fixed `Last-Modified` (`2026-08-01T12:00:00Z`).
- Otherwise `200` with `ETag`, `Last-Modified`, and `Cache-Control`
  headers set, plus the full feed body.

### `GET /feed.atom`
Same 3 items as `/feed.xml`, in Atom 1.0 format instead of RSS 2.0 — same
content, different envelope. No conditional-GET handling on this one.

### `GET /feed/malformed.xml`
Always returns syntactically broken XML: a raw unescaped `&` in a title,
and an `<description>` tag that's never closed. A conformant XML parser
should throw a parse error on this — good for testing that your feed
consumer fails loudly/gracefully instead of silently extracting garbage.

### `GET /feed/paginated?page=N`
Atom feed using RFC 5005-style pagination link relations. 6 items total,
2 per page, 3 pages. `page` defaults to `1` if omitted.
- Every page has `<link rel="self">`.
- Pages 2–3 have `<link rel="prev">`; pages 1–2 have `<link rel="next">`.
  The last page has no `next` link — that's your loop-termination signal.
- Non-integer or out-of-range `page` → `404`.

### `GET /feed/flaky.xml`
Each request randomly does one of:
- normal `200` with a valid feed
- `500` with a plain-text body
- `503` with a `Retry-After: 2` header
- an artificially slow response (~3s delay before responding)
- a connection dropped mid-body (partial XML written, then the socket is
  destroyed — no proper close, no complete response)

Good for practicing timeout handling, retry/backoff logic, and detecting
a truncated/incomplete document vs. a clean response.

### `GET /feed/encoding.xml[?mismatch=true]`
Default: valid UTF-8 feed with accented characters, an emoji, and CJK
text in one item's description — exercises correct encoding-aware
parsing. With `?mismatch=true`: the XML prolog and the `Content-Type`
header both claim `ISO-8859-1`, but the actual bytes are still UTF-8 — a
classic mislabeled-encoding bug that trips up parsers that trust the
declared encoding over sniffing the actual bytes.

## Suggested exercises

**Contract / schema**
- Assert `/feed.xml` parses as valid RSS 2.0 and has the expected number
  of items with all required fields present.
- Assert `/feed.atom` has equivalent content to `/feed.xml`, in the Atom
  shape (`entry`/`id`/`updated` instead of `item`/`guid`/`pubDate`).

**Caching / conditional GET**
- Fetch `/feed.xml`, capture the `ETag`, then re-fetch with
  `If-None-Match` set to it — assert `304` and an empty body.
- Assert a `304` response still lacks a body even though the server
  "sent" headers as if constructing a full response.
- Assert an `If-Modified-Since` from *before* the feed's last-modified
  date correctly returns `200`, not `304`.

**Pagination**
- Walk `/feed/paginated` from page 1 by following `rel="next"` until it's
  absent; assert you collected all 6 items exactly once (no duplicates,
  none missing).
- Assert page 1 has no `rel="prev"` and the last page has no `rel="next"`.
- Assert `page=0`, `page=99`, and `page=abc` all return `404`.

**Resilience / failure handling**
- Assert your feed-fetching code doesn't crash on `/feed/malformed.xml` —
  it should catch the parse error and handle it explicitly.
- Against `/feed/flaky.xml`, run enough requests to observe each behavior
  (500, 503, slow, truncated, normal) at least once, and assert your
  client handles each without hanging indefinitely or crashing.
- Assert a `503` response's `Retry-After` header is honored (or at least
  read) by your retry logic rather than ignored.

**Encoding**
- Assert `/feed/encoding.xml` round-trips the emoji/accented/CJK text
  correctly when parsed.
- Assert your parser's behavior against `?mismatch=true` — does it trust
  the declared `ISO-8859-1` and mangle the text, or correctly detect/
  handle the actual UTF-8 bytes? Either way, know which your tooling does
  and assert on it explicitly rather than assuming.

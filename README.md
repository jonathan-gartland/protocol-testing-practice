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

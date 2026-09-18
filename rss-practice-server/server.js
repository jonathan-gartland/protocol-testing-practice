const http = require('http');
const crypto = require('crypto');
const { URL } = require('url');
const { trace } = require('@opentelemetry/api');
const logger = require('./logger');

const PORT = process.env.PORT || 8081;
const HOST = process.env.HOST || '0.0.0.0';

const FEED_LAST_MODIFIED = new Date('2026-08-01T12:00:00Z');

const ITEMS = [
  {
    title: 'First post',
    link: 'https://example.com/posts/1',
    guid: 'urn:uuid:11111111-1111-1111-1111-111111111111',
    pubDate: new Date('2026-07-30T09:00:00Z'),
    description: 'The first post in the feed.',
  },
  {
    title: 'Second post',
    link: 'https://example.com/posts/2',
    guid: 'urn:uuid:22222222-2222-2222-2222-222222222222',
    pubDate: new Date('2026-07-31T09:00:00Z'),
    description: 'The second post in the feed.',
  },
  {
    title: 'Third post',
    link: 'https://example.com/posts/3',
    guid: 'urn:uuid:33333333-3333-3333-3333-333333333333',
    pubDate: new Date('2026-08-01T09:00:00Z'),
    description: 'The third post in the feed.',
  },
];

const PAGE_SIZE = 2;
const PAGINATED_ITEMS = Array.from({ length: 6 }, (_, i) => ({
  title: `Paginated item ${i + 1}`,
  link: `https://example.com/paginated/${i + 1}`,
  id: `urn:uuid:pg-${i + 1}`,
  updated: new Date(Date.UTC(2026, 6, 20 + i)),
  summary: `Summary for paginated item ${i + 1}.`,
}));
const TOTAL_PAGES = Math.ceil(PAGINATED_ITEMS.length / PAGE_SIZE);

function xmlEscape(str) {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function buildRssFeed(items) {
  const itemsXml = items
    .map(
      item => `    <item>
      <title>${xmlEscape(item.title)}</title>
      <link>${xmlEscape(item.link)}</link>
      <guid isPermaLink="false">${xmlEscape(item.guid)}</guid>
      <pubDate>${item.pubDate.toUTCString()}</pubDate>
      <description>${xmlEscape(item.description)}</description>
    </item>`
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>rss-practice-server feed</title>
    <link>https://example.com</link>
    <description>A small feed for practicing RSS/Atom consumer testing.</description>
    <lastBuildDate>${FEED_LAST_MODIFIED.toUTCString()}</lastBuildDate>
${itemsXml}
  </channel>
</rss>
`;
}

function buildAtomPage(items, page, totalPages, baseUrl) {
  const entriesXml = items
    .map(
      item => `  <entry>
    <title>${xmlEscape(item.title)}</title>
    <link href="${xmlEscape(item.link)}"/>
    <id>${xmlEscape(item.id)}</id>
    <updated>${item.updated.toISOString()}</updated>
    <summary>${xmlEscape(item.summary)}</summary>
  </entry>`
    )
    .join('\n');

  const links = [`  <link rel="self" href="${baseUrl}?page=${page}"/>`];
  if (page > 1) links.push(`  <link rel="prev" href="${baseUrl}?page=${page - 1}"/>`);
  if (page < totalPages) links.push(`  <link rel="next" href="${baseUrl}?page=${page + 1}"/>`);

  return `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>rss-practice-server paginated feed</title>
  <id>urn:uuid:paginated-feed</id>
  <updated>${new Date().toISOString()}</updated>
${links.join('\n')}
${entriesXml}
</feed>
`;
}

function buildEncodingFeed() {
  const items = [
    {
      title: 'Café ☕ résumé — encoding stress test',
      link: 'https://example.com/posts/encoding-1',
      guid: 'urn:uuid:enc-1',
      pubDate: new Date('2026-08-01T09:00:00Z'),
      description: 'Accented characters, an emoji 🎉, and Japanese text 日本語 in one description.',
    },
  ];
  return buildRssFeed(items);
}

function computeEtag(content) {
  return `"${crypto.createHash('sha1').update(content).digest('hex')}"`;
}

const server = http.createServer((req, res) => {
  const { pathname, searchParams } = new URL(req.url, `http://${req.headers.host}`);

  if (pathname === '/') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end(
      'rss-practice-server: GET /feed.xml, /feed.atom, /feed/malformed.xml, ' +
        '/feed/paginated?page=N, /feed/flaky.xml, /feed/encoding.xml[?mismatch=true]\n'
    );
    return;
  }

  if (pathname === '/feed.xml') return handleFeed(req, res);
  if (pathname === '/feed.atom') return handleAtom(req, res);
  if (pathname === '/feed/malformed.xml') return handleMalformed(req, res);
  if (pathname === '/feed/paginated') return handlePaginated(req, res, searchParams);
  if (pathname === '/feed/flaky.xml') return handleFlaky(req, res);
  if (pathname === '/feed/encoding.xml') return handleEncoding(req, res, searchParams);

  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('not found\n');
});

// --- /feed.xml -----------------------------------------------------------
// Valid RSS 2.0. Supports conditional GET: matching If-None-Match or a
// sufficiently recent If-Modified-Since gets a 304 with no body.
function handleFeed(req, res) {
  const body = buildRssFeed(ITEMS);
  const etag = computeEtag(body);
  const lastModified = FEED_LAST_MODIFIED.toUTCString();

  const ifNoneMatch = req.headers['if-none-match'];
  const ifModifiedSince = req.headers['if-modified-since'];
  const etagMatches = ifNoneMatch === etag;
  const notModifiedSince =
    ifModifiedSince &&
    !Number.isNaN(Date.parse(ifModifiedSince)) &&
    new Date(ifModifiedSince) >= FEED_LAST_MODIFIED;

  trace.getActiveSpan()?.setAttribute('feed.cache_hit', etagMatches || notModifiedSince);

  if (etagMatches || notModifiedSince) {
    logger.info(
      { path: '/feed.xml', reason: etagMatches ? 'etag' : 'if-modified-since' },
      '304 not modified'
    );
    res.writeHead(304, { ETag: etag, 'Last-Modified': lastModified });
    res.end();
    return;
  }

  res.writeHead(200, {
    'Content-Type': 'application/rss+xml; charset=utf-8',
    ETag: etag,
    'Last-Modified': lastModified,
    'Cache-Control': 'max-age=60',
  });
  res.end(body);
}

// --- /feed.atom ------------------------------------------------------
// Same items as /feed.xml, in Atom 1.0 format — for practicing format
// differences. No conditional-GET handling here; that's /feed.xml's job.
function handleAtom(req, res) {
  const entriesXml = ITEMS.map(
    item => `  <entry>
    <title>${xmlEscape(item.title)}</title>
    <link href="${xmlEscape(item.link)}"/>
    <id>${xmlEscape(item.guid)}</id>
    <updated>${item.pubDate.toISOString()}</updated>
    <summary>${xmlEscape(item.description)}</summary>
  </entry>`
  ).join('\n');

  const body = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>rss-practice-server feed</title>
  <id>urn:uuid:main-feed</id>
  <updated>${FEED_LAST_MODIFIED.toISOString()}</updated>
${entriesXml}
</feed>
`;
  res.writeHead(200, { 'Content-Type': 'application/atom+xml; charset=utf-8' });
  res.end(body);
}

// --- /feed/malformed.xml ------------------------------------------------
// Always returns syntactically broken XML: a raw unescaped "&" and an
// unclosed <description> tag. A real parser should throw on this.
function handleMalformed(req, res) {
  const body = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>Malformed feed</title>
    <link>https://example.com</link>
    <description>Intentionally broken for parser-resilience testing</description>
    <item>
      <title>Bad & Broken</title>
      <link>https://example.com/posts/malformed-1</link>
      <description>This description tag is never closed
    </item>
  </channel>
</rss>
`;
  res.writeHead(200, { 'Content-Type': 'application/rss+xml; charset=utf-8' });
  res.end(body);
}

// --- /feed/paginated?page=N (Atom, RFC 5005-style link relations) -------
// 6 items, 2 per page, 3 pages total. Page defaults to 1. Out-of-range or
// non-integer page returns 404.
function handlePaginated(req, res, searchParams) {
  const pageParam = searchParams.get('page') || '1';
  const page = Number(pageParam);

  trace.getActiveSpan()?.setAttribute('feed.page', pageParam);

  if (!Number.isInteger(page) || page < 1 || page > TOTAL_PAGES) {
    logger.warn({ path: '/feed/paginated', page: pageParam }, 'out-of-range page requested');
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end(`page must be an integer between 1 and ${TOTAL_PAGES}\n`);
    return;
  }

  const start = (page - 1) * PAGE_SIZE;
  const items = PAGINATED_ITEMS.slice(start, start + PAGE_SIZE);
  const proto = req.headers['x-forwarded-proto'] || 'http';
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  const baseUrl = `${proto}://${host}/feed/paginated`;
  const body = buildAtomPage(items, page, TOTAL_PAGES, baseUrl);
  res.writeHead(200, { 'Content-Type': 'application/atom+xml; charset=utf-8' });
  res.end(body);
}

// --- /feed/flaky.xml -------------------------------------------------
// Each request randomly does one of: normal 200, 500, 503 + Retry-After,
// an artificially slow response, or a connection dropped mid-body with no
// proper close — good for practicing timeout/retry/backoff handling.
function handleFlaky(req, res) {
  const roll = Math.random();
  const body = buildRssFeed(ITEMS);
  const span = trace.getActiveSpan();

  if (roll < 0.2) {
    span?.addEvent('flaky.500');
    logger.error({ path: '/feed/flaky.xml' }, 'simulated 500');
    res.writeHead(500, { 'Content-Type': 'text/plain' });
    res.end('internal server error\n');
  } else if (roll < 0.35) {
    span?.addEvent('flaky.503');
    logger.warn({ path: '/feed/flaky.xml' }, 'simulated 503 with Retry-After');
    res.writeHead(503, { 'Content-Type': 'text/plain', 'Retry-After': '2' });
    res.end('service unavailable, retry later\n');
  } else if (roll < 0.5) {
    span?.addEvent('flaky.slow');
    res.writeHead(200, { 'Content-Type': 'application/rss+xml; charset=utf-8' });
    setTimeout(() => res.end(body), 3000);
  } else if (roll < 0.65) {
    span?.addEvent('flaky.truncated_connection_dropped');
    logger.warn({ path: '/feed/flaky.xml' }, 'dropping connection mid-body');
    res.writeHead(200, { 'Content-Type': 'application/rss+xml; charset=utf-8' });
    res.write(body.slice(0, Math.floor(body.length / 3)));
    res.socket.destroy();
  } else {
    span?.addEvent('flaky.normal');
    res.writeHead(200, { 'Content-Type': 'application/rss+xml; charset=utf-8' });
    res.end(body);
  }
}

// --- /feed/encoding.xml[?mismatch=true] ---------------------------------
// Default: valid UTF-8 feed with accented characters, an emoji, and CJK
// text. ?mismatch=true relabels the XML prolog and Content-Type header as
// ISO-8859-1 while the actual bytes stay UTF-8 — a classic mislabeled-
// encoding bug for a naive parser to trip on.
function handleEncoding(req, res, searchParams) {
  const mismatch = searchParams.get('mismatch') === 'true';
  trace.getActiveSpan()?.setAttribute('feed.encoding_mismatch', mismatch);
  const body = buildEncodingFeed();

  if (mismatch) {
    const mislabeled = body.replace('encoding="UTF-8"', 'encoding="ISO-8859-1"');
    res.writeHead(200, { 'Content-Type': 'application/rss+xml; charset=ISO-8859-1' });
    res.end(Buffer.from(mislabeled, 'utf-8'));
  } else {
    res.writeHead(200, { 'Content-Type': 'application/rss+xml; charset=utf-8' });
    res.end(Buffer.from(body, 'utf-8'));
  }
}

server.listen(PORT, HOST, () => {
  logger.info({ host: HOST, port: PORT }, 'rss-practice-server listening');
});

// Example only — shows fetch + XML-parse + assert pattern against
// /feed.xml. Requires the server running locally (`npm start` in another
// terminal) on http://localhost:8081. Write your own tests for the other
// endpoints; see README.md for the exercises.

import { XMLParser } from 'fast-xml-parser';
import { RssFeed } from '../types/feed';

const BASE_URL = 'http://localhost:8081';
const parser = new XMLParser({ ignoreAttributes: false });

describe('/feed.xml', () => {
  test('returns a valid RSS 2.0 feed with 3 items', async () => {
    const res = await fetch(`${BASE_URL}/feed.xml`);
    expect(res.status).toBe(200);

    const xml = await res.text();
    const parsed = parser.parse(xml) as RssFeed;

    const items = parsed.rss.channel.item;
    expect(items).toHaveLength(3);
    expect(items[0].title).toBe('First post');
  });

  test('returns 304 when If-None-Match matches the current ETag', async () => {
    const first = await fetch(`${BASE_URL}/feed.xml`);
    const etag = first.headers.get('etag');
    expect(etag).toBeTruthy();

    const second = await fetch(`${BASE_URL}/feed.xml`, {
      headers: { 'If-None-Match': etag as string },
    });
    expect(second.status).toBe(304);
  });
});

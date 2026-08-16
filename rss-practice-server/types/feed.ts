// Shape of /feed.xml as parsed by fast-xml-parser with
// `{ ignoreAttributes: false }`. Test-only, like ws-practice-server's
// types/messages.ts — server.js isn't checked against this.
//
// Two parser quirks worth knowing, since they'll bite you if you assume
// this is a generic "parsed XML" shape:
// - A repeated element only becomes an array when there's more than one
//   occurrence in the document; a single <item> parses as an object, not
//   a one-element array. /feed.xml always has 3 items, so `item` below is
//   safely typed as an array — that would NOT hold for a feed that could
//   have exactly one item.
// - With attributes enabled, an element with both attributes and text
//   content (like `<guid isPermaLink="false">...</guid>`) parses to an
//   object with '#text' and '@_<attr>' keys, not a plain string.

export interface RssGuid {
  '#text': string;
  '@_isPermaLink': string;
}

export interface RssItem {
  title: string;
  link: string;
  guid: RssGuid;
  pubDate: string;
  description: string;
}

export interface RssChannel {
  title: string;
  link: string;
  description: string;
  lastBuildDate: string;
  item: RssItem[];
}

export interface RssFeed {
  rss: {
    channel: RssChannel;
  };
}

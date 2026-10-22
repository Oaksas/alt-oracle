import { cached } from "./binance";
import type { NewsItem } from "./engine/types";
import { BEARISH_WORDS, BULLISH_WORDS, aliasesFor } from "./universe";

const FEEDS: { source: string; url: string }[] = [
  { source: "CoinTelegraph", url: "https://cointelegraph.com/rss" },
  { source: "Decrypt", url: "https://decrypt.co/feed" },
  { source: "CryptoSlate", url: "https://cryptoslate.com/feed/" },
  {
    source: "Google News",
    url: "https://news.google.com/rss/search?q=cryptocurrency+altcoin+memecoin&hl=en-US&gl=US&ceid=US:en",
  },
  {
    source: "CoinDesk",
    url: "https://www.coindesk.com/arc/outboundfeeds/rss/",
  },
];

function decode(text: string) {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tag(block: string, name: string) {
  const match = block.match(
    new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`, "i"),
  );
  return match ? decode(match[1]) : "";
}

function sentimentFor(text: string) {
  const lower = text.toLowerCase();
  let score = 0;
  for (const word of BULLISH_WORDS) {
    if (lower.includes(word)) score += 1;
  }
  for (const word of BEARISH_WORDS) {
    if (lower.includes(word)) score -= 1;
  }
  return score;
}

function matchTickers(text: string, bases: string[]) {
  const lower = ` ${text.toLowerCase()} `;
  const hits: string[] = [];
  for (const base of bases) {
    const aliases = aliasesFor(base);
    const matched = aliases.some((alias) => {
      if (alias.length <= 3) {
        return new RegExp(`(?:^|[^a-z0-9])${alias}(?:[^a-z0-9]|$)`, "i").test(
          lower,
        );
      }
      return lower.includes(alias);
    });
    if (matched) hits.push(base);
  }
  return hits;
}

async function fetchFeed(feed: { source: string; url: string }, bases: string[]) {
  const res = await fetch(feed.url, {
    headers: { "User-Agent": "altcoin-signal-desk/1.0" },
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) return [] as NewsItem[];
  const xml = await res.text();
  const blocks = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)].slice(0, 25);
  return blocks.map((m) => {
    const block = m[1];
    const title = tag(block, "title");
    const link = tag(block, "link") || tag(block, "guid");
    const pub =
      tag(block, "pubDate") ||
      tag(block, "published") ||
      tag(block, "updated") ||
      null;
    const description = tag(block, "description");
    const blob = `${title} ${description}`;
    return {
      title: title || "Untitled headline",
      url: link,
      source: feed.source,
      publishedAt: pub,
      matchedTickers: matchTickers(blob, bases),
      sentiment: sentimentFor(blob),
    } satisfies NewsItem;
  });
}

export function scrapeNews(bases: string[]): Promise<NewsItem[]> {
  return cached("news", () => loadNews(bases), () => Date.now() + 5 * 60_000);
}

async function loadNews(bases: string[]): Promise<NewsItem[]> {
  const results = await Promise.allSettled(
    FEEDS.map((feed) => fetchFeed(feed, bases)),
  );
  const items: NewsItem[] = [];
  const seen = new Set<string>();
  for (const result of results) {
    if (result.status !== "fulfilled") continue;
    for (const item of result.value) {
      const key = item.title.toLowerCase().slice(0, 80);
      if (seen.has(key)) continue;
      seen.add(key);
      items.push(item);
    }
  }
  items.sort((a, b) => {
    const ta = a.publishedAt ? Date.parse(a.publishedAt) : 0;
    const tb = b.publishedAt ? Date.parse(b.publishedAt) : 0;
    return tb - ta;
  });
  return items.slice(0, 60);
}

export function newsForTicker(news: NewsItem[], base: string) {
  return news.filter((n) => n.matchedTickers.includes(base)).slice(0, 4);
}

export function newsScore(news: NewsItem[], base: string) {
  const related = newsForTicker(news, base);
  if (!related.length) return 0;
  const raw = related.reduce((sum, n) => sum + n.sentiment, 0);
  return Math.max(-12, Math.min(12, raw * 3));
}

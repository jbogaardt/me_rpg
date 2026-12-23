// Refreshes Investor Tycoon's market file (games/investortycoon/market.json) from public US market data: for every
// ticker in the ledger (accounts.json), the daily closes, dividends and splits since a little before its first lot.
// Run by `npm run tycoon:market` and by the deploy workflow on a weekday schedule, so the published game is at most a
// trading day old. A ticker that cannot be fetched keeps what the file already had (the game carries an unpriced
// holding at cost), and the run only fails when nothing at all could be fetched.
//
// Yahoo sometimes sends a stale series (a day or three short) to one caller while sending another the full one, so
// nothing fetched replaces a day already known: each ticker asks both of Yahoo's hosts and keeps the newest, and the
// result is merged into the committed file and, when TYCOON_PUBLISHED names it (the deploy does), into the file the
// site already serves. The deploy never commits, so without that a day published once could be lost by the next run.
//
// A run during market hours keeps the session's latest trade as that day's close, marked `live`, so the site moves
// during the day; the next run after the bell replaces it with the real close (a fetched day always wins).
//
// For each ticker held, the last two years of dividends are kept as `history` (a cheap monthly call), so the game can
// show when the next ones are expected; the lots' own `dividends` stay limited to the days the game values.
//
// Source: Yahoo Finance's public chart feed (no key). Closes are split-adjusted but not dividend-adjusted, and
// dividends are per split-adjusted share, which is what ledger.js expects.

import fs from 'node:fs';
import path from 'node:path';

interface Series {
  name: string;
  type: string; // 'EQUITY', 'ETF'...: the Fund Collector trophy asks for an ETF
  closes: [string, number][];
  dividends: [string, number][];
  splits: [string, number][];
  history?: [string, number][]; // dividends (ex-date, per share) over the last two years: the game projects the next ones from it
  live?: string; // a day whose "close" is the latest trade of a session still open: a stand-in until the bell
}
interface Market {
  asOf: string;
  liveAt?: string; // when the stand-in prices were taken (ISO time), if any ticker has one
  source: string;
  tickers: Record<string, Series>;
}
interface Account {
  lots?: { ticker: string; date: string }[];
}

const dir = path.resolve(import.meta.dirname, '../games/investortycoon');
const file = path.join(dir, 'market.json');
const ledger = JSON.parse(fs.readFileSync(path.join(dir, 'accounts.json'), 'utf8')) as {
  players: { accounts: Record<string, Account> }[];
  watch?: string[];
};

// Each ticker's first date of interest: its earliest lot, or thirty days ago for the watch list (shop window only).
const first = new Map<string, string>();
const want = (ticker: string, date: string) => {
  const had = first.get(ticker);
  if (!had || date < had) first.set(ticker, date);
};
for (const p of ledger.players)
  for (const a of Object.values(p.accounts)) for (const l of a.lots ?? []) want(l.ticker, l.date);
const monthAgo = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
for (const t of ledger.watch ?? []) want(t, monthAgo);

const day = (unix: number, offset: number) => new Date((unix + offset) * 1000).toISOString().slice(0, 10);

let liveAt = 0; // the newest live trade time this run saw (unix seconds)
async function fetchSeries(ticker: string, since: string, host: string): Promise<Series> {
  const from = Math.floor(Date.parse(since) / 1000) - 7 * 86400; // a week early, so the first lot's day has a close
  const to = Math.floor(Date.now() / 1000) + 86400;
  const url = `https://${host}.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?period1=${from}&period2=${to}&interval=1d&events=div%2Csplits`;
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!res.ok) throw new Error(`${ticker}: HTTP ${res.status}`);
  const body = (await res.json()) as {
    chart: {
      result?: {
        meta: {
          gmtoffset: number;
          longName?: string;
          shortName?: string;
          instrumentType?: string;
          currentTradingPeriod?: { regular?: { start: number; end: number } };
          regularMarketTime?: number;
        };
        timestamp?: number[];
        events?: {
          dividends?: Record<string, { amount: number; date: number }>;
          splits?: Record<string, { numerator: number; denominator: number; date: number }>;
        };
        indicators: { quote: { close: (number | null)[] }[] };
      }[];
    };
  };
  const r = body.chart.result?.[0];
  if (!r?.timestamp) throw new Error(`${ticker}: no prices in the reply`);
  const off = r.meta.gmtoffset;
  // While a session is open its bar holds the latest trade, not a close: kept as a stand-in, marked live.
  const reg = r.meta.currentTradingPeriod?.regular;
  const open = reg && Date.now() / 1000 < reg.end ? day(reg.start, off) : '';
  if (open && r.meta.regularMarketTime) liveAt = Math.max(liveAt, r.meta.regularMarketTime);
  const closes: [string, number][] = [];
  r.timestamp.forEach((t, i) => {
    const c = r.indicators.quote[0].close[i];
    if (c != null) closes.push([day(t, off), Math.round(c * 100) / 100]);
  });
  const byDate = <T>(rows: [string, T][]) => rows.sort((a, b) => a[0].localeCompare(b[0]));
  return {
    name: r.meta.longName ?? r.meta.shortName ?? ticker,
    type: r.meta.instrumentType ?? 'EQUITY',
    closes,
    dividends: byDate(Object.values(r.events?.dividends ?? {}).map((d) => [day(d.date, off), d.amount])),
    splits: byDate(Object.values(r.events?.splits ?? {}).map((s) => [day(s.date, off), s.numerator / s.denominator])),
    ...(open && closes.some(([d]) => d === open) ? { live: open } : {}),
  };
}

const old: Market = fs.existsSync(file)
  ? (JSON.parse(fs.readFileSync(file, 'utf8')) as Market)
  : { asOf: '', source: '', tickers: {} };
/**
 * The fetch merged into what the file already had: the fetch wins on a day both have, and a day only the file has
 * is kept. Yahoo sometimes answers with a stale series (once it ended three trading days early), and replacing the
 * file with it moved the game's "today" back before the newest lots, so the page showed no holdings at all.
 */
function mergeSeries(had: Series | undefined, got: Series): Series {
  if (!had) return got;
  const merge = <T>(a: [string, T][], b: [string, T][]) =>
    [...new Map([...a, ...b]).entries()].sort((x, y) => x[0].localeCompare(y[0]));
  // A live day stays marked until a fetch brings that day again: then the fetch's own mark (or none, once closed) wins.
  const live = got.live ?? (had.live && !got.closes.some(([d]) => d === had.live) ? had.live : undefined);
  return {
    ...got,
    live,
    closes: merge(had.closes, got.closes),
    dividends: merge(had.dividends, got.dividends),
    splits: merge(had.splits, got.splits),
  };
}
/** Both of Yahoo's hosts, merged so the one with the newer last close wins: one answering is enough. */
async function fetchBest(ticker: string, since: string): Promise<Series> {
  const got = await Promise.allSettled(['query1', 'query2'].map((host) => fetchSeries(ticker, since, host)));
  const ok = got.flatMap((g) => (g.status === 'fulfilled' ? [g.value] : []));
  if (!ok.length) throw (got[0] as PromiseRejectedResult).reason;
  const last = (x: Series) => x.closes.at(-1)?.[0] ?? '';
  ok.sort((a, b) => last(a).localeCompare(last(b)));
  return ok.reduce((a, b) => mergeSeries(a, b));
}

// The file the site serves now, when the deploy names it: its days are kept like the committed file's.
let published: Market | undefined;
if (process.env.TYCOON_PUBLISHED) {
  try {
    const res = await fetch(process.env.TYCOON_PUBLISHED, { cache: 'no-store' });
    if (res.ok) published = (await res.json()) as Market;
    console.log(`tycoon: the published file is as of ${published?.asOf ?? '(unreadable)'}`);
  } catch (e) {
    console.warn(`tycoon: could not read the published file (${e instanceof Error ? e.message : String(e)})`);
  }
}
const known = (ticker: string) => {
  const had = old.tickers[ticker];
  const pub = published?.tickers?.[ticker];
  return pub?.closes ? mergeSeries(had, pub) : had;
};

/** The last two years of dividends (ex-date, per share). Monthly bars are enough: the event dates are exact. */
async function fetchHistory(ticker: string): Promise<[string, number][]> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?range=2y&interval=1mo&events=div`;
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const body = (await res.json()) as {
    chart: {
      result?: {
        meta: { gmtoffset: number };
        events?: { dividends?: Record<string, { amount: number; date: number }> };
      }[];
    };
  };
  const r = body.chart.result?.[0];
  if (!r) throw new Error('no reply');
  return Object.values(r.events?.dividends ?? {})
    .map((d): [string, number] => [day(d.date, r.meta.gmtoffset), d.amount])
    .sort((a, b) => a[0].localeCompare(b[0]));
}
const held = new Set(
  ledger.players.flatMap((p) => Object.values(p.accounts).flatMap((a) => (a.lots ?? []).map((l) => l.ticker))),
);

const tickers: Record<string, Series> = {};
let fetched = 0;
for (const [ticker, since] of first) {
  try {
    tickers[ticker] = mergeSeries(known(ticker), await fetchBest(ticker, since));
    fetched++;
    console.log(
      `tycoon: ${ticker} ${tickers[ticker].closes.length} closes, ${tickers[ticker].dividends.length} dividends`,
    );
  } catch (e) {
    console.warn(`tycoon: kept the old data for ${ticker} (${e instanceof Error ? e.message : String(e)})`);
    const had = known(ticker);
    if (had) tickers[ticker] = had;
  }
}
for (const ticker of held) {
  const series = tickers[ticker];
  if (!series) continue;
  try {
    series.history = await fetchHistory(ticker);
  } catch (e) {
    const had = known(ticker)?.history;
    if (had) series.history = had;
    console.warn(`tycoon: kept the old dividend history for ${ticker} (${e instanceof Error ? e.message : String(e)})`);
  }
}
if (fetched === 0 && first.size > 0) {
  console.error('tycoon: no ticker could be fetched; market.json left as it was');
  process.exit(1);
}
const asOf = Object.values(tickers)
  .map((t) => t.closes.at(-1)?.[0] ?? '')
  .sort()
  .at(-1);
const market: Market = {
  asOf: [asOf ?? '', old.asOf, published?.asOf ?? ''].sort().at(-1) ?? '',
  source: 'Yahoo Finance daily closes',
  ...(Object.values(tickers).some((t) => t.live)
    ? { liveAt: liveAt ? new Date(liveAt * 1000).toISOString() : (published?.liveAt ?? old.liveAt) }
    : {}),
  tickers,
};
fs.writeFileSync(file, JSON.stringify(market) + '\n');
console.log(`tycoon: market.json as of ${market.asOf}`);

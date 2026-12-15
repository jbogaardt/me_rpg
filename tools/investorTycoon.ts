// Refreshes Investor Tycoon's market file (games/investortycoon/market.json) from public US market data: for every
// ticker in the ledger (accounts.json), the daily closes, dividends and splits since a little before its first lot.
// Run by `npm run tycoon:market` and by the deploy workflow on a weekday schedule, so the published game is at most a
// trading day old. A ticker that cannot be fetched keeps what the file already had (the game carries an unpriced
// holding at cost), and the run only fails when nothing at all could be fetched.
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
}
interface Market {
  asOf: string;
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

async function fetchSeries(ticker: string, since: string): Promise<Series> {
  const from = Math.floor(Date.parse(since) / 1000) - 7 * 86400; // a week early, so the first lot's day has a close
  const to = Math.floor(Date.now() / 1000) + 86400;
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?period1=${from}&period2=${to}&interval=1d&events=div%2Csplits`;
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!res.ok) throw new Error(`${ticker}: HTTP ${res.status}`);
  const body = (await res.json()) as {
    chart: {
      result?: {
        meta: { gmtoffset: number; longName?: string; shortName?: string; instrumentType?: string };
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
  return {
    ...got,
    closes: merge(had.closes, got.closes),
    dividends: merge(had.dividends, got.dividends),
    splits: merge(had.splits, got.splits),
  };
}
const tickers: Record<string, Series> = {};
let fetched = 0;
for (const [ticker, since] of first) {
  try {
    tickers[ticker] = mergeSeries(old.tickers[ticker], await fetchSeries(ticker, since));
    fetched++;
    console.log(
      `tycoon: ${ticker} ${tickers[ticker].closes.length} closes, ${tickers[ticker].dividends.length} dividends`,
    );
  } catch (e) {
    console.warn(`tycoon: kept the old data for ${ticker} (${e instanceof Error ? e.message : String(e)})`);
    if (old.tickers[ticker]) tickers[ticker] = old.tickers[ticker];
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
  asOf: [asOf ?? '', old.asOf].sort().at(-1) ?? '',
  source: 'Yahoo Finance daily closes',
  tickers,
};
fs.writeFileSync(file, JSON.stringify(market) + '\n');
console.log(`tycoon: market.json as of ${market.asOf}`);

import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
// @ts-expect-error a plain-script module of the gallery page (no types)
import * as raw from '../games/investortycoon/ledger.js';

interface Lot {
  ticker: string;
  qty: number;
  cost: number;
  date: string;
  fromCash?: boolean;
}
interface Account {
  lots?: Lot[];
  sales?: { ticker: string; qty: number; proceeds: number; date: string }[];
  cash?: { date: string; amount: number; note?: string; quest?: string }[];
}
interface View {
  holdings: { shares: number; value: number; priced: boolean }[];
  dividends: { ticker: string; date: string; amount: number }[];
  realized: unknown[];
  cash: number;
  invested: number;
  basis: number;
  unrealized: number;
  total: number;
}
interface Ledger {
  valueAccount(account: Account, market: unknown, date: string): View;
  contributed(account: Account, date: string): number;
  taxPicture(view: unknown, rules: unknown, year: number): { owed: number; owedIfSold: number };
  levelOf(xp: number): { level: number; into: number; need: number };
  grow(start: number, monthly: number, years: number, rate: number): { year: number; value: number; put: number }[];
}
const L = raw as Ledger;

const market = {
  tickers: {
    ABC: {
      name: 'ABC Corp',
      closes: [
        ['2026-01-02', 50], // closes before the split are split-adjusted, as the feed gives them
        ['2026-01-05', 55],
        ['2026-06-01', 120],
        ['2027-02-01', 150],
      ],
      dividends: [
        ['2025-12-15', 9], // before the lot: not ours
        ['2026-03-01', 1.5], // per share as counted today (after the split), as the feed gives it
      ],
      splits: [['2026-05-01', 2]],
    },
  },
};
const account: Account = {
  lots: [{ ticker: 'ABC', qty: 2, cost: 200, date: '2026-01-02' }],
  sales: [],
  cash: [{ date: '2026-02-01', amount: 5, quest: 'share' }],
};

describe('investor tycoon ledger', () => {
  it('values a lot at the last close on or before the day, over the weekend too', () => {
    const v = L.valueAccount(account, market, '2026-01-04');
    expect(v.invested).toBe(200);
    expect(L.valueAccount(account, market, '2026-01-05').unrealized).toBe(20);
  });

  it('sweeps dividends to cash from the ex-date, only for shares held then', () => {
    expect(L.valueAccount(account, market, '2026-02-15').cash).toBe(5);
    const v = L.valueAccount(account, market, '2026-03-01');
    expect(v.dividends).toEqual([{ ticker: 'ABC', date: '2026-03-01', amount: 6 }]);
    expect(v.cash).toBe(11);
  });

  it('grows the share count by a split after the purchase', () => {
    const v = L.valueAccount(account, market, '2026-06-01');
    expect(v.holdings[0].shares).toBe(4);
    expect(v.total).toBe(4 * 120 + 11);
  });

  it('sells first in first out, adds the proceeds to cash and marks long-term after a year', () => {
    const sold = { ...account, sales: [{ ticker: 'ABC', qty: 1, proceeds: 300, date: '2027-02-01' }] };
    const v = L.valueAccount(sold, market, '2027-02-01');
    expect(v.realized).toEqual([
      { ticker: 'ABC', date: '2027-02-01', qty: 1, basis: 50, proceeds: 300, longTerm: true },
    ]);
    expect(v.holdings[0].shares).toBe(3);
    expect(v.basis).toBe(150);
    expect(v.cash).toBe(5 + 6 + 300);
  });

  it('carries a holding with no public price at cost, and counts only outside money as put in', () => {
    const a = {
      lots: [
        { ticker: 'PRIVATE', qty: 3, cost: 90, date: '2026-01-02' },
        { ticker: 'ABC', qty: 1, cost: 5, date: '2026-02-02', fromCash: true },
      ],
      cash: [{ date: '2026-02-01', amount: 5 }],
    };
    const v = L.valueAccount(a, market, '2026-02-02');
    expect(v.holdings[0]).toMatchObject({ value: 90, priced: false });
    expect(v.cash).toBe(0);
    expect(L.contributed(a, '2026-02-02')).toBe(95);
  });

  it('estimates the kiddie tax in bands', () => {
    const rules = { shield: 1350, childRate: 0.1, parentRate: 0.15 };
    const view = { dividends: [{ date: '2026-03-01', amount: 350 }], realized: [], unrealized: 3000 };
    const t = L.taxPicture(view, rules, 2026);
    expect(t.owed).toBe(0);
    // 3350 in all: 1350 free, 1350 at 10%, 650 at 15%
    expect(t.owedIfSold).toBe(135 + 97.5);
    expect(L.taxPicture({ ...view, unrealized: -50 }, rules, 2026).owedIfSold).toBe(0);
  });

  it('levels up and compounds', () => {
    expect(L.levelOf(0)).toEqual({ level: 1, into: 0, need: 100 });
    expect(L.levelOf(350)).toEqual({ level: 3, into: 50, need: 300 });
    const g = L.grow(100, 0, 30, 0.08);
    expect(g.at(-1)?.value).toBeGreaterThan(1000);
    expect(g.at(-1)?.put).toBe(100);
  });
});

// The published ledger: what the page and the market fetch rely on.
describe('investor tycoon data', () => {
  const dir = path.resolve(import.meta.dirname, '../games/investortycoon');
  const read = (name: string) => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')) as unknown;
  const ledger = read('accounts.json') as { players: { accounts: Record<string, Account> }[] };
  const prices = read('market.json') as { asOf: string };

  it('has well-formed entries and nothing but the public fields', () => {
    const date = /^\d{4}-\d{2}-\d{2}$/;
    for (const p of ledger.players) {
      expect(Object.keys(p.accounts).sort()).toEqual(['trump', 'utma']);
      for (const a of Object.values(p.accounts)) {
        for (const l of a.lots ?? []) {
          expect(Object.keys(l).filter((k) => !['ticker', 'qty', 'cost', 'date', 'fromCash'].includes(k))).toEqual([]);
          expect(l.date).toMatch(date);
          expect(l.qty).toBeGreaterThan(0);
          expect(l.cost).toBeGreaterThanOrEqual(0);
        }
        for (const s of a.sales ?? []) {
          expect(s.date).toMatch(date);
          const held = (a.lots ?? []).filter((l) => l.ticker === s.ticker && l.date <= s.date);
          expect(held.reduce((n, l) => n + l.qty, 0)).toBeGreaterThanOrEqual(s.qty);
        }
        for (const c of a.cash ?? []) expect(c.date).toMatch(date);
      }
      expect(Number.isFinite(L.valueAccount(p.accounts.utma ?? {}, prices, prices.asOf).total)).toBe(true);
    }
  });
});

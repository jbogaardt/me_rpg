import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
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
  holdings: { shares: number; value: number; priced: boolean; gain: number; dividends: number; total: number }[];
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
  upcomingDividends(
    series: unknown,
    today: string,
  ): { perYear: number; every: string; next: { date: string; perShare: number; due?: boolean }[] } | null;
  history(
    accounts: Account | Account[],
    market: unknown,
    today: string,
  ): { date: string; total: number; put: number }[];
  taxPicture(view: unknown, rules: unknown, year: number): { owed: number; owedIfSold: number };
  levelOf(xp: number): { level: number; into: number; need: number };
  grow(start: number, monthly: number, years: number, rate: number): { year: number; value: number; put: number }[];
}
const L = raw as Ledger;

interface Trophy {
  group: string;
  icon: string;
  name: string;
  how: string;
  has: boolean;
}
interface Quest {
  id: string;
  chapter: string;
  pic?: string;
  title: string;
  reward: number;
  cards: string[];
  quiz: { q: string; a: string[]; right: number; why: string }[];
}
// @ts-expect-error a plain-script module of the gallery page (no types)
import * as rawTrophies from '../games/investortycoon/trophies.js';
// @ts-expect-error a plain-script module of the gallery page (no types)
import * as rawQuests from '../games/investortycoon/quests.js';
const T = rawTrophies as {
  trophiesFor(input: Record<string, unknown>): Trophy[];
  classOf(ticker: string, market: unknown, overrides?: Record<string, string>): string;
  freshClaims(
    wonOn: (day: string) => string[],
    start: string,
    today: string,
    opening?: string[],
  ): Record<string, string>;
  firstClaims(
    wonOn: (day: string) => string[],
    start: string,
    today: string,
    events?: string[],
    step?: number,
  ): Record<string, string>;
  medalsFor(claims: Record<string, Record<string, string>>): Record<string, Record<string, 'gold' | 'silver'>>;
};
const { QUESTS } = rawQuests as { QUESTS: Quest[] };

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

  it('gives each holding its dividends and total return (price gain plus dividends)', () => {
    expect(L.valueAccount(account, market, '2026-02-15').holdings[0]).toMatchObject({
      gain: 20,
      dividends: 0,
      total: 20,
    });
    expect(L.valueAccount(account, market, '2026-06-01').holdings[0]).toMatchObject({
      gain: 280,
      dividends: 6,
      total: 286,
    });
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
describe('investor tycoon history of both accounts', () => {
  it('sums the accounts, and a grant counts as money put in, not as growth', () => {
    const market = {
      tickers: {
        VOO: {
          closes: [
            ['2026-01-02', 100],
            ['2026-01-05', 110],
          ],
        },
      },
    };
    const utma = { lots: [{ ticker: 'VOO', qty: 1, cost: 100, date: '2026-01-02' }] };
    const trump = { lots: [{ ticker: 'VOO', qty: 2, cost: 220, date: '2026-01-05' }] };
    const h = L.history([utma, trump], market, '2026-01-05');
    expect(h).toEqual([
      { date: '2026-01-02', total: 100, put: 100 },
      { date: '2026-01-05', total: 330, put: 320 },
    ]);
  });
});

describe('investor tycoon history on a market holiday', () => {
  it('steps money put in up on the day of a deposit, even with no close that day', () => {
    const market = { asOf: '2026-01-02', tickers: { VOO: { closes: [['2026-01-02', 100]] as [string, number][] } } };
    const account = {
      lots: [{ ticker: 'VOO', qty: 1, cost: 100, date: '2026-01-02' }],
      cash: [{ date: '2026-01-03', amount: 50 }],
    };
    const days = L.history([account], market, '2026-01-03');
    expect(days.at(-1)).toMatchObject({ date: '2026-01-03', put: 150, total: 150 });
  });
});

describe('investor tycoon fresh start', () => {
  const held: Record<string, string[]> = {
    '2026-12-23': ['In the Green', 'A Dozen'],
    '2026-12-24': ['In the Green', 'A Dozen', 'Scholar'],
    '2026-12-25': ['A Dozen', 'Scholar'],
    '2026-12-26': ['In the Green', 'A Dozen', 'Scholar'],
  };
  const wonOn = (d: string) => held[d] ?? [];
  it('counts only what is won after the start: a trophy held at the start must be lost and won again', () => {
    expect(T.freshClaims(wonOn, '2026-12-23', '2026-12-26', ['In the Green', 'A Dozen'])).toEqual({
      Scholar: '2026-12-24',
      'In the Green': '2026-12-26',
    });
    expect(T.freshClaims(wonOn, '2026-12-23', '2026-12-22', [])).toEqual({}); // not begun yet
  });
});

describe('investor tycoon dividend calendar', () => {
  it('projects next year from last year, at the latest amount, and keeps one due about now', () => {
    const series = {
      history: [
        ['2025-03-20', 0.2],
        ['2025-06-20', 0.2],
        ['2025-09-20', 0.2],
        ['2025-12-20', 0.2],
        ['2026-03-20', 0.25],
        ['2026-06-20', 0.25],
        ['2026-09-21', 0.3],
      ],
    };
    const up = L.upcomingDividends(series, '2026-12-23');
    expect(up?.every).toBe('every 3 months');
    expect(up?.perYear).toBeCloseTo(1.2);
    expect(up?.next.map((x) => x.date)).toEqual(['2026-12-20', '2027-03-20', '2027-06-20', '2027-09-21']);
    expect(up?.next[0].due).toBe(true);
    expect(L.upcomingDividends({ history: [] }, '2026-12-23')).toBeNull();
    expect(L.upcomingDividends({ history: [['2024-01-05', 1]] }, '2026-12-23')).toBeNull(); // stopped paying
  });
});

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

describe('investor tycoon trophies', () => {
  const prices = {
    tickers: {
      VOO: { type: 'ETF', closes: [['2026-01-02', 100]] },
      BND: { type: 'ETF', closes: [['2026-01-02', 70]] },
    },
  };
  const won = (account: Account, extra: Record<string, unknown> = {}) => {
    const empty = L.valueAccount({}, prices, '2026-06-01');
    const all = T.trophiesFor({
      utma: L.valueAccount(account, prices, '2026-06-01'),
      trump: empty,
      accounts: [account, {}],
      market: prices,
      today: '2026-06-01',
      done: new Set(),
      paid: new Set(),
      questCount: QUESTS.length,
      rewardsPaid: 0,
      ...extra,
    });
    return { all, names: all.filter((t) => t.has).map((t) => t.name) };
  };

  it('has dozens of trophies with unique names', () => {
    const { all } = won({});
    expect(all.length).toBeGreaterThanOrEqual(60);
    expect(new Set(all.map((t) => t.name)).size).toBe(all.length);
    expect(all.filter((t) => t.has)).toEqual([]);
  });

  it('gives deposit trophies by the cumulative cash deposited, not counting quest rewards or share gifts', () => {
    const account: Account = {
      lots: [{ ticker: 'VOO', qty: 1, cost: 5000, date: '2026-01-02' }],
      cash: [
        { date: '2026-01-10', amount: 30 },
        { date: '2026-02-10', amount: 25 },
        { date: '2026-02-11', amount: 500, quest: 'share' },
        { date: '2026-03-01', amount: -10 },
      ],
    };
    const { names } = won(account);
    expect(names).toEqual(expect.arrayContaining(['Saver', 'Wood Saver', 'Stone Saver', 'Copper Saver']));
    expect(names).not.toContain('Iron Saver');
    expect(names).toContain('Cash Out');
  });

  it('knows a bond fund from a stock fund', () => {
    expect(T.classOf('BND', prices)).toBe('bond');
    expect(T.classOf('VOO', prices)).toBe('broad');
    expect(T.classOf('XYZ', prices, { XYZ: 'bond' })).toBe('bond');
    const { names } = won({
      lots: [
        { ticker: 'VOO', qty: 8, cost: 720, date: '2026-01-02' },
        { ticker: 'BND', qty: 4, cost: 280, date: '2026-01-02' },
      ],
    });
    expect(names).toEqual(expect.arrayContaining(['Whole Market', 'Bond Baron', 'Balanced', 'Sprout', 'A Dozen']));
  });

  it('does not count a grant into the Trump Account as a purchase', () => {
    const day = '2026-01-02';
    const utma: Account = { lots: [{ ticker: 'VOO', qty: 1, cost: 100, date: day }] };
    const trump: Account = { lots: [{ ticker: 'BND', qty: 2, cost: 140, date: '2026-03-01' }] };
    const all = T.trophiesFor({
      utma: L.valueAccount(utma, prices, '2026-06-01'),
      trump: L.valueAccount(trump, prices, '2026-06-01'),
      accounts: [utma, trump],
      market: prices,
      today: '2026-06-01',
      done: new Set(),
      paid: new Set(),
      questCount: QUESTS.length,
      rewardsPaid: 0,
    });
    const names = all.filter((x) => x.has).map((x) => x.name);
    expect(names).not.toContain('Vault Grows'); // $140 is not past $500
    expect(names).not.toContain('Deal Maker');
    expect(names).not.toContain('New Territory');
  });

  it('gives nothing for the opening portfolio alone: the trophies start above it', () => {
    const day = '2026-01-02';
    const qty: Record<string, number> = { NVDA: 2, XOM: 2, SCHD: 2, VBIL: 1, VTI: 1 }; // as the real accounts opened
    const opening: Account = {
      lots: Object.entries(qty).map(([ticker, n]) => ({ ticker, qty: n, cost: 100 * n, date: day })),
    };
    const flatFor = {
      tickers: Object.fromEntries(
        Object.keys(qty).map((t) => [
          t,
          { type: ['NVDA', 'XOM'].includes(t) ? 'EQUITY' : 'ETF', closes: [[day, 100]] },
        ]),
      ),
    };
    const all = T.trophiesFor({
      utma: L.valueAccount(opening, flatFor, day),
      trump: L.valueAccount({}, flatFor, day),
      accounts: [opening, {}],
      market: flatFor,
      today: day,
      done: new Set(),
      paid: new Set(),
      questCount: QUESTS.length,
      rewardsPaid: 0,
    });
    expect(all.filter((x) => x.has).map((x) => x.name)).toEqual([]);
    // the next purchase of something new is what counts
    const next: Account = { lots: [...(opening.lots ?? []), { ticker: 'VOO', qty: 4, cost: 400, date: '2026-01-05' }] };
    const after = T.trophiesFor({
      utma: L.valueAccount(
        next,
        { tickers: { ...flatFor.tickers, VOO: { type: 'ETF', closes: [[day, 100]] } } },
        '2026-01-05',
      ),
      trump: L.valueAccount({}, flatFor, day),
      accounts: [next, {}],
      market: { tickers: { ...flatFor.tickers, VOO: { type: 'ETF', closes: [[day, 100]] } } },
      today: '2026-01-05',
      done: new Set(),
      paid: new Set(),
      questCount: QUESTS.length,
      rewardsPaid: 0,
    });
    expect(after.filter((x) => x.has).map((x) => x.name)).toEqual(
      expect.arrayContaining(['Deal Maker', 'New Territory', 'Fund Collector', 'A Dozen']),
    );
  });
});

describe('investor tycoon quests', () => {
  it('has dozens of well-formed quests', () => {
    expect(QUESTS.length).toBeGreaterThanOrEqual(24);
    expect(new Set(QUESTS.map((q) => q.id)).size).toBe(QUESTS.length);
    const page = fs.readFileSync(path.resolve(import.meta.dirname, '../games/investortycoon/index.html'), 'utf8');
    for (const q of QUESTS) {
      expect(q.cards.length).toBeGreaterThanOrEqual(3);
      expect(q.quiz.length).toBeGreaterThanOrEqual(3);
      expect(q.reward).toBeGreaterThan(0);
      for (const item of q.quiz) {
        expect(item.a.length).toBe(3);
        expect(item.a[item.right]).toBeDefined();
      }
      // every quest has a moving picture drawn for it
      expect(page).toContain(`        ${q.pic ?? q.id}(ctx, t) {`);
    }
  });
});

/** The quest book's script (Google Apps Script) run here against stand-ins for Google's services. */
describe('investor tycoon quest book', () => {
  const dir = path.resolve(import.meta.dirname, '../games/investortycoon');
  type Cell = string | number | Date;
  interface Answer {
    ok: boolean;
    error?: string;
    status?: string;
    already?: boolean;
    rows?: { p: string; q: string; s: string; a: number; d: string }[];
  }
  function boot() {
    const tabs: Record<string, Cell[][]> = {
      Quests: [['When', 'Player', 'Quest', 'Title', 'Status', 'Amount', 'Paid on', 'Note']],
      Requests: [['When', 'Player', 'Kind', 'Request', 'Status', 'Note']],
      Pins: [
        ['Player', 'PIN'],
        ['robert', 4321],
        ['charles', ''],
      ],
    };
    const props = new Map<string, string>();
    const mails: string[] = [];
    const mail = { quota: 5 };
    // A tab as the script sees it. `ghost` rows stand for empty rows that Sheets still counts as content.
    const ghost = { rows: 0 };
    const sheet = (name: string) => {
      const tab = tabs[name];
      const pad = () => Math.max(tab.length, name === 'Pins' ? 0 : ghost.rows);
      return {
        getDataRange: () => ({
          getValues: () => tab,
          getDisplayValues: () => tab.map((r) => r.map((c) => (typeof c === 'string' ? c : String(c)))),
        }),
        appendRow: (r: Cell[]) => tab.push(r),
        getLastRow: pad,
        getMaxRows: () => Math.max(pad(), 1000),
        insertRowsAfter: () => undefined,
        deleteRows: (at: number, n: number) => tab.splice(at - 1, n),
        setFrozenRows: () => undefined,
        getRange: (row: number, col: number, n = 1) => ({
          getValues: () => Array.from({ length: n }, (_, i) => [tab[row - 1 + i]?.[col - 1] ?? '']),
          setValues: (v: Cell[][]) => {
            while (tab.length < row - 1) tab.push(['', '', '', '', '', '']);
            tab[row - 1] = v[0];
          },
          setDataValidation: () => undefined,
          clearDataValidations: () => undefined,
          setNumberFormat: () => undefined,
        }),
      };
    };
    const scope: Record<string, unknown> = {
      SpreadsheetApp: {
        getActiveSpreadsheet: () => ({ getSheetByName: sheet }),
        newDataValidation: () => ({ requireValueInList: () => ({ build: () => ({}) }) }),
      },
      ContentService: {
        MimeType: { JSON: 'json' },
        createTextOutput: (text: string) => ({ text, setMimeType: () => ({ text }) }),
      },
      PropertiesService: {
        getScriptProperties: () => ({
          getProperty: (k: string) => props.get(k) ?? null,
          setProperty: (k: string, v: string) => props.set(k, v),
          deleteProperty: (k: string) => props.delete(k),
        }),
      },
      LockService: { getScriptLock: () => ({ waitLock: () => undefined, releaseLock: () => undefined }) },
      MailApp: {
        getRemainingDailyQuota: () => mail.quota,
        sendEmail: (_to: string, subject: string) => mails.push(subject),
      },
      Session: { getEffectiveUser: () => ({ getEmail: () => 'owner' }), getScriptTimeZone: () => 'UTC' },
      Utilities: { formatDate: (d: Date) => d.toISOString().slice(0, 10) },
    };
    const code = fs.readFileSync(path.join(dir, 'sheet/Code.gs'), 'utf8');
    const made = vm.runInNewContext(code + '\n({ doGet: doGet, doPost: doPost, setup: setup })', scope) as {
      doGet: () => { text: string };
      doPost: (e: unknown) => { text: string };
      setup: () => void;
    };
    const post = (body: unknown) =>
      JSON.parse(made.doPost({ postData: { contents: JSON.stringify(body) } }).text) as Answer;
    const list = () => JSON.parse(made.doGet().text) as Answer;
    return {
      tabs,
      mails,
      mail,
      ghost,
      setup: made.setup,
      post,
      list,
      raw: (e: unknown) => JSON.parse(made.doPost(e).text) as Answer,
    };
  }
  const pass = { action: 'pass', player: 'robert', pin: '4321', quest: 'q1', title: 'First quest' };

  it('logs one row for the right PIN, and only one, and it counts at once', () => {
    const b = boot();
    expect(b.post(pass)).toEqual({ ok: true, status: 'done' });
    expect(b.post(pass)).toEqual({ ok: true, status: 'done', already: true });
    expect(b.tabs.Quests).toHaveLength(2);
    expect(b.mails).toHaveLength(0); // a quest is logged quietly
    expect(b.list().rows).toEqual([{ p: 'robert', q: 'q1', s: 'done', a: 0, d: expect.any(String) as string }]);
  });

  it('refuses a wrong PIN, a player with no PIN, and bad input, and locks after too many tries', () => {
    const b = boot();
    expect(b.post({ ...pass, pin: '1' }).error).toBe('pin');
    expect(b.post({ ...pass, player: 'charles', pin: '' }).error).toBe('player');
    expect(b.post({ ...pass, player: 'nobody' }).error).toBe('player');
    expect(b.post({ ...pass, quest: '=HYPERLINK("x")' }).error).toBe('bad');
    expect(b.post({ ...pass, player: '<b>' }).error).toBe('bad');
    for (let i = 0; i < 8; i++) b.post({ ...pass, pin: 'no' });
    expect(b.post(pass).error).toBe('locked'); // even the right PIN waits out the hour
    expect(b.tabs.Quests).toHaveLength(1);
  });

  it('lists what the owner set, never a PIN, and lets a rejected quest be taken again', () => {
    const b = boot();
    b.post(pass);
    const row = b.tabs.Quests[1];
    row[4] = 'Paid';
    row[5] = 1;
    row[6] = new Date('2026-12-14T12:00:00Z');
    const got = b.list();
    expect(got.rows).toEqual([{ p: 'robert', q: 'q1', s: 'paid', a: 1, d: expect.any(String) as string }]);
    expect(JSON.stringify(got)).not.toContain('4321');
    row[4] = 'rejected';
    expect(b.list().rows).toEqual([]);
    expect(b.post(pass)).toEqual({ ok: true, status: 'done' });
    expect(b.tabs.Quests).toHaveLength(3);
  });

  it('keeps a leading zero in a PIN, survives an empty or odd request, and never fails for want of mail', () => {
    const b = boot();
    b.tabs.Pins.push(['elisabeth', '0421']);
    b.mail.quota = 0;
    expect(b.post({ ...pass, player: 'elisabeth', pin: 421 }).error).toBe('pin');
    expect(b.post({ ...pass, player: 'elisabeth', pin: ' 0421 ' })).toEqual({ ok: true, status: 'done' });
    expect(b.mails).toHaveLength(0);
    expect(b.raw(undefined).error).toBe('bad');
    expect(b.raw({ postData: { contents: 'null' } }).error).toBe('bad');
    expect(b.raw({ postData: { contents: '{' } }).error).toBe('bad');
    expect(b.post({ ...pass, pin: undefined }).error).toBe('pin');
  });

  it('takes a trade ticket with the PIN, as plain text that can never be a formula', () => {
    const b = boot();
    const ask = { action: 'request', player: 'robert', pin: '4321', kind: 'buy', text: 'BUY 1 × VOO. Why: I like it' };
    expect(b.post({ ...ask, pin: '0' }).error).toBe('pin');
    expect(b.post({ ...ask, kind: 'steal' }).error).toBe('bad');
    expect(b.post({ ...ask, text: '' }).error).toBe('bad');
    expect(b.post(ask)).toEqual({ ok: true });
    expect(b.post({ ...ask, text: '=IMPORTXML("x")\n' + 'a'.repeat(900) })).toEqual({ ok: true });
    expect(b.tabs.Requests).toHaveLength(3);
    expect(b.tabs.Requests[1].slice(1)).toEqual(['robert', 'buy', 'BUY 1 × VOO. Why: I like it', 'new', '']);
    const odd = String(b.tabs.Requests[2][3]);
    expect(odd.startsWith("'=")).toBe(true);
    expect(odd).toHaveLength(501); // the limit, plus the quote that disarms it
    expect(odd).not.toContain('\n');
    expect(b.post({ ...pass, title: '=1+1' })).toEqual({ ok: true, status: 'done' });
    expect(b.tabs.Quests[1][3]).toBe("'=1+1");
    expect(b.mails).toHaveLength(0); // nothing emails the owner unless he turns it on
    expect(b.list().rows).toHaveLength(1); // requests are never listed to the public
  });

  it('writes a new row right under the last one, whatever Sheets says the last row is, and setup closes an old gap', () => {
    const b = boot();
    b.ghost.rows = 1000; // drop-downs on a thousand empty rows
    b.post(pass);
    expect(b.tabs.Quests).toHaveLength(2);
    expect(b.tabs.Quests[1].slice(1, 5)).toEqual(['robert', 'q1', 'First quest', 'done']);
    // a row an earlier version left far down the sheet
    const old = boot();
    for (let i = 0; i < 40; i++) old.tabs.Quests.push(['', '', '', '', '', '', '', '']);
    old.tabs.Quests.push([new Date(), 'charles', 'q2', 'Second', 'pending', '', '', '']);
    old.setup();
    expect(old.tabs.Quests).toHaveLength(2);
    expect(old.tabs.Quests[1][1]).toBe('charles');
    old.post(pass);
    expect(old.tabs.Quests[2][1]).toBe('robert');
  });

  it('the page has no way to send but the PIN', () => {
    const page = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
    expect(page).not.toMatch(/clipboard|navigator\.share|text it to|text your/i);
  });

  it('accounts.json names the book only by a Google script address, and holds no PIN', () => {
    const text = fs.readFileSync(path.join(dir, 'accounts.json'), 'utf8');
    const data = JSON.parse(text) as { sheet?: string };
    if (data.sheet !== undefined)
      expect(data.sheet).toMatch(/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/);
    expect(text.toLowerCase()).not.toContain('"pin');
  });
});

describe('Hall of Trophies', () => {
  // A made-up history: A from Jan 3, B held only between the given days, C from Jan 20.
  const history = (from: string, to: string) => (day: string) => [
    ...(day >= '2026-01-03' ? ['A'] : []),
    ...(day >= from && day <= to ? ['B'] : []),
    ...(day >= '2026-01-20' ? ['C'] : []),
  ];

  it('finds the first day each trophy was held, between weekly looks, and keeps it once lost', () => {
    expect(T.firstClaims(history('2026-01-13', '2026-01-15'), '2026-01-01', '2026-02-01')).toEqual({
      A: '2026-01-03',
      B: '2026-01-13',
      C: '2026-01-20',
    });
  });

  it('looks on event days, so a trophy held only between two weekly looks is not missed', () => {
    const short = history('2026-01-10', '2026-01-12');
    expect(T.firstClaims(short, '2026-01-01', '2026-02-01')).toEqual({ A: '2026-01-03', C: '2026-01-20' });
    expect(T.firstClaims(short, '2026-01-01', '2026-02-01', ['2026-01-11'])).toEqual({
      A: '2026-01-03',
      B: '2026-01-10',
      C: '2026-01-20',
    });
    expect(T.firstClaims(short, '', '2026-02-01')).toEqual({});
  });

  it('gives gold to the first day (shared on a tie) and silver to everyone later', () => {
    const medals = T.medalsFor({
      robert: { A: '2026-01-05', B: '2026-02-01' },
      charles: { A: '2026-01-05' },
      elisabeth: { A: '2026-01-09', B: '2026-01-20' },
    });
    expect(medals).toEqual({
      A: { robert: 'gold', charles: 'gold', elisabeth: 'silver' },
      B: { robert: 'silver', elisabeth: 'gold' },
    });
  });
});

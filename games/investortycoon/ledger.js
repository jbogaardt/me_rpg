// Investor Tycoon's portfolio maths: pure functions over the ledger (accounts.json) and the market file (market.json),
// with no DOM, so tools/investorTycoon.test.ts runs them in Node. The page (index.html) only draws what these return.
//
// The ledger holds only what the family publishes: lots (ticker, qty, cost, date), sales and cash entries. Everything
// else is worked out here from public prices: market value, gains, dividends swept to cash, and the tax estimate.

export const ymd = (d) => d.toISOString().slice(0, 10);
const round2 = (n) => Math.round(n * 100) / 100;

/** The last close on or before `date` (prices are [date, close] pairs in date order), or null before the first. */
export function closeOn(series, date) {
  let found = null;
  for (const [d, c] of series?.closes ?? []) {
    if (d > date) break;
    found = c;
  }
  return found;
}

/** How many of today's shares one share bought on `boughtOn` has become by `until` (every split in between). */
function splitFactor(series, boughtOn, until = '9999') {
  let f = 1;
  for (const [d, ratio] of series?.splits ?? []) if (d > boughtOn && d <= until) f *= ratio;
  return f;
}

/**
 * What is left of each lot on `date` after sales (first in, first out), keyed by lot index and counted in shares as
 * bought. A sale's quantity is in shares as they were on the sale date, so a split in between is undone here.
 */
function sharesLeft(account, market, date) {
  const left = (account.lots ?? []).map((l) => (l.date <= date ? l.qty : 0));
  const realized = [];
  for (const s of [...(account.sales ?? [])].sort((a, b) => a.date.localeCompare(b.date))) {
    if (s.date > date) continue;
    let need = s.qty;
    const order = (account.lots ?? []).map((l, i) => ({ l, i })).sort((a, b) => a.l.date.localeCompare(b.l.date));
    for (const { l, i } of order) {
      if (need <= 0 || l.ticker !== s.ticker || l.date > s.date || left[i] <= 0) continue;
      const f = splitFactor(market.tickers?.[l.ticker], l.date, s.date);
      const take = Math.min(need, left[i] * f);
      const basis = (l.cost * take) / f / l.qty;
      const days = daysBetween(l.date, s.date);
      realized.push({ ticker: s.ticker, date: s.date, qty: take, basis, proceeds: (s.proceeds * take) / s.qty, longTerm: days > 365 });
      left[i] = Math.max(0, left[i] - take / f);
      need -= take;
    }
  }
  return { left, realized };
}

export function daysBetween(a, b) {
  return Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
}

/**
 * One account valued on `date`. Dividends are credited to cash on the ex-dividend date for the shares held then.
 * A lot is paid for from outside (a gift goes straight into the share) unless it says `fromCash`.
 */
export function valueAccount(account, market, date) {
  const { left, realized } = sharesLeft(account, market, date);
  const holdings = [];
  const dividends = [];
  let cash = 0;
  for (const c of account.cash ?? []) if (c.date <= date) cash += c.amount;
  for (const r of realized) cash += r.proceeds;

  (account.lots ?? []).forEach((lot, i) => {
    if (lot.date > date) return;
    const series = market.tickers?.[lot.ticker];
    if (lot.fromCash) cash -= lot.cost;
    // Dividends: what this lot held on each ex-date (after any sale before it).
    let paid = 0;
    for (const [d, perShare] of series?.dividends ?? []) {
      if (d <= lot.date || d > date) continue;
      const held = sharesLeft(account, market, d).left[i];
      if (held <= 0) continue;
      const amount = round2(held * splitFactor(series, lot.date) * perShare);
      dividends.push({ ticker: lot.ticker, date: d, amount });
      paid += amount;
    }
    if (left[i] <= 0) return;
    const price = closeOn(series, date);
    const basis = (lot.cost * left[i]) / lot.qty;
    const shares = left[i] * splitFactor(series, lot.date);
    const value = price == null ? basis : shares * price; // no public price yet: carried at cost
    const held = daysBetween(lot.date, date);
    // dividends: what this lot has paid so far; total: its gain counting them (total return), not only the price move.
    const gain = value - basis;
    holdings.push({ ticker: lot.ticker, name: series?.name ?? lot.ticker, date: lot.date, shares, basis, price, value, gain, dividends: round2(paid), total: round2(gain + paid), held, longTerm: held > 365, priced: price != null });
  });
  for (const d of dividends) cash += d.amount;

  const invested = holdings.reduce((s, h) => s + h.value, 0);
  const basis = holdings.reduce((s, h) => s + h.basis, 0);
  return { holdings, dividends, realized, cash: round2(cash), invested: round2(invested), basis: round2(basis), unrealized: round2(invested - basis), total: round2(invested + cash) };
}

/** Money put in from outside up to `date`: gifts, rewards and deposits, plus lots bought directly. */
export function contributed(account, date) {
  let sum = 0;
  for (const c of account.cash ?? []) if (c.date <= date) sum += c.amount;
  for (const l of account.lots ?? []) if (l.date <= date && !l.fromCash) sum += l.cost;
  return round2(sum);
}

/** Daily net worth of an account from its first entry to `today`, one point per calendar day markets have a price. */
export function history(accounts, market, today) {
  const list = Array.isArray(accounts) ? accounts : [accounts]; // one account, or several summed (the UTMA and the Trump Account)
  const dates = new Set();
  const start = list.flatMap((a) => [...(a.lots ?? []), ...(a.cash ?? [])]).map((e) => e.date).sort()[0];
  if (!start) return [];
  for (const t of Object.values(market.tickers ?? {})) for (const [d] of t.closes ?? []) if (d >= start && d <= today) dates.add(d);
  // Every day money moved too, even when markets were shut (a deposit on a holiday): the money-put-in line steps up that day.
  for (const a of list) for (const e of [...(a.lots ?? []), ...(a.sales ?? []), ...(a.cash ?? [])]) if (e.date <= today) dates.add(e.date);
  dates.add(start);
  const sum = (f) => list.reduce((s, a) => s + f(a), 0);
  return [...dates].sort().map((d) => ({ date: d, total: sum((a) => valueAccount(a, market, d).total), put: sum((a) => contributed(a, d)) }));
}

/**
 * The kiddie-tax picture for one tax year, in plain bands (rules come from accounts.json so they can be updated):
 * the first `shield` dollars of investment income are tax-free, the next `shield` are taxed at the child's own rate,
 * and anything above is taxed at the parents' rate. `income` is what the year has really produced (dividends and
 * gains from sales); `ifSold` adds the paper gains, to show what selling everything today would cost.
 */
export function taxPicture(view, rules, year) {
  const inYear = (d) => d.startsWith(String(year));
  const dividends = view.dividends.filter((d) => inYear(d.date)).reduce((s, d) => s + d.amount, 0);
  const realized = view.realized.filter((r) => inYear(r.date)).reduce((s, r) => s + r.proceeds - r.basis, 0);
  const income = Math.max(0, dividends + realized);
  const paper = Math.max(0, view.unrealized);
  const owe = (amount) => {
    const atChild = Math.min(Math.max(0, amount - rules.shield), rules.shield);
    const atParent = Math.max(0, amount - 2 * rules.shield);
    return round2(atChild * rules.childRate + atParent * rules.parentRate);
  };
  return { year, dividends: round2(dividends), realized: round2(realized), income: round2(income), paper: round2(paper), shield: rules.shield, shieldUsed: Math.min(1, income / rules.shield), owed: owe(income), owedIfSold: owe(income + paper) };
}

/** Level from experience: each level needs 100 more points than the last (100, 300, 600, 1000...). */
export function levelOf(xp) {
  let level = 1;
  let need = 100;
  let floor = 0;
  while (xp >= floor + need) {
    floor += need;
    level++;
    need += 100;
  }
  return { level, into: xp - floor, need };
}

/** What a balance grows to with a monthly deposit and yearly growth compounded monthly (the time-machine mini game). */
export function grow(start, monthly, years, rate) {
  const out = [{ year: 0, value: start, put: start }];
  let v = start;
  for (let m = 1; m <= years * 12; m++) {
    v = v * (1 + rate / 12) + monthly;
    if (m % 12 === 0) out.push({ year: m / 12, value: round2(v), put: start + monthly * m });
  }
  return out;
}

/**
 * The dividends a ticker is expected to pay over the next year, projected from the last year's: each ex-date one year
 * on, at the latest amount per share. Companies announce the real date only a few weeks ahead, so these are
 * expectations (the page says so). `series.history` is the last two years of [ex-date, per share]; `dividends` is
 * used when it is missing. Returns { perYear, every, next: [{ date, perShare }] } or null for a ticker that pays none.
 */
export function upcomingDividends(series, today) {
  const past = [...new Map([...(series?.dividends ?? []), ...(series?.history ?? [])]).entries()].sort((a, b) => a[0].localeCompare(b[0]));
  // The last year's payments, reaching a little further back so a payment due about now is not missed. A payment that
  // has already come round again (one a year before a later one) is the same slot: only the later one counts.
  const recent = past.filter(([d]) => d > shiftDays(shiftYears(today, -1), -21) && d <= today);
  const slots = recent.filter(([d]) => !recent.some(([e]) => e > d && daysBetween(d, e) >= 330 && daysBetween(d, e) <= 400));
  if (!slots.length) return null;
  const latest = recent.at(-1)[1];
  const n = slots.length;
  const next = slots
    .map(([d]) => ({ date: shiftYears(d, 1), perShare: latest }))
    .filter((x) => x.date > shiftDays(today, -21)) // one a few days overdue is still expected: dates move a little each year
    .map((x) => (x.date <= today ? { ...x, due: true } : x))
    .sort((a, b) => a.date.localeCompare(b.date));
  return { perYear: latest * n, every: n >= 11 ? 'monthly' : n >= 4 ? 'every 3 months' : n >= 2 ? 'twice a year' : 'once a year', next };
}
const shiftDays = (date, days) => new Date(Date.parse(date + 'T12:00:00Z') + days * 86400000).toISOString().slice(0, 10);
const shiftYears = (date, years) => {
  const [y, m, d] = date.split('-').map(Number);
  const day = m === 2 && d === 29 ? 28 : d; // Feb 29 has no twin most years
  return `${y + years}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
};

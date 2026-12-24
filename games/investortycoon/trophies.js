// Investor Tycoon's trophies: pure rules over an account's picture (no DOM), tested in tools/investorTycoon.test.ts.
// Nearly every trophy is earned by something real in the ledger (a deposit, a purchase, a sale, time held), so a
// pushed entry is what unlocks it. Each is { group, icon, name, how, has }.
// The accounts opened with a five-part portfolio (a growth stock, an energy stock, a dividend fund, Treasury bills and the
// whole market), so the thresholds start above it: the opening portfolio wins nothing by itself, and the trophies point
// at the next steps (more depth in each kind, new kinds, deposits, patience, dividends, learning).

// What kind of thing a well-known fund is. A ticker not listed here is a plain 'fund' when the market file says it is
// an ETF, and otherwise a 'stock'; accounts.json can name others in `classes` ({ "TICKER": "bond" }).
const FUNDS = {
  broad: ['VOO', 'SPY', 'IVV', 'SPLG', 'VTI', 'ITOT', 'SCHB', 'SCHX', 'VV'],
  bond: ['BND', 'AGG', 'SCHZ', 'TLT', 'IEF', 'SHY', 'GOVT', 'VGIT', 'VGSH', 'BSV', 'BIV', 'LQD', 'VCIT', 'HYG', 'TIP', 'VTIP', 'MUB', 'SGOV', 'BIL', 'VBIL', 'BNDX'],
  world: ['VXUS', 'IXUS', 'VEA', 'IEFA', 'EFA', 'VWO', 'IEMG', 'EEM', 'VT', 'VEU', 'SCHF'],
  small: ['IWM', 'VB', 'IJR', 'SCHA', 'VBR', 'VTWO'],
  dividend: ['SCHD', 'VYM', 'VIG', 'DGRO', 'DVY', 'SDY', 'NOBL'],
  property: ['VNQ', 'SCHH', 'IYR', 'XLRE'],
  gold: ['GLD', 'IAU', 'GLDM', 'SLV'],
  tech: ['QQQ', 'QQQM', 'VGT', 'XLK'],
};

export function classOf(ticker, market, overrides = {}) {
  if (overrides[ticker]) return overrides[ticker];
  for (const [kind, list] of Object.entries(FUNDS)) if (list.includes(ticker)) return kind;
  return market.tickers?.[ticker]?.type === 'ETF' ? 'fund' : 'stock';
}

/** Cash paid in from outside (not quest rewards, not dividends): the total, how many times, and in which months. */
export function deposits(accounts, today) {
  const ins = accounts.flatMap((a) => a.cash ?? []).filter((c) => c.date <= today && !c.quest && c.amount > 0);
  return { total: ins.reduce((s, c) => s + c.amount, 0), count: ins.length, biggest: Math.max(0, ...ins.map((c) => c.amount)), months: new Set(ins.map((c) => c.date.slice(0, 7))) };
}

const DEPOSIT_TIERS = [[10, '🪵', 'Wood'], [25, '🪨', 'Stone'], [50, '🟤', 'Copper'], [100, '⚙️', 'Iron'], [250, '🟡', 'Gold'], [500, '🟢', 'Emerald'], [1000, '💠', 'Diamond'], [2500, '🟣', 'Obsidian'], [5000, '⬛', 'Netherite']];
const WORTH_TIERS = [[1500, '🏠', 'Homesteader'], [2500, '🏡', 'Landowner'], [5000, '🏰', 'Baron'], [10000, '👑', 'Tycoon'], [25000, '🗼', 'Magnate'], [50000, '🌆', 'Mogul'], [100000, '🌍', 'Six Figures'], [250000, '🏔️', 'Quarter Million']];
const usd = (n) => '$' + n.toLocaleString('en-US');

/**
 * Every trophy for one player. `utma`/`trump` are valueAccount views, `accounts` the two raw ledger accounts,
 * `done`/`paid` the sets of finished and paid quest ids, `questCount` how many quests exist.
 */
export function trophiesFor({ utma, trump, accounts, market, today, classes, done, paid, questCount, rewardsPaid }) {
  const lots = [...utma.holdings, ...trump.holdings];
  const bought = accounts.flatMap((a) => a.lots ?? []).filter((l) => l.date <= today);
  const outs = accounts.flatMap((a) => a.cash ?? []).filter((c) => c.date <= today && !c.quest && c.amount < 0);
  const sold = [...utma.realized, ...trump.realized];
  const divs = [...utma.dividends, ...trump.dividends];
  const divTotal = divs.reduce((s, d) => s + d.amount, 0);
  const dep = deposits(accounts, today);
  const total = utma.total + trump.total;
  const growth = utma.unrealized + trump.unrealized;
  const oldest = lots.reduce((m, h) => Math.max(m, h.held), 0);
  const shares = lots.reduce((s, h) => s + h.shares, 0);
  const perTicker = {};
  for (const h of lots) perTicker[h.ticker] = (perTicker[h.ticker] ?? 0) + h.shares;
  const tickers = Object.keys(perTicker);
  const kinds = new Set(tickers.map((t) => classOf(t, market, classes)));
  const funds = tickers.filter((t) => classOf(t, market, classes) !== 'stock');
  const worthIn = (kind) => lots.filter((h) => classOf(h.ticker, market, classes) === kind).reduce((s, h) => s + h.value, 0);
  const invested = lots.reduce((s, h) => s + h.value, 0);
  const opened = bought.reduce((m, l) => (l.date < m ? l.date : m), today); // the account's first day
  const starters = new Set(bought.filter((l) => l.date === opened).map((l) => l.ticker));
  const later = (accounts[0]?.lots ?? []).filter((l) => l.date > opened && l.date <= today); // purchases: the UTMA's, since grants into the Trump Account are not bought
  const best = lots.reduce((m, h) => Math.max(m, h.basis ? h.gain / h.basis : 0), 0);
  const worst = lots.reduce((m, h) => Math.min(m, h.basis ? h.gain / h.basis : 0), 0);
  const buyMonths = new Set([...bought.filter((l) => !l.fromCash).map((l) => l.date.slice(0, 7)), ...dep.months]);
  const out = [];
  const add = (group, icon, name, how, has) => out.push({ group, icon, name, how, has: !!has });

  // What you own
  add('Collection', '📚', 'Stacker', 'Own 5 shares of the same thing', Object.values(perTicker).some((n) => n >= 5));
  add('Collection', '🥚', 'A Dozen', 'Own 12 shares in all', shares >= 12);
  add('Collection', '🖐️', 'Quarter Century', 'Own 25 shares in all', shares >= 25);
  add('Collection', '🧱', 'Half Century', 'Own 50 shares in all', shares >= 50);
  add('Collection', '🧺', 'Many Baskets', 'Own 7 different tickers', tickers.length >= 7);
  add('Collection', '🎒', 'Collector', 'Own 10 different tickers', tickers.length >= 10);
  add('Collection', '🗃️', 'Curator', 'Own 15 different tickers', tickers.length >= 15);
  add('Collection', '📦', 'Fund Collector', 'Own 4 different funds', funds.length >= 4);
  add('Collection', '🇺🇸', 'Whole Market', 'Have $500 in funds that track the whole US market or the S&P 500', worthIn('broad') >= 500);
  add('Collection', '📜', 'Bond Baron', 'Have $250 in bond or Treasury bill funds', worthIn('bond') >= 250);
  add('Collection', '🌐', 'World Traveler', 'Own an international fund', kinds.has('world'));
  add('Collection', '🐜', 'Small but Mighty', 'Own a small-company fund', kinds.has('small'));
  add('Collection', '🌳', 'Dividend Orchard', 'Have $250 in dividend funds', worthIn('dividend') >= 250);
  add('Collection', '🏘️', 'Landlord', 'Own a real estate fund', kinds.has('property'));
  add('Collection', '⛏️', 'Gold Miner', 'Own a gold or silver fund', kinds.has('gold'));
  add('Collection', '🤖', 'Tech Wizard', 'Own a technology fund', kinds.has('tech'));
  add('Collection', '⚖️', 'Balanced', 'Keep a cushion: a fifth or more of your investments in bond or Treasury bill funds', invested > 0 && worthIn('bond') >= invested / 5 && kinds.size >= 2);
  add('Collection', '🎨', 'Full Palette', 'Own 6 different kinds of investment', kinds.size >= 6);

  // Cash deposited, counted over the whole life of the account
  add('Deposits', '🪙', 'Saver', 'Deposit cash into your account', dep.count >= 1);
  for (const [amount, icon, tier] of DEPOSIT_TIERS) add('Deposits', icon, `${tier} Saver`, `Deposit ${usd(amount)} in all`, dep.total >= amount);
  add('Deposits', '🎁', 'Big Deposit', 'Deposit $100 or more in one go', dep.biggest >= 100);
  add('Deposits', '🎉', 'Huge Deposit', 'Deposit $500 or more in one go', dep.biggest >= 500);
  add('Deposits', '✋', 'Five Deposits', 'Make 5 deposits', dep.count >= 5);
  add('Deposits', '🗓️', 'Dozen Deposits', 'Make 12 deposits', dep.count >= 12);
  add('Deposits', '📅', 'Regular Investor', 'Deposit or buy shares in 3 different months', buyMonths.size >= 3);
  add('Deposits', '🌗', 'Half-Year Habit', 'Deposit or buy shares in 6 different months', buyMonths.size >= 6);
  add('Deposits', '🌕', 'Year-Round', 'Deposit or buy shares in 12 different months', buyMonths.size >= 12);

  // Net worth
  for (const [amount, icon, name] of WORTH_TIERS) add('Net worth', icon, name, `Reach ${usd(amount)} net worth`, total >= amount);

  // Patience
  add('Patience', '💎', 'Diamond Hands', 'Hold a share for 30 days', oldest >= 30);
  add('Patience', '🛡️', 'Iron Will', 'Hold a share for 100 days', oldest >= 100);
  add('Patience', '⏳', 'Long-Term Legend', 'Hold a share for more than a year', oldest > 365);
  add('Patience', '🗿', 'Stone Patience', 'Hold a share for 2 years', oldest >= 730);
  add('Patience', '🐉', 'Ancient One', 'Hold a share for 5 years', oldest >= 1826);
  add('Patience', '🧊', 'Steady Hands', 'Keep holding something below what you paid for 30 days or more', lots.some((h) => h.gain < 0 && h.held >= 30));
  add('Patience', '⛈️', 'Storm Rider', 'Keep holding something that is down 10% or more', worst <= -0.1);

  // Growth
  add('Growth', '🌱', 'In the Green', 'Have a paper gain overall', growth > 0);
  add('Growth', '🌿', 'Sprout', 'Have a holding that is up 10%', best >= 0.1);
  add('Growth', '🌲', 'Tall Tree', 'Have a holding that is up 25%', best >= 0.25);
  add('Growth', '✌️', 'Double Up', 'Have a holding that has doubled', best >= 1);
  add('Growth', '💯', 'Hundred Up', 'Have $100 of paper gains', growth >= 100);
  add('Growth', '🚀', 'Thousand Up', 'Have $1,000 of paper gains', growth >= 1000);

  // Dividends
  add('Dividends', '💰', 'Payday', 'Receive your first dividend', divs.length >= 1);
  add('Dividends', '🧾', 'Dividend Machine', 'Collect 5 dividend payments', divs.length >= 5);
  add('Dividends', '🏭', 'Dividend Factory', 'Collect 12 dividend payments', divs.length >= 12);
  add('Dividends', '🍎', 'First Harvest', 'Earn $10 of dividends in all', divTotal >= 10);
  add('Dividends', '🧃', 'Juicy', 'Earn $50 of dividends in all', divTotal >= 50);
  add('Dividends', '🍯', 'Honey Pot', 'Earn $100 of dividends in all', divTotal >= 100);
  add('Dividends', '♻️', 'Recycler', 'Buy a share with the cash in your account', bought.some((l) => l.fromCash));

  // Deals
  add('Deals', '🛒', 'Deal Maker', 'Buy shares after the day your account opened', later.length >= 1);
  add('Deals', '🧭', 'New Territory', 'Buy a company or fund you did not start with', later.some((l) => !starters.has(l.ticker)));
  add('Deals', '📉', 'Dip Buyer', 'Buy more of something for less than you paid before', bought.some((l) => bought.some((o) => o.ticker === l.ticker && o.date < l.date && l.cost / l.qty < o.cost / o.qty)));
  add('Deals', '🏷️', 'First Sale', 'Sell a share', sold.length > 0);
  add('Deals', '🎯', 'Profit Taker', 'Sell a share for more than you paid', sold.some((r) => r.proceeds > r.basis));
  add('Deals', '🐢', 'Patient Seller', 'Sell for a long-term gain (held more than a year)', sold.some((r) => r.longTerm && r.proceeds > r.basis));
  add('Deals', '🌾', 'Loss Harvester', 'Sell a share at a loss, which can lower your taxes', sold.some((r) => r.proceeds < r.basis));
  add('Deals', '💸', 'Cash Out', 'Take money out of your account: it is yours, after all', outs.length > 0);
  add('Deals', '🔓', 'Vault Grows', 'Your locked Trump Account grows past $500', trump.total >= 500);

  // Learning
  add('Learning', '📖', 'Scholar', 'Complete a quest', done.size >= 1);
  add('Learning', '🎓', 'Student', 'Complete 5 quests', done.size >= 5);
  add('Learning', '🧠', 'Thinker', 'Complete 10 quests', done.size >= 10);
  add('Learning', '🔮', 'Mastermind', 'Complete 20 quests', done.size >= 20);
  add('Learning', '🗝️', 'Loremaster', 'Complete 35 quests', done.size >= 35);
  add('Learning', '🌠', 'Grandmaster', 'Complete 50 quests', done.size >= 50);
  add('Learning', '🏛️', 'Oracle', 'Complete 75 quests', done.size >= 75);
  add('Learning', '🦉', 'Sage', 'Complete every quest', done.size >= questCount);
  add('Learning', '🤑', 'Reward Banked', 'Have a quest reward paid into your account', paid.size >= 1);
  add('Learning', '💵', 'Paid to Learn', 'Earn $10 of quest rewards', rewardsPaid >= 10);
  add('Learning', '🏅', 'Professor', 'Earn $25 of quest rewards', rewardsPaid >= 25);
  add('Learning', '🎖️', 'Dean', 'Earn $50 of quest rewards', rewardsPaid >= 50);
  add('Learning', '💯', 'Hundred-Dollar Mind', 'Earn $100 of quest rewards', rewardsPaid >= 100);
  return out;
}

const addDays = (day, n) => new Date(Date.parse(day + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);

/**
 * The first day each trophy was held, for the Hall of Trophies' first-to-claim race: { name: 'YYYY-MM-DD' }.
 * `wonOn(day)` gives the names of the trophies held on that day. Replaying every day of years of history would be
 * slow, so it looks every `step` days and on each `events` day (a trade, deposit, dividend, logged quest), and only
 * where a new trophy turns up does it go back day by day to find the first one. A trophy held only between two
 * looks and lost again (a price spike) can be missed; the events catch everything a ledger entry unlocks.
 */
export function firstClaims(wonOn, start, today, events = [], step = 7) {
  if (!start || start > today) return {};
  const looks = new Set([start, today, ...events.filter((d) => d >= start && d <= today)]);
  for (let d = start; d < today; d = addDays(d, step)) looks.add(d);
  const claims = {};
  let prev = null;
  for (const day of [...looks].sort()) {
    const fresh = wonOn(day).filter((n) => !(n in claims));
    if (fresh.length && prev) {
      for (let d = addDays(prev, 1); d < day; d = addDays(d, 1)) {
        const held = new Set(wonOn(d));
        for (const n of fresh) if (!(n in claims) && held.has(n)) claims[n] = d;
        if (fresh.every((n) => n in claims)) break;
      }
    }
    for (const n of fresh) claims[n] ??= day;
    prev = day;
  }
  return claims;
}

/**
 * The first day each trophy was won since the game began on `start` (the day the players were given it): a fresh
 * start, so nothing they already had counts. `opening` names the trophies already held when the game began: one of
 * those is not won by holding on to it, only the first day it is held again after a day without it (In the Green after
 * a dip). `wonOn(day)` gives the names held that day. Replays every day, so `start` should be the game's launch.
 */
export function freshClaims(wonOn, start, today, opening = []) {
  if (!start || start > today) return {};
  const had = new Set(opening);
  const claims = {};
  for (let d = start; d <= today; d = addDays(d, 1)) {
    const held = new Set(wonOn(d));
    for (const n of had) if (!held.has(n)) had.delete(n);
    for (const n of held) if (!had.has(n) && !(n in claims)) claims[n] = d;
  }
  return claims;
}

/**
 * Medals from every player's claims ({ player: { name: day } }): { name: { player: 'gold' | 'silver' } }. The earliest
 * day wins gold (players who claim it on the same day share gold); everyone who claims it later gets silver.
 */
export function medalsFor(claims) {
  const out = {};
  const names = new Set(Object.values(claims).flatMap((c) => Object.keys(c)));
  for (const name of names) {
    const days = Object.entries(claims).filter(([, c]) => name in c).map(([p, c]) => [p, c[name]]);
    const first = days.reduce((m, [, d]) => (d < m ? d : m), days[0][1]);
    out[name] = Object.fromEntries(days.map(([p, d]) => [p, d === first ? 'gold' : 'silver']));
  }
  return out;
}

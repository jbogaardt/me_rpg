# Investor Tycoon

A single read-only page (`index.html`, no build step) where three young investors (Robert, Charles, Elisabeth) watch their **real** custodial accounts as a retro game. The aim is engagement and education (junior high to high school level) and a transparent view of assets they legally own. Unlike Me RPG, the look here is retro on purpose (pixel font, block art): the owner asked for it for this audience.

## The data, and what must never be in it

The repo and site are public. `accounts.json` holds only what the owner chose to publish: first names, and per account (`utma`, `trump`) the **lots** (`ticker`, `qty`, `cost`, `date`, optional `fromCash`), **sales** (`ticker`, `qty` in shares as of the sale date, `proceeds`, `date`) and **cash** entries (`date`, `amount`, optional `note`, optional `quest`). Never add account numbers, surnames, birth dates, brokers or anything else identifying; `tools/investorTycoon.test.ts` refuses unknown lot fields. The owner places every real trade and then pushes the matching entry; the page never trades.

- A lot is assumed paid for from outside (a gift straight into a share) unless `fromCash` is true, in which case its cost comes out of the account's cash.
- A quest reward is paid by adding a cash entry with `"quest": "<quest id>"`; the page then shows that quest as paid on every device. The player brings a **proof of completion** (`showProof`: who, which quest, the day, and that exact ledger line, with a copy button to send it). It is an honour-system receipt, since a page with no server cannot sign anything; the owner is the check.
- `rules` holds the tax year's kiddie-tax numbers (`shield`, `childRate`, `parentRate`): update them each year. `watch` is the Market tab's list.

## Everything else is calculated

`market.json` (daily closes, dividends, splits per ticker) is written by `tools/investorTycoon.ts` (`npm run tycoon:market`) from Yahoo's public chart feed; the deploy workflow runs it on push and on a weekday schedule after the close, and a failed fetch keeps the committed file. After adding a ticker or a lot, run it and commit the result so the committed fallback covers it.

`ledger.js` is the pure maths (tested in `tools/investorTycoon.test.ts`): market value at the last close on or before the day, split-adjusted share counts, dividends swept to cash on the ex-date for shares held then, first-in-first-out sales with long-term after 365 days, money put in, the daily history, the tax estimate and levels. A ticker with no public price (a grant not yet trading) is carried at cost and labelled. The game's "today" is `market.asOf`, not the device's clock.

**Tax** is a teaching estimate, never advice: income for the year (dividends plus realized gains) against the shield, then the child's rate, then the parents' rate, and the same schedule with paper gains added for "if you sold everything today". Keep the wording honest (estimate, the Allfather files the return) and the Trump Account text general (locked until 18, tax when money comes out).

## The game layer

Tabs: Kingdom (net worth, block pile scene, milestone, chart), Vault (lots, dividends, cash, the Trump Account chest), Tax Dragon, Quests (lessons with a quiz, `QUESTS` in `index.html`, each with a cash `reward` the owner pays, plus the compounding Time Machine), Market (watch list and a trade ticket to show the Allfather) and Trophies. **The Allfather** (how the kids know the owner) teaches every quest: a pixel figure (`drawElder`) whose mouth moves while his words type out (`typeOut`), who cheers at a right answer and shakes his head at a wrong one, with a small moving picture per quest (`PICTURES`). All of it stands still under reduced motion, and a tap finishes a sentence. XP rewards learning and patience more than account size (`picture`). Many trophies come straight from the account's transactions (a second purchase, an ETF by `market.json`'s `type`, a sale, a harvested loss, a withdrawal as a negative cash entry), so a pushed ledger entry is what unlocks them. A finished quest and a trade ticket (buy, sell, add money, take money out) each end in a message to **copy or share** (`sendHtml`/`wireSend`) and text to the owner; no phone number is ever on the page. Only quest progress is stored on the device, under `investortycoon:quests:<player>` (quest id to the day it was finished); `#<player id>` opens a hero directly.

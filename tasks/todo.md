# TODO

Active sprint for the Market Analysis Agent.

> **Scope:** [ADR 0010](../docs/adr/0010-trading-loop-center.md) (2026-12-22). The owner's options trading loop (find, decide, manage, review) is the center, and new work names the stage it serves. The research dashboard ([ADR 0003](../docs/adr/0003-pivot-equity-research.md)) is kept working, not extended. Free data plus the owner's tastytrade account; code computes, the model writes; citation discipline non-negotiable.
>
> **Product shape:** [ADR 0004](../docs/adr/0004-visual-first-product-shape.md) — visual-first, delta-driven. Multi-year history rendered as charts; LLM commentary stays short. **Not** chasing Morningstar-depth analyst narrative.
>
> **Surface shape:** [ADR 0005](../docs/adr/0005-symbol-centric-dashboard.md) — pivot from "click Generate → static report" to **symbol-centric dashboard** (`/symbol/:ticker`) with adaptive layouts. Same backend; new frontend architecture.

## Next: the app's front door (2026-12-22)

**Why:** the owner finds the sidebar messy, sees nothing without looking up a ticker, and has no options analysis for the indexes. All three come from one cause: the navigation still assumes the research product that ADR 0010 moved off the center.
- **The home page** says "Research any ticker".
- **Search and every watchlist row** open the research dashboard.
- **The options page's only link** sits on that dashboard, and shows only once a report is built, which an ETF does badly (no 10-K, no earnings). `/options/SPY` and `/options/QQQ` work, and the snapshot has stored their IVs since November, but nothing links to them.

**Against OptionCharts** (its SPY overview, expected move, max pain, skew and open interest pages, read 2026-12-22): we already compute most of its figures. The gaps are a summary panel at the top of the page, averages over time, the year's IV low and high, and every expiry rather than the ten or so the report reads.

**Rules:** each step serves the loop's find or decide stage (ADR 0010); where there's a backend, it goes first, as its own PR. The main chunk is 93.3 KB of its 100 KB, and `/` is in it, so Today loads lazily or reads a small summary with a schema of its own; the options schemas stay out of the main chunk.

1. [x] **Navigation** (frontend only; `feature/trading-nav`). *Done 2026-12-22: as below, except that the nav keeps "Trades" (the page is "Your trades"), and Today, Walls and Research › Companies arrive with their own steps.*
   - **The sidebar in three groups:**
     - Trade: Today, Options, Walls, Positions, Journal;
     - Watchlist: one list, with Recent folded into search;
     - Research: Companies, Compare, Lenses, quieter and at the bottom.
     Compare loses its pair detail ("AAPL vs MSFT").
   - **Search and watchlist rows open the options page,** with research as the second choice.
   - **Options in the nav** opens the last options ticker, else SPY.
   - **The symbol page's Options link** shows before the report is in, and when it fails.
   - **The phone's bottom bar and More sheet** follow the same groups.
   - **An amendment to ADR 0010:** the home page and the navigation follow the loop.
   - **Browser tests** for the sidebar and the phone bar.
2. [x] **Walls: open interest by strike over a window of expiries** *(done 2026-12-23: the backend `feature/oi-by-strike`, #186; the page `feature/walls-page`, #187; the options and positions pages' walls on the same ceiling-and-floor definition, `feature/walls-ceiling-floor`, #188. The plan's per-expiry checkboxes became one picker for a single expiry beside the chips: with three tickers listing different expiries, one list of boxes per ticker crowded the page.)* (the owner's pick, 2026-12-22, after comparing optioncharts.io's NVDA open interest page; backend `feature/oi-by-strike`, then the page `feature/walls-page`):
   - **The page** (`/walls`, lazy, under Trade): SPY and QQQ always, plus NVDA or any ticker. One window picker drives every chart.
     - **The window:** expiries chosen by days to expiry, in calendar days as optioncharts.io counts DTE. Chips for ≤1D, ≤7D, ≤30D and >30D, plus a checkbox per expiry tagged with its days and weekly or monthly (`expiryKind`). The chart adds up the open interest of every expiry chosen.
     - **Each chart:** vertical bars, strike along the bottom, calls and puts side by side, a dashed line at the price; calls, puts or both. Every chart spans the same percentage around its own price, so the price line and the walls line up across tickers. The charts stack full width, not in columns.
     - **Above each chart, a sentence written in code:** "N contracts open in the window, most calls at $X, most puts at $Y, put/call Z", with max pain when the window holds one expiry.
     - **Below it:** the contracts with the most open interest, and the totals.
   - **The walls as a ceiling and a floor:** the call wall is the strike above the price with the most calls open, the put wall the strike below it with the most puts.
     - The options page's walls today are the strikes with the most gamma exposure across all strikes, which puts both on the price for a near expiry (NVDA 135 and 135 on Dec 23).
     - The options page switches to the new definition so the two pages agree. Its gamma figures (net exposure, the flip) stay as they are.
   - **The data, stored nightly** (an amendment to ADR 0008, and a migration): open interest changes once a day. The nightly run already reads every expiry of `OPTIONS_FULL_CHAIN_SYMBOLS` (QQQ, SPY, NVDA) for the whole-chain totals.
     - It also stores each expiry's open interest by strike, for strikes within 30% of the price; the PR measures the row size. Rows are insert-only, like the snapshots.
     - The page reads the stored rows, so it loads at once and makes no Yahoo calls. They also give a history of how each expiry's walls and max pain moved, day by day.
     - A ticker the run doesn't cover is read from Yahoo on demand (one call per expiry in the window, under the options rate limit), or added to the list.
     - With the owner key, a Live switch reads tastytrade's every-expiry chain (all strikes, out to 120 days), never stored.
   - **A known gap:** Yahoo's chain leaves out some far strikes. For NVDA's Dec 23 expiry it listed about 250,000 contracts against optioncharts.io's 306,000. The 240 and 245 calls (about 35,000) were missing, which is why optioncharts.io named $245 as the strike with the most calls. The strikes Yahoo lists matched to the contract (the 170, 150 and 145 calls) or within 2%. The page says the data is Yahoo's.
   - **Checked by hand on 2026-12-22:** our max pain matched optioncharts.io's on all 11 NVDA expiries the options page reads, and on SPY's next-day expiry.
3. [x] **Today, the home page** (`feature/today`) *(done 2026-12-23: the backend #189, the options report's previous close for the day's change, IWM in the snapshot and the alarm judging a ticker from its first stored session; the page #190. The expected move is the options page's headline one, to the expiry nearest 30 days, rather than the next monthly, so the two pages agree; the IV tile is the options page's percentile)*:
   - **Index cards for SPY, QQQ and IWM:** price change, IV30 against RV20, IV rank, and the expected move to the next monthly expiry. Each opens its options page.
   - **A positions line** with the owner key.
   - **The research search** moves to Research › Companies.
   - **Data:** from routes that exist, plus the previous session's close on the options report for the day's change (none had it). IWM joins `OPTIONS_SNAPSHOT_SYMBOLS` (fly.toml) so its IV history starts.
   - **Cost:** each card is an options report read, cached 15 minutes. A cold one spends one of the hour's 60 options lookups, so a visit costs at most three. If that's too many, read the cards from the stored snapshot instead.
4. [x] **Key stats on the options page,** shaped like OptionCharts' overview (backend `feature/options-key-stats`, then the page) *(done 2026-12-23: the backend #191, the stock's day and year from the quote Yahoo already sends with the chain (no call of its own), each stored session's volume, each expiry's net delta; the page #192. Left, as later items: every listed expiry from Yahoo on demand (the table covers the expiries the report reads, and with the owner key every expiry to 120 days at tastytrade's quotes, which has no volume), and the Today cards' extra figures. The 52-week IV with dates is in the owner's IV history panel; the key stats use our stored IV30, labelled with its span until it holds a year)*:
   - **IV:** IV30, rank, percentile, HV, and the 52-week IV low and high with their dates (tastytrade's daily IV with the owner key; our snapshot once it holds a year);
   - **Open interest and volume:** totals, put/call, calls and puts, each against its 30-day average. `option_oi_totals` stores volume already; its route returns open interest only;
   - **The stock:** day range, open, volume and its average, 52-week range, dividend yield (one Yahoo call);
   - **Every expiry as a table:** volume, open interest, put/call, IV, expected move, max pain, net gamma and delta exposure. Yahoo costs one call per expiry (SPY lists about 40), so the table is read on demand, or from tastytrade's every-expiry route with the owner key;
   - **The Today cards** then show the same figures.
5. [x] **The watchlist screener,** on Today: the item in the four features below. *(Done 2026-12-23, started at the owner's word before their check of tastytrade's IV rank against tastytrade's app, which stays open in `tasks/owner-todo.md`. Backend #193: `GET /v1/owner/screener`; the table on Today #194.)*
6. [x] **Index options** (an amendment to ADR 0008), once the owner says whether they trade SPY and QQQ only, or SPX and NDX too. *(2026-12-23: SPY and QQQ only, ADR 0008 amended. Three PRs: (A) the macro calendar from BLS's and the Fed's schedules, verified, and `GET /v1/options/{symbol}/macro` with each event's move, `feature/macro-events`, #195; (B) the VIX curve in the market overview, `feature/vix-curve`, #196; (C) the page: an events panel and the VIX points on SPY's term structure, `feature/macro-page`, #197. Done 2026-12-23.)*
   - **Macro events in place of earnings:** CPI, the jobs report and FOMC days inside each expiry, with the implied move over each, as `options_earnings` does for a report. CPI and the jobs report come from FRED's release calendar; FOMC from the Fed's published schedule, kept as a dated list like `UNSCHEDULED_CLOSURES`.
   - **The VIX term structure** (VIX9D, VIX, VIX3M from Yahoo) beside the index's own.
   - **SPX and NDX,** if traded: European, cash-settled, some settled at the open. Held to expiry leaves index options out today.

**Later, from the OptionCharts comparison:** the probability distribution drawn from the smile, one contract's price and IV history (tastytrade, owner only), and unusual activity for one ticker (volume against open interest per contract).

**Can't be had:** a market-wide unusual-activity scanner (Yahoo's limits; tastytrade's terms forbid collecting across the market), and open interest history before November 2026.

## In progress: four cleanups (2026-12-22)

The owner asked for the four things Claude could do without them, one PR each, in this order, each merged once CI is green and the AI review's real findings are fixed.

1. [x] **Browser tests for the pages without one** (`test/more-page-checks`): `/`, `/compare`, `/lens`, `/lens/:id` and `/demo`, at both sizes, and what they and a look at the screenshots found (the lens charts scrolling on a phone with no keyboard way in, capitals and "MCAP" on the compare page, cited chips cut off).
2. [x] **Options cleanups** (`fix/options-followups`), left by the options edge-case review:
   - the daily snapshot stores `earnings_calendar.next_report_date`, the date the page shows, not the calendar's raw date (new rows only: a stored row is never updated);
   - an extra expiry costs two Yahoo calls, not three (a chains-only fetch: yfinance reads the list of expiries before any one);
   - the page stops computing the snapshot's raw-quote detail, which it throws away;
   - `_Built.parts` gets a type.
3. [x] **#176's three lows** (`fix/backup-lows`): a restore from a file cut short exits non-zero; the parser checks the number columns' types; the batching test counts statements. And tick `tasks/owner-todo.md` §6's first copy (taken 2026-12-22: 143 rows, complete).
4. [x] **Split the five service modules past 400 lines** (`refactor/split-services`): `ten_k.py` (770), `research_orchestrator.py` (664), `research_derived.py` (561), `fundamentals.py` (542) and `earnings.py` (443), by responsibility. Reports stay identical, so `REPORT_VERSION` stays; imports keep working through the old module names where tests or callers use them.

The buybacks vs dividends lens stays in the backlog below (the owner's choice, 2026-12-22).

## In progress: readability (2026-12-22)

The owner: "the overall picture of the dashboard is good, but the detail and the readability is not as good as I thought it would be". Screenshots of every page (made-up data) put most of the text at 10–11 px, in spaced monospace capitals. The plan: the type system once, then each page, then phones.

1. [x] **The type scale** (`feature/readable-type`): `text-label` and `text-caption`, nothing under 12 px (the browser tests check it), monospace for figures and tables.
2. [x] **A pass per page**, starting with the one the owner uses most:
   - [x] **Options** (`feature/options-readability`): plain names first for 25Δ skew, IV30 against RV20 and put/call OI (the jargon in the ⓘ); the cone's table wraps each date and range onto two lines; the earnings bars are grey on a grey band with no values.
   - [x] **Positions** (`feature/positions-readability`): the legs table and the payoff chart's marks are still monospace words.
   - [x] **Journal** (`feature/journal-readability`): the tables (what works, held to expiry, the positions) set their row labels in monospace.
   - [x] **Dashboard** (`feature/dashboard-readability`): the peer scatter spends a large box on four points with small labels; the holes under short cards, the hero's abbreviations and the insider figures came up on the way.
   - [x] **Home, compare, lenses and the demo's list** (`test/more-page-checks`): browser tests first, since none had one; see the cleanups above.
3. [x] **Phones** (`feature/phone-layout`): the 64 px icon rail took about 15% of a phone's width on every page; a bottom bar and a More sheet instead.
4. [x] **ADR 0010** (the trading loop at the center): accepted 2026-12-22 (`docs/adr-0010-trading-loop`), with CLAUDE.md, the README, the design doc and architecture.md following it. Readability work on the research pages counts as upkeep when it applies a rule every page meets.

## Open after ADR 0010 (2026-12-22)

- [ ] **What a visitor sees** (the owner's pick; ADR 0010 lists four ways): rebuild the demo's reports on a schedule, put the options page in the demo from stored data only, a sample-data mode of `/positions` and `/trades` from made-up figures, or README screenshots (done: `npm run screenshots`). The pick goes in an amendment to ADR 0010.
- [x] **tastytrade's IV30 against ours** (Claude, metadata only; found and settled 2026-12-24, `fix/iv-like-for-like`). *Our IV30 is right; tastytrade's is another measure.* The snapshots were fresh (the Dec 23 close, method 2). At the money, one contract's IV worked out from tastytrade's own bid and ask matched ours from Yahoo's within half a point for SPY, QQQ and NVDA, and our call and put IVs agreed. tastytrade's own per-option IVs split around ours (its call higher, its put lower by the same 1 to 5 points: another forward). Its IV30, IV index and per-expiry IVs ran 2 to 10 points above our at-the-money ones, and its IV30 above Cboe's VIX and VXN, so they aren't at-the-money figures; its docs don't define them. The probe now checks at the money, like for like, and the pages say which IV is whose. The original note: the probe, run after the grant was renewed, found tastytrade's 30-day IV more than 2 points from our latest snapshot for NVDA, QQQ and SPY. First rule out the cheap causes: a stale or missing snapshot (the trigger's last run, the method version the probe reads), or a different session's close. Then the gap's size and sign as bands only (within 2, 5, 10 points; ours higher or lower), never tastytrade's values. A real difference would then be method (their constant-maturity IV against our variance-interpolated ATM one), and the key stats and Today show both, so it needs saying on the page. The owner's own IV30 check (step 4 of the 2026-12-19 plan) waits on this.
- [x] **Run the probe once in a session** (Claude): its at-the-money line "ours from its quotes within 1 point of ours from Yahoo's" answers only while Yahoo has bids (it said "can't tell" at 03:00 ET on 2026-12-24). The other two at-the-money lines answered: tastytrade's averaged IV within a point of ours, yes; its call and put within a point of each other, no. *Done 2026-12-24 at 13:07 ET, the half day's close, with SPY's options trading until 13:15: all three at-the-money lines as expected. Ours from tastytrade's quotes within a point of ours from Yahoo's: yes. tastytrade's averaged IV within a point of ours: yes. Its call and put within a point of each other: no (its own forward). Its IV30 within 2 points of our at-the-money IV30: no for NVDA, QQQ and SPY, as expected of its own measure. Quotes real-time (median 0.2 s), IVs as fractions; tastytrade's mids inside Yahoo's 15-minute-old spreads 3 of 10, as expected seven minutes after the stock's close.*
- [ ] **Is Yahoo's open interest always a session late?** (Claude, from stored rows only; after Dec 29's evening run.) On Dec 24, 20:30 ET, tastytrade's open interest (REST and DXLink alike, dated that day) differed from Yahoo's on 29 of 30 strikes near SPY's price, 30 of 30 near QQQ's and 3 of 3 near NVDA's, mostly higher. Yahoo's was unchanged on every unexpired strike (about 6,700 across the three) from Dec 23's evening read to Dec 24's 13:00 read. Per-strike rows only go back to Dec 23, so one pair of sessions can't tell a holiday slip from a standing lag. Count the strikes whose stored open interest changes from Dec 24 to Dec 28 and from Dec 28 to Dec 29 (`option_oi_strikes`, unexpired expiries). If Yahoo changes once a session, it's a day behind tastytrade, and the options page, the walls page and the stored rows should say which session's close their open interest stands at (OCC publishes each morning the open interest as of the last close). If it skipped only Dec 24, note it and close this.
- [ ] **The research side's monthly check** (Claude): `uv run python scripts/smoke.py AAPL --skip-13f` against the live providers, since nobody opens the dashboard and CI mocks them. First: January 2027. A scheduled demo rebuild would take this over.
- [x] **`AGENTS.md`, `.agents/`, `.codex/`** (untracked): `AGENTS.md` was a 2026-11-13 copy of CLAUDE.md that still described the research assistant. *Done 2026-12-22 (`chore/untracked-tidy`): `AGENTS.md` is a committed pointer to CLAUDE.md; `.agents/` and `.codex/` (Codex's copies of the Claude skills and reviewer), `frontend/ux-out/` and `docs/screenshots/` stay on the owner's machine, ignored by git.*

## In progress: four features from the owner's trading (2026-12-20)

ADR 0010's order of work. Step 6 of the plan below, picked together: the owner chose all four candidates, one for each stage of a trade. The order follows the plan's rule that nothing is built on figures nobody has checked: the journal matched tastytrade to the cent, while the live pages wait on the owner's checks (step 4). Each is two PRs, backend then page. Nothing here is stored or sent to a model; the owner's trades stay out of prompts.

1. [x] **Held to expiry** (done 2026-12-20; now: the journal and Yahoo's daily closes only). For each option position closed early, what it would have made held to its expiry, beside what it made, so the Journal shows whether early exits help.
   - [x] **Backend** (#163, deployed 2026-12-20 as release v143): `held_to_expiry.py` and `GET /v1/owner/trades/held-to-expiry`.
     - **Which positions:** closed in full by trades (`ended_by` "closed"), with a computed P&L and the opening cash known. One that reached its expiry, or was assigned or exercised, was held already and isn't listed.
     - **The figure:** the opening cash (its fees in) plus each leg's value at the expiry day's close: an option's intrinsic value times 100 shares, a stock leg's shares at the close. No fee at expiry is assumed, and an in-the-money option counts as settled for cash at the close.
     - **The close in the position's terms:** Yahoo's close is adjusted for every split since, so it's multiplied by the splits after the position opened. The same rule covers a split before or after the expiry.
     - **Left out, with the reason:** legs on different expiries (calendars and diagonals: the far leg's value needs a past IV); an index option (it settles on an index print, some at the open); an adjusted option, whose root isn't its underlying (its deliverable isn't 100 shares); no close for the expiry day; Yahoo unreadable for the underlying.
     - **Not yet:** an expiry whose session hasn't closed (`market_calendar.session_close`, 1 pm on half days), or today's close not yet out.
     - **Yahoo:** one daily history per underlying, from the earliest opening, fetched in memory and never written to `candles` (that would store a list of every ticker traded). On its own thread, one call at a time, a deadline, at most 40 underlyings a read, kept in memory a few hours. Logged as counts, not tickers.
     - **No database connection** during the fetch: `list_trades` already rolls back before it decrypts.
   - [x] **Page** (#164, merged 2026-12-20): a Journal panel following the underlying filter: what the positions closed early made against what holding would have, how many holding would have beaten, each position as a pair, and what's not yet or left out, with why.
   - [x] **Low, from its security review:** the pinned FastAPI writes a non-finite float as `null`, not an error, so every owner schema's `float` can go out null if a guard is missed (`owner_positions.finite_number`'s docstring still says NaN makes a response unserialisable). Held to expiry refuses one in its schema (`allow_inf_nan=False`); the other owner schemas could do the same. *Done (`fix/logged-lows`): every owner schema refuses one, through a shared base.*
2. [x] **Pre-trade check** (after step 4; done 2026-12-24, #198 and #199): in the strategy builder, the fees estimated from the owner's own history as a share of max profit, how often five years of moves went past the breakevens, a report before expiry, and the owner's record on that structure and ticker.
   - Started 2026-12-23. All in the page, no new route: the figures come from what the page already reads or can share (the options report, the macro panel's query, the five-year prices the positions page reads, the trades journal). A "Before you trade" row of tiles under the builder's summary, at the strategy's mid prices (else the natural ones).
   - [x] **PR A, the market's side** (#198, merged 2026-12-24) (no owner key): how often the stock's moves over the sessions left to this expiry, over five years of closes, would have left the strategy in profit, beside the chance the options price (one definition with the positions page's, moved to `lib/past-moves.ts`); and what's scheduled before the expiry: the next report with the move the options price for it, or for a fund the CPI, jobs and FOMC days with theirs (the macro panel's own query, so no second read).
   - [x] **Low, from #198's review** *(fixed 2026-12-24, `fix/pretrade-unpriced`)*: when no leg can be priced (no quote at mid or at the natural price), the whole check goes, though the report or the macro events before the expiry need no strategy price. They could stay, with the odds left out.
   - [x] **PR B, the owner's side** (#199) (owner key; `/v1/owner/trades`, in memory only, `gcTime: 0`): the fees to open and close at the owner's average per contract over the last year's option fills, as a share of the max profit; and the owner's record on the structure (named from the legs as `trade_structures` names it, credit or debit from the prices) and on the ticker, from the journal's positions closed in full (`groupPositions`, so the Journal tab and the builder agree).
3. [x] **Watchlist screener** (after step 4; done 2026-12-23, #193 and #194, the front-door plan's step 5): one table across the watchlist from one tastytrade market-metrics call (IV rank and percentile, IV against HV), an expected move from the IV and days to the next report. Live, in memory. It goes on the Today home page (the front-door plan above, step 5).
4. [x] **Roll and manage** (after step 4; done 2026-12-24, #200, #201 and #202): what rolling a held position out an expiry or to other strikes would credit or cost at live quotes, and a digest of positions near a short strike, a wall or a report.
   - Started 2026-12-24, in three PRs: only the roll needs the backend.
   - [x] **PR A, the digest** (page only; #200): at the top of `/positions`, the holdings worth a look, each with why, from what the cards already read (the same query keys, so no extra request): a short strike in the money or within a one-sigma move by its expiry (the expiry's at-the-money IV, else the leg's live IV), the price within a normal day's one-sigma move of the call or put wall (the held expiry's chain), a report before the first expiry (`earningsBefore`). Walls and reports only for the first 10 holdings, which have that context; the digest says so.
   - [x] **PR B, the roll's backend** (#201): `GET /v1/owner/options/{symbol}/roll/{expiry}?strikes=`: tastytrade's listed expiries, the expiry's listed strikes and live quotes (bid, ask, mark, IV, delta) for up to 8 strikes asked, from the nested chain `owner_live_chain` already keeps. The live chain's rows are the 30 nearest the money, so a held strike further out could be missing there. Memory only, owner key.
   - [x] **PR C, the roll panel** (#202) on each position card: pick a later expiry (tastytrade's) and the strikes (the same, or moved), and see what closing the held legs and opening the new ones credits or costs at mid and at the natural price, the days it adds, and the new breakevens.

## Browser tests: what's next (2026-12-20)

#165 added Playwright and axe for the sign-in screen, the trades journal and the options page.

- [x] **A test for the dashboard** (`test/dashboard-e2e`): `/symbol/ACME` with every card and `/demo/ACME` as a distressed name, from a made-up report (`e2e/report.ts`). axe doesn't check chart text, which is why #165 couldn't see the two charts, so `expectHealthy` checks it now. It found the percentile and sentiment dots' labels unread by screen readers; fixed.
- [x] **Make `Frontend — Browser Tests (Playwright)` a required check** (the owner's call, in branch protection), once it has run green on a few PRs. *Done 2026-12-21 by Claude, after green runs on #165–#168: counted only from GitHub Actions, like the other four.*
- [x] **Low, from #165's review (#16):** `scrollRegion` makes a box focusable whether or not it scrolls, so at a wide window each chart is a tab stop with nothing to scroll. Setting `tabIndex` only while the box overflows (a `ResizeObserver`) would drop them; axe asks only that a box that does scroll can be reached. *Done (`fix/logged-lows`): `watchScrollRegions` sets the stop as the box measures, and the browser tests check each box.*

## Done: a less noisy AI review, measured and closed (2026-12-19 to 2026-12-20)

**Outcome:** the review stays as it was. Four changes and one cost cut were measured, and none improved it; what came out is the measuring itself (the labels, the grader, the replays) and reviews skipping their own data files. The details are below and in the changelog.

**Why:** since #146 the DeepSeek review raised 81 findings and 13 held (16%), under docs/workflow.md §8's line of one in five. Over the last five PRs (#154–#158) it was 5 of 40. Each one that misses costs a check against the code and a reply. The 13 that held were mostly test gaps and wording, and none of the 13 PRs had a bug found later.

**Why the 68 missed** (graded from the replies on #146–#158):

| Cause | Count | Example |
|---|---|---|
| Rests on code outside the diff: a helper, the server's Pydantic types, a Zod default, the file's imports, the base config | 21 (31%) | "`os` isn't imported" (#152), "a date could be malformed" for a Pydantic `date` (#157) |
| A behaviour the code's comments or the PR say is intended | 13 (19%) | "fees count only the closed parts" (#154), the rule since #131 |
| Misreads the code in the diff | 13 (19%) | "the box isn't clamped" (#152), "`>=` overwrites the date" for a strict `>` (#156) |
| Wrong about a library or tool | 8 (12%) | five Zod 4 Mini claims (#150), Vitest's `clearMocks` (#151) |
| No concrete failure, or garbled | 7 (10%) | "nothing here is a bug", "wait, concretely…" |
| Wrong about a test | 4 (6%) | "the test doesn't pin it" for a test a planted fault failed (#156) |
| Arithmetic slip | 2 (3%) | the geometry of a label (#152) |

Two things that don't help: agreement between passes (three-pass findings missed as often as one-pass ones), and the severity labels (a wording slip came back "high", #158).

**What to change, each aimed at a cause, each measured before it stays:**

1. **A labelled set and a replay that grades itself** (no change to the review). The 81 findings go into a file with held or not and the cause, from the replies' `Held:`/`Didn't hold:` lines and their reasons. `scripts/ai_review_eval.py` gets an arm for the branch's review and matches its findings to the labelled ones (path, line within 5, words in common). What doesn't match is graded by hand against the code, as now. First, replay today's review twice over #146–#158 to see how much two runs of the same review differ, since the review isn't deterministic.
2. **A gate in code** (misreads, garbled, arithmetic: about 32%; tried and dropped, below):
   - **A quote:** each finding quotes the line it rests on, and one whose quote isn't in its part is dropped.
   - **A traced failure:** `failure` must give the values the input takes through the quoted lines.
   - **Self-contradiction:** a finding that contradicts itself ("wait", "nothing here is a bug", "okay to omit", "unreachable") is dropped.
   - **Severities defined:** high only for a wrong figure shown, data lost, a security hole or a crash on a path the code reaches.
   - **Shown in the comment:** the comment says how many findings the gate dropped, so nothing vanishes unseen.
3. **The code the diff leans on** (outside the diff: 31%). Each part also gets, within a budget of about 20K characters:
   - the changed files' imports;
   - the definitions of the names its changed lines import or call (a Python helper by `ast`, a TS export by its `export` line);
   - the Pydantic and Zod types the changed code reads;
   - the library versions (`pyproject.toml`, `package.json`), with a rule that a finding resting on a library's behaviour names the version it assumes;
   - a rule that values the shown types rule out aren't failures.
   Standard library only, as the script is now.
4. **Intended behaviour** (19%): a behaviour a comment beside the code or the PR description says is intended is a decision. It's raised only when it breaks a project rule. Kept only if the replay shows it suppresses no real finding.

**The baseline** (step 1, 2026-12-20): today's review, as CI runs it, replayed three times over #146–#158 (`scripts/ai_review_replays/`):
- **Real findings re-found**, confirmed by hand: 8, 2 and 2 of 13, about 4 on average. The grader's raw matches said 10, 5 and 3, but wording alone also paired a few different findings about one file.
- **Known misses repeated** (the grader's matches): 29, 31 and 26.
- **New findings,** not graded yet: 47, 40 and 54.
- **So the review is mostly chance.** The same diff gets different findings on each run, and one review on a PR is one draw. The first bar below, "keep 11 of 13", assumed a replay would reproduce the original findings, and it doesn't.

**What counts as better** (revised on the baseline): each change runs three times over #146–#158, like the baseline. It stays if, on average:
- it re-finds at least as many real findings as today's review (about 4 of 13, confirmed by hand);
- it repeats at most half as many known misses (about 14 a run, against 26–31);
- of 20 of its new findings drawn at random and graded by hand, at least 35% hold (today's real reviews: 17%);
- it uses at most 1.5 times today's tokens.

A change that misses any of these is dropped. A run costs a few cents on `deepseek-flash`, most of it served from DeepSeek's cache.

**As PRs**, each with its replay table in the changelog:
- [x] (1) the labelled set and the self-grading replay, with today's baseline run three times (`chore/ai-review-labels`);
- [x] (2) the gate: **tried and dropped** (2026-12-20, the owner's call on the bar). Three replays each, real findings confirmed by hand:

  | | Today's review | Full gate | Filter only |
  |---|---|---|---|
  | Real findings re-found (of 13) | 8, 2, 2 (mean 4) | 1, 1, 0 (mean 0.7) | 4, 5, 3 (mean 4) |
  | Known misses repeated, a run | mean 29 | mean 23 | mean 28 |
  | Findings a run | 76–86 | 61–64 | 77–89 |

  - **Full gate:** a quoted line checked against the diff, a traced failure, severities defined, findings that walk themselves back dropped. The stricter prompt made the model hold back real findings with the noise. The quote check itself dropped 2 findings in three runs: the model quotes real lines and misreads them anyway.
  - **Filter only:** the self-contradiction filter on today's prompt. It cost no real findings (none of the 13 in the labels either) but dropped only 3–7 findings a run, far from halving the misses.
  - **Records:** both are kept in `scripts/ai_review_replays/`.
- [x] (3) the context: **tried and dropped** (2026-12-20, the owner's call). Each part got its files' imports, the definitions its added lines used and the types they named (12K characters), and the shared prefix got the library versions.
  - **What it did:** it removed the misses it could disprove. "`os` isn't imported" came back in 0 of 3 runs, against 3 of 3, and "`average_days` has no default" in 0 of 3, against 2. But the review filled the room with other findings.
  - **With a cap of 4 findings a part and pass,** both kinds fell together.

  | | Today's review | Context | Context, cap 4 | One pass |
  |---|---|---|---|---|
  | Real findings re-found (of 13) | 4.0 | 3.3 | 2.0 | 1.3 |
  | Known misses repeated, a run | 29 | 28 | 25 | 17 |
  | Findings a run | 76–86 | 80–100 | 61–75 | 24–45 |
  | Tokens read a run | about 760K | about 850K | 835K | 248K |
- [ ] (4) the intent rule: **not tried.** It restricts the review as step 2 did, and every restriction measured cut real findings along with the noise.
- [x] **One pass instead of three,** as a cost cut: a third of the tokens and of the findings to answer, but a third of the real findings, at worse odds (about 1 real to 13 misses, against 1 to 7). The owner kept three passes.
- **What was learned:**
  - the review holds about one real finding to seven misses, and the same diff gets different findings on every run;
  - telling it to hold back cuts real findings with the noise, and so does a lower cap;
  - context removes the misses it disproves, but the review raises others in their place;
  - so each finding is still checked against the code at the line, and the replies' `Held:`/`Didn't hold:` lines keep the labels growing.
- **Kept:** the labels, the grader and the replay records (`scripts/ai_review_replays/`, seven files) stay, to measure any later change the same way. The review now skips its own data files (`ai_review_shards.GENERATED_PATTERNS`).

## In progress: what the trade history shows beyond its total (2026-12-19)

The owner asked what their trades can tell them beyond gains and losses: "what can make us improve". Three panels on the Journal, each following the underlying filter. All of it is worked out from the positions the journal already lists: it's never stored, never sent to a model (the owner's trades stay out of prompts), and it states facts, not advice or grades. Positions closed in full count, so a partly closed position's split fees and months, which need the server, don't come in. One panel at a time, in the owner's order:

1. [x] **Scorecard** (#156): the average win against the average loss, and the win rate those sizes break even at beside the one achieved (bars and a meter); the average per position, profit factor, largest win and loss, longest losing run, and the deepest fall of the running total, with when. A sample under 10 positions says so.
2. [x] **What works and what doesn't** (`feature/journal-what-works`; #156's low, the break-even label clamped away from its mark near an end, fixed in it too): results grouped by structure, underlying, days to expiry when opened, time held, time of day opened and weekday. Each group shows its trades, win rate, total and average P&L, and a group under 5 trades is marked as a small sample.
3. [x] **Habits** (`feature/journal-habits`; #157's lows 9 and 11, the bar read aloud and a tie named "the least", fixed in it too): losers held longer than winners; the next trade's size and result after a loss; the share of premium lost on losers against what was made on winners; early exits against expiries; fees on small trades.

- [x] **What works' time of day on NYSE's half days** (#157's review, low): `openedSession` assumes a 16:00 close, so a fill after a half day's 13:00 close is bucketed "midday" or "afternoon", not "outside regular hours". Options can't open then (13:00, or 13:15 for index options), so only an extended-hours stock fill reaches it. The fix needs the half days in the page: `market_calendar.early_closes` is the backend's list. *Done (`fix/logged-lows`): `lib/market-calendar.ts`, held to the backend's rule by `early-closes.golden.json`.*

## In progress: the plan after the snapshot fix (2026-12-19)

**Where it stands:** everything planned is built. What isn't done: none of the owner-only pages has been checked against tastytrade, `/trades` and its Journal answer 503 because `OWNER_VAULT_KEY` isn't set, the snapshot has two known gaps, and the public repo has no Dependabot alerts or branch protection. Nothing points to a next feature yet. No research report has been generated since 2026-11-15: the options and owner pages are what get used.

**Goal for this stretch:** check what shipped, close the snapshot's gaps and tighten the public repo's settings, then pick the next feature from the owner's own trading.

**Order:** steps 1 and 2 now; step 3 next; steps 4 and 5 run in parallel on the owner's side; step 6 waits on step 4, so nothing gets built on top of figures nobody has checked.

1. **Confirm the Fly trigger** (Claude, no PR):
   - [x] Mon 21 Dec, after 22:00 UTC: `fly logs -a market-analysis-iv-trigger --no-tail` shows the call writing the session (`HTTP 200`, `written` 4). *Done:* the 22:07 UTC run (5:07 pm New York) stored the 21 Dec session for all 4 targets, nothing skipped, failed or deferred, and the whole-chain totals for 3, in 14 s. That was the trigger's first storing run.
   - [x] The IV Snapshot workflow is green: since the run at 05:43 UTC on 19 Dec. 15 Dec left its three sessions at the midnight after 18 Dec's session, not on 22 Dec as first noted.
2. **The AI review's numbers** (Claude, no PR): `python scripts/ai_review_stats.py --since 135`.
   - [x] **Ran 2026-12-19** over the seven PRs reviewed since #135 (#136–#141, #144):
     - **Cost:** 2.1 reviews and about 67K tokens a PR (62K read, 5K written), against #128–#131's 10 reviews and 790K.
     - **Real problems found:** 3.1 a PR, against about 25. None was missed and found later. `/pre-pr-check` now catches the common kinds before the review sees them.
     - **Share that held:** 22 of 103 findings (21%), and 7 of 58 over the last four PRs (12%). That's at or under docs/workflow.md §8's line of one in five, so the review's noise is the thing to rethink.
     - **Rounds and tokens:** fix rounds stayed at three or fewer, and tokens follow the diff's size rather than creeping up.
3. **PR `fix/snapshot-gaps`** (Claude, test first; the security review's lows from #144):
   - [x] **A bad ticker setting stops the app at start-up and names the entry** (a settings validator, like `_owner_key_is_strong`). Until now `parse_symbols` dropped a malformed entry in `OPTIONS_SNAPSHOT_SYMBOLS` or `OPTIONS_FULL_CHAIN_SYMBOLS` (`^VIX`, an 11-letter typo) without a word, from the run and the alarm alike. A test reads `fly.toml`, so a typo fails CI before it can stop the deployed machine.
   - [x] **Unscheduled closures:** a dated list in `market_calendar` (`UNSCHEDULED_CLOSURES`), counted as holidays, so the run doesn't key the day before's quotes on a day with no market and the alarm doesn't fire for one. It starts in 2022, when all the calendar's rules hold: 2025-01-09 so far. Deployment §8 has the line: add a closure to the list when NYSE announces one.
   - [x] `/pre-pr-check`, then the AI review loop *(#146)*.
4. **The owner checks what shipped** (owner; the steps are in `tasks/owner-todo.md` §3–4). Claude can't see tastytrade's values, so these checks are the owner's. A figure that's off comes back as a bug report: the ticker, the figure, and roughly how far off it is in percent.
   - [x] `OWNER_VAULT_KEY` (deployment §11), so `/trades` and its Journal work. Then fill the copy, compare its count with tastytrade's history, and check a few closed trades' realized P&L. *(Done 2026-12-19: the count matched, and the Journal's realized total matched tastytrade's to the cent. The Journal's summary became tiles and a chart, #152.)*
   - [ ] `/positions` against tastytrade's app: marks, quantities, Greeks.
   - [ ] The Live switch's bids and asks, the every-expiry open interest, and the IV history panel.
   - [ ] IV30 for QQQ, SPY and NVDA against a broker, like with like: the at-the-money call's and put's IVs averaged at the expiry nearest 30 days, within about a point (tastytrade's own IV30 and IV index are another measure, 2026-12-24); and two strategies in the builder against a broker's analysis tool.
   - [ ] Unlock the second PC, and check that the password manager entry synced.
5. **The public repo's settings** (owner's decisions, a few clicks each; Claude writes any file they need):
   - [x] **Dependabot alerts** *(on since 2026-12-19)*: off, and the repo is public (security.md A06 says to turn them on then). Turn on alerts first: version-update PRs would fail `tests/test_dockerfile_deps.py`, since they don't regenerate `requirements.txt`.
   - [x] **Branch protection on `main`** *(since 2026-12-19)*: a PR with the four CI checks green, no approvals, no bypass. The browser tests became the fifth on 2026-12-21.
   - [x] **Delete the old IV Snapshot runs:** the runs before 2026-12-18 have public logs that name tracked tickers (`gh run delete`). *Done 2026-12-21 by Claude: all 49 runs before #144 (2026-11-15 to 2026-12-18) deleted; the 3 since stay, and they log counts only.*
   - [x] **`/docs` and `/openapi.json`:** *(closed in production 2026-12-22, `chore/ops-and-showcase`)* open in production (security.md A05: "revisit before public launch"), and the demo is public now. Keep them or close them. The owner routes are already left out of the schema.
   - [x] **`docs/screenshots/`:** *kept on the owner's machine and ignored by git (2026-12-22): the mockups' news rows credit made-up headlines to real outlets, so they stay out of the public repo. The README screenshots come from `npm run screenshots`.*
6. **Pick the next feature** *(picked 2026-12-20: the four features at the top, the first built now on checked figures only)* (together, after step 4): the owner lists what they still go to another site, or tastytrade's app, for when they trade. Claude turns the top item into a plan here, with an ADR if it changes the product's shape, as two PRs: backend, then page. The older ideas stay open below: the buybacks vs dividends lens, the options follow-ups, Phase 6.

## In progress: Dependabot's first alerts (2026-12-19)

Dependabot's first scan found 82 open alerts: 8 critical, 31 high, 39 medium and 4 low. 37 are in libraries production runs, 45 in development tools. Three PRs, production first:

1. [x] **Backend, production libraries** (#148, deployed 2026-12-19 as release 128: production's packages match the lock, and 26 alerts closed):
   - `fastapi` 0.115 → 0.168, which brings Starlette 0.38 → 1.11 (five alerts); `lxml` 5.3 → 6.2; `python-dotenv` 1.0 → 1.2; every sub-library to its latest release.
   - **The image installs the lock's hashed export** (`requirements.txt`), the owner's choice, replacing the Dockerfile's own pin list. Production had differed from the lock on 34 of 65 packages. The two critical alerts (`certifi`, `anyio`) were already fixed live, while Starlette's weren't.
   - **The `no-store` middleware reads `scope["path"]`.** On production's Starlette a crafted Host header dropped the header from owner responses.
2. [x] **Frontend, production libraries** (#149, #150):
   - [x] **React Router 6.30 → 7.18** (`fix/frontend-deps`): seven of the eight alerts. Four of them, the high one among them, are fixed only in 7. Version 8 needs React 19. `react-router-dom` goes, since 7 folds it into `react-router`. No route takes its target from the URL (the sign-in redirect reads router state), so the open-redirect alerts had nothing to work with here. The main chunk is 96.68 KB (was 90.74).
   - [x] **Zod 3 → Zod 4 Mini** (`fix/zod-mini`), a PR of its own (the owner's choice). The main chunk went down to 93.26 KB, and every exported schema parsed as Zod 3 did in a side-by-side run, except two datetime forms Pydantic never writes: Zod 4's standard build adds 13 KB to the main chunk (110 KB, over the 100 KB limit), and Mini's functions shake out what's unused. Four schema files, about 350 calls. The alert (a huge failing array exhausting memory) needs attacker-controlled input to a schema, and ours only check our own backend's answers.
3. [x] **Development tools** (`chore/dev-tools`; `npm audit` finds nothing in the frontend): Vite 7, Vitest 4, happy-dom 21, ESLint 9 (flat config) and the rest of `frontend/package-lock.json`'s dev alerts, plus `pytest` 9, which needs a newer `pytest-asyncio`. Also `requires-python = ">=3.11.5"`: the lock keeps `soupsieve` 2.10 for Python before 3.11.5 (six alerts) though nothing runs one (3.11.15 locally, 3.11.18 in production, the latest 3.11 in CI). And #150's low: the datetime test covers `SourceSchema` only, not the report schemas that share `IsoDateTime()`.

## Done: the IV snapshot's trigger

- **The IV snapshot's trigger (2026-12-18, ADR 0008 amended):** GitHub fired the snapshot's cron 4 to 24 hours late and 9 of 23 sessions were lost. One PR (`fix/snapshot-trigger`):
  - [x] `GET /v1/options/snapshots/coverage`: configured tickers missing from each of the last sessions whose evening is over (from the midnight after it).
  - [x] `scripts/snapshot_trigger.sh` for a Fly machine scheduled hourly: calls at 22:00 UTC Mon–Fri and 00:00 and 02:00 UTC Tue–Sat, always exits 0, never prints the secret.
  - [x] `iv-snapshot.yml` becomes the backup and the alarm: it fails only on a lost session.
  - [x] Docs: the ADR's amendment, deployment §8, security A01/A07, architecture, CLAUDE.md rule, changelog, lesson.
  - [x] **Lows from the security review, older than this PR:** moved to the plan above (step 3, and step 5 for the old runs).
  - [x] **Live since 2026-12-19** (#144 merged 00:15 UTC): a manual workflow run stored the 18 Dec session and the alarm named 15 Dec (QQQ, SPY, NVDA) as lost; it went green at the midnight after 18 Dec's session, when 15 Dec left the window. The trigger app `market-analysis-iv-trigger` holds the shared secret (its digest matches the API's); the one-off check answered `HTTP 200`; scheduled machine `080e65dec92628` runs hourly, and its first run logged `not due at 01:00 UTC on weekday 6`.
  - [x] **Confirm Monday 21 Dec:** moved to the plan above (step 1).
- **Overnight 2026-11-16** (the owner asleep, and asked Claude to decide): small fixes (#137), then tastytrade PR C (IV history, live), then options PR 5 (every expiry, live). All merged (#137–#141).
- **tastytrade PRs A–D** are merged (#116–#119, #130, #138–#139, #131).

## Plan — after Phase 5 (2026-11-13)

A review on 2026-11-13 found the roadmap exhausted: every phase was shipped or deferred, and the candidates list had no goal ordering it. **Goal for this stretch:** close the oldest open diligence gap (valuation against the company's own history) and make the product something a person other than the owner can see. Order: A → A2 → B → C, then D. One PR per workstream.

### A. Cleanup ✅ *(#92, merged 2026-11-13)*

- [x] **Remove the 501 stubs** — `/v1/analysis`, `/v1/reports/daily/latest`, `/v1/forecasts/{symbol}`: the routers, their mounting, the route-auth test's exemption, the doc rows.
- [x] **Remove the unreachable Recharts path** — `SectionChart`, `lib/featured-claim.ts` and the `recharts` dependency. Every section the backend builds has a dedicated card (`CARD_SECTIONS` covers all nine titles in `SECTIONS_BY_FOCUS`), so the chart could never load. `ReportRenderer` stays as a plain claims table for a section that has no card yet: the next backend section shows up there until its card lands.
- [x] **Live eval from GitHub** — `.github/workflows/live-eval.yml`, started by hand. ADR 0004 says the live golden eval gates report changes; until now it only ran on a laptop.
- [x] **Docs** — the per-PR history moves from CLAUDE.md to `docs/changelog.md`; completed phases move from this file to [archive-phases-1-5.md](archive-phases-1-5.md); test counts and bundle sizes are stated once each (`docs/testing.md`, `frontend/README.md`) instead of in six files; stale statements fixed (design_doc tools table and risks row, dogfood item #4).
- [x] **A cyclical through the dashboard** — XOM, 2026-11-13, on a local stack. The layout rules held (XOM is profitable today, so a cyclical in a trough is still untested). It found three data problems, logged as #18–#20 in [dogfood-2026-11.md](dogfood-2026-11.md) and planned as A2.

Owner actions (they need an account or a decision):

- [x] **`FRED_API_KEY` on Fly** — set by the owner 2026-11-13. Reports cached before it keep an empty Macro section until they rebuild (the version bump in A2 does that).
- [x] **`DEEPSEEK_API_KEY` as a GitHub Actions secret** — set 2026-11-13; the Live Eval workflow ran on `main` the same day, 5 of 5 at factuality 1.000.
- [x] **`docs/screenshots/`** (the Strata mockups the archive links to) is untracked: commit it or delete it. *(Kept locally and ignored by git, 2026-12-22.)*
- [x] **Branch protection on `main`.** *(Done 2026-12-19: the 2026-12-19 plan, step 5.)*
- [x] **AI PR review on DeepSeek** *(#97)* — the Claude Code Action needed an `ANTHROPIC_API_KEY` that was never set, so it passed having reviewed nothing. `scripts/ai_review.py` sends the diff to DeepSeek with the `DEEPSEEK_API_KEY` secret already set for the Live Eval and keeps one PR comment.

### A2. Fixes from the XOM check ✅ *(#93, merged 2026-11-13)*

These change report content, so they come before B, which builds on the same SEC history.

- [x] **Successor registrants** (dogfood #18) — SEC publishes no machine-readable link between a new holding company and the registrant it replaced, so `app/services/sec_registrants.py` keeps the links by hand (XOM so far). The EDGAR provider merges filings across the chain and the XBRL series fill earlier years from the predecessor.
- [x] **Share-count fallback** (#22, found while checking the fix) — Exxon stopped tagging a diluted share count after 2013, which cut its annual history to three years; the combined and basic counts now fill those years.
- [x] **A tool that returns nothing is not "ok"** (#18) — `tool_calls_audit` says `empty`, and the dashboard lists empty and failed tools under the header ("Not in this report: …").
- [x] **Split the `oil_gas` peer group** (#19) — `integrated_oil` (XOM, CVX, SHEL, BP, TTE) and `oil_gas_producers` (COP, OXY, EOG, DVN, FANG).
- [x] **One basis for gross margin** (#20) — the Quality claim is the latest quarter of its own history; Yahoo's trailing figure is a separate Valuation claim that the peer comparison and the scatter use.
- [x] **`REPORT_VERSION` 3**; XOM added to the golden set (six cases).

### B. Valuation against the company's own history ✅ *(#94, merged 2026-11-13)*

ADR 0004 called "is this expensive versus its own history" the most-cited gap; the Valuation card compared only against peers.

- [x] **Year-end multiples** — `fetch_annual_history` also prices each fiscal year (`app/services/valuation_history.py`): the close on the year's last trading day over that year's diluted EPS, revenue per share and FCF per share. Built into the existing tool, not a new one, so one SEC read serves both. Loss years have no earnings multiple; a multiple above 200 is left out; banks get no cash-flow multiple.
- [x] **Claims** — the three series in the Valuation section, plus derived claims: the median of each, today's trailing multiple as a premium or discount to it, and today's price-to-free-cash-flow.
- [x] **Prose and thesis** read them through the existing claim lines. Both prompts gained a rule that a fiscal-year figure is named by its year, after the first report called one "today". `REPORT_VERSION` 4.
- [x] **ValuationCard** — "Against its own history": one small chart per multiple, each on its own scale, the median as a reference line, today at the end of the line. A year more than four times the median is named instead of drawn.
- [x] **Data checks** on KO, NVDA (splits), AAPL (September year end), JPM (bank), RIVN (losses) and XOM (predecessor registrant).

### C. Make it showable *(C2 and C3 merged as #95)*

- [x] **C1 README screenshots** *(2026-12-22: the dashboard, options, positions and the journal from the browser tests' made-up data, `npm run screenshots`; Playwright saves them full size, so nothing needed capturing by hand)* — hero + analyst view, one full dashboard, the capex lens.
- [x] **C2 Public read-only demo** — `/demo` and `/v1/demo/*`: the latest stored report and stored prices for the tickers in `DEMO_SYMBOLS`, never a generated report or a provider call. Off unless the setting is non-empty; production lists AAPL, NVDA, KO, JPM, RIVN and XOM.
- [x] **C3 Rate limit** — production `RESEARCH_RATE_LIMIT_PER_HOUR` 30 → 10, not the 3 first planned: generation still needs the secret, and 3 would stop the owner rebuilding more than three tickers an hour after a report-version bump.
- [x] **After the merge:** open each demo ticker once while signed in, so its report is built at the current version. The demo shows whatever is stored, and a ticker with nothing stored doesn't appear. Done at `REPORT_VERSION` 8 on 2026-11-15; repeat after each version bump.

### D. After those (unordered)

- [x] **More lenses** *(#103)* — the lens takes a metric (`lens_catalog.py`), and the megacap group has stock-based compensation and R&D lenses beside capex. Checked against SEC first: SBC is tagged by all seven companies every year 2015–2025; R&D by all but Amazon, which reports technology and infrastructure spending instead, so the R&D lens leaves it out and says so.
- [ ] **Buybacks vs dividends lens** — deferred by ADR 0010 (no research extensions); not built: Amazon and Tesla tag neither, Alphabet and Meta started dividends recently, and a missing value can't be told apart from a zero. Needs a rule for "no tag means $0" checked company by company. A trailing-12-month point for the partial year is the other open lens idea.
- [x] **Insider activity** *(#96)* — `form_4.py` rewritten into `fetch_insider_activity`: officer and director purchases and sales over six months, 10% holders apart, the share sold under 10b5-1 plans, the top traders; an Insider Activity section (`REPORT_VERSION` 5) and a full-width card. `holdings_13f.py` stays unsurfaced: 13F holdings are quarterly and 45 days stale, a weaker signal than Form 4s; decide again if someone asks who the big holders are.
- [x] **Predecessor registrants for older reorganizations** *(#98)* — checked against SEC: DIS (← TWDC Enterprises 18, 2019), CI (← Cigna Holding, 2018) and AVGO (← Broadcom Ltd, 2018 ← Avago, 2016) now link back and get their eleventh annual point (2015). The gap was one year, not the whole history: a new registrant's first 10-K carries a few years back. CHTR needed nothing (the ticker resolves to the registrant with 10-Ks back to 2000); LIN neither (the Praxair–Linde share-count jump cuts its history at 2019 whichever registrant holds it).
- [x] **Split modules past the 400-line convention when next touched** *(the five below split 2026-12-22, `refactor/split-services`; still past 400: `edgar` 538, `dxlink` 461, `form_4` 444, `macro` 437, `holdings_13f` 433, `tastytrade_probe` 429, `research_tool_registry` 427, for when they're next touched)* — `research_orchestrator.py`, `ten_k.py`, `earnings.py`, `fundamentals.py` and `research_derived.py` (the last grew past 500 lines with the own-history claims). The Yahoo retry went into its own `yahoo_info.py` rather than grow `fundamentals.py`; peers still read Yahoo's `info` without it.

Still deferred, triggers unchanged: Phase 6 (segment and geography mix; needs a filing-level XBRL parser), the 4.6.B compare narrative, the Sonnet comparison run of the golden eval.

## Plan — options analysis (2026-11-15, [ADR 0008](../docs/adr/0008-options-from-free-snapshots.md))

**Goal:** serve the owner's options workflow (directional buys, verticals, iron condors) from free yfinance chains, on a separate `/options/:ticker` page. No free source keeps option IV history, so a daily snapshot starts first: every day missed is lost. One PR each, in order; each merged on the owner's go-ahead.

- [x] **PR1 — start collecting** *(#109)*: `market_calendar`, `options_math`, `options_chain`, `options_metrics` (method version 1), migration 0004, `options_snapshots`, `POST /v1/options/snapshots`, `.github/workflows/iv-snapshot.yml`, `OPTIONS_SNAPSHOT_SYMBOLS=QQQ,SPY,NVDA`. Owner: set the `API_BASE_URL` variable and the `BACKEND_SHARED_SECRET` secret on GitHub (docs/deployment.md §8). Done when a manual run writes rows, IV30 is within about 2 points of a broker's, a weekend run reports `no_new_session`, and two scheduled sessions land.
- [x] **PR2 — report API** *(#110)*: split `earnings_calendar.py` out of `earnings.py` (announcement times, before/after the open); `options_analysis` (term structure, expected-move cone, earnings event move from bracketing expiries, past earnings moves, open interest by strike, put/call ratios, claims with units); `GET /v1/options/{symbol}` (≤ 30 KB, 15-minute cache, per-symbol lock, rate limit on misses) and `GET /v1/options/{symbol}/chain/{expiry}`; IV percentile from 63 sessions, rank from 126; `options_tracked` written on a successful view.
- [x] **PR3 — the page** *(#111)* `/options/:ticker` (lazy, not in the demo): expected-move cone, term structure by days to expiry, smile, open interest by strike, implied vs past earnings moves, chain table; a link on the symbol page.
- [x] **Half-day closes** *(#112)*: `market_calendar.early_closes` (3 July, the day after Thanksgiving, Christmas Eve, each when a session) close at 1 pm; quote times, `is_close`, time to expiry and the earnings timing follow. `METHOD_VERSION` 2, so the history ranks from the first version-2 session. Raised by the AI review of #111.
- [x] **PR4 — strategy builder** *(#113)*: long call/put, verticals, iron condor; payoff, breakevens, max profit/loss, risk-neutral probability of profit at mid and at the natural price. Templates only, never ranked.
- [x] **PR5 — cited AI read** *(#114)* on the page (claims → `synth_call` → `resolve_points(max_refs=None)`), cached per symbol and quote time; no advice, forecasts or strategy suggestions; numbers checked in code; a live eval (`suite=options`).
- [x] **Edge-case review** *(branch `fix/options-edge-cases`)*: nine bugs fixed (quote time in a session's first 15 minutes, DST in time to expiry, the intraday event move, a failed schedule cached a day, a traded report still flagged, past moves on a live bar, the spot fallback after the smiles, strikes of 0, a noisy smile's probability).
- [x] **Options follow-ups (from the review, not bugs):** the snapshot's stored `next_earnings` is the calendar's date, not `earnings_calendar.next_report_date`; fetching one more expiry costs three Yahoo calls where one would do (a chains-only `fetch_chain`); the page computes the snapshot's raw-quote detail and throws it away; `_Built.parts` is an untyped dict. *(Done 2026-12-22, `fix/options-followups`: the next expiry costs two calls, since yfinance reads the list of expiries first.)*
- [ ] **Known limits of the options read:** a bare number in any fact's name passes as a label, the direction guard can drop a correct point that uses a synonym, a headline's numbers carry no chip, and a report rebuilt with the same quote time keeps the earlier read. A report released during a session counts as traded from that session's open (the event move and the expiry flags go by the reaction date, not the release time).
- [ ] **Owner** *(in the 2026-12-19 plan, step 4)*: compare IV30 for QQQ/SPY/NVDA with a broker after a session's close (within about 2 points), and price two strategies in the builder against a broker's analysis tool. *(IV30 done 2026-12-24 by Claude on the server, at the money like for like: within half a point for SPY and QQQ, a point for NVDA. The strategies are in tasks/owner-todo.md §4.)*

## The AI review (2026-11-16, #135)

- [x] **Measure it after about five feature PRs** *(done 2026-12-19: the 2026-12-19 plan, step 2)*: run `python scripts/ai_review_stats.py --since 135` and compare with #128–#131. Tokens and real problems found per PR are the figures that compare; what to watch for is in docs/workflow.md §8. Report to the owner.
- [ ] **Lows left from #135's reviews:** a full review run again keeps the earlier findings in its state, so answered ones stay listed (capped at 60). A failed thinking request's tokens aren't counted.
- [x] **The positions page measures time to expiry from the clock** (#134's review; fixed in #137: the server sends `priced_at`). Outside a session it should run from the last close, as the options code does (`market_calendar`): a weekend understates a leg's time value in the what-if and payoff.

## Plan — a clearer options page, and positioning views (2026-11-15)

**Goal:** the owner finds `/options/:ticker` harder to read than OptionCharts, and the gap is mostly presentation. Each OptionCharts chart has a plain title, one sentence with the key numbers, a stats table, the price marked, and expiry labels with days and weekly/monthly. It also has positioning views we lack (largest open interest, max pain, gamma and delta exposure with walls), all computable by our code from Yahoo's chains and our IVs. Rules: code computes every figure, there are no sentiment labels, the GEX/DEX assumption is stated on the page, and the AI read is unchanged for now. One PR each, in order, before tastytrade PR B:

- [x] ~~**PR 1: the official close as the spot**~~ *(#120, closed)*: Yahoo's daily history close equals its price (NVDA Nov 13: both $162.85; another vendor shows $162.92), so there is nothing to switch to.
- [x] **PR 2: clarity pass (frontend)** *(#121)*: each panel's takeaway sentence, stats and ⓘ; the expiry picker's days and weekly/monthly (`expiryKind`); the price labelled on the open interest chart; the AI read showing each figure once (chips folded behind "Sources").
- [x] **PR 3: positioning (`options_positioning.py`)** *(#122)*:
  - per expiry: call/put totals, the top 10 open interest contracts, max pain, GEX and DEX by strike, net GEX/DEX, the call and put walls, the gamma flip (`options_math.gamma76`/`delta76`);
  - max pain and net GEX for every expiry the report reads;
  - charts and an across-expiries table.
- [x] **PR 4: whole-chain open interest for QQQ, SPY and NVDA** *(#123, review follow-ups #124, #125)*. The owner chose this over charting the snapshot's rolling 30/90-day window, which jumps as expiries roll. It adds `option_oi_totals` (migration 0005) and a second phase of the daily run (`OPTIONS_FULL_CHAIN_SYMBOLS`, best-effort), and the page charts it once two sessions exist.
- [x] **PR 5 (with tastytrade PR B): every expiry, live** (2026-11-16, two PRs). Owner only, never stored.
  - [x] **The route** *(#140)*: `GET /v1/owner/options/{symbol}/chain`. Every expiry out to 120 days, strikes within 15%, quotes and open interest over DXLink (checked on Fly: SPY's 4,816 contracts in about 3.5 s a session once subscribed 500 at a time). Each expiry runs through our own smile and summary code, and the positioning is added up across them.
  - [x] **The panel** *(#141)*: "Every expiry · tastytrade live" on the options page with the owner key, read on demand behind a button. The across-expiries table and the gamma exposure chart for the whole chain, with a sentence giving the chain's walls and flip.

## Plan — the owner's positions and an encrypted trade copy (2026-11-15, ADR 0009 amended)

**Goal:** a page of the owner's open positions with computed analysis (what the market prices, what history shows; no advice, no prompt), and a copy of their trades both of their PCs can reach. The owner chose an encrypted copy in Neon and a key their password manager syncs.

- [x] **PR 1 — the owner key** *(branch `feature/owner-key`)*: `require_owner` (`X-Owner-Key` on top of the shared secret, 404 unset, per-IP lockout), `GET /v1/owner/status`, CORS, the sign-in form's hidden username for password managers, deployment §10. **Owner:** make and import `OWNER_KEY`, save it in the password manager.
- [x] **PR 2 — `GET /v1/owner/positions`** *(branch `feature/owner-positions`)*: accounts and positions from tastytrade, OCC symbols parsed, live REST quotes (mark, IV, Greeks), grouped by underlying, 15 s in memory, never stored, accounts numbered 1, 2, ... and never named.
- [x] **PR 3 — the `/positions` page** *(branch `feature/positions-page`)*: the owner unlock form and key storage, then per underlying: legs, Greeks totals, payoff at expiry and today (Black-76 in TS, held to Python), what-ifs, the risk-neutral probability of profit, how often history moved that far, earnings in the holding period, max pain and walls.
- [x] **PR 4 — the encrypted trade copy and `/trades`** *(branch `feature/owner-trades`)*: `cryptography`, `OWNER_VAULT_KEY`, AES-256-GCM per row with the transaction id, key version and estimated-fee flag as associated data, migration 0006, sync on visit, CSV download.

## Plan — tastytrade, live and personal (2026-11-15, ADR 0009)

**Goal:** link the owner's funded tastytrade account and use it live: real-time quotes for the options page, market history (IV rank and percentile, years of daily candles), and the owner's own trades. **Within tastytrade's Open API terms:**
- their data is for trading (§8(3)), and collecting it across the market is not allowed;
- it is never shown to a third party, including an LLM provider (§8(4) and §8(6));
- figures that could stand in for theirs stay theirs (§8(10));
- it is never made public (§8(11)).

So nothing from tastytrade is stored, sent to a prompt or shown in the demo. The client only reads: it requests `scope=read` and makes GET calls only, besides the token POST. The owner's own trades are outside the terms' "Data", but stay out of the database and any prompt too. One PR each, in order.

- [x] **PR A — connect and probe** *(code merged in #116; review follow-up on `fix/tastytrade-probe-robustness`)*: ADR 0009; `tastytrade_client` (OAuth refresh with `scope=read`, a path allowlist, backoff, an hour's pause after a refused sign-in); `dxlink` (candles, one-shot Summary/Greeks); `tastytrade_probe` (`python -m`, prints what the account gets, stores nothing). **Owner:** create the personal OAuth app and grant, set the three Fly secrets. **Done when** the probe has run on Fly during a session and its answers are recorded here: real-time or not, candle depth, whether candles carry IV, whether options have candles. **First run (2026-11-15, Sunday):** the grant is read-only (`read` and an account scope, no `trade`); the client refused it over the account scope, fixed on `fix/tastytrade-probe-robustness`; nothing else ran. **Second run (#117 deployed):**
  - Sign-in works.
  - **Chain:** SPY has 32 expiries and 258 strikes near 30 days.
  - **REST quotes** also carry open interest, IV (`volatility`), the Greeks and `theo-price`, so PR B may not need DXLink for open interest. Their mids matched Yahoo's spreads 10 of 10.
  - **Market metrics** are all filled, and NVDA has 47 past reports.
  - **The account:** 133 transactions, 2 open positions.
  - **DXLink** was refused over its host (`tasty-openapi-dxlink-md-ws.dxfeed.com`, level `api`, path `/realtime`), allowed on `fix/tastytrade-scope-strictness`.
  - **Third run (#118 deployed), and candle reads fixed on `fix/dxlink-candle-symbols`:**
    - DXLink works, with Summary (open interest) and Greeks.
    - **Daily candles:** back to 1995 (8,000 is the per-request cap), with IV on about the last 9 years.
    - **Intraday:** hourly back to February 2026; 5-minute bars about six weeks back.
    - **An option contract:** a year of daily candles with IV and open interest.
  - **Fourth run (2026-11-16, 10:04 ET, in the session):**
    - **Real-time:** the quote token is still level `api` on the `/realtime` feed, and the quotes were fresh. SPY's was under a second old; the options' ages ran from 0 to 2.5 s, with a median of 1 s.
    - **Units:** the options' IVs came as fractions, 10 of 10.
    - **The grant** may still only read (`read` and the account scope).
    - **Mids against Yahoo's spreads:** tastytrade's mids sat inside Yahoo's spreads 0 of 10, against 10 of 10 at Sunday's close. Expected in a session: Yahoo's quotes are 15 minutes old and SPY's spreads are a cent or two.
    - **IV30 against our snapshot:** "can't tell" for NVDA, QQQ and SPY. The only stored rows (Friday's session, taken by hand on 2026-11-15 at 04:45 UTC) are method version 1, and `METHOD_VERSION` went to 2 two hours later. The cron's first scheduled run is 2026-11-16 at 22:17 UTC: it was added after Friday night's last slot.
  - **What this means for the next PRs:**
    - **B:** REST quotes already carry open interest, IV and Greeks, so live quotes need no DXLink.
    - **C:** a live chart of about 9 years of daily IV from candles, plus an option contract's price and IV path.
    - **D:** the journal can show each trade's contract path from candles.
- [x] **PR B — live quotes on the options page** *(#130)*: `GET /v1/owner/options/{symbol}/live/{expiry}`, behind the owner key (tastytrade's data is the owner's alone), cached 10 s; strikes from tastytrade's nested chain, bids, asks, volume and open interest from its quotes; our IVs from live mids; a Live switch on the expiry, refreshed every 15 s; the builder prices at live bid/ask. 422 for an unlisted expiry, since the page reads a 404 as a refused key.
- [x] **PR C — market history, live** (2026-11-16, two PRs):
  - [x] **The route** *(#138)*: `GET /v1/owner/options/{symbol}/history`, behind the owner key (not `/v1/options`, since the data is the owner's). Ten years of daily candles: each session's close, IV and RV20; where today's IV sits in the last year; and tastytrade's market metrics. Units were checked on Fly without printing a value: the IV index, rank and percentile and the candles' IV are fractions; the 30-day IV and the historical volatilities are percent. Earnings history carries only dates and EPS, with no timing, so past earnings moves stay with Yahoo's calendar.
  - [x] **The panel** *(#139)*: "IV history · tastytrade · shown to you only" on the options page with the owner key. Tiles: IV now, IV rank, IV percentile, HV30. IV and RV20 over 1Y, 3Y and all, with a hover. A sentence in code saying where today sits. The fake backend gets made-up history.
- [x] **PR D — the trade journal** *(#131)*: `trade_journal` (FIFO lots per account and contract, positions by opening order, structures named from legs, expirations, assignments and exercises, rolls, realized P&L with fees, unmatched rows with the reason), served with `GET /v1/owner/trades`; a Journal tab on `/trades`.

## Handoff — pickup notes (2026-11-13)

If you're picking this up after a gap:

1. **Read [CLAUDE.md](../CLAUDE.md) "Current state"**, then the plan above. What shipped and why is in [docs/changelog.md](../docs/changelog.md); what the owner reacted to is in [dogfood-2026-11.md](dogfood-2026-11.md); the phase-by-phase task detail is in [archive-phases-1-5.md](archive-phases-1-5.md).
2. **Production:** dashboard <https://market-analysis-agent-red.vercel.app>, API <https://market-analysis-agent.fly.dev>, `LLM_PROVIDER=deepseek`. A push to `main` deploys both; the owner sets Fly secrets ([docs/deployment.md](../docs/deployment.md) §7). A change to report content bumps `REPORT_VERSION`, and cached reports rebuild on their next visit.
3. **Test counts and bundle sizes:** [docs/testing.md](../docs/testing.md) and [frontend/README.md](../frontend/README.md) are the only places that state them.

**Known minor issues:**

- **Vite HMR cache misses file mtime in `.claude/worktrees/...`** — see [lessons.md](lessons.md). Workaround: trust unit tests + `vite build`; fix candidate `server.watch.usePolling: true`.
- **Cancel-on-navigate** (old Bug 8): leaving a ticker page mid-generation doesn't abort the request. Hasn't bitten in dogfood.
- **Help overlay (`?` shortcut)** — still deferred; ⌘K is the only shortcut.
- **Alphabet's annual history starts in 2022.** Before then it tagged share counts per share class, which the SEC company-concept API doesn't return, so GOOGL has four years of per-share figures and multiples. The same limit applies to any company that reports shares only by class.
- **Left from the 2026-11-13 security review of the demo** (low severity; the call log, also listed, was fixed by #105): two requests arriving as a demo cache entry expires each query the database once; `tool_calls_audit` (tool names and exception class names) is public on demo reports, which was accepted.
- **XBRL revenue tags can mix definitions across years.** `xbrl.annual_series` takes the first tag that has a year, and XOM's 2017–2021 revenue comes from a narrower tag than the years around it (about 3% lower). The ends of its ten-year series are on one tag, so the growth rate is unaffected. Found 2026-11-13, not fixed.

**[lessons.md](lessons.md)** — read before non-trivial work to avoid retreading earlier mistakes.

## Local-dev gotchas (Windows)

A clean checkout on Windows often hits three issues that cost dev hours if not pre-warned:

1. **Native Postgres 18 service collides with Docker's :5432 mapping.** When the Windows `postgresql-x64-18` service is running, Docker's `5432:5432` mapping silently bumps the host port. Check with `docker ps` — if you see `0.0.0.0:5433->5432/tcp`, update `.env`'s `DATABASE_URL` to `localhost:5433`. Alternative: `Stop-Service postgresql-x64-18` to free :5432, then `docker compose down && up -d db`.
2. **`.env`'s `DATABASE_URL` defaults to whatever the previous user set.** If the alembic / uvicorn stack hangs forever or fails with `ConnectionRefusedError`, check whether the URL points at Neon (`...neon.tech...?sslmode=require`) when you meant local. Neon connections appear in stack traces as `_create_ssl_connection`. Replace with `postgresql+asyncpg://postgres:postgres@localhost:5432/marketdb` for local.
3. **Windows can reserve port 8000.** Hyper-V and WinNAT hold ranges of ports, picked again at each boot, and on 2026-12-19 one of them was 7987–8086: uvicorn failed with `[Errno 13] ... forbidden by its access permissions` with nothing listening there. Check with `netsh interface ipv4 show excludedportrange protocol=tcp`. For the fake owner backend, use the `fake-owner-api-8600` and `frontend-to-8600` launch configurations (`PORT`, `VITE_BACKEND_URL`).

## Phase 6 — XBRL Tier 2 (deferred; the 4.8 gate did not ask for it)

> **Deferred** — the 4.8 dogfood never asked for segment / geography / RPO breakdowns. There are no placeholder cards for them (an earlier plan had some; they never shipped, and cards with no data render nothing). The lens work added `app/services/xbrl.py` (company-concept API, tag merging, calendar frames), which is the starting point (it now also feeds the ten-year per-share history, `app/services/annual_history.py`); segment data lives in dimensional XBRL facts that API doesn't return, so this still needs a filing-level parser. If users repeatedly note the gap (especially for names where segment mix is the story — NVDA Data Center vs Gaming, AMZN AWS vs Retail), escalate.

- [ ] **XBRL parser** — pick `python-xbrl` or `arelle`; reuse `fetch_edgar`'s polite-crawl + disk-cache infrastructure. One-time effort; pays for itself across all SEC filers.
- [ ] **`fetch_segments` (new tool)** — parses `us-gaap:SegmentReportingDisclosure` from the latest 10-K + every 10-Q since. Returns revenue + operating income time series per reportable segment.
- [ ] **`fetch_geographic_revenue` (new tool)** — parses geographic-disaggregation tags. Returns revenue time series by region (US / Taiwan / China / etc., per the company's reporting structure — no normalization).
- [ ] **`fetch_rpo_history` (new tool, conditional)** — `us-gaap:RevenueRemainingPerformanceObligation` + `RemainingPerformanceObligationExpectedTimingOfSatisfactionPercentage` for the NTM%. Renders only when the company reports it (mostly SaaS / subscription / defense).
- [ ] **Frontend additions** — `SegmentDonut` (TTM share) + `SegmentTimeSeries` + `GeographyDonut` + `GeographyTimeSeries` + `RPOCard` rendered into the Phase 4.4 ContextBand placeholders.

## Other deferred Phase 3 work (rolled forward; revisit case-by-case)

These were sketched during Phase 3 but never landed; either Phase 4 absorbs them (news, price history) or they stay deferred:

- [x] **News in report** — absorbed into Phase 4.4 (NewsList component + Haiku categorization).
- [ ] **`fetch_valuation_history` (new derived tool)** — multiples over time with a median. *(Now workstream B in the plan above, built on the ten-year per-share history from #90.)*
- [ ] **`fetch_dividends_history` (new tool, conditional)** — yfinance `Ticker.dividends` for quarterly history; would unlock a `DividendsCard`. *(Still deferred — niche to dividend payers. Revisit if a recurring use case surfaces.)*
- [ ] **Price-and-technicals history** — partially absorbed into Phase 4.0/4.1 (60-day price chart in hero). Full SMA / RSI overlay and 5Y price view still TBD; revisit if Phase 4.8 dogfooding shows demand.

## Future scope (deliberately deferred — revisit when there's a concrete trigger)

- [ ] **`search_history`** — pgvector RAG over stored news + filings. Was the original "Phase 3" sketch in ADR 0003. Demoted by ADR 0004 because it doesn't address the perceived-shallowness gap. Revisit if a recurring eval query genuinely benefits from semantic search across our corpus.
- [ ] **LLM-driven section composition** (was 2.2d) — replace the static `SECTION_TO_CLAIM_KEYS` map with LLM triage. No signal yet that the deterministic catalog is too rigid.
- [x] ~~**Supervisor mode**~~ (was 2.3) — dropped by ADR 0010, under ADR 0003's own rule: never used, so cut. Multi-symbol comparative queries via specialist sub-agents never showed a benefit over the pipeline.
- [ ] **Reddit / r/wallstreetbets sentiment** — narrow signal, high noise. Per ADR 0003 cut from must-have.
- [ ] **Discord bot client** — was original v1 vision; deferred indefinitely.
- [ ] **Real-time / 15-min scheduled ingest, Celery, Redis** — cut by ADR 0003.
- [ ] **Real auth + per-user cost caps + abuse logging** — only when there are real users. Phase 3.0's shared-secret gate is enough until then.

## Blocked / waiting

-

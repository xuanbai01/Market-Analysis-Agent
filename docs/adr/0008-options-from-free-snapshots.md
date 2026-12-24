# ADR 0008: Options analysis from free chain snapshots, with our own daily IV history

**Status:** Accepted
**Date:** 2026-11-15
**Deciders:** Project owner
**Partly supersedes:** [ADR 0004](0004-visual-first-product-shape.md)'s indefinite deferral of `compute_options`

## Context

The owner no longer needs the project as a portfolio piece; the goal now is
a tool they use. ADR 0003 named two real workflows: long-term value
diligence (main account) and options with quantitative grounding (small
account). The second was planned as `compute_options` (ADR 0003, tool #11)
and then deferred indefinitely by ADR 0004, because it did not fix the
report's perceived shallowness. That reason no longer applies: Phases 3–5
fixed the shallowness, and the options workflow is the one the tool does
not serve at all. The owner trades directional buys (long calls and puts)
and spreads (verticals, iron condors).

What free data allows, checked 2026-11-14:

1. **yfinance option chains work.** One `option_chain()` call returns the
   expiry list, the front chain and the underlying quote; each contract has
   bid/ask, volume, open interest and Yahoo's IV, about 15 minutes delayed
   in market hours (AAPL: 23 expiries out to 2029). On liquid names our own
   Black-Scholes IV from mid prices matched Yahoo's within 0.2–3 points near
   the money; Yahoo's IV on illiquid strikes was junk (up to 154%). A thin
   name (NUS) had almost no two-sided quotes; BRK-A lists no options.
2. **No free source has option history with IV.** Alpha Vantage marks its
   historical and realtime options endpoints Premium; Massive (formerly
   Polygon) gives IV and greeks only from its paid Options Starter tier;
   Tradier's sandbox has no greeks. IV rank and percentile therefore need a
   history we record ourselves, one row per ticker per trading day.
3. **History can't be re-fetched,** so the IV method must be right before
   the first row is written: a wrong time-to-expiry on a weekend inflates a
   7-day option's IV by about 8%, and dividend and delay mismatches bias
   every row.

## Options considered

### Option 1: Options claims inside the research report
- Pros: one surface; the analyst view could cite them.
- Cons: option quotes are 15 minutes delayed and change by the minute, while
  a report is cached up to 7 days; every options fix would bump
  `REPORT_VERSION` and rebuild every report.

### Option 2: Pay for data (Massive Options Starter, about $29 a month)
- Pros: vendor IV and greeks, two years of history.
- Cons: a recurring cost the owner chose to avoid; still no IV history
  before the subscription starts; locks the feature to one vendor.

### Option 3 *(chosen)*: A separate options page on free chains, and our own daily IV snapshot
- Pros: free; the page can refresh on its own 15-minute cadence; the
  snapshot starts compounding now.
- Cons: IV percentile is unavailable for the first months; Yahoo is an
  unofficial source; a daily job and a table to run.

## Decision

1. **A separate authenticated page, `/options/:ticker`,** backed by
   `GET /v1/options/{symbol}`, not part of the research report. It is not in
   the public demo (it calls a provider). No `REPORT_VERSION` bump and no
   golden eval: research reports don't change.
2. **Code computes every number** (ADR 0007), from our own IVs, never
   Yahoo's: Black-76 on a forward taken from put-call parity (which absorbs
   discrete dividends and the quote delay), out-of-the-money side per strike,
   time to expiry measured to the minute from the quote time (the last
   close outside market hours) to the expiry's close, NYSE sessions from a
   rule-based calendar (holidays, and the 1 pm closes on 3 July, the day
   after Thanksgiving and Christmas Eve), plus a dated list of the closures
   outside the rules (2026-12: a national day of mourning). Version 2 of the method
   (2026-11-16) added those half days; the one session stored under
   version 1 (2026-11-13) is not ranked with it.
   The method has a `method_version` stored on every snapshot row, and the
   raw near-money quotes are stored beside the derived figures, so a later
   method can be recomputed over the whole history.
3. **One daily job, not a scheduler.** *(Amended 2026-12-18: a Fly machine triggers it; see below.)* A GitHub Actions cron calls
   `POST /v1/options/snapshots` after each US close, with a retry run later
   the same night. The run is idempotent (`ON CONFLICT DO NOTHING` on
   symbol and trading date, the first good row wins). A row is keyed on
   the last completed session by the NYSE calendar, never the server's
   time zone (production runs in UTC); the underlying's own last-print
   date goes into the row's detail, so a stale quote shows. ADR 0003 cut Celery, Redis and
   the 15-minute firehose; one daily call needs none of them.
4. **The cron uses the existing shared secret,** stored as a GitHub Actions
   secret. Every route still depends on `require_shared_secret`; a narrower
   automation token waits for collaborators.
5. **Analysis, not advice.** The page shows what option prices imply
   (expected moves, IV against realized volatility, term structure, skew,
   earnings moves, a strategy payoff builder with risk-neutral
   probabilities, and a cited AI read). It never ranks or recommends a
   trade, and says the probabilities are risk-neutral and the data delayed.
   The read (`GET /v1/options/{symbol}/read`) is written from the report's
   claims only, comparisons carry their direction in words computed in code
   (ADR 0007), the prompt forbids advice and forecasts, and code drops any
   point quoting a number no claim shows. One read per set of quotes; a read
   the model has to write is limited per IP (`OPTIONS_READ_RATE_LIMIT_PER_HOUR`).

## Consequences

### Easier

- The options workflow is served from the same codebase, discipline and
  citations as the rest.
- IV percentile and rank become possible after about 63 and 126 sessions of
  history; the stored raw quotes allow recomputing them under a new method.

### Harder

- A daily job to watch: a failed run is a lost day of history (the retry
  run and the idempotent design limit this).
- The shared secret now also lives in GitHub; rotating it touches Fly,
  GitHub and the browser.
- Another Yahoo dependency; a throttled run defers the remaining tickers.

### Locked-in

- The snapshot table's meaning: one row per (symbol, trading date), first
  good row wins, figures tagged with the method version that made them.

## Revisit when

- Yahoo's option endpoint breaks or throttles the daily run repeatedly: then
  a paid source is a real conversation.
- The history shows the method needs a change: bump `method_version`,
  recompute from the stored quotes, and rank only rows of one version.
- Someone other than the owner gets access: a narrower token for the cron.

## Amendment, 2026-12-18: a Fly machine triggers the snapshot; GitHub's cron is the backup and the alarm

Decision 3 assumed GitHub's cron runs near its time. It doesn't. From the first scheduled run (16 Nov) to 17 Dec, GitHub fired the 22:17 and 00:47 UTC crons 4 to 24 hours late, and skipped one Monday entirely.

- **A snapshot has a narrow window.** It can only be taken in the session's evening: from the close (plus 20 minutes for the delayed quotes) until Yahoo sets its option bids to zero, about midnight New York. Without a bid there's no IV (decision 2). In the logs every weeknight call before 05:00 UTC found quotes, and every one after 06:00 UTC found none.
- **The cost:** 9 of the 23 sessions since 16 Nov have no row (23 and 30 Nov, 1 and 7–10 Dec, 14 and 15 Dec). They can't be recovered: no free source keeps the history, and tastytrade's can't be stored (ADR 0009).
- **The server was fine:** every call that landed in the window stored all its tickers in seconds.

Decided:

1. **The trigger is a Fly machine scheduled hourly,** in its own Fly app (`scripts/snapshot_trigger.sh`, docs/deployment.md §8).
   - **When it calls:** in the 22:00 UTC hour Monday to Friday and the 00:00 and 02:00 UTC hours Tuesday to Saturday. That's three tries, all after the close and before the bids go, in winter and summer alike. At any other hour it exits without a call, so the API and the database stay asleep.
   - **What runs there:** only `curl`, with no logic that could fall behind a deploy.
   - **What it holds:** the shared secret, as a Fly secret, and nothing else.
2. **GitHub's workflow stays, as the backup and the alarm.**
   - **The backup:** it still calls the run, which is idempotent; when GitHub happens to fire it in the evening, it stores the day.
   - **The alarm:** it then reads `GET /v1/options/snapshots/coverage` and fails only when a configured ticker has no row for one of the last three sessions whose evening is over (three, so a loss stays in view when GitHub skips a day).
   - **When a session counts:** from the midnight (New York) after it. Before then a trigger may still store it; after, nothing can.
   - **What it no longer fails on:** a call landing in a session (`market_open`) or after the bids are gone (`no_usable_quotes`). That's GitHub being late, and those runs had been the failures that said nothing about which day was lost.
3. **No narrower token yet.** The trigger app sits in the same Fly organization as the API. Anyone who can read its secret can read the API's too, so a separate token would guard against no one new. Revisit with collaborators, as before.

### Options not taken

- **An external cron service (cron-job.org).** It's minute-accurate, but the free tier closes the connection after 30 seconds. The run happens inside the request, and Fly's auto-stop counts connections, so a longer run could be stopped partway. It also puts a credential with a third party.
- **More GitHub cron slots.** With delays of up to a day, more slots cut the noise, not the losses.
- **A scheduled machine in the API's own app,** running the snapshot in-process. That needs no copy of the secret, but a machine made by hand has to be moved to each deploy's image beside the ones `fly deploy` manages: a step to forget, after which the snapshot runs old code.

### Revisit when

- Fly's scheduler proves unreliable too: the alarm will show it. An always-on machine running a crontab costs about $2 a month.

## Amendment, 2026-12-23: open interest by strike, stored nightly, for the walls page

The owner wants the call and put walls of NVDA beside QQQ's and SPY's over a window of expiries: the next few days, a week, a month (the front-door plan's step 2, `tasks/todo.md`). That needs every expiry's open interest strike by strike, and the options page reads only about ten of the 25–30 expiries SPY lists in two months. No free source keeps past open interest by strike, so a day not stored is lost, as with the IV snapshot.

Decided:

1. **The nightly run stores it** in `option_oi_strikes`, one row per ticker and session, insert-only like the other option tables.
   - **From the read it already does:** the run reads every listed expiry of `OPTIONS_FULL_CHAIN_SYMBOLS` (QQQ, SPY, NVDA) for the whole-chain totals (`options_full_chain`). The same read gives the strikes, so it costs no Yahoo call.
   - **What a row holds:** for each expiry after the session, its whole-chain call and put open interest, its max pain from every strike, and the strikes within 30% of the close with anything open, each side's open interest in step.
   - **Read again until both rows are in:** a ticker counts as done once its totals and its strikes are stored, so a session stored before this table, or a strikes insert that failed after its totals, is filled in by the next call.
   - **Size:** about 50 KB of JSON for SPY's 29 expiries, 41 for QQQ, 10 for NVDA: roughly 9 MB a year after Postgres compresses it, against Neon's 0.5 GB.
2. **Open interest changes once a day,** counted overnight, so a nightly row is the day's whole picture. The page adds the chosen expiries up itself.
3. **`GET /v1/options/{symbol}/open-interest`** serves a session's row (the latest, or `?date=`), with the sessions stored, newest first. Stored data only: it never asks Yahoo, so it isn't rate-limited. 404 for a ticker or a session not stored.
4. **The backup holds it** (`snapshot_backup`), 20 rows a statement rather than 500.
5. **Yahoo's chain leaves out some far strikes.** For NVDA's Dec 23 expiry it listed about 250,000 contracts against optioncharts.io's 306,000: the 240 and 245 calls were missing. The strikes it lists matched to the contract or within 2%, and max pain matched on all 11 expiries compared.
6. **The walls are a ceiling and a floor, on every page.** The call wall is the strike above the price with the most calls open, the put wall the strike below it with the most puts; a tie goes to the strike nearer the price. The options page's walls (and the positions page's, which reads them) were the strikes with the most call and put gamma exposure, which put both on the price for a near expiry (NVDA 135 and 135 on Dec 23); they follow the walls page's rule since #188, every strike of the expiry counted, and the owner's whole chain adds its expiries' open interest up first. The walls page counts the strikes inside the range it draws. The gamma figures, the net and the flip, are unchanged.

### Revisit when

- A ticker the run doesn't read is wanted on the walls page often: add it to `OPTIONS_FULL_CHAIN_SYMBOLS`, or read it on demand (the plan's step 2 lists that).
- The table outgrows Neon's free plan: thin the band, or drop strikes with little open on either side.

## Amendment, 2026-12-23: index options, SPY and QQQ

The owner trades options on SPY and QQQ, not on SPX or NDX (asked 2026-12-23; the front-door plan's step 6). An index ETF has no earnings report. What moves it on a known day is the macro calendar: CPI, the jobs report and the Fed's decisions. Its volatility also has a published curve, the VIX family, that its own term structure can be read against.

Decided:

1. **No SPX or NDX.** European, cash-settled and sometimes settled at the open, they'd need their own pricing and held-to-expiry rules. Nothing is built for them until the owner trades them.
2. **The macro calendar is kept in code, from the publishers' own schedules** (`app/services/macro_calendar.py`), like `UNSCHEDULED_CLOSURES`:
   - **What's in it:** CPI and the Employment Situation from BLS's yearly schedule, both at 8:30 ET before the open. The FOMC's decisions from the Fed's calendar, the statement at 2:00 pm ET on the meeting's last day. Each event reacts in its own session.
   - **Not from FRED,** as first planned: FRED's release pages list past releases only, and BLS publishes the whole year at once.
   - **It ends with the year listed** (2027 today), and the page says how far it reaches. BLS posts the next year's schedule each autumn and the Fed each summer; both go in when posted, as does a moved release (a shutdown, a Fed change). The Fed marks each date tentative until the meeting before confirms it.
3. **Each event's move comes from the expiries around it,** by the earnings method (`options_earnings.event_move`): the last expiry before its session and the first that includes it.
   - SPY and QQQ list an expiry every weekday, so the pair is usually one session apart.
   - Events are read in date order, and each one's variance is taken out before the next is solved, so a CPI release doesn't inflate the base variance behind the FOMC decision that follows it. Events on the same day are one event.
   - A refused event's variance isn't taken out: it stays in the base, and a later event whose expiries span it is refused, naming it.
   - The same refusals apply: an event more than 60 days out, too few expiries around it, or nothing left for the event once the base variance is taken out.
4. **The moves are a route of their own** (`GET /v1/options/{symbol}/macro`), on the report's cached build.
   - **Why not in the report:** the expiries around six events are up to a dozen more, each two Yahoo calls and, measured, about 0.1 CPU-second (1.6 s on Fly's throttled core). Every report would pay that, the Today cards' three included.
   - **Read together:** every expiry the events need is read in one batch at one quote time, the build's own included. An event's move is a small difference between two expiries' variances, and pairing one read with the build against one read minutes later would mix two markets' prices (the route's security review). The batch keeps smiles, not quotes, with the build for its 15 minutes, under its own lock, with a 45 s deadline.
   - **What it costs:** as the report, plus an options lookup per six expiries its batch asks Yahoo for (about a build's dozen calls); a batch already read is free. A failed batch is said so and not asked for again for two minutes; none is read into an earlier session's build.
   - **Which tickers:** any symbol answers. The page shows it for funds, which have no earnings report to crowd it.
5. **The VIX curve sits beside SPY's own term structure.**
   - **The quotes:** VIX9D, VIX, VIX3M and VIX6M (and VXN, the Nasdaq-100's 30-day index, beside QQQ's) come from Yahoo's quotes in the market overview's one batched call, cached 5 minutes.
   - **What they're not:** they're the indexes' own figures, computed by Cboe from SPX and NDX options, not ours. The page says so.

### Revisit when

- The owner starts trading SPX or NDX.
- The calendar reaches its last listed date with the next year not yet posted. The page then lists no events past the end and says so.
- A macro event other than these three (retail sales, PCE, GDP) shows a move the owner trades around.

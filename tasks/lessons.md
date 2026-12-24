# Lessons

Every time a human (user, reviewer, PR comment) corrects Claude Code in this repo, capture the lesson here so it doesn't happen twice. Treat this file as an evolving rulebook.

## Format

Each entry has three parts:

```
### <short title>

**Date:** YYYY-MM-DD
**Context:** what I was doing
**Mistake:** what went wrong
**Rule:** the one-sentence takeaway I should follow next time
```

## Entries

### Heuristic value-formatters lie quietly until they meet an edge case

**Date:** 2026-05-03
**Context:** PR #50 (Strata 2-col layout) shipped. Dogfooding AAPL surfaced ROE rendered as `1.41` (no % suffix), capex/share rendered as `16.02%`, dividend yield rendered as `39.09%`.
**Mistake:** the frontend `formatClaimValue` heuristic — "any number with `abs <= 1` is a fraction; render ×100 + %" — looked correct and had been correct for every test fixture, but silently dropped the % suffix for fraction-form values ≥ 1 (Apple ROE = 141%) and silently rendered small per-share dollar amounts as percentages (capex = $0.16 → "16.00%"). Test fixtures all happened to use values where the heuristic gets it right. The bugs were invisible until a real high-ROE / dividend-paying / capital-light company hit production.
**Rule:** when a formatter has to pick between unit categories from a number's magnitude alone, it WILL be wrong eventually — annotate at the source (`Claim.unit: Literal[...]` on the producer side) so the formatter dispatches deterministically. If a heuristic must stay (back-compat for pre-annotation cached rows), keep it as the explicit fallback only — never the default for new code.

### Test fixtures don't dogfood — they reproduce the developer's mental model

**Date:** 2026-05-03
**Context:** Same PR-#50 dogfood. The bugs above had unit tests covering "renders X% for value 0.18" etc., but none for the edge cases that broke production.
**Mistake:** every fixture in `format.test.ts` happened to use values inside the heuristic's correct zone (margins as 0.18 / 0.745, market cap as 2.78e12). The "safe" fixtures masked three families of real-world bugs.
**Rule:** when writing tests for value-formatting / display-layer code, **deliberately seed an edge-case in each fixture set** — at minimum: a value > 1 that should still be a percent (high-ROE companies); a value < 1 that's a dollar amount (per-share metrics); and a value in percent-form (provider that returns `0.39` meaning "0.39%" rather than `0.0039`). One ticker that doesn't fit the developer's mental model is worth 10 happy-path fixtures.

### `candles` has FK → `symbols`; ingest paths must upsert the parent first

**Date:** 2026-05-03
**Context:** Phase 4.1's `GET /v1/market/{ticker}/prices?range=60D` returned HTTP 500 with `ForeignKeyViolationError` for any ticker not in the seed migration (NVDA, SPY) — i.e. ~every real-world ticker. The bug was masked in tests because every test fixture explicitly seeds `Symbol(symbol="NVDA")` before adding `Candle` rows.
**Mistake:** the prices route was added in PR #47 reusing `ingest_market_data`, which was originally only ever called after an explicit `POST /v1/symbols` had created the parent symbol row. The implicit precondition ("the symbol exists") was never tested for the cache-miss branch.
**Rule:** when adding a route that triggers a cache-miss → upstream-fetch → DB-write path for a primary key the user provides, always include a test where the symbol does NOT pre-exist in the parent table — the database FK is the only thing that catches the gap, and 500s in production are the worst place to discover it.

### Pre-push lint must mirror what CI runs, not what feels close

**Date:** 2026-05-04
**Context:** PR #54 broke the CI pipeline on `ruff check app tests` (an I001 import-block violation in `tests/test_risk_categorizer.py`) — even though I'd run `ruff check app` locally and seen "All checks passed!"
**Mistake:** I matched the *spirit* of the lint check (lint the backend code) but not the *letter* of the CI command (`ruff check app tests` — both directories). The test file's import block had a stylistic violation I'd written when first scaffolding the file in PR #52's RED commit; it survived merge because no human ran ruff against `tests/` afterwards.
**Rule:** verification commands must match CI verbatim, not "the equivalent." The repo's `docs/commands.md` says `uv run ruff check app && uv run pytest -v` is the pre-push sanity check; CI runs `uv run ruff check app tests`. When the two diverge, fix the docs and use the CI command. Never substitute "I ran ruff on the part I changed" for "I ran the full CI lint."

### Vite dev server in `.claude/worktrees/...` doesn't pick up file mtime changes reliably

**Date:** 2026-05-04
**Context:** PRs #58 and #59. Running the live preview to verify visual behavior of new code, the dev server kept serving the *previous* version of the modified file even after page reloads, server restarts, browser cache clears, and explicit `touch` on the source file. `fetch('/src/components/SymbolDetailPage.tsx')` returned the stale module body. The unit tests passed; the production `vite build` produced a correct bundle; only the dev server was stuck.
**Mistake:** spent ~15 minutes per PR debugging Vite's HMR cache assuming I'd written something wrong, when the tests had already proved I hadn't.
**Rule:** when working in a `.claude/worktrees/...` worktree, the Vite dev server's file watcher misses mtime updates on edits — likely a Windows + worktree-junction interaction. **Trust the unit tests + `vite build` for verification when preview shows stale content.** Don't keep restarting the dev server hoping it'll pick the change up. Document followup: investigate `server.watch.usePolling: true` in `vite.config.ts` as a long-term fix; for now, working around it in tests is fine because every visible-DOM contract is testable with happy-dom + `data-testid` markers.

### Inverting healthy-default flags to "non-default" before re-deriving is the trust-the-cache rule

**Date:** 2026-05-04
**Context:** PR #57 (Phase 4.5.A). The `backfill_layout_signals` helper for cached pre-4.5 reports needed to handle two cases: (a) a true pre-4.5 row, where `layout_signals` defaulted to healthy and the dashboard would render wrong unless we re-derived from the section claims; (b) a post-4.5 row, where `layout_signals` was already populated by the orchestrator and re-deriving might *clobber* it (e.g. if section claims somehow returned different data on a cache hit, or if the row had legitimately distressed signals from the original generation but empty section claims today).
**Mistake:** initial implementation re-derived unconditionally and compared input to derived. Test case "report with empty sections + populated distressed signals" caught it: the re-derive returned all-healthy (no claims to derive from), then I'd model_copy with the all-healthy signals, *overwriting* the populated distressed ones.
**Rule:** when backfilling a default-bearing field on cached data, the rule is "only re-derive when current matches the healthy default; otherwise trust the cache." A populated value (any non-default value, regardless of how it got there) is signal that someone — orchestrator or prior backfill — already did the derivation; replacing it with a fresh derivation can only ever be a net loss when the fresh derivation has less data to work with than the original.

### Section reorder via JSX prop spread doesn't propagate `data-*` attributes cleanly

**Date:** 2026-05-04
**Context:** PR #58 (Phase 4.5.B). Initial implementation of the row 3/4 reorder built two row JSX elements (each with `data-row` + `data-row-content`) and tried to "rewrap" them in slot divs by reading `top.props["data-row-content"]` and `top.props.children`. The browser rendered the cards but the `data-row-{3,4}` slot markers never appeared — querying the DOM for them returned 0 elements, and the reorder logic was effectively a no-op.
**Mistake:** assumed React's `props` object would expose `data-*` attributes set on the JSX element verbatim. In practice React strips/transforms some attributes during reconciliation (especially when the component being read is later spread back into JSX), and reading them back from a JSX node isn't a stable contract.
**Rule:** for slot-rotation patterns (where you want N JSX subtrees and a separate "which slot is each in" decision), pick the slot label *outside* the JSX subtree and pass it via a wrapper div, not by reading props off the inner element. The cleaner pattern is `<div data-row="..." data-row-content={isDistressed ? "X" : "Y"}>{isDistressed ? rowX : rowY}</div>` — explicit, statically inspectable, and React doesn't have to round-trip the data-attrs through reconciliation.

### Don't shadow `Number.isFinite` with a local helper of the same name

**Date:** 2026-05-05
**Context:** PR #61 (Phase 4.6.A). `CompareMetricRow.tsx` declared a local `isFinite(v: number | null): v is number` type-guard helper and then called it on `cell.valueA` / `cell.valueB`. TypeScript refused to narrow the property reads inside the surrounding function — even though the type guard was correct on the temporary local — and emitted four `Type 'null' is not assignable to type 'number'` errors. The fix wasn't the narrow logic; it was the name collision. JS hoists `function isFinite(...)` to the file scope, where it shadows the global `Number.isFinite` reference inside the helper itself. After renaming the local to `isFiniteValue` and switching to `const a = isFiniteValue(cell.valueA) ? cell.valueA : null;` (capturing the narrowed value into a local before doing arithmetic), tsc went green.
**Mistake:** named a local helper after a global it transitively depends on, AND assumed TypeScript would narrow a property read from a guard called on the property. Both are real but separate traps that compound when they collide.
**Rule:** (a) never name a local function the same as a built-in you call inside it — `Number.isFinite`, `Boolean`, `Array.isArray`, `String`, etc. (b) when narrowing a `T | null` property, capture the narrowed value into a `const` local before the operation; type guards on the property itself don't propagate across the surrounding function's flow analysis the way they do on a local variable.

### Hardcoded dates in tests of time-windowed queries are time bombs

**Date:** 2026-11-07
**Context:** Picking the project back up after a 6-month gap. Three tests in `tests/test_research_cache.py` (round-trip, `Claim.history` round-trip, legacy-row parse) failed on a clean checkout even though CI was green on the last commit (2026-05-05).
**Mistake:** the tests wrote rows with `generated_at=datetime(2026, 4, 29, ...)` and read them back through `lookup_recent(..., max_age_hours=168)`, which filters on `generated_at >= now - 168h`. They passed for the 7 days after they were written, then silently started failing around 2026-05-06. The rest of the file already used `datetime.now(UTC)`; these three were copy-pasted with literal dates because they were "about JSONB shape, not time". Nothing ran CI between 2026-05-05 and the re-pickup, so nobody noticed.
**Rule:** any timestamp that flows into a query filtered relative to `now()` (cache windows, "last N days" lists, freshness checks) must itself be computed from `datetime.now(UTC)` in the test — even when the test isn't about the window. Literal dates are fine only for values that are stored and compared, never for values filtered by age.

### The Dockerfile has its own dependency list — pyproject + uv.lock are not what ships

**Date:** 2026-11-08
**Context:** About to merge the DeepSeek provider PR (#65), which added `openai` to `pyproject.toml` / `uv.lock`. Local tests and CI were green.
**Mistake:** the Dockerfile `pip install`s a hand-maintained pin list and never reads pyproject, so CI (which runs `uv sync`) can't see what the image lacks. Merging would have pushed an image without `openai` to Fly and crashed the app on import. The list had already drifted: `lxml` and `beautifulsoup4` were pinned in pyproject months earlier but never added — bs4 only arrived via yfinance, and without lxml yfinance's earnings scraping returns empty frames, so production earnings history was probably silently empty.
**Rule:** when adding a runtime dependency, add it to the Dockerfile in the same commit — `tests/test_dockerfile_deps.py` now fails CI on any drift. Before merging anything that changes dependencies, build the image and boot it (`docker build` + `docker run`, hit `/v1/health`); green CI only proves the uv environment. *(Superseded 2026-12-19: the image now installs the lock's export, next lesson.)*

### A command handed to the owner runs in Windows PowerShell, not Git Bash

**Date:** 2026-11-13
**Context:** Telling the owner how to send `FRED_API_KEY` from `.env` to Fly without the value appearing on a command line.
**Mistake:** Two commands in a row failed for them. First the documented `grep ... | fly secrets import`: PowerShell has no `grep`. Then a PowerShell pipe, `(Select-String ...).Line | fly secrets import`, which I had not run: PowerShell 5.1 puts a byte-order mark in front of text it pipes to a native program, and Fly answered `"\ufeffFRED_API_KEY" is not a valid secret name`. My own shell tool is Git Bash, so neither failure could show up on my side.
**Rule:** a command for the owner to run must be written for PowerShell 5.1 and tried there with dummy data first (`powershell -NoProfile -Command ...`). When text has to reach a native program byte for byte (a secret, anything parsed as NAME=value), run the pipeline inside `cmd /c "..."`: cmd passes bytes through untouched.

### Unit tests can't see memory or a blocked event loop; the biggest filer can

**Date:** 2026-11-14
**Context:** Checking the shipped workstreams on the live dashboard. JPM's report killed the 512 MB Fly machine; the 10-K tools had passed every test since Phase 2.
**Mistake:** the tests used small HTML fixtures, so nothing measured what a report costs on a real 13M-character 10-K: five full BeautifulSoup parses, all on the event loop. The health-check failure while XOM built was the same problem, unnoticed.
**Rule:** for work whose cost grows with the input (parsing filings, diffing paragraphs), measure it on the largest real input we serve (JPM's 10-K, RIVN's risk factors) before merging: peak process memory and how long the event loop goes without running. Keep it under half the machine's memory, and run it off the loop.
**Follow-up (same day):** the first fix (PR 100) was measured on Windows, where the JPM page load peaked near 300 MB; it shipped and JPM was killed again. On Linux (WSL, the same lockfile) the same work peaked at 364–426 MB of anonymous memory, about 100 MB more: glibc's per-thread arenas and libxml2's tree cost more there. **Measure memory on Linux** (`RssAnon` / `VmHWM` in `/proc/self/status`, an empty SEC cache like a fresh Fly machine, a five-thread default pool like its one CPU), and compare with production's kill point (`anon-rss` in `fly logs`), not the machine's nominal size.
**Follow-up (same day, CPU):** the code said RIVN's risk diff takes "~15 s", a desktop figure; on Fly RIVN's builds took 4–5.5 minutes. A shared Fly CPU runs at 1/16 of a core once its burst balance is spent (5 s at boot), so every CPU-second costs sixteen there. Under that quota in WSL (`systemd-run --user --scope -p CPUQuota=6.25% -p CPUQuotaPeriodSec=80ms`) the RIVN tool fan-out took 347 s, which matched production. **State CPU work as CPU-seconds and measure it under the quota**, not as desktop wall time.

### Read the provider's paging, and check the list against the provider itself

**Date:** 2026-11-14
**Context:** JPM's dashboard had no risk changes, and AAPL's 10-K list disagreed between two machines.
**Mistake:** `fetch_edgar` read only `filings.recent` of SEC's submissions JSON, which SEC documents as a year of filings (or 1,000); every test fixture was a small filer, where a year holds two 10-Ks, but JPM files 26,000 a year. Separately, the cached list was appended in the order filings were found and its first entries served, so a new 10-K went to the end and was never served. Both stayed hidden because nobody compared our list with SEC's for the same ticker.
**Rule:** when a tool reads a list from a provider, read the provider's documentation for paging and test with the largest real case (a bank, for SEC). When a tool's answer looks wrong, check it against the provider's own response before reasoning about caches or machines: AAPL's "empty cache" result on WSL is exactly what the old code returns from the warm Windows cache, with no SEC request, so that run most likely read it through /mnt/c (`EDGAR_CACHE_DIR` is relative).
### A number can be a claim and still be on the wrong label

**Date:** 2026-11-14
**Context:** The Disney Valuation card (workstream B, own-history multiples). The chart and tiles were right; the prose said price-to-free-cash-flow "of 20.39 matches its own median", when 20.39 was the median and today's figure was 24.6, and called a price-to-sales 26% below its median "above".
**Mistake:** the factuality rubric only asks whether each number exists somewhere in the claims, so it passed. The claims invited the error: the comparison line put the median's number right after the metric's name ("Price-to-free-cash-flow vs its own median of 20.39 …"), today's figure was a separate line far up the list, and the direction was only the sign of a percentage.
**Rule:** a comparison claim carries both figures, each with its label, and states the direction in words computed by code; the model should be able to copy the whole comparison from one line. When the prose can go wrong while every number checks out, add a rubric check for the words the number is attached to (`score_attribution`), not only for the number.

### Stage the files you changed, not a directory

**Date:** 2026-11-15
**Context:** The half-day closes PR (#112).
**Mistake:** `git add CLAUDE.md docs tasks` staged the owner's untracked `docs/screenshots/` PNGs along with the doc edits; only the AI review's "not reviewed — generated" line showed it. Those files were the owner's to commit or delete.
**Rule:** stage changed files by name (or `git add -u` for tracked ones) and read `git show --stat HEAD` before pushing. Untracked files in the tree belong to the owner unless this session created them.
**Again, 2026-12-19:** resolving #154's docs conflicts, `git add docs` staged the same `docs/screenshots/` into the merge commit, and it was pushed. Switching branches then removed the folder from the working copy, because the branch I'd left tracked it. The merge commit was amended without it and force-pushed to the PR branch (never `main`), and the files came back from that commit, untracked. Never `git add` a directory here, a conflict resolution included: name the files, or use `git add -u`.

### Run only the tools the project has

**Date:** 2026-11-15
**Context:** The strategy builder (#113).
**Mistake:** `npx prettier --write` on one file: prettier isn't a dependency here, so npx fetched it and reformatted the whole file to its defaults, a 170-line diff of style. Caught before commit and reverted by hand.
**Rule:** format and lint with the project's own commands (`npm run lint`, `uv run ruff`); `npx <tool>` for a tool that isn't in `package.json` downloads and runs it.

### A pending promise set in `beforeEach` killed the vitest worker

**Date:** 2026-11-15
**Context:** The options read card (PR5), Node 25.1 on Windows.
**Mistake:** `beforeEach(() => vi.mocked(fetchOptionsRead).mockReturnValue(new Promise(() => {})))` made the page's test file die with "Worker exited unexpectedly", with no test failure to read. Bisecting against `main` found it: the same never-settling promise from the `vi.mock` factory (`vi.fn(() => new Promise(() => {}))`) runs fine.
**Rule:** give a mock its default behaviour in the `vi.mock` factory; when a file dies without a failure, bisect the test file against `main` before suspecting the component.


## Mutation checks revert to the last commit, so commit first

**Date:** 2026-11-15
**Context:** The tastytrade client's account-scope fix (#117), checked by breaking the guard with `sed` and restoring the file with `git checkout`.
**Mistake:** the fix wasn't committed yet. `git checkout` restored the file to its last commit, which also threw away the fix being checked; the next test run would have passed on old code had the change not been re-applied.
**Rule:** commit (or stash) a change before mutating it to check its tests, and restore with `git checkout` only from a clean tree. The same goes for an untracked file, which `git checkout` can't restore at all (earlier lesson).

### An AI review pass is a sample: measure it, and re-check "Not changed"

**Date:** 2026-11-16
**Context:** The owner asked why DeepSeek's spend and the PR loop had grown (#128–#131: 41 review rounds, hours each).
**Mistake:**
- I treated each round's AI review as a queue to empty, and assumed the reviewer was converging. Replayed and graded blind, a single pass caught 15–25% of the bugs the later rounds found, and different passes caught different ones. Ten rounds were ten serial samples, each re-reading the whole PR at about 25K thinking tokens.
- One reply I'd marked "Not changed" was wrong. #130's live chain times real-time quotes with Yahoo's delayed clock.

**Rule:**
- Change the reviewer only with numbers. `scripts/ai_review_eval.py` replays past PRs, with `gh workflow run live-eval.yml --ref <branch> -f suite=review`. Grade the findings blind against the code at that commit.
- Get coverage from several cheap passes at once, not round after round.
- Every "Not changed" reason cites a line you've just read. A reason from memory is a guess.

### GitHub's cron is not a clock

**Date:** 2026-12-18
**Context:** The IV snapshot's workflow failed on about half its runs. Its runs started 4 to 24 hours after their cron times, and 9 of 23 sessions were lost before anyone looked.
**Mistake:**
- ADR 0008 put a job with a window of a few hours on GitHub's schedule, which only promises "eventually" (8–14 h delays are reported widely).
- The workflow judged each run, not each session. Its red runs said "the market was open" or "no usable quotes", which pointed at Yahoo and the calendar and named no lost day.
**Rule:**
- A job that must run inside a window needs a scheduler that keeps time (here a Fly machine), with the late-but-sure one as backup.
- Alarm on the outcome (a session without its row), checked from a schedule that tolerates lateness, not on what one run happened to see.
- When a scheduled job fails "frequently", tabulate every run's start time against its schedule before reading the code.

### Pinning the direct dependencies isn't pinning what ships

**Date:** 2026-12-19
**Context:** Dependabot's first scan flagged 82 alerts on `uv.lock`, two of them critical (`certifi`, `anyio`).
**Mistake:** the Dockerfile installed only the ~17 direct pins and let pip pick every sub-library at build time. Production differed from the lock on 34 of its 65 packages (`python-dateutil` by a major version): CI tested one set of libraries and production ran another. The two critical alerts were already fixed in production, while three real ones (`starlette`, `lxml`, `python-dotenv`) weren't. On production's Starlette a crafted Host header dropped `Cache-Control: no-store` from owner responses, because the middleware read `request.url.path`.
**Rule:**
- Ship the lock: the image installs `uv.lock`'s hashed export (`requirements.txt`) and nothing else, so CI tests what production runs and the lock's alerts are production's.
- Before judging an alert, compare the lock with what's live (`fly ssh console -C "pip list --format=freeze"`).
- A security check on a request's path reads `scope["path"]`, the path the router matched, never `request.url`, which is built from client headers.

### The owner's figures never go into the repo, not even as test fixtures

**Date:** 2026-12-19
**Context:** the owner shared their tastytrade export so I could check the Journal against it, then asked for a chart of the Journal's summary.
**Mistake:** I took the test fixtures from the figures I had just checked: the realized total and fees in the tile tests, four positions' P&L and dates in the chart's test, and the totals in the PR description's test plan. The repository is public. The auto-mode check refused the push; the commits were rebuilt with made-up figures before anything left the machine.
**Rule:**
- A fixture, a doc, a commit message or a PR is public: its numbers are made up, never the owner's, however handy the real ones are.
- Before pushing a branch that touched the owner's pages, grep its diff for the figures the session has seen.

### An LLM reviewer's noise doesn't yield to rules, context or caps

**Date:** 2026-12-20
**Context:** the plan for a less noisy AI review (#159): 13 of 81 findings held on #146–#158, and four measured changes followed.
**Mistake:** the plan assumed a replay would reproduce a review's findings (keep 11 of 13), and that telling the model to hold back, or showing it more, would cut the noise.
- **Variance:** three identical replays re-found 8, 2 and 2 of the 13 real findings.
- **Restriction:** the stricter prompt kept 0.7 of them.
- **Context:** context removed the misses it could disprove, and the review raised others in their place.
- **Caps and passes:** a lower cap and fewer passes cut real findings in step with the noise.

**Rule:**
- Judge a review change on averages over several replays, with real-finding matches confirmed by hand. One run is one draw.
- Expect any restriction to cost real findings.
- Keep checking every finding at the line, and keep the `Held:`/`Didn't hold:` lines, since they are the labels the next measurement needs.


### A check that compares a value with itself always passes

**Date:** 2026-12-22
**Context:** The options page pass (#171). The browser tests' "nothing wider than a phone" check compared `scrollWidth` with `window.innerWidth`.
**Mistake:** under phone emulation Chrome zooms out to fit a page that overflows, and `innerWidth` grows with it. The check had compared the page's width with itself since #165, and passed on the options page (459 px on a 412 px phone) and the journal (601 px, from a screen-reader label positioned outside its scroll box).
**Rule:** compare against what can't move with the thing measured: `document.documentElement.clientWidth` for the layout width. Watch a new check fail on a page known to be wrong before trusting it to pass; the contrast and size checks were each run against an old colour or size first, the width check never was.


### A broker's "IV30" is not ours until it's shown to be the same measure

**Date:** 2026-12-24
**Context:** the probe's check "tastytrade's IV30 within 2 points of our latest snapshot" said no for NVDA, QQQ and SPY.
**Mistake:** the check, the owner's checklist and two pages treated tastytrade's IV30 and IV index as the same figure as our at-the-money IV30. They aren't: tastytrade's ran 2 to 10 points higher, above Cboe's VIX for SPY, while one contract's IV from tastytrade's own quotes matched ours within half a point.
**Rule:**
- Compare IVs like with like: one contract, or the at-the-money pair, priced from both sources' quotes. A vendor's summary IV (IV30, an IV index, a per-expiry IV) is another measure until its docs or a contract-level check say otherwise.
- A check that fails across the board points at the check first. Rule out the cheap causes (stale data, units, the session) before suspecting the math.
- Where a page shows a vendor's figure beside ours, the label says whose it is and how they differ.

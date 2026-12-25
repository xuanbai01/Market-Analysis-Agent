# Market Analysis Agent

Options analysis for one trader, beside the equity research it grew from. The pages follow a trade from idea to review ([ADR 0010](docs/adr/0010-trading-loop-center.md)): **Today** (SPY, QQQ and IWM's options at a glance and the watchlist screened by IV rank), an **options page** (our own implied volatilities from Yahoo's free chains, the term structure and expected move, positioning, the implied earnings or macro-event moves, a strategy builder with a pre-trade check, and a cited AI read), the **walls** (open interest by strike for SPY, QQQ and NVDA side by side), the owner's **positions** at live tastytrade quotes (what's worth a look, and what a roll would credit or cost), and a **trade journal** that reads their history for what works. Beside them, a **research dashboard**: open a ticker and get price, quality, earnings, valuation against peers and its own history, per-share growth, cash and capital returns, the year-over-year change in 10-K risk factors, insider activity, macro, business and news, plus an **analyst view** (bull case, bear case, what changed, what to watch). Code computes every figure, and every number the AI writes cites the data it came from. Free data plus the owner's own brokerage account, on ~$5/mo of infrastructure.

- **Demo, no sign-in:** <https://market-analysis-agent-red.vercel.app/demo> (the research dashboard for a few pre-built reports, read-only; the trading pages need the owner's account)
- **Dashboard:** <https://market-analysis-agent-red.vercel.app> (sign-in with the shared secret; any ticker)
- **API:** <https://market-analysis-agent.fly.dev> (behind the shared secret; the docs pages are off in production, so run it locally for Swagger UI)

> **Status (2026-12).** The owner's options trading loop is the product's center ([ADR 0010](docs/adr/0010-trading-loop-center.md)): options from free chains through our own IV code ([ADR 0008](docs/adr/0008-options-from-free-snapshots.md)), and the owner's tastytrade account, live and read-only ([ADR 0009](docs/adr/0009-tastytrade-live-personal.md)). The research dashboard (Phases 1–5: [ADR 0005](docs/adr/0005-symbol-centric-dashboard.md), [ADR 0007](docs/adr/0007-analytical-narratives.md)) is kept working but not extended. Deployed: React on Vercel, FastAPI on Fly, Postgres on Neon, DeepSeek V4.1 Flash for the prose ([ADR 0006](docs/adr/0006-pluggable-llm-provider.md)). Test counts are in [docs/testing.md](docs/testing.md), bundle sizes in [frontend/README.md](frontend/README.md), the open plan in [tasks/todo.md](tasks/todo.md) and the history in [docs/changelog.md](docs/changelog.md).

## Screenshots

Made-up data only: the browser tests' fixtures, with no real account, holding or trade. Regenerate them with `npm run screenshots` in `frontend/`.

| | |
|---|---|
| ![The options page](docs/images/readme-options.png) | ![The positions page](docs/images/readme-positions.png) |
| **The options page** (`/options/:ticker`): implied against realized volatility, key stats, the expected move, the term structure | **Positions** (owner only): P&L, Greeks in dollars, what's worth a look, the payoff and what-ifs, the chance of profit |
| ![The trades journal](docs/images/readme-journal.png) | ![The dashboard for a made-up company](docs/images/readme-dashboard.png) |
| **The trades journal** (owner only): realized P&L, the scorecard, what works, habits | **The research dashboard** (`/symbol/:ticker`): the hero, the cited analyst view, then a card per section |

## What this is (and isn't)

| | |
|---|---|
| **Is** | A tool for one options trader's loop: find (watchlist, market strip), decide (`/options/:ticker`), manage (`/positions`) and review (`/trades`). Every figure is computed in code: implied volatilities are Black-76 on a put-call-parity forward from bid and ask, never Yahoo's column. |
| **Is** | A research dashboard beside it: `POST /v1/research/{symbol}` returns a Pydantic-typed report that `/symbol/:ticker` draws. Code runs every tool, picks the claims and computes every comparison; the LLM only writes prose into a fixed schema, and code checks it. A pipeline, not an agent loop, whatever the repo's name says. |
| **Is** | Built on free data (yfinance, SEC EDGAR filings + XBRL, NewsAPI free tier + Yahoo RSS, FRED) plus the owner's own tastytrade account, and free-tier infrastructure (Fly.io, Neon, Vercel). Real cost: ~$0–5/mo; a fresh report costs about a cent of LLM on DeepSeek Flash. |
| **Is** | **Visual-first** per [ADR 0004](docs/adr/0004-visual-first-product-shape.md): history drawn as charts, prose short. Layouts adapt to distressed names (cash runway and risk lift above valuation). |
| **Isn't** | Advice. The pages show figures and history, never a pick or a ranking: the strategy builder offers templates, unranked, and the AI never recommends. |
| **Isn't** | Public about the owner. tastytrade's data is live, read-only and never stored, put in a prompt or shown in the demo; the owner's trades are stored encrypted per row ([ADR 0009](docs/adr/0009-tastytrade-live-personal.md)). |
| **Isn't** | A real-time market platform or a Morningstar-shaped analyst note. The v1 vision (news firehose, Discord bot, multi-agent architecture) was [cut](docs/adr/0003-pivot-equity-research.md); there are no DCFs, fair values or letter grades (ADR 0004). |

## The pages

| Route | What it shows |
|---|---|
| `/options/:ticker` | IV30 against realized volatility, key stats (IV on its stored range, open interest and volume against their 30-session averages, the stock's day and 52-week range), the expected-move cone and term structure, the smile, open interest and positioning (max pain, gamma and delta exposure, walls, the gamma flip), the next report's implied move against past ones (for a fund, the CPI, jobs and FOMC moves the options price, and Cboe's VIX curve on the term structure), one expiry's chain, a strategy builder (seven templates: cost, max profit and loss, breakevens, the chance of profit, the payoff) with a pre-trade check (the priced chance of profit beside how often five years of moves would have paid, and what's scheduled before the expiry), and a cited AI read. With the owner key: the expiry at tastytrade's live quotes, ten years of IV history, every expiry live, and the pre-trade check's fees at the owner's average and their record on the structure and ticker. |
| `/walls` | Open interest by strike over a window of expiries (≤1D, ≤7D, ≤30D, >30D, or one expiry) for SPY, QQQ and NVDA side by side, each chart spanning the same share of its own price: the call wall (most calls above the price), the put wall (most puts below), max pain for one expiry, puts per call, and earlier sessions to step back through. From each evening's stored chain. |
| `/positions` | Owner only. What's worth a look (a short strike within a one-sigma move by its expiry, the price within a day's move of a wall, a report before the expiry), then each holding's P&L, its legs at live marks, Greeks in dollars, the payoff and what-ifs with max pain and walls marked, the chance of profit two ways (option prices, and five years of moves), and a roll panel: what closing the legs and reopening them at a later expiry would credit or cost at live quotes, and the breakevens after it. |
| `/trades` | Owner only. The journal: realized P&L, a scorecard, what works (by structure, ticker, days to expiry, time held and time of day), habits, and what the positions closed early would have made held to expiry; the transactions and a CSV. |
| `/symbol/:ticker` | Sticky section nav; **Hero** (price chart with axes + hover, featured stats; distress pills and a metric swap for unprofitable names); **Analyst view** (headline, then bull / bear and what changed / what to watch as one line each: a short title and its key figure, opening to the full reasoning and the claims behind it, each jumping to its card); full-width **Quality**, **Earnings** (20Q EPS bars, beat rate, recent prints), **Valuation** (multiples vs peer median + peer scatter, and P/E, P/S and P/FCF against the company's own fiscal year-ends), **Per-share growth**; one equal-height row of **Cash & capital**, **Capital returns**, **10-K risk diff** and **Macro** (only the cards with data); **Insider activity** (officer and director buying and selling, 10% holders apart); **Business** + **News**. "Generated 2 days ago · Regenerate" replaces a stale cached report. |
| `/compare?a=X&b=Y` | Two tickers side by side: hero, valuation and quality rows, operating-margin and per-share growth overlays, risk diffs. |
| `/lens/:id` | One metric across a group of companies over 10 years from SEC XBRL, with a cited AI read. First lens: **megacap tech capex** (AAPL, MSFT, GOOGL, AMZN, META, NVDA, TSLA) — capex intensity distribution by year, capex dollars by company, capex ÷ operating cash flow. |
| `/` | Today: SPY, QQQ and IWM's options at a glance (price and the day's change, IV30 against realized, IV percentile, expected move), each opening its options page, and with the owner key a line summing the positions and the watchlist screened (IV rank and percentile, IV over HV, the 30-day move, the next report). The sidebar (Search ⌘K; Trade: Today, Options, Walls, Positions, Trades; the watchlist; Research: Companies, Compare, Lenses) and a **market strip** (S&P 500, Nasdaq 100, Dow, VIX, our fear & greed estimate, Russell 2000, 10Y, dollar, gold, WTI, bitcoin) sit on every page. |

## Quickstart

```bash
# 1. Clone
git clone https://github.com/xuanbai01/Market-Analysis-Agent.git
cd Market-Analysis-Agent

# 2. Environment
cp .env.example .env              # dev defaults, no real secrets required

# 3. Database
docker compose up -d db            # Postgres 15 on :5432 (+ test_db)

# 4. Install + migrate + run the API
uv sync                            # pinned deps (Python 3.11 via .python-version)
uv run alembic upgrade head        # schema + seed rows
uv run uvicorn app.main:app --reload

# 5. Dashboard (second terminal)
cd frontend && npm install && npm run dev   # http://localhost:5173
```

Verify with `curl http://localhost:8000/v1/health` → `{"status":"ok","db":true}` and the Swagger UI at <http://localhost:8000/docs>. Reports need one LLM key in `.env`: `ANTHROPIC_API_KEY` (default `LLM_PROVIDER=anthropic`) or `LLM_PROVIDER=deepseek` + `DEEPSEEK_API_KEY`. `FRED_API_KEY` and `NEWSAPI_KEY` are optional; those sections degrade without them.

[docs/GETTING_STARTED.md](docs/GETTING_STARTED.md) covers the frontend, both test suites and troubleshooting (Windows port clashes, stale `.env`, and the other setup problems this project has hit).

## API

| Endpoint | State |
|---|---|
| `POST /v1/research/{symbol}?focus={full,earnings}&refresh={false,true}` | ✅ **The primary endpoint.** 9 sections in `full` (Business, News, Valuation, Quality, Capital Allocation, Earnings, Peers, Risk Factors, Macro) plus the analyst view; 4 in `earnings`. Cached up to 7 days; per-IP rate limit on fresh reports. |
| `GET /v1/research?limit=20&offset=0&symbol=...` | ✅ Paginated report summaries for the past-reports list. |
| `GET /v1/market/{symbol}/prices?range={60D\|1Y\|5Y}` | ✅ OHLCV from the `candles` cache, falling through to a yfinance ingest on a miss. |
| `GET /v1/market/overview` | ✅ The market strip: headline quotes + our fear & greed estimate. In-memory cache, serves stale on provider failure. |
| `GET /v1/options/{symbol}`, `/chain/{expiry}`, `/macro`, `/open-interest`, `/read` | ✅ The options page: Yahoo's chains through our own IV code, a fund's macro-event moves, the stored open interest by strike (the walls page) and its cited read. Cached 15 min; cache misses rate-limited per IP. |
| `POST /v1/options/snapshots`, `GET /v1/options/snapshots/coverage` | ✅ The daily IV history, triggered each weeknight by a Fly machine, and its alarm. |
| `/v1/owner/*` | ✅ Owner only (`X-Owner-Key` on top of the shared secret; left out of the schema): positions, the watchlist screener, live chains, roll quotes and IV history from tastytrade, the encrypted trade copy, its journal, CSV and held-to-expiry comparison. |
| `GET /v1/lens`, `GET /v1/lens/{id}` | ✅ Cross-company lenses from SEC XBRL. |
| `GET /v1/demo`, `/v1/demo/research/{symbol}`, `/v1/demo/market/{symbol}/prices` | ✅ Public, read-only: stored reports and prices for the tickers in `DEMO_SYMBOLS`. Never generates anything. |
| `GET /v1/health` | ✅ Pings the DB. |
| `GET/POST /v1/symbols`, `GET /v1/news`, `GET /v1/news/{id}`, `POST /v1/news/ingest`, `POST /v1/market/ingest`, `GET /v1/market/{symbol}`, `GET /v1/market/{symbol}/history` | ✅ Phase 1 data routes. |

With `BACKEND_SHARED_SECRET` set (production), every route except `/`, `/v1/health` and the three demo routes requires `Authorization: Bearer <secret>`; CORS allows only `FRONTEND_ORIGIN`. Errors are [RFC 7807 problem+json](https://www.rfc-editor.org/rfc/rfc7807) via [app/core/errors.py](app/core/errors.py).

```bash
# Cold call: ~20–90 s (tool fan-out + two LLM calls; uncached 10-K filings take longest)
curl -X POST http://localhost:8000/v1/research/AAPL -o report.json

# Same call within 7 days: served from research_reports, no LLM call
curl -X POST http://localhost:8000/v1/research/AAPL -o report-cached.json

# Force a fresh report (consumes a rate-limit token)
curl -X POST "http://localhost:8000/v1/research/AAPL?refresh=true" -o report-fresh.json
```

`uv run python scripts/smoke.py AAPL --skip-13f` runs each data tool against the live providers without the LLM — a fast check that nothing drifted upstream.

## How a report is built

```
POST /v1/research/{symbol}?focus=full
        │
        ▼
   Cache lookup (research_reports, default 7 days) ── hit ──▶ return (no LLM, no token)
        │ miss
        ▼
   Rate limit (per-IP token bucket; default 3/h, 10/h in production)
        │
        ▼
   Orchestrator — deterministic everything except prose
   ─ data tools in parallel (fundamentals, earnings, peers, macro,
     10-K business + risk diff, business info, news)
   ─ static SECTION_TO_CLAIM_KEYS: code picks the claims, not the LLM
   ─ derived comparison claims computed in code (YoY margins, TTM FCF
     yield, payout + coverage, premium to peer median, beat streak …)
   ─ two LLM calls in parallel, both under forced schemas:
       section prose (summary + one-line card narrative per section)
       analyst view (bull / bear / changed / watch, cites claim ids)
   ─ citations checked in code: unknown ids and points whose quoted
     numbers match none of their cited claims are dropped
   ─ confidence + layout signals (unprofitable, cash runway …) computed
        │
        ▼
   Cache upsert ──▶ ResearchReport { sections[claims, summary, card_narrative,
                                    confidence], thesis, layout_signals, … }
```

**Data tools** — each is a focused async function, every external call logged via `log_external_call`:

| Tool | Source |
|---|---|
| `fetch_fundamentals` | yfinance info + quarterly statements (16 history-bearing claims) |
| `fetch_earnings` | yfinance earnings dates: 20 quarters of EPS, consensus, beat rate |
| `fetch_peers` | curated sector map + yfinance fallback, peer matrix + medians |
| `fetch_macro` | FRED, sector → series map, ~36 monthly points per series |
| `extract_10k_business`, `extract_10k_risks_diff` | SEC EDGAR 10-K (disk cache, polite crawl); risk paragraphs categorized by the triage model |
| `fetch_business_info` | yfinance business summary, HQ, employees |
| `fetch_news` | Yahoo per-ticker RSS (+ NewsAPI when keyed), ingested per report, categorized by the triage model |
| `xbrl` (lenses) | SEC company-concept API, tags merged year by year, calendar frames |
| `fetch_insider_activity` | officer and director purchases and sales from Form 4s, last six months, 10% holders apart |
| 13F parser, technicals | Phase 2, not on the dashboard today |

**LLM:** `LLM_PROVIDER` picks the backend at call time ([ADR 0006](docs/adr/0006-pluggable-llm-provider.md)): Anthropic (Haiku 4.5 triage + Sonnet 4.6 synthesis; the code default) or DeepSeek V4.1 Flash for both tiers (production). Triage runs the risk and news categorizers; synthesis writes the section prose, the analyst view and the lens read.

### Anti-hallucination disciplines

A research agent that produces well-formatted hallucinations is worse than none. Every PR is held to:

1. **Citation discipline** — every claim cites the tool call that produced it; the schema leaves no other path. Analyst-view and lens points cite claim ids, checked in code.
2. **The model never computes a number** — comparisons are derived claims computed in code; the prompt forbids arithmetic and outside facts.
3. **Per-section confidence** (`high | medium | low`) set programmatically from freshness and sparsity, never by the LLM.
4. **Eval harness** — the factuality rubric checks every number in the summaries, card narratives and analyst view against the claims (including their history). Rubric unit tests run on every PR; the live golden eval (AAPL, NVDA, RIVN, JPM, KO, XOM, DIS) is opt-in with `uv run pytest -m live_llm tests/evals -s`.
5. **`fetched_at` per data point** so stale data never passes as fresh.

### Rate limit posture

The rate limit on `/v1/research/{symbol}` runs **after** the cache lookup: cache hits are free, only fresh reports consume tokens, because the limit exists to bound LLM cost. The code default is 3 fresh reports per IP per hour; production runs 10/h (`RESEARCH_RATE_LIMIT_PER_HOUR` in `fly.toml`). To make every request consume a token, move `enforce_research_rate_limit` into the route decorator's `dependencies` in [`app/api/v1/routers/research.py`](app/api/v1/routers/research.py) and invert `test_cache_hits_do_not_consume_rate_limit_tokens` / `test_rate_limit_runs_after_cache_miss_only`.

## Repository layout

```
/
├── app/                         # FastAPI application
│   ├── main.py                  # app factory, CORS, error handlers, router mounting
│   ├── core/                    # settings, auth (shared secret), cors, errors, observability
│   ├── api/v1/routers/          # health, symbol, news, market, research, lens, options, owner, demo
│   ├── db/models/               # Symbol, NewsItemModel, NewsSymbol, Candle, ResearchReportRow
│   ├── schemas/                 # Pydantic request/response (research.py is the report schema)
│   └── services/                # data tools, orchestrator, derived claims, thesis, layout
│                                # signals, cache, rate limit, LLM adapters, xbrl + lens,
│                                # market overview + sentiment, options_*, tastytrade + owner_*
├── alembic/versions/            # 0001 baseline … 0007 option_oi_strikes
├── frontend/                    # Vite + React 18 + TS dashboard (see frontend/README.md)
│   └── src/
│       ├── components/          # AppShell, SidebarShell, MarketStrip, SymbolDetailPage (lazy)
│       │                        # and its cards; compare/, lens/, search/ (each lazy)
│       └── lib/                 # Zod schemas, API client, per-card extractors, formatters,
│                                # watchlist / recent storage
├── tests/                       # pytest-asyncio, per-test SAVEPOINT rollback; tests/evals/
├── docs/                        # architecture, deployment, security, testing, commands, ADRs 0001–0010
├── tasks/                       # todo.md, lessons.md, dogfood logs
├── scripts/smoke.py             # every data tool against live providers
├── design_doc.md                # long-form system design
├── fly.toml · Dockerfile · docker-compose.yml · pyproject.toml
```

## Development

| Task | Command |
|---|---|
| API dev server | `uv run uvicorn app.main:app --reload` |
| Dashboard dev server | `cd frontend && npm run dev` |
| Backend tests | `uv run pytest -v` (needs Postgres at `DATABASE_URL`) |
| Frontend tests | `cd frontend && npm run test` |
| Lint | `uv run ruff check app tests` · `cd frontend && npm run lint && npm run typecheck` |
| Migrations | `uv run alembic upgrade head` |

More in [docs/commands.md](docs/commands.md).

## CI and deployment

Every PR runs ([.github/workflows/ci.yml](.github/workflows/ci.yml)): backend `ruff` + `pytest` against a Postgres service; frontend lint, typecheck, vitest and build; the browser tests (Playwright and axe, every page at a desktop and a phone size); a production-image job that builds the Dockerfile and boots it against Postgres (`alembic upgrade` + `/v1/health`); and Gitleaks. A separate workflow ([.github/workflows/ai-review.yml](.github/workflows/ai-review.yml)) has DeepSeek review the PR and post one comment ([scripts/ai_review.py](scripts/ai_review.py)): a full review in parts when it opens, then each push's changes.

A push to `main` deploys both halves: [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) runs `flyctl deploy` (each deploy migrates once, `release_command` in `fly.toml`) and Vercel builds `frontend/`. Setup, secrets and operations are in [docs/deployment.md](docs/deployment.md); rationale in [ADR 0002](docs/adr/0002-deployment.md).

## Roadmap

- **Now: the trading loop** ([ADR 0010](docs/adr/0010-trading-loop-center.md)) Built: the options page with tastytrade's live views ([ADR 0008](docs/adr/0008-options-from-free-snapshots.md), [ADR 0009](docs/adr/0009-tastytrade-live-personal.md)), `/positions`, `/trades` with its journal, and, in December 2026, Today as the home page, the walls page, macro events and the VIX curve for funds, and ADR 0010's three features: the watchlist screener, the pre-trade check, and roll and manage. Next ([tasks/todo.md](tasks/todo.md)): the rest of the owner's checks against tastytrade (most passed on 2026-12-24), whether Yahoo's open interest runs a session behind tastytrade's, and the owner's pick of what the public demo shows.
- **Phase 1 — Core infrastructure** ✅ FastAPI, Alembic, tests, yfinance ingest, technicals, Fly + Neon, push-to-deploy.
- **Phase 2 — Research assistant** ✅ Citation-enforcing schema, free-data tools, deterministic orchestrator, cache, rate limit, golden eval.
- **Phase 3 — Visual-first depth** ✅ `Claim.history` on fundamentals, earnings and macro; history-aware rubric.
- **Phase 4 — Symbol-centric dashboard** ✅ ([ADR 0005](docs/adr/0005-symbol-centric-dashboard.md)) Strata design, dedicated cards and SVG charts, adaptive layouts for distressed names, Compare, search / watchlist / recent; 4.8 deployed it and ran the dogfood gate, which also brought readable chart axes, the sidebar rewrite, the market strip, Regenerate, error boundaries and the layout pass.
- **Phase 5 — Narrative layer** ✅ (the 4.8 gate's outcome, [ADR 0007](docs/adr/0007-analytical-narratives.md)) Derived comparison claims and interpretive card prose, the cited analyst view, and the megacap capex lens.
- **Phase 6 — XBRL Tier 2** ⏸ Segment and geography revenue, RPO. Under ADR 0010 the research dashboard is kept working but not extended, so this waits for the owner to return to value diligence.
- **Indefinitely deferred** ⏸ `search_history` (pgvector RAG), Reddit sentiment, real auth + per-user cost caps.

[design_doc.md](design_doc.md) has the system design; the [ADRs](docs/adr/) have the reasoning behind each pivot.

## Contributing

A personal learning / portfolio project, but PRs are welcome:

1. Read [docs/workflow.md](docs/workflow.md) — TDD is non-negotiable for business logic.
2. Read [docs/security.md](docs/security.md) — especially A09 on logging every external call.
3. Open a PR against `main`; the C.L.E.A.R. checklist in [the PR template](.github/pull_request_template.md) is enforced by review.

## License

No license file yet. Treat as all-rights-reserved until one lands.

# Financial Market Analysis Agent — Design

> **Status:** the owner's **options trading loop** is the center ([ADR 0010](docs/adr/0010-trading-loop-center.md), 2026-12-22), beside the **AI equity research dashboard** it grew from (Phases 1–5, kept working, not extended). Live at <https://market-analysis-agent-red.vercel.app> (shared-secret sign-in; the owner's pages take a second key), API at <https://market-analysis-agent.fly.dev>. How it got here: the v1 "real-time multi-agent platform" was cut by [ADR 0003](docs/adr/0003-pivot-equity-research.md), which made this a research assistant; **visual-first** per [ADR 0004](docs/adr/0004-visual-first-product-shape.md); a **symbol-centric dashboard** per [ADR 0005](docs/adr/0005-symbol-centric-dashboard.md); prose that **interprets** per [ADR 0007](docs/adr/0007-analytical-narratives.md); options from free chains per [ADR 0008](docs/adr/0008-options-from-free-snapshots.md); the owner's tastytrade account per [ADR 0009](docs/adr/0009-tastytrade-live-personal.md). This doc is the single source of truth for scope, architecture and roadmap; the v1 design lives in git history.

## Goal

Help the owner trade options: directional buys, verticals and iron condors on US equities and ETFs. Each stage of a trade has a page, and each page shows figures computed in code and the history behind them, never a pick:

1. **Find:** what's worth a look. The watchlist and recent tickers, the market strip.
2. **Decide:** the options page. Term structure and the expected-move cone, the smile, positioning, the implied earnings move against past ones, IV against its own history, a strategy builder and a cited AI read. Yahoo's free chains through our own IV code; tastytrade's live quotes with the owner key.
3. **Manage:** `/positions`. The owner's legs at live marks, Greeks in dollars, the payoff and what-ifs, the chance of profit.
4. **Review:** `/trades`. The journal from an encrypted copy of the owner's trades: realized P&L, the scorecard, what works, habits, held to expiry.

Beside the loop, kept working but not extended (ADR 0010), is the **research dashboard**. Given a US-equity ticker, it shows a fully cited dashboard (price, quality, earnings, valuation against peers and its own history, per-share growth, cash and capital returns, 10-K risk-factor changes, insider activity, macro, business and news) with an analyst view that argues the bull and bear case from the report's own numbers, plus two-ticker compare and cross-company lenses. It served long-term value diligence, and returns to the center if that does.

Cost target: **$5–15 / month all-in** (free-tier infra + free data + per-call LLM). Actual: ~$0–5/mo; a fresh report costs about a cent on DeepSeek Flash.

## Scope

**In:** the loop's four stages for the owner's own trading; real-time options quotes, market history and the owner's positions and trades from their tastytrade account, for the owner only (ADR 0009); research dashboards on US-listed equities, generated on demand and cached up to 7 days; two-ticker compare; cross-company lenses from SEC XBRL; a headline-markets strip; a public read-only demo of the research dashboard.

**Out:** advice of any kind (picks, rankings, buy/sell recommendations: the loop shows figures and history); placing orders (the tastytrade grant only reads); storing tastytrade's market data or showing it to anyone but the owner, a model included; paid data feeds; intraday alerts; a scheduled news firehose; a Discord client; Reddit sentiment; DCF / fair-value estimates.

## Architecture (current)

```
Browser (Vercel: React 18 + Vite, TanStack Query, Zod)
    │  Authorization: Bearer <shared secret> (+ X-Owner-Key on /v1/owner); CORS allows one origin
    ▼
┌─────────────────────────────────────────────────────────┐
│ FastAPI 0.115 on Fly.io — async SQLAlchemy 2.0 + asyncpg│
│ RFC 7807 errors · log_external_call on every call out   │
└─────────────────────────────────────────────────────────┘
    │
    ├── POST /v1/research/{symbol}
    │     cache lookup ─▶ rate limit (miss only) ─▶ orchestrator
    │       ├ data tools in parallel (asyncio.gather, exceptions captured)
    │       ├ deterministic claim builders + derived comparisons
    │       ├ LLM, two calls in parallel, forced schemas:
    │       │    section prose  ·  analyst view (claim-id citations)
    │       ├ citation check in code; confidence + layout signals
    │       └ cache upsert (research_reports, JSONB)
    │
    ├── GET /v1/options/{symbol}         Yahoo chains ─▶ our IVs ─▶ term structure, smile,
    │                                    positioning, earnings move (/read: the cited read)
    ├── POST /v1/options/snapshots       the daily IV history (a Fly machine triggers it)
    ├── /v1/owner/*                      owner key: tastytrade positions, live chains and IV
    │                                    history; the encrypted trade copy and its journal
    ├── GET /v1/lens/{id}       SEC XBRL ─▶ window + stats + facts ─▶ cited read
    ├── GET /v1/market/overview headline quotes + fear & greed estimate
    ├── GET /v1/market/{symbol}/prices   candles cache, yfinance on miss
    └── Phase 1 data routes (symbols, news, market ingest/history)
```

Layering: `router → service → repository / external`. Business logic never lives in routers. Per-file map in [docs/architecture.md](docs/architecture.md).

### Storage

- **Postgres on Neon** (managed, autosuspend); schema in `alembic/versions/`.
- **Disk caches** for SEC responses (filings, XBRL company concepts; 24 h for XBRL).
- **In-memory TTL caches** for the market strip (5 min quotes, 1 h sentiment) and lenses (24 h), each serving the last good value when a refresh fails.
- **No Redis, no Celery.** One scheduled job: a Fly machine scheduled hourly calls `POST /v1/options/snapshots` each weeknight evening to record option IVs, which no free source keeps; a GitHub Actions cron calls it too and raises the alarm when a session is lost ([ADR 0008](docs/adr/0008-options-from-free-snapshots.md), amended 2026-12: GitHub fired the cron 4 to 24 hours late).

### Hosting

- **Fly.io** — shared-CPU 512 MB machine, region IAD, auto-stop (first request after idle wakes it). Deploys on push to `main`; each deploy migrates once (`release_command` in `fly.toml`) before the new machines start.
- **Vercel** — builds `frontend/` on push to `main`; `VITE_BACKEND_URL` points at Fly.
- **Neon** — Postgres free tier. Rationale for Fly + Neon in [ADR 0002](docs/adr/0002-deployment.md); runbook in [docs/deployment.md](docs/deployment.md).

## Tech stack (current pins)

| Layer | Tech |
|---|---|
| Language | Python 3.11 (backend), TypeScript 5.6 (frontend) |
| Web framework | FastAPI 0.115 |
| ORM / migrations | SQLAlchemy 2.0 (async) + asyncpg · Alembic 1.13 |
| Validation | Pydantic 2.9 (backend) · Zod (frontend mirrors) |
| LLM | Switchable via `LLM_PROVIDER` ([ADR 0006](docs/adr/0006-pluggable-llm-provider.md)): Anthropic SDK (Haiku 4.5 triage + Sonnet 4.6 synth; code default) or DeepSeek V4.1 Flash via the `openai` SDK (production) |
| Market data | yfinance 1.3 |
| Filings | SEC EDGAR (filings + XBRL company-concept API) |
| News | Yahoo per-ticker RSS + NewsAPI free tier |
| Macro | FRED |
| Broker data | tastytrade Open API, the owner's account: OAuth with `scope=read`, REST and DXLink; live only, never stored or prompted (ADR 0009) |
| Frontend | React 18 + Vite + Tailwind + TanStack Query + react-router 6; hand-rolled SVG charts |
| Database | PostgreSQL 15 (Docker locally; Neon in prod) |
| Hosting | Fly.io (API) + Vercel (dashboard) |
| Tests | pytest 9 + pytest-asyncio 1.5 · vitest 4 + happy-dom 21 · Playwright + axe |
| Lint | ruff · ESLint + `tsc` |
| CI | GitHub Actions: backend, frontend, browser tests, production-image boot, Gitleaks, AI PR review |

**Deliberately not used:** LangChain, Celery, Redis, Pinecone, a charting library (the charts are hand-rolled SVG; Recharts was removed in 2026-11). The single-agent-with-tools pattern doesn't need them.

## Data model

| Table | Columns | Indexes | Notes |
|---|---|---|---|
| `symbols` | `symbol` (PK), `name` | — | Seeded with NVDA, SPY; upserted before any candle or news write. |
| `candles` | `(symbol, ts, interval)` PK; OHLCV; FK on `symbol` | `(symbol, interval, ts DESC)` | Append-only; read-through cache for the price chart. |
| `news_items` | `id` (`sha256(url)`) PK, `ts`, `title`, `url`, `source` | `ts DESC` | Hash id collapses duplicates across providers. |
| `news_symbols` | `(news_id, symbol)` composite PK; cascading FKs | `(symbol, news_id)` | Tags articles to symbols. |
| `option_iv_snapshots` | `(symbol, trade_date)` PK; IV30/IV90, 25-delta skew, RV20/60, open interest and volume, `method_version`, `detail` JSONB (the raw near-money quotes) | — | One row per ticker per trading day, first good row wins; written by the daily cron (ADR 0008). |
| `options_tracked` | `symbol` PK, `last_viewed` | — | Symbols whose options page was opened; the daily run snapshots them for 60 days. |
| `option_oi_totals` | `(symbol, trade_date)` PK; call/put open interest and volume over every listed expiry | — | Whole-chain totals for QQQ, SPY and NVDA, written by the daily run after its snapshots. |
| `owner_transactions` | `id` PK (tastytrade's), `key_version`, `nonce`, `ciphertext`, `estimated_fee` | — | The owner's trades, each sealed with AES-256-GCM under `OWNER_VAULT_KEY`; nothing else in the clear (ADR 0009, amended). |
| `research_reports` | `(symbol, focus, report_date)` PK; `report_json` JSONB; `generated_at` | — | Report cache; lookup windowed by `generated_at` (`RESEARCH_CACHE_MAX_AGE_HOURS`). |

**Report shape** (`app/schemas/research.py`): `ResearchReport { symbol, name, sector, sections[Section{title, claims[Claim{description, value, unit, source, history[]}], summary, card_narrative, confidence}], thesis: Thesis | None, layout_signals, overall_confidence, tool_calls_audit, generated_at }`. New fields always default so cached rows round-trip unchanged.

## Tools and derived claims

Tools live in `app/services/`. Each is a focused async function; sync providers run in `asyncio.to_thread`; every external call is wrapped in `log_external_call`. Tests mock at the provider registry, not at the network.

| Tool | Source | Feeds |
|---|---|---|
| `fetch_fundamentals` | yfinance info + quarterly statements | Hero, Quality, Capital Allocation, Valuation |
| `fetch_earnings` | yfinance earnings dates (20 quarters) | Earnings |
| `fetch_peers` | curated sector map + yfinance fallback | Valuation, Peers |
| `fetch_macro` | FRED, sector → series map | Macro |
| `extract_10k_business` / `extract_10k_risks_diff` | SEC EDGAR 10-K; risk paragraphs categorized by triage LLM | Business, Risk Factors |
| `fetch_business_info` | yfinance summary, HQ, employees | Business |
| `fetch_news` | Yahoo RSS + NewsAPI, ingested per report, categorized by triage LLM | News |
| `xbrl.annual_series` | SEC company-concept API (tags merged per year, CY frames) | Lenses |
| `fetch_annual_history` | SEC XBRL annual facts, split-adjusted with yfinance splits; ten years of closes | Quality (ten-year per-share growth), Valuation (P/E, P/S and P/FCF at each fiscal year-end) |
| `fetch_insider_activity` | SEC Form 4s, last six months (company's own filings only) | Insider Activity |
| `options_chain.fetch_chain` + `options_metrics` / `options_analysis` / `options_earnings` | yfinance option chains (one call gives the expiries, the front chain and spot), `^IRX` for the rate, the earnings schedule (`earnings_calendar`); our own Black-76 IVs from bid/ask | Daily IV snapshot (`option_iv_snapshots`); `GET /v1/options/{symbol}` (term structure, expected-move cone, implied earnings move, past report moves, chain, IV percentile) |
| `tastytrade_client` + `dxlink` | The owner's tastytrade account: positions, transactions, chains, quotes, market metrics; DXLink candles, Summary and Greeks | `/positions`, `/trades`, the options page's live views (owner only; never stored or prompted) |
| `parse_filing` (13F), `compute_technicals` | Phase 2 parser, RSI/SMA | not on the dashboard today |

**Derived claims** (`app/services/research_derived.py`, ADR 0007) are computed in code and added to sections with source `computed.analytics`: year-over-year margin and per-share changes between named quarters, TTM FCF margin and yield, FCF ÷ net income, payout, shareholder yield, dividend coverage, capex intensity, SBC ÷ FCF, net debt ÷ operating cash flow, premium or discount to the peer median, the median of each year-end multiple and today's premium or discount to it, implied EPS growth, beat streak, latest surprise vs average. Banks skip FCF, capex, gross margin and net debt. These give the model comparisons to argue from without ever computing a number itself.

**Layout signals** (`research_layout_signals.py`): unprofitable TTM, beat rate under 30%, cash runway in quarters, negative gross margin, debt rising while cash falls. They drive header pills, the hero metric swap and the distressed card order, and frame the prompt.

## LLM strategy

- **Provider switch.** `LLM_PROVIDER=anthropic|deepseek` at call time; `LLM_TRIAGE_MODEL` / `LLM_SYNTH_MODEL` override per tier. Production runs DeepSeek Flash with thinking disabled; the code default stays Anthropic.
- **Two tiers.** Triage: the risk-paragraph and news categorizers (unknown categories map to OTHER). Synth: section prose, the analyst view, the lens read, the options read.
- **A pipeline, not an agent.** Code runs every tool and computes every figure; each model call fills one schema, and code checks what it wrote. Nothing loops over tools.
- **What never reaches a prompt:** tastytrade's data and the owner's trades (ADR 0009). The options read sees only claims computed from Yahoo's chains.
- **Forced schemas.** Every call fills one named function/tool whose schema is the Pydantic model — no free-form parsing path.
- **What the prompt carries.** Each claim in display units with its history (first → last, low, high), the sector (with a bank note), layout signals when distressed, and the rules: lead with the conclusion, argue from the given comparisons, never compute a number, no outside facts.
- **Analyst view** (`research_thesis.py`): claims are tagged with ids (`[Q3]`); ids resolve to `ClaimRef(section, index)`; a cited claim counts only if the point quotes one of its values at the quoted precision; uncited points are dropped; any failure leaves `thesis=None`. News headlines are excluded as inputs.
- **No user input is interpolated into prompts.** The symbol comes from the validated path; everything else is structured tool output. See [docs/security.md](docs/security.md) A03.

## Anti-hallucination disciplines

Non-negotiable; every PR is held to them.

1. **Citation discipline.** `Source` is frozen (`tool, fetched_at, url, detail`); `Claim` carries `value + unit + source + history`. Free text exists only in `summary`, `card_narrative`, thesis points and the lens read, and each is checked against claims.
2. **Code computes, the model writes.** Comparisons are derived claims; the prompt forbids arithmetic.
3. **Per-section confidence** set programmatically from freshness and sparsity, never by the LLM.
4. **Eval harness.** [`tests/evals/`](tests/evals/): rubric unit tests on every PR (free); the live golden eval (AAPL, NVDA, RIVN, JPM, KO, XOM, DIS) is opt-in with `-m live_llm` or the Live Eval workflow, and runs before any change to report content. The factuality rubric reads unit-suffixed numbers whole, accepts history values, and covers summaries, card narratives and the analyst view.
5. **`fetched_at` per data point** — the wall time the upstream call returned.

## API surface

| Group | Routes | Auth (when `BACKEND_SHARED_SECRET` is set) |
|---|---|---|
| Health | `GET /v1/health` | open |
| Research | `POST /v1/research/{symbol}?focus={full,earnings}&refresh=`, `GET /v1/research` | bearer |
| Market | `GET /v1/market/{symbol}/prices?range=`, `GET /v1/market/overview`, `POST /v1/market/ingest` | bearer |
| Market (Phase 1 reads) | `GET /v1/market/{symbol}`, `GET /v1/market/{symbol}/history` | bearer |
| Lenses | `GET /v1/lens`, `GET /v1/lens/{id}` | bearer |
| Options | `GET /v1/options/{symbol}`, `GET /v1/options/{symbol}/chain/{expiry}`, `GET /v1/options/{symbol}/read`, `POST /v1/options/snapshots` (the daily triggers' target), `GET /v1/options/snapshots/coverage` (the alarm) | bearer; page builds rate-limited per IP |
| Owner | `GET /v1/owner/status`, `/positions`, `/trades`, `/trades.csv`, `/trades/held-to-expiry`, `/options/{symbol}/live/{expiry}`, `/options/{symbol}/history`, `/options/{symbol}/chain` | bearer + `X-Owner-Key` (404 when the key is unset, a lockout after wrong keys); left out of the schema |
| Demo | `GET /v1/demo`, `/v1/demo/research/{symbol}`, `/v1/demo/market/{symbol}/prices` | **open by design**: stored data for `DEMO_SYMBOLS` only, never generates |
| Symbols / News | `GET /v1/symbols`, `GET /v1/news`, `GET /v1/news/{id}`, `POST /v1/symbols`, `POST /v1/news/ingest` | bearer |

Errors are RFC 7807 problem+json via [`app/core/errors.py`](app/core/errors.py); `Retry-After` (429) and `WWW-Authenticate` (401) survive the wrap.

## Cost model

| Item | Monthly | Notes |
|---|---|---|
| Fly.io shared-CPU 512 MB | $0–5 | Auto-stop; idle cost ~$0 |
| Neon free tier | $0 | 0.5 GB storage, autosuspend |
| Vercel hobby | $0 | Static build |
| LLM | $0–5 | ~1¢ per fresh report on DeepSeek Flash (two synth calls + categorizers); cache hits free |
| NewsAPI / FRED / SEC / yfinance | $0 | Free tiers |
| **Estimated total** | **$0–10** | Well inside the original $50–80 budget |

The per-IP rate limit on fresh reports (default 3/h; 10/h in production) runs after the cache lookup, so re-reading a report is free.

## Security

Active OWASP mitigations in [docs/security.md](docs/security.md). The non-negotiables:

- **A01 access.** Shared-secret bearer auth on every route but the health check and the demo; single-origin CORS. The one open exception is the read-only demo, which serves stored reports for a configured list of tickers and can't spend anything.
- **A09 observability.** Every external call (LLM, yfinance, SEC, FRED, news) logged with service id, input/output shape, latency, timestamp and outcome via `log_external_call`.
- **A03 injection.** No user input in SQL strings (typed `select()`) or LLM prompts (structured slots only).
- **The owner's data.** A second key on `/v1/owner`; tastytrade read-only, never stored, prompted or shown in the demo; the trade copy sealed per row ([docs/security.md](docs/security.md) A01, A02, A07).
- **Honest clients.** No bot-check circumvention: CNN's fear & greed endpoint refuses automated clients, so the strip shows our own labelled estimate instead.

Real auth and per-user cost caps land only when there are real users.

## Roadmap

**Now: the trading loop ([ADR 0010](docs/adr/0010-trading-loop-center.md)).** Built: options analysis (ADR 0008), tastytrade live (ADR 0009), `/positions`, and `/trades` with its journal. Next, in order, each as two PRs (backend, then page):

1. **The owner's checks against tastytrade** (`tasks/owner-todo.md` §2 and §4), since the next three build on those figures.
2. **Pre-trade check** (decide): in the strategy builder, the fees as a share of max profit from the owner's own history, how often five years of moves went past the breakevens, a report before expiry, and the owner's record on that structure and ticker.
3. **Watchlist screener** (find): one table across the watchlist (IV rank and percentile, IV against HV, the expected move, days to the next report), live and in memory.
4. **Roll and manage** (manage): what rolling a held position would credit or cost at live quotes, and a digest of positions near a short strike, a wall or a report.

Open: what a visitor sees of the loop (ADR 0010 lists four ways).

**Done, oldest first.** Phases 1–5 and the three entries after them built the research dashboard, now kept working but not extended (ADR 0010); options analysis and tastytrade started the loop.

**Phase 1 — Core infrastructure (done).** FastAPI scaffold, async DB stack, Alembic, yfinance ingest, technicals, observability, RFC 7807, Fly + Neon, CI.

**Phase 2 — Equity research assistant (done).** Citation-enforcing schema, free-data tools, deterministic-everything-except-prose orchestrator, report cache, per-IP rate limit, golden eval.

**Phase 3 — Visual-first depth (done; PRs #35 → #44).** `Claim.history`, multi-period fundamentals / earnings / macro, history-aware rubric.

**Phase 4 — Symbol-centric dashboard (done; PRs #46 → #82).** Per ADR 0005.
- **4.0 → 4.7:** Strata tokens, router, dedicated cards and hand-rolled SVG charts, per-card narratives, adaptive layouts for distressed names, Compare, search / watchlist / recent, lazy route chunks.
- **4.8 deploy + dogfood gate (2026-11):** locked every costly route behind the shared secret, news ingested per report, frontend + image CI jobs, Fly + Vercel + DeepSeek in production. Dogfooding (AAPL, NVDA, MSFT, AVGO, KO, RIVN, JPM) fixed prose units, chart readability (axes, baselines, $/share panels, stat tiles), the sidebar, report freshness (Regenerate), error boundaries and the card layout (full-width big cards, one equal-height row of small cards, sticky section nav, Capital returns card), and added the market strip. Log: [tasks/dogfood-2026-11.md](tasks/dogfood-2026-11.md).
- **Gate decision:** the owner's verdict was that the cards "just display data" and asked for deeper, cross-company analysis — the Phase 5 signal. Segment and geography breakdowns did not come up, so Phase 6 stays deferred.

**Phase 5 — Narrative layer (done, as ADR 0007).** Derived comparison claims + interpretive card prose; the cited analyst view (bull / bear / changed / watch); lenses, starting with megacap tech capex. A separate `?focus=thesis` mode wasn't needed — the analyst view rides on full reports.

**Phase 6 — XBRL Tier 2 (deferred).** Segment and geography revenue, RPO. The lens XBRL client is the starting point. Under ADR 0010 it waits for the owner to return to value diligence and ask for segment mix (NVDA Data Center vs Gaming, AMZN AWS vs Retail).

**Valuation against own history (done, 2026-11-13).** Each fiscal year-end's multiples, their medians and today's premium or discount to them, drawn on the Valuation card.

**Public read-only demo (done, 2026-11-13).** `/demo` shows pre-built reports for a configured list of tickers without sign-in; the production rate limit dropped from 30 to 10 an hour alongside.

**Insider activity (done, 2026-11-13).** Officer and director trades from Form 4s, holders apart, on their own card.

**Options analysis (2026-11-15; [ADR 0008](docs/adr/0008-options-from-free-snapshots.md)).** The owner trades directional options and spreads. Free yfinance chains, our own IVs, a separate `/options/:ticker` page, and a daily IV snapshot (started first, because history can't be fetched later) for IV percentile and rank. The snapshot (#109), the report API (#110), the `/options/:ticker` page (#111), a strategy builder (#113) and a cited AI read are in: the plan's five PRs. Plan in [tasks/todo.md](tasks/todo.md).

**tastytrade (2026-11-15; [ADR 0009](docs/adr/0009-tastytrade-live-personal.md)).** The owner's funded account as a live, read-only overlay: real-time quotes, market history to view, and their own trades. Its market data is never stored, put in a prompt or shown in the demo, per tastytrade's Open API terms; the owner's trades are stored, sealed per row (ADR 0009, amended). PRs A–D are in: the client and probe, live quotes on the options page, ten years of IV history, and the trade journal; then `/positions`, the encrypted trade copy and every expiry live.

The compare narrative (4.6.B) and the buybacks vs dividends lens stay deferred under ADR 0010.

**Indefinitely deferred.** `search_history` (pgvector RAG), Reddit sentiment, real auth + per-user cost caps + Redis-backed rate limiting.

## Risks

| Risk | Mitigation |
|---|---|
| Upstream scrapers / schemas drift (yfinance, EDGAR) | Defensive lookups; missing fields become `None` claims with a stable shape; tools fail independently (`return_exceptions=True`); `scripts/smoke.py` checks drift. |
| LLM writes a wrong number or a wrong citation | Code computes comparisons; citations resolved and checked in code; rubric on every number; golden eval before prompt changes. |
| LLM cost overruns | Cache before rate limit, per-IP limit, a cheap production model, shared-secret gate. |
| Stale cached reports after a fix | `REPORT_VERSION`: a report cached before the current version rebuilds on its next visit. Report age and Regenerate cover the rest. |
| A card meets data it can't draw | Error boundary per card; unknown claim units parse as null. |
| Free-data sparsity | Per-section confidence, `fetched_at`, cards that hide when empty, and a line under the dashboard header naming the tools that found nothing. |
| One broker | Live figures in three of the loop's four stages come from tastytrade. If the grant or its terms change, the options page falls back to Yahoo's delayed chain, the journal keeps its stored copy, and `/positions` stops. |
| The research side breaks unseen | Nobody opens it and CI mocks the providers: run `scripts/smoke.py` once a month (ADR 0010). |
| A company moves to a new SEC registrant | The 10-Ks and XBRL history stay under the old one, with no link published; `sec_registrants.py` keeps the links by hand, and the empty-tool line is how a missing one gets noticed. |

## ADR index

- [ADR 0001](docs/adr/0001-stack-choice.md) — FastAPI + async SQLAlchemy + PostgreSQL
- [ADR 0002](docs/adr/0002-deployment.md) — Fly.io + Neon
- [ADR 0003](docs/adr/0003-pivot-equity-research.md) — Pivot to AI Equity Research Assistant
- [ADR 0004](docs/adr/0004-visual-first-product-shape.md) — Visual-first, delta-driven (no Morningstar narrative chase)
- [ADR 0005](docs/adr/0005-symbol-centric-dashboard.md) — Symbol-centric dashboard with adaptive layouts
- [ADR 0006](docs/adr/0006-pluggable-llm-provider.md) — Switchable LLM provider (Anthropic / DeepSeek)
- [ADR 0007](docs/adr/0007-analytical-narratives.md) — Card prose that interprets; derived claims; analyst view; lenses
- [ADR 0008](docs/adr/0008-options-from-free-snapshots.md) — Options analysis from free chain snapshots, with our own daily IV history
- [ADR 0009](docs/adr/0009-tastytrade-live-personal.md) — tastytrade as a live, personal, read-only data source
- [ADR 0010](docs/adr/0010-trading-loop-center.md) — Center the product on the owner's trading loop; keep the research dashboard working, not extended

## Resume framing

What this project demonstrates, with backing in the codebase. Since ADR 0010 the trading side leads; the research side carries the AI engineering.

| Skill | Backed by |
|---|---|
| Production system design | Live Fly + Vercel + Neon deploy, migrations once per deploy, RFC 7807 errors, a log line for every external call, a scheduled job with its own alarm, CI that boots the production image |
| Options math in code | Black-76 IVs on a put-call-parity forward from bid/ask, time to expiry from the quote time (half days, DST), the smile, implied earnings moves, positioning (gamma and delta exposure, walls, the gamma flip), a strategy builder held to the Python by a golden file |
| Live data under strict terms | tastytrade OAuth with a read-only scope check, a GET allowlist, DXLink pinned to the feed host; nothing stored, prompted or shown publicly (ADR 0009) |
| Security engineering | A second owner key with a lockout, AES-256-GCM per row with associated data, an image that installs exactly the hashed lock, branch protection, Gitleaks, OWASP notes per route |
| Applied AI engineering | Forced structured outputs, a provider-switchable LLM layer, parallel calls, claim-id citations verified in code. A pipeline, not an agent: code picks the tools and computes every figure |
| Anti-hallucination engineering | Code-computed comparisons, a citation-enforcing schema, programmatic confidence, a factuality rubric over every number, a live golden eval, unbacked numbers dropped from the options read |
| Data visualization and accessibility | Hand-rolled SVG charts with axes, baselines and hover; adaptive layouts; Playwright and axe on every page at desktop and phone sizes, chart-text contrast and a 12 px floor checked |
| Cost-aware engineering | Free data + free-tier infra, cache-before-rate-limit, about a cent per fresh report |
| Test discipline | TDD on services, mocked providers, the counts in [docs/testing.md](docs/testing.md), a separate eval harness, an AI reviewer measured against labelled findings |
| Tradeoff articulation | ADRs 0001–0010 capture the why behind each pivot, two product pivots included; dogfood logs show what changed and why |

# Market Analysis Agent — Frontend

React 18 + Vite + TypeScript dashboard for the [Market Analysis Agent](../) backend. Live at <https://market-analysis-agent-red.vercel.app> (sign in with the backend's shared secret).

## Screens

| Route | What |
|---|---|
| `/login` | Paste the shared secret; it's probed against `GET /v1/research?limit=1` and kept in `localStorage`. |
| `/` | Today: SPY, QQQ and IWM's options at a glance (price and the day's change, IV30 against RV20, IV percentile, expected move), each opening its options page, and with the owner key a line summing the positions. |
| `/research` | Research › Companies: the research search and past reports (the home page until 2026-12-23). |
| `/symbol/:ticker` | The dashboard: section nav, hero, analyst view, Quality / Earnings / Valuation / Per-share growth, Cash & capital · Capital returns · Risk · Macro, Business + News. Adapts to distressed names (pills, hero metric swap, survival cards first). |
| `/compare?a=X&b=Y` | Two tickers side by side. |
| `/lens`, `/lens/:id` | Cross-company lenses (megacap capex, stock-based compensation, R&D). |
| `/options/:ticker` | A symbol's options (ADR 0008): key stats (IV, open interest and volume, the stock's day and year), expected-move cone, term structure, earnings move, smile, open interest, chain, and a strategy builder on the chosen expiry. Not in the demo. |

Every signed-in page has the sidebar (Search ⌘K, Home, Compare, Lenses, Watchlist, Recent) and the market strip.

## Local dev

```bash
cd frontend
npm install
cp .env.example .env.local     # VITE_BACKEND_URL=http://localhost:8000 (or the Fly URL)
npm run dev                    # http://localhost:5173
```

The backend must allow the dev origin: `FRONTEND_ORIGIN=http://localhost:5173` in the root `.env`. With `BACKEND_SHARED_SECRET` unset (the local default) any value works at sign-in.

## Scripts

| Command | What |
|---|---|
| `npm run dev` | Vite dev server with HMR |
| `npm run build` | `tsc -b && vite build` → `dist/` (prints each chunk's gzip size) |
| `npm run preview` | Serve the production build locally |
| `npm run test` / `npm run test:watch` | Vitest (happy-dom; count in [docs/testing.md](../docs/testing.md)) |
| `npm run typecheck` | `tsc -b --noEmit` |
| `npm run lint` | ESLint, zero warnings allowed |

CI runs lint, typecheck, test and build on every PR.

## Bundle budget

The main chunk must stay under **100 KB gzipped**; it is 92.88 KB (2026-12-19: React Router 7 added about 6 KB, Zod 4 Mini took off 3.4 KB, and Vite 7 1.7 KB more; 2026-12-20: the scroll boxes' watcher 0.45 KB; 2026-12-22: the type scale, 0.04 KB less in all, then the phone bar, 1.0 KB, and the shared market-cap helper and sentence-case pills, 0.29 KB; the navigation regrouped around trading, 0.05 KB less; 2026-12-23: the walls page's route, link and icon, 0.24 KB, then Today and the research search out to chunks of their own, 0.65 KB less, then the VIX curve's schema, 0.04 KB, and the pre-trade check regrouping the chunks the options and positions pages share, 0.03 KB less, and its owner side, 0.03 KB). The schemas use Zod 4 Mini (`zod/mini`), whose functions bundle only what's used: Zod 4's standard build would have added 13 KB. Every route except `/login` is lazy-loaded into its own chunk: Today 4.6 KB, the research search 1.4 KB, dashboard 26.2 KB, demo shell + index 1.7 KB, compare 6.1 KB, lens 4.4 KB (+ 0.7 KB index), options 22.4 KB, walls 4.3 KB, positions 11.3 KB, trades 14.7 KB, search modal 1.5 KB. Shared between them: the open interest chart 1.6 KB (options, walls; `OpenInterestBars`); between the options and positions pages, since the strategy builder's pre-trade check uses the positions page's odds (2026-12-23), the strategy and positions arithmetic 3.8 KB (`positions-math`), the positions page's words and NYSE's calendar 3.8 KB (`positions-text`; the calendar is the trades journal's too), its glance helpers 1.1 KB (`positions-glance`) and odds bars 1.4 KB (`PositionGlance`), and the chart kit 2.4 KB (`chart-kit`); the owner fetchers and sign-out hook 5.9 KB (options, positions, trades; `useSignOutOn401`), the trades journal's grouping 1.8 KB (options, trades; `journal-groups`, for the pre-trade check's record), `MultiLine`'s tick helper 3.3 KB (the dashboard, the trades journal), and the owner unlock form 1.2 KB (positions, trades). There is no charting library; charts are hand-rolled SVG. These sizes are kept only here. Check them with `npm run build` before adding a dependency.

## Layout

```
src/
├── App.tsx                 # router + auth guard; lazy routes
├── components/
│   ├── AppShell.tsx        # sidebar + market strip + outlet; global ⌘K
│   ├── SidebarShell.tsx    # navigation + live Watchlist / Recent; collapses to a rail
│   ├── MarketStrip.tsx     # headline quotes + fear & greed (est.) panel
│   ├── SymbolDetailPage.tsx# the dashboard (lazy) and its cards: HeroCard,
│   │                       #   AnalystViewCard, QualityCard, EarningsCard, ValuationCard,
│   │                       #   PerShareGrowthCard, CashAndCapitalCard, CapitalReturnsCard,
│   │                       #   RiskDiffCard, MacroPanel, BusinessCard, NewsList …
│   ├── SectionNav.tsx      # sticky in-page nav built from data-section-* anchors
│   ├── ErrorBoundary.tsx   # per card, per page, silent for the strip
│   ├── LineChart / MultiLine / EpsChart / PeerScatterV2 / Sparkline
│   │                       # hand-rolled SVG primitives
│   ├── compare/            # ComparePage (lazy) and its rows
│   ├── lens/               # LensPage, LensIndexPage, DistributionChart, AmountBars (lazy)
│   ├── options/            # OptionsPage, the cone, term, smile, OI, earnings and payoff charts, ExpirySection, StrategyBuilder (lazy)
│   └── search/             # SearchModal (lazy)
└── lib/
    ├── api.ts              # the only fetch caller — typed ApiError, Zod validation
    ├── schemas.ts          # Zod mirrors of the backend Pydantic models (tolerant of new units)
    ├── *-extract.ts        # one pure extractor per card: report → what the card draws
    ├── format.ts           # unit-aware claim formatting (mirrors the backend's display units)
    ├── stored-list.ts      # watchlist / recent in localStorage via useSyncExternalStore
    └── thesis.ts, lens.ts, sidebar.ts, routes.ts …
```

Conventions: components never call `fetch` (go through `lib/api.ts`); cards take a `Section` and run an extractor, so the parsing logic is unit-tested without rendering; a card with nothing to show returns `null` and the layout counts only cards that render.

## Deploying to Vercel

The project is already connected: a push to `main` builds `frontend/` (Root Directory `frontend`, Vite preset, settings from `vercel.json`, which also rewrites every path to `index.html` for client-side routes). The only environment variable is `VITE_BACKEND_URL=https://market-analysis-agent.fly.dev`; the shared secret is typed at sign-in, never baked into the build.

The backend must list the Vercel origin: `FRONTEND_ORIGIN` in `fly.toml` (exact match, no trailing slash). Full runbook in [docs/deployment.md](../docs/deployment.md).

## Why these choices

- **Vite over Next.js:** a static SPA against a separate API; SSR adds nothing here.
- **TanStack Query** owns server state (reports, prices, overview, lenses); local state + `useSyncExternalStore` for the small localStorage lists. No global store.
- **Zod** validates every response before a component sees it, so backend drift fails loudly in one place — and unknown claim units degrade to a heuristic format instead of failing the report.
- **Hand-rolled SVG charts:** each chart is small and specific (axes, baselines, hover, direct labels), and it keeps a ~100 KB charting library out of the bundle (Recharts was removed in 2026-11).
- **Tailwind with Strata tokens** (`tailwind.config`): one dark theme, named colors per section.
- **`localStorage` for the token:** simple and persistent; the XSS surface is small (no third-party scripts, no user HTML).

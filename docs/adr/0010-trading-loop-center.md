# ADR 0010: Center the product on the owner's trading loop

**Status:** Accepted
**Date:** 2026-12-22
**Deciders:** Project owner
**Changes:** [ADR 0003](0003-pivot-equity-research.md)'s product scope (the research assistant stays, but new work goes elsewhere) and [`design_doc.md`](../../design_doc.md)'s Goal, Scope and Roadmap. ADRs 0004 to 0009 stand as they are.

## Context

ADR 0003 (2026-04-24) made this an equity research assistant. It chose that over an options tool for one reason: "Real-time options data is paywalled at ~$200/mo across every credible vendor", and an options copilot "without live IV is restating definitions".

That reason is gone. ADR 0008 (2026-11-15) built options analysis on Yahoo's free chains with our own IVs. ADR 0009, the same day, added real-time quotes, market history and the owner's own trades from their tastytrade account, free to account holders.

Since then the work, and the use, moved:

- **The PRs.** Of the 60 merged from #109 (the first options PR) to #169, about 45 built the options page or the owner's pages, and the rest were tooling, dependencies, docs and tests. None added anything to the research dashboard; #166's browser tests fixed its charts' contrast and labels along the way.
- **The use.** No research report has been generated since 2026-11-15 (tasks/todo.md, as of 2026-12-19). The options page, `/positions` and `/trades` are what get opened.
- **The asks.** Every feature the owner asked for in December was on the trading side: the journal as charts, its underlying filter and analysis, held to expiry, the positions page at a glance, and the four features picked on 2026-12-20, one for each stage of a trade.

The docs haven't followed. CLAUDE.md, the README and the design doc open with "AI Equity Research Assistant". The design doc's Scope still lists real-time options data as out, and its Roadmap's open items are research ones. A new session, Claude's included, reads the wrong center first, and the deferred research ideas still look like what comes next.

ADR 0003 also names this "a portfolio + self-use project". The public demo shows only the research dashboard, as built on 2026-11-15. The trading pages can't be shown as they are: tastytrade's data may never be public (its terms, §8(11)), and the trades are the owner's.

## Options considered

### Option 1: Keep the research assistant at the center
- Pros: no change. The demo and the AI-engineering story (cited claims, the eval) stay in front.
- Cons: the docs keep describing a product that isn't the one in use. Nothing says where new work goes, so research ideas compete with what the owner asks for.

### Option 2: Split the trading pages into a second project
- Pros: each project tells one story.
- Cons: they share much of their code (the market and earnings calendars, the Yahoo helpers, the LLM client, auth, the deploy). Two deploys, two sets of secrets and the owner-key plumbing twice, for nothing the owner would see.

### Option 3: Retire the research dashboard
- Pros: the backend's heaviest modules go (`ten_k.py` 770 lines, `research_orchestrator.py` 664, `research_derived.py` 561, `fundamentals.py` 542, `edgar.py` 538), with their tests and the live golden eval.
- Cons: it works and costs nothing while idle. It carries the project's AI engineering and the public demo, and the owner's value diligence may come back. Deleting it is the one choice here that's hard to undo.

### Option 4 *(chosen)*: Center on the trading loop, and keep the research dashboard working
- Pros: the docs match the product, new work has a test to pass, and nothing is deleted.
- Cons: the research side can break without anyone noticing, and most of what's new can't be shown publicly.

## Decision

1. **The trading loop is the product's center.** The owner's options trading (directional buys, verticals, iron condors; ADR 0008) runs through four stages. New work is judged by the stage it serves; work that serves none makes its own case.

   | Stage | Built | Next |
   |---|---|---|
   | Find | the watchlist and recent tickers, the market strip | **Watchlist screener:** one table across the watchlist (IV rank and percentile, IV against HV, the expected move, days to the next report), live, in memory |
   | Decide | the options page (term structure, smile, positioning, the earnings move, a cited read), the strategy builder, live quotes, IV history, every expiry | **Pre-trade check:** in the builder, fees as a share of max profit from the owner's own history, how often five years of moves went past the breakevens, a report before expiry, the owner's record on that structure and ticker |
   | Manage | `/positions`: live marks, Greeks in dollars, payoff and what-ifs, the chance of profit | **Roll and manage:** what rolling a held position would credit or cost at live quotes, and a digest of positions near a short strike, a wall or a report |
   | Review | `/trades`: realized P&L, the scorecard, what works, habits, held to expiry | nothing planned |

2. **The research dashboard is kept working, not extended.** That covers `/symbol/:ticker`, `/compare`, `/lens`, the demo, `POST /v1/research` and the research tools.
   - **Kept:** its tests, dependency upgrades, bug fixes and provider drift. A fix that changes report content still bumps `REPORT_VERSION` and runs the live golden eval.
   - **Rules every page meets count as upkeep.** When one changes (the type scale, contrast, what the browser tests check, the phone layout), the research pages follow it, as #170, #174 and #177 did. That's upkeep, not an extension.
   - **Not extended:** no new sections, tools, claims, cards or lenses. Phase 6, the buybacks lens, the compare narrative and the other deferred research ideas stay deferred, and this is now their reason.
   - **What reopens it:** the owner returning to value diligence and asking for research work, or a question that keeps coming up while trading that the research pipeline answers.
   - **Shared code isn't frozen.** The market and earnings calendars, the Yahoo helpers, the LLM client and auth serve the loop, and change as it needs.
3. **The rules carry over unchanged.** tastytrade's data stays live and personal (ADR 0009). Code computes and the model writes (ADR 0007). Pages lead with charts and tiles, with short prose (ADR 0004). Free data only.
   - **No advice.** The loop's features show figures and history, and never pick a trade, as the strategy builder (templates, never ranked) and the options read (no advice, forecasts or strategy suggestions) already don't.
4. **The order of work.** First the owner's checks against tastytrade (the 2026-12-19 plan, step 4), since the next three features build on those figures. Then the pre-trade check, the watchlist screener, and roll and manage, each as two PRs: backend, then page.
5. **The docs follow, in this ADR's PR.** CLAUDE.md's product context, the README's opening and the design doc's Goal, Scope, Roadmap and resume framing put the trading loop first and the research dashboard second. The design doc's Scope moves real-time options data in, for the owner only. The repo, the apps and their addresses keep their names: renaming would break the Fly apps, the Vercel project and every link.
   - **Say what the model does.** ADR 0003 planned an agent that picks its tools, and a supervisor mode. What got built is better tested and simpler: code runs every tool and computes every figure, and the model writes prose into a fixed schema, checked in code. There's no agent loop, and "Agent" is only the repo's name. The docs describe the pipeline as it is, and supervisor mode is dropped (ADR 0003's own rule: cut it if it's never used).
   - **The model stays out of most of the loop.** tastytrade's data and the owner's trades never reach a prompt (ADR 0009), so the loop's features are computed and written in code. The options read, on Yahoo's data, is the one model call on the trading side.

### Not decided here: what a visitor sees

The demo shows only the research dashboard, as of 2026-11-15. There are four ways to show more, for an amendment once the owner picks:
- rebuild the demo's reports on a schedule (cents a month);
- put the options page in the demo, from stored data only (the nightly snapshot), never a provider call;
- a sample-data mode of `/positions` and `/trades` from made-up figures (the browser tests already have them), labelled as such;
- README screenshots taken by Playwright at full size.

## Consequences

### Easier
- **Choosing work:** a feature names its stage of the loop, or makes its own case.
- **Reading the repo:** the docs describe what's built and used, so a new session starts from the right center.
- **Maintenance:** the research modules, the largest in the backend, change only when something breaks.

### Harder
- **Quiet breakage.** Nobody opens the research dashboard, so a Yahoo or SEC change could break it unseen: the CI tests mock the providers. `scripts/smoke.py` runs each tool against the live providers. Run it once a month, or let the demo's rebuild do that job if that option is picked.
- **Showing the work.** Most of what's new depends on the owner's account and can't be public as it is. The resume framing shifts from the research side's AI engineering toward the options math (Black-76 on a parity forward, the smile), live data under strict terms, encryption at rest, the journal's analytics and the browser tests.
- **One broker.** Live figures in three of the four stages come from tastytrade, the planned screener's included. If the grant or the terms change, the options page falls back to Yahoo's delayed chain (as it does when tastytrade fails), the journal keeps its stored copy, and `/positions` stops.

### Locked-in
- Nothing technical. This sets priorities, and another ADR can set them back. The research code stays, so returning to it costs only attention.

## Amendment (2026-12-22): the navigation follows the loop

The owner found the sidebar messy and couldn't reach anything without looking a ticker up. The navigation still assumed the research product: search, the watchlist and Recent opened the research dashboard, and the options page's only link sat on that dashboard, shown once a report was built. An ETF builds a thin one (no 10-K, no earnings).

- **The sidebar** has three groups: Trade (Home, Options, and with an owner key Positions and Trades), the watchlist, and Research (Compare, Lenses) at the bottom. The phone bar is Home, Options, Search, Positions (Compare without an owner key) and More; More groups the rest the same way.
- **A ticker opens its options page:** a watchlist row, a search pick and Enter. The research dashboard is the second choice: a row's research button, a search row's Research button, Shift+Enter.
- **Options** opens the ticker on screen, else the last one opened, else SPY.
- **Recent tickers** live in search, which lists them first and clears them. The sidebar's Recent section is gone.
- **The dashboard's Options link and star** show before the report is in. The options page has the star and a link to the dashboard, and records the ticker as recent.
- **Since, from the front-door plan (`tasks/todo.md`):** a Walls page under Trade (2026-12-23), and Today as the home page, its Home link renamed Today, with the research search moved to Research › Companies (`/research`, 2026-12-23).

## Revisit when
- The owner returns to value diligence and asks for research work.
- The owner stops trading options, or moves to another broker.
- A second user arrives (ADR 0009: a personal app serves only its owner's account).
- The research side breaks and fixing it isn't worth it. Then Option 3 comes back.

# Testing Strategy

## Philosophy: TDD for all core logic

Write failing tests first. Implement minimum code to pass. Refactor. This is not optional for services, agents, and anything with business logic. The discipline pays back the first time a mock-based test passes incorrectly and a regression test that inspects real behavior catches the bug.

## State today

- **Backend:** 2653 tests in `tests/` (flat, one `test_<module>.py` per service or router), plus `tests/evals/` — the rubric's unit tests (factuality and attribution, run on every PR) and 7 live golden cases (AAPL, NVDA, RIVN, JPM, KO, XOM, DIS) that call the real LLM and run only with `-m live_llm`, and a live options read for NVDA, SPY and KO (`test_options_read.py`). `tests/conftest.py` provides the async client and the rollback-per-test DB session.
- **Frontend:** 1322 vitest + Testing Library tests under `frontend/src`, next to the component or helper they cover (`HeroCard.test.tsx`, `lib/format.test.ts`), on happy-dom.
- **Browser tests:** 15 Playwright tests in `frontend/e2e`, each at a desktop and a phone size (30 runs): the sign-in screen, the walls page (three tickers over a window of expiries), the navigation (the sidebar on a desktop; on a phone the bar, the More sheet and the room left for the bar), Today (the index cards, the owner's positions line and the watchlist screener), the research search and past reports, the trades journal, the options page, the options page with the owner key (the strategy's fees and the owner's record), a fund's options page (its macro events and the VIX curve), the dashboard with every card, two companies side by side (`/compare`), the lenses (the list and one lens, its charts fitting a phone), the demo's list and its dashboard for a distressed name, and the positions page (its clock pinned to the fixtures' date), drawn by Chromium from the production build with every API call answered by made-up fixtures (`e2e/fixtures.ts`, `e2e/report.ts`). Each checks what the page shows, then `expectHealthy`: no call left unanswered, no uncaught error, no file of the app's own that failed to load, nothing wider than a phone's screen, no serious or critical axe finding (WCAG 2 A and AA), no chart text under 4.5:1, which axe doesn't check, and no text under 12 px, chart text included. Their first run found 54 places of text under 4.5:1 contrast and charts and tables a keyboard couldn't scroll (docs/changelog.md).
- **CI** runs both suites, lint and typecheck, the browser tests, and boots the production image (see "When to run tests").
- These two counts are the only place the numbers are kept; other docs link here.

## What to test (by layer)

| Layer | What the tests should cover |
|---|---|
| **Services / repositories** (`app/services/`) | Every branch, including error paths. Use a real test DB or rollback-per-test fixture. Mock external HTTP (yfinance, NewsAPI, LLM). |
| **Agents / external calls** (when they exist) | Mock the external API response. Test that the agent correctly parses structured outputs and handles malformed responses. |
| **Routers** (`app/api/v1/routers/`) | Happy path (200/201), 404 on unknown id, 422 on malformed input, 500 → RFC 7807 problem+json, auth when added. Use `httpx.AsyncClient` + FastAPI's `lifespan`. |
| **Utilities** | Every input class. Boundaries, empty inputs, expected errors. Especially relevant for future technical-indicator code. |

## Async patterns

- Mark tests `@pytest.mark.asyncio` (or enable `asyncio_mode = "auto"` in `pyproject.toml`).
- For DB tests: wrap each test in a transaction that rolls back, or use a function-scoped DB fixture.
- For router tests: use `httpx.AsyncClient(app=app, base_url="http://test")` — do not spin up a real uvicorn.

## Coverage target

>80% on everything under `app/services/` and (future) `app/agents/`. Do not chase 100%; focus on behavior coverage, not line coverage.

## Commit pattern for TDD

```
test: add failing tests for news symbol tagging     ← RED
feat: implement news symbol tagger                   ← GREEN
refactor: extract tagger into service helper         ← REFACTOR
```

The separation makes code review dramatically easier and gives you git history that proves the tests came first.

## Two test-quality traps to avoid

**1. Mock-tautology tests.** If a test mocks the thing it's supposed to verify, it will pass even when the code is wrong. Guard rule: if your test can be deleted without breaking anything, it was never testing the thing. This matters most for ingestion and agent code, where mocking the external provider is tempting but hides bugs in the real-response parsing.

**2. No end-to-end exercise.** Unit tests cannot catch broken router mounting, schema drift, or missing DB columns. After every feature, hit the actual endpoint with `curl` or the `/docs` UI against a freshly-started stack. Better: add a smoke-test script that hits the core endpoints after `docker compose up`.

## When to run tests

- **Pre-commit:** tests for the layer you touched.
- **Pre-push:** full suite + `ruff check app tests`.
- **CI on PR:** backend `ruff` + `pytest`; frontend lint, typecheck, vitest and build; the browser tests (`Frontend — Browser Tests (Playwright)`, a required check since 2026-12-21); a production-image job that builds the Dockerfile and boots it against Postgres (alembic upgrade + `/v1/health`); Gitleaks; and an AI review by DeepSeek in its own workflow (`ai-review.yml`, `scripts/ai_review.py`). It posts one PR comment: a full review in parts when the PR opens, then each push's changes.
- **Before merging a change to report content** (prompts, claims, tools, the thesis): the live golden eval, locally (`uv run pytest -m live_llm tests/evals -s`) or with the **Live Eval** workflow (`gh workflow run live-eval.yml -f provider=deepseek`). It is started by hand because it costs money and calls live providers.

## Fixtures and test data

- Prefer factory functions over JSON fixture files. Explicit, fast, each test declares what it needs.
- Do not share mutable state between tests. Rollback per test or fresh DB per test module.
- Use realistic values (`uuid4()`, real-looking ticker symbols like `"NVDA"`, real-shape timestamps). Hardcoding `"abc"` as an id lets cast bugs slip by.

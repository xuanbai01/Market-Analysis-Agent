# Development Commands

All commands run from the repo root unless stated otherwise.

## Local stack (Docker Compose)

```bash
docker compose up -d db          # Postgres 15 on :5432; first start creates marketdb + test_db (run `alembic upgrade head` next)
docker compose up --build        # also build + run the FastAPI container on :8000
docker compose down              # stop everything; add -v to wipe the volume
```

## Backend (dev loop, without the API container)

```bash
# If you use uv (preferred):
uv sync                          # install pinned deps from pyproject.toml
uv run uvicorn app.main:app --reload

# Or with pip + a venv:
python -m venv .venv && source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -e ".[dev]"          # project + dev deps once tests exist
uvicorn app.main:app --reload    # runs on :8000
```

- Swagger UI: http://localhost:8000/docs (local only: production serves no docs pages or schema)
- OpenAPI spec: http://localhost:8000/openapi.json
- Root healthcheck: `GET /` · DB healthcheck: `GET /v1/health`

## Tests

Tests live in `tests/` and expect a reachable Postgres at `DATABASE_URL` (by default `localhost:5432/test_db`). The CI job spins one up; locally:

```bash
docker compose up -d db          # or point DATABASE_URL at any other Postgres
export DATABASE_URL=postgresql+asyncpg://postgres:postgres@localhost:5432/test_db

uv run pytest -v                       # full suite
uv run pytest tests/test_symbols.py    # one file
uv run pytest -k news -v               # filter by name
uv run pytest -m live_llm tests/evals -v -s   # live golden eval on LLM_PROVIDER (costs money; needs its key)
gh workflow run live-eval.yml -f provider=deepseek   # the same eval on GitHub (needs the DEEPSEEK_API_KEY repo secret)
gh workflow run live-eval.yml -f provider=deepseek -f suite=options   # the options page's cited read, live (NVDA, SPY, KO)
gh workflow run iv-snapshot.yml                       # the daily IV snapshot and its check of the last three sessions, by hand (ADR 0008)
fly logs -a market-analysis-iv-trigger --no-tail      # what the snapshot's Fly trigger did (docs/deployment.md §8)
fly ssh console -C "python -m app.services.tastytrade_probe"   # what the owner's tastytrade account gets (ADR 0009); metadata only
uv run pytest --cov=app --cov-report=term-missing
```

Each test runs inside a SAVEPOINT that rolls back, so tests are isolated without dropping/recreating the schema per test.

## Dependencies

```bash
uv lock --upgrade-package <name>   # move one package in uv.lock (or --upgrade for every unpinned one)
uv export --frozen --no-dev --no-emit-project --format requirements-txt -o requirements.txt   # then refresh the image's list
```

The production image installs `requirements.txt`, the lock's export with hashes, and nothing else. `tests/test_dockerfile_deps.py` fails when it and the lock differ.

## Browser tests (Playwright)

From `frontend/`. They build the app and serve it with `vite preview` on :4173, so nothing else needs to run, and answer every API call from `e2e/fixtures.ts`.

```bash
npx playwright install chromium        # once, and after Playwright is upgraded
npm run e2e                            # every page at a desktop and a phone size
npx playwright test --project=desktop -g "trades"   # one size, one test
npx playwright show-trace test-results/<test>/trace.zip   # what a failed run saw
```

## Lint / typecheck

```bash
uv run ruff check app tests      # lint (matches what CI runs)
uv run ruff check app tests --fix  # auto-fix
uv run ruff format app tests     # format
uv run mypy app                  # (once mypy config lands)
```

## Database

Schema is managed by Alembic — see [alembic/versions/](../alembic/versions/). A fresh Postgres only has `alembic_version` + the Alembic schema until `alembic upgrade head` runs.

```bash
uv run alembic upgrade head                                 # apply all pending migrations
uv run alembic current                                      # show current revision
uv run alembic history                                      # list all migrations
uv run alembic revision --autogenerate -m "describe change" # generate from model diffs
uv run alembic downgrade -1                                 # roll back one revision
```

After `docker compose up -d db` on a fresh machine, always run `alembic upgrade head` before `uvicorn` — the app expects the schema to exist. The image no longer migrates on start: production migrates once per deploy (`release_command` in `fly.toml`), and `docker compose up` runs it before uvicorn.

The IV history (the one dataset that can't be fetched again) is copied off Neon and back with `app/services/snapshot_backup.py` (docs/deployment.md, "Back up the IV history"):

```bash
cmd /c "fly ssh console -C ""python -m app.services.snapshot_backup export"" > iv-history.jsonl"   # from PowerShell
uv run python -m app.services.snapshot_backup restore iv-history.jsonl   # with DATABASE_URL set to the target database
```

## Pre-push sanity check

Until CI is fully wired, run this before pushing a branch:

```bash
uv run ruff check app tests && uv run pytest -v
```

(Both directories — CI checks `tests/` too, so a clean `app/` alone isn't enough.)

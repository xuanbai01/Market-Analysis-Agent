# Deployment

Runbook for deploying the Market Analysis Agent: the API on Fly.io with a Neon Postgres backend, the dashboard on Vercel. Architectural rationale is in [ADR 0002](adr/0002-deployment.md); this document is purely operational.

**Production today:** API <https://market-analysis-agent.fly.dev> (Fly app `market-analysis-agent`, region IAD), dashboard <https://market-analysis-agent-red.vercel.app> (Vercel project `market-analysis-agent`; `market-analysis-agent.vercel.app` belongs to someone else), `LLM_PROVIDER=deepseek`. A push to `main` deploys both.

## First-time setup (~20 minutes, done once)

### 1. Create the Neon project (5 min)

1. Sign up at <https://neon.tech> (free tier is fine).
2. Create a new project. Pick a region near your Fly region — `US East (Ohio)` or `US East (N. Virginia)` pair well with Fly's `iad`.
3. On the project dashboard, under **Connection details**:
   - Set the endpoint dropdown to **Direct** (not Pooled — see warning below).
   - Set the role to your `*_owner` user (or whatever you'll connect as).
   - Copy the **Connection string**. Neon's default copy looks like:
     ```
     postgres://USER:PASSWORD@ep-xxxxx.us-east-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require
     ```
4. **Three substitutions** turn the libpq-flavoured Neon string into one asyncpg accepts:
   - Scheme: `postgres://` → `postgresql+asyncpg://`
   - `sslmode=require` → `ssl=require`
   - Drop `&channel_binding=require` entirely
   - Drop any other libpq-only params you see (`gssencmode`, `application_name`, `options`, …) — asyncpg rejects them with `TypeError: connect() got an unexpected keyword argument '<name>'`
   Final form:
   ```
   postgresql+asyncpg://USER:PASSWORD@ep-xxxxx.us-east-1.aws.neon.tech/neondb?ssl=require
   ```
   Hang on to this string — you'll paste it into both `.env` (locally) and Fly secrets below.

> **Use the Direct endpoint, not the Pooled one, for MVP.** Neon's pooled endpoint is `-pooler.<region>.aws.neon.tech`; the direct endpoint drops the `-pooler` segment. asyncpg + Neon's transaction-mode pooler requires `statement_cache_size=0` on the engine, otherwise concurrent requests hit `prepared statement "__asyncpg_stmt_X__" already exists`. ADR 0002 calls this out; we default to the direct endpoint until a single Fly machine bumps the connection cap.

### 2. Install the Fly CLI (2 min)

```bash
# macOS / Linux
curl -L https://fly.io/install.sh | sh

# Windows (PowerShell)
iwr https://fly.io/install.ps1 -useb | iex
```

Then authenticate:

```bash
fly auth login
```

### 3. Create the Fly app (3 min)

From the repo root:

```bash
fly launch --no-deploy --copy-config --name market-analysis-agent --region iad
```

`--copy-config` makes Fly read our existing [`fly.toml`](../fly.toml) rather than prompting to generate a fresh one. `--no-deploy` means: create the app, skip the first deploy — we still need to set secrets. If the name is taken, pick another (Fly app names are global).

### 4. Set secrets (2 min)

```bash
# bash/zsh
fly secrets set \
  DATABASE_URL="postgresql+asyncpg://USER:PASSWORD@ep-xxxxx.us-east-1.aws.neon.tech/neondb?ssl=require"
```

```powershell
# PowerShell — note the SINGLE quotes. Double quotes let PowerShell see the
# `=` inside `ssl=require` as its own delimiter, splitting the URL in half
# and producing "is not a valid secret name". Single quotes are literal.
fly secrets set 'DATABASE_URL=postgresql+asyncpg://USER:PASSWORD@ep-xxxxx.us-east-1.aws.neon.tech/neondb?ssl=require'
```

`APP_ENV`, `TZ`, and `PORT` are set as plain env vars in `fly.toml`, so you don't need to pass them as secrets.

### 5. First deploy (5 min)

```bash
fly deploy
```

The first build pulls Python + pandas + numpy + yfinance, so allow ~3 minutes. Subsequent deploys use the layer cache and finish in under a minute.

When it completes:

```bash
fly open
```

Verify:
- `https://<your-app>.fly.dev/v1/health` → `{"status":"ok","db":true}`
- `https://<your-app>.fly.dev/v1/symbols` → seeded NVDA + SPY rows (from the baseline migration)
- `https://<your-app>.fly.dev/docs` → 404: the docs pages and the OpenAPI schema are off when `APP_ENV=prod` (`app/core/api_docs.py`, security.md A05). Run the app locally for Swagger UI.

### 6. Wire up push-to-deploy (3 min)

Generate a deploy token:

```bash
fly tokens create deploy --name github-actions --expiry 8760h
```

The output is a `FlyV1 fm2_...` string. Copy it, then on GitHub:

**Settings → Secrets and variables → Actions → New repository secret**

- Name: `FLY_API_TOKEN`
- Value: the `FlyV1 fm2_...` string

Now `git push origin main` runs [`.github/workflows/deploy.yml`](../.github/workflows/deploy.yml), which calls `flyctl deploy --remote-only`. The workflow skips when only docs / tasks / markdown changed (see the `paths-ignore` list).

### 7. Production configuration: the dashboard, LLM and access (10 min)

Plain settings live in `fly.toml` `[env]` (public, reviewed in PRs): `FRONTEND_ORIGIN` (the Vercel origin, exact match, no trailing slash — CORS allows only it), `LLM_PROVIDER`, `RESEARCH_RATE_LIMIT_PER_HOUR`, and `DEMO_SYMBOLS` (the tickers the public demo at `/demo` may show; empty turns it off). A demo ticker appears once a signed-in visit has built its report, and the demo keeps showing that report until a signed-in visit rebuilds it.

Secrets, besides `DATABASE_URL`:

| Secret | Needed for |
|---|---|
| `BACKEND_SHARED_SECRET` | Gates research, prices, overview, lenses and every write. Also typed at the dashboard's sign-in. Generate with `python -c "import secrets; print(secrets.token_urlsafe(32))"`. |
| `DEEPSEEK_API_KEY` (with `LLM_PROVIDER=deepseek`) or `ANTHROPIC_API_KEY` (with `anthropic`) | Report prose, the analyst view, lens reads, risk + news categorizers. Without it fresh reports return 503. |
| `FRED_API_KEY`, `NEWSAPI_KEY` | Optional — Macro and NewsAPI headlines degrade without them. |

Set secrets from stdin so the value never appears on a command line or in shell history (PowerShell's PSReadLine history file records typed commands, values included):

```bash
# Git Bash / macOS / Linux. One NAME=value per line; read from a file you then delete, or from .env
grep -E '^(BACKEND_SHARED_SECRET|DEEPSEEK_API_KEY)=' .env | fly secrets import
fly secrets list        # names + digests only; each should show "Deployed"
```

In Windows PowerShell there is no `grep`, and a PowerShell pipe puts a byte-order mark in front of the text, which Fly rejects (`"\ufeffNAME" is not a valid secret name`). Run the pipe through `cmd`, one secret at a time:

```powershell
cmd /c "findstr /R /B FRED_API_KEY=. .env | fly secrets import"
```

Vercel (once): import the repo, Root Directory `frontend`, framework Vite, environment variable `VITE_BACKEND_URL=https://<your-app>.fly.dev`. `frontend/vercel.json` rewrites every path to `index.html` so deep links like `/symbol/KO` load. It also builds only `main` (`git.deploymentEnabled`: every branch off, `main` on; a branch matching both deploys). Building every branch push hit the Hobby plan's daily deployment cap on 2026-11-16 and held up production; branch pushes are checked by CI's frontend job (lint, typecheck, tests, build) instead.

Verify from outside:

- `GET /v1/health` → 200.
- `GET /v1/research` without a token → 401 "Missing Authorization header."; with a wrong token → 401 "Invalid token.".
- Sign in on the dashboard and open a ticker. A first report takes ~20–90 s; a DeepSeek 401/402 in the error banner means the key is revoked or out of credit (DeepSeek's free `GET /models` checks a key without spending).

### 8. The daily IV snapshot (10 min)

Each session's option IVs can only be snapshotted in its evening: from the close until Yahoo clears its option bids, about midnight New York (ADR 0008, amended 2026-12). Two triggers call `POST /v1/options/snapshots`, and the run is idempotent, so either one storing the day is enough. The tickers it always records are `OPTIONS_SNAPSHOT_SYMBOLS` in `fly.toml`. An entry in either ticker list that isn't a ticker fails CI (a test reads `fly.toml`), and the app refuses to start with one, naming it. For `OPTIONS_FULL_CHAIN_SYMBOLS` it also reads every expiry after the snapshots and stores total open interest, best-effort.

**The main trigger is a Fly machine scheduled hourly** (`scripts/snapshot_trigger.sh`).

- **When it calls:** in the 22:00 UTC hour Monday to Friday, and the 00:00 and 02:00 UTC hours Tuesday to Saturday. At any other hour it exits without a call. Fly picks the minute within each hour.
- **Where it runs:** its own small Fly app, which holds the shared secret and nothing else.
- **Why not GitHub:** GitHub fired the old cron 4 to 24 hours late, and 9 of 23 sessions were lost.

1. **Create the app.** Use another name if this one is taken, and use it below too.

   ```powershell
   fly apps create market-analysis-iv-trigger
   ```

2. **Give it the shared secret.** Open `notepad $env:TEMP\trigger.env`, write one line, `BACKEND_SHARED_SECRET=...` with the API's value, save, and close the tab (Ctrl+W): Windows 11's Notepad keeps open tabs' text in its own files, even after the file itself is deleted. Then import it and delete the file (`cmd`'s redirect adds no byte-order mark):

   ```powershell
   cmd /c "fly secrets import -a market-analysis-iv-trigger < %TEMP%\trigger.env"
   Remove-Item $env:TEMP\trigger.env
   ```

3. **Check it once.** From the repo root (the script is uploaded from there), run a machine that calls at any hour and is removed after, then read its log:

   ```powershell
   fly machine run curlimages/curl:8.18.0 /trigger.sh --app market-analysis-iv-trigger --region iad --vm-memory 256 --entrypoint /bin/sh --file-local /trigger.sh=scripts/snapshot_trigger.sh --env API_BASE_URL=https://market-analysis-agent.fly.dev --env ANY_HOUR=1 --rm
   fly logs -a market-analysis-iv-trigger --no-tail
   ```

   The log should end in `snapshot trigger: HTTP 200`. During market hours the answer is `market_open`; after the close the run takes the day.
   - **HTTP 401:** the secret doesn't match the API's. To compare without seeing either value, run `fly secrets list` on both apps: the digests for `BACKEND_SHARED_SECRET` match when it's right. Before the first machine it says "Staged"; a new machine still gets it.
   - **"can't read the clock":** the image's `date` prints something other than `HH D`. curlimages/curl 8.18.0's does (checked 2026-12-19).
   - **"BACKEND_SHARED_SECRET not set":** the import didn't reach the app. `fly secrets list -a market-analysis-iv-trigger` should list it.

4. **Schedule it.** It costs well under a cent a month.

   ```powershell
   fly machine run curlimages/curl:8.18.0 /trigger.sh --app market-analysis-iv-trigger --region iad --vm-memory 256 --entrypoint /bin/sh --file-local /trigger.sh=scripts/snapshot_trigger.sh --env API_BASE_URL=https://market-analysis-agent.fly.dev --schedule hourly --restart on-failure
   ```

The script always exits 0, so a failed call doesn't restart the machine into a loop; the failure is in `fly logs -a market-analysis-iv-trigger`. After changing the script, upload it again with `fly machine update <id> --file-local /trigger.sh=scripts/snapshot_trigger.sh -a market-analysis-iv-trigger` (`fly machine list -a market-analysis-iv-trigger` shows the id).

**The backup and the alarm is GitHub Actions** (`.github/workflows/iv-snapshot.yml`).

- **As a backup:** it calls the run whenever GitHub fires it. When that lands in the evening, it stores the day itself.
- **As the alarm:** it then reads `GET /v1/options/snapshots/coverage` and fails when a configured ticker has no row for one of the last three sessions whose evening is over. That means both triggers missed the evening. Three sessions, so a loss is still in view when GitHub skips a day.
- **Adding a ticker:** a ticker newly added to `OPTIONS_SNAPSHOT_SYMBOLS` is judged from its first stored session, so the sessions before it aren't counted as lost (since 2026-12-23; before, adding one meant up to three red runs). One with no row at all is missing from every session, so a typo still fails the check. The workflow calls the run before it checks, so the new ticker's first row is usually in by then.
- **What it doesn't judge:** what its own call did. Landing during a session, or after the bids are gone, is GitHub being late, not a lost day.
- **A closure outside NYSE's rules** (a national day of mourning, a storm): NYSE announces one a few days ahead. Add it to `UNSCHEDULED_CLOSURES` in `app/services/market_calendar.py` and deploy before the day. Otherwise that evening's call keys the day before's quotes on a day with no market, and the alarm counts the day as lost.

It needs the API address and the shared secret on GitHub:

```bash
gh variable set API_BASE_URL --body https://market-analysis-agent.fly.dev
gh secret set BACKEND_SHARED_SECRET   # prompts; paste the same value as the Fly secret
```

Typing it at the prompt avoids PowerShell's pipe, which would add a byte-order mark. Check it with `gh workflow run iv-snapshot.yml` and `gh run watch`. The step summary shows what the call did and a table of the last two sessions. A failed check names the session; start with the trigger's log.

The shared secret now lives in four places: the API's Fly secret, the trigger app's, the GitHub Actions secret and each browser's sign-in (security.md A07). Rotating it means importing it into both Fly apps and setting it on GitHub; each browser then asks to sign in again.

### 9. The owner's tastytrade account (optional, 5 min)

The live tastytrade overlay (ADR 0009) reads the owner's own funded account, read only. Without these secrets it stays off.

1. **Create the app.** On my.tastytrade.com, open Manage → My Profile → API → OAuth Applications and create a personal application. If the form offers scopes, tick `read` only; enable 2FA if it asks.
2. **Create the grant.** Click Manage next to the app, then Create Grant, and keep the client ID, client secret and refresh token private. The secret is shown once.
3. **Write a temporary file.** Open it with `notepad $env:TEMP\tt.env`, put these three lines in it (Notepad saves UTF-8 without a byte-order mark), save, and close the tab with Ctrl+W, since Windows 11's Notepad keeps open tabs' text in its own files even after the file itself is deleted:

   ```
   TASTYTRADE_CLIENT_ID=...
   TASTYTRADE_CLIENT_SECRET=...
   TASTYTRADE_REFRESH_TOKEN=...
   ```

4. **Import it into Fly and delete it.** `cmd`'s redirect adds no byte-order mark, where a PowerShell pipe would. The import restarts the machines.

   ```powershell
   cmd /c "fly secrets import < %TEMP%\tt.env"
   Remove-Item $env:TEMP\tt.env
   ```

5. **Check it.** Run `fly ssh console -C "python -m app.services.tastytrade_probe"`. It prints metadata only: what the grant may do, the quote token's level, quote ages, candle depth, field names, and counts for the account. If it says the grant can trade, delete that grant and create one with `read` only.

If the token ever leaks, delete the grant on my.tastytrade.com, create a new one, and import the new refresh token. A grant with the `trade` scope shows up in the probe's grant check ("WARNING: the grant can trade"). Whether the client then signs in depends on tastytrade narrowing the token to the `read` it asks for, which hasn't been seen: if the answer still says `trade`, the client refuses it.

### 10. The owner key (2 min)

The owner's account routes (`/v1/owner`, ADR 0009) need a second key on top of the shared secret. Without it they answer 404.

1. **Make the key and import it into Fly.** This runs in PowerShell: a cryptographic random key, written to a temporary file with no byte-order mark, imported, deleted, and put on the clipboard. The import restarts the machines.

   ```powershell
   $bytes = New-Object byte[] 32; [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
   $key = [Convert]::ToBase64String($bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_')
   Set-Content -NoNewline -Encoding ascii "$env:TEMP\owner.env" "OWNER_KEY=$key"
   cmd /c "fly secrets import < %TEMP%\owner.env"
   Remove-Item $env:TEMP\owner.env; Set-Clipboard $key; Remove-Variable key, bytes
   ```

   If Windows clipboard history (Win+V) or clipboard sync is on, clearing the clipboard doesn't remove the earlier entry: open Win+V and delete it, or turn history off first.
2. **Save it in your password manager** right away, as the password of an entry for the dashboard's address with the username `market-agent-owner`. That's a second entry beside the sign-in password, which the manager saves under `market-agent`: two keys, two entries. Then clear the clipboard with `Set-Clipboard -Value ' '`. The manager syncs it to your other PCs; the dashboard's owner pages ask for it once per browser.
3. **Rotate it** by running step 1 again and updating the entry. Each browser asks for the new key on its next owner request.

The app refuses to start with an owner key under 32 characters or equal to the shared secret. Ten wrong keys in an hour lock an address out, the right key included; `fly apps restart` clears it.

### 11. The trade copy's key (2 min)

The owner's trades are copied into Neon encrypted (ADR 0009, amended): each row is sealed with AES-256-GCM under `OWNER_VAULT_KEY`, 32 random bytes in base64. Without it `/v1/owner/trades` answers 503 and nothing is stored.

1. **Make the key and import it into Fly** (PowerShell; it's written to a temporary file without a byte-order mark, imported, deleted and put on the clipboard; the import restarts the machines):

   ```powershell
   $bytes = New-Object byte[] 32; [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
   $key = [Convert]::ToBase64String($bytes)
   Set-Content -NoNewline -Encoding ascii "$env:TEMP\vault.env" "OWNER_VAULT_KEY=$key"
   cmd /c "fly secrets import < %TEMP%\vault.env"
   Remove-Item $env:TEMP\vault.env; Set-Clipboard $key; Remove-Variable key, bytes
   ```

   If Windows clipboard history (Win+V) or clipboard sync is on, clearing the clipboard doesn't remove the earlier entry: open Win+V and delete it, or turn history off first.
2. **Save it in your password manager** as its own entry (for example `market-agent trade-copy key`), then clear the clipboard with `Set-Clipboard -Value ' '`. You never type it anywhere; it's kept so the copy can be read again if Fly's secrets are ever lost.
3. **Open `/trades` once** to fill the copy.

The app refuses to start with a key that isn't 32 bytes of base64 or that equals another key. **Losing the key loses only the copy:** tastytrade still has the history. Empty the table (`DELETE FROM owner_transactions`), import a new key, and open `/trades` again.

## Ongoing operations

### Rolling out a change

```bash
git push origin main
```

That's it. GitHub Actions runs `flyctl deploy --remote-only`. Fly runs `alembic upgrade head` once in a temporary machine (`release_command` in `fly.toml`; a failure stops the deploy and the old release keeps serving), then replaces the machines, which start uvicorn only. Until 2026-12-22 the container ran the migration on every start, so every wake from auto-stop paid for it.

For a manual redeploy without pushing new code:

```bash
# GitHub Actions UI → Deploy → Run workflow
# or locally:
flyctl deploy --remote-only
```

### Rollback

```bash
fly releases                      # find the previous version number
fly releases rollback <version>   # revert to it
```

Rollback does **not** downgrade the database. If the rolled-back code can't read the current schema, you need to either roll the schema back too (`alembic downgrade <rev>`, via `fly ssh console -C 'alembic downgrade <rev>'`) or hotfix forward.

### Running a one-off command in the app container

```bash
fly ssh console                                       # interactive shell
fly ssh console -C "alembic current"                  # one-off
fly ssh console -C "alembic downgrade -1"             # emergency schema rollback
```

### Tail logs

```bash
fly logs
```

Structured records from the `app.external` logger (A09 external-call logging — see [`docs/security.md`](security.md#a09)) surface here as JSON. Filter with `fly logs | grep external_call`.

### Scale

```bash
fly scale count 2 --region iad          # two machines, auto-load-balanced
fly scale memory 1024                   # upgrade RAM
fly scale show                          # current counts / sizes
```

Scaling past one machine is safe for migrations: they run once per deploy as `release_command`, not in each container (ADR 0002 flagged the race the old `CMD` would have had).

### Inspect / query the DB

Use the Neon dashboard's SQL editor or connect with `psql`:

```bash
psql "postgres://USER:PASSWORD@ep-xxxxx.us-east-1.aws.neon.tech/neondb?sslmode=require"
```

Note: `psql` wants `postgres://` (libpq) and `sslmode=require` — the *opposite* of asyncpg's `postgresql+asyncpg://` and `ssl=require`. Each driver speaks its own connection-string dialect.

### Back up the IV history

The daily IV snapshots, the whole-chain open interest totals and the open interest by strike are the one dataset here that can't be fetched again (ADR 0008), and Neon's free plan restores only its last 6 hours. Everything else can be rebuilt: reports, prices, the trade copy from tastytrade. `app/services/snapshot_backup.py` copies the three tables to a file on your PC and back. Run a restore on your PC, not through `fly ssh`: it reads the whole file into memory, and the open interest by strike makes it tens of megabytes a year.

Export, on the API's machine (through `cmd`: PowerShell's `>` writes UTF-16):

```powershell
cmd /c "fly ssh console -C ""python -m app.services.snapshot_backup export"" > iv-history-2026-12-22.jsonl"
```

The file holds the tickers you viewed (tracked symbols are snapshotted), so keep it on your PC, not in the repo or GitHub. Once a week, or before any migration, is plenty.

Restore, from your PC, into an empty or a partial database. A stored row is never replaced, as the daily run's rule is, so restoring twice is safe. Copy the database's address (`postgresql+asyncpg://USER:PASSWORD@ep-xxxxx.us-east-1.aws.neon.tech/neondb?ssl=require`, from Neon's console or your password manager) to the clipboard rather than typing it, so the password never lands in PowerShell's history:

```powershell
$env:DATABASE_URL = Get-Clipboard
```

```powershell
uv run python -m app.services.snapshot_backup restore iv-history-2026-12-22.jsonl
```

```powershell
Remove-Item Env:DATABASE_URL; Set-Clipboard -Value ' '
```

It prints counts only (rows read, restored, already stored, lines skipped), never a row. A line that isn't a whole row of the right types is skipped and counted, not inserted. A file that doesn't end with its row count (a copy cut short) is restored as far as it goes, with a warning, and the command exits 1. A database error stops it with the error's class only (its message would quote the rows), exit 1; running it again is safe.

## Troubleshooting

### `TypeError: connect() got an unexpected keyword argument 'sslmode'`

Your `DATABASE_URL` uses libpq's `sslmode=require` syntax. asyncpg uses `ssl=require`. Edit your `.env` (or `fly secrets set` again) and replace the parameter name. Same TLS, different spelling.

### `TypeError: connect() got an unexpected keyword argument 'channel_binding'` (or `gssencmode`, `application_name`, etc.)

Same family of bug — Neon's default copy-paste string includes libpq-only query params asyncpg doesn't understand. Strip everything from the URL except `?ssl=require`. See step 1 above for the canonical form.

### `fly secrets set` fails with `"... is not a valid secret name"`

PowerShell ate the `=` inside `ssl=require`. Use single quotes around the whole `KEY=VALUE` argument:

```powershell
fly secrets set 'DATABASE_URL=postgresql+asyncpg://...?ssl=require'
```

### `POST /v1/market/ingest` returns `200` with `"ingested": 0`

yfinance returned an empty DataFrame. yfinance has been brittle against Yahoo's API for years; if the version pinned in `pyproject.toml` is more than a few months old, bump it. Quick sanity check locally:

```powershell
uv run python -c "import yfinance as yf; print(len(yf.Ticker('NVDA').history(period='1y')))"
```

Expect ~250. If you see 0 + a `possibly delisted` message, your pin is stale: `uv add "yfinance>=1.0"`, then `uv export --frozen --no-dev --no-emit-project --format requirements-txt -o requirements.txt` so the image follows.

### Health check fails immediately after deploy

`fly logs` usually shows the cause. Most common: `DATABASE_URL` is missing or malformed. Check with `fly secrets list`; re-set with `fly secrets set 'DATABASE_URL=...'` (single quotes).

### `prepared statement "__asyncpg_stmt_X__" already exists`

You set `DATABASE_URL` to Neon's `-pooler` endpoint. Either:
- Switch to the direct endpoint (drop `-pooler` from the hostname), or
- Edit [`app/db/session.py`](../app/db/session.py) to pass `connect_args={"statement_cache_size": 0}` to `create_async_engine`.

### First request after idle takes 2–3 seconds

Expected. Fly machine was stopped + Neon compute was suspended; both wake on the first request. On 2026-12-21 a wake took about 6 s: the machine in 0.8 s, then the migration and uvicorn. The migration now runs at deploy instead (`release_command`), which leaves the boot and the imports. Either warm with a cron that hits `/v1/health` every minute, or flip `auto_stop_machines = "off"` + `min_machines_running = 1` in `fly.toml` (~$1.94/mo always-on).

### GitHub Actions deploy fails with "no such app"

Name mismatch between `fly.toml` (`app = "..."`) and the app you created with `fly launch`. Either rename the app or edit `fly.toml` to match.

### Deploy succeeded but the endpoint 502s

Usually uvicorn is still importing the app when Fly's first health check hits; the grace period in `fly.toml` is 30 s. A migration that fails shows in the deploy's release step, not here: `fly releases` and the deploy log name it, and the old release keeps serving.

## Cost watch

- **Neon free:** 500 MB storage, 100 compute hours / month. Dashboard shows usage under *Billing*.
- **Fly:** `fly dashboard` → *Billing*. With `auto_stop_machines = "stop"` and low traffic, expect $0–3/mo.
- Set a monthly spend alert on Fly at $10 until real traffic. Same on Neon when you upgrade to a paid plan.

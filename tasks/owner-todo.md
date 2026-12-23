# Owner to-do: positions page and trade copy

## 0. The IV snapshot's Fly trigger (after the `fix/snapshot-trigger` PR is merged and deployed)

GitHub ran the snapshot hours late and 9 sessions were lost; a small Fly machine triggers it now. Either do it yourself, or run `fly auth login` and ask Claude to run the steps (the shared secret in step 2 stays yours to paste).

- [x] **Create the trigger app and give it the shared secret:** *(done 2026-12-19: Claude created the app, you imported the secret, and its digest matches the API's)* [docs/deployment.md §8](../docs/deployment.md) steps 1–2.
- [x] **Check it once and schedule it:** *(done 2026-12-19 by Claude: the check answered `HTTP 200`, and machine `080e65dec92628` runs hourly)* steps 3–4. The check's log should end in `snapshot trigger: HTTP 200`.

These are the steps only you can do. Claude can't do them, because each one involves a secret or your own account. Work through them in order. Claude ticks each one off here once you say it's done.

## 1. Set the owner key (now, any time)

The owner pages answer 404 until this is set.

- [x] **Run the steps on your PC.** *(done 2026-11-15: `OWNER_KEY` is deployed on Fly and the app restarted healthy with it)* In PowerShell, from the repo, run the five lines in [docs/deployment.md §10](../docs/deployment.md) step 1. They make a random key, import it into Fly (which restarts the app), and copy the key to your clipboard.
- [x] **Save the key in your password manager** right away. *(done 2026-11-15)* Make an entry for `https://market-analysis-agent-red.vercel.app` with the username `market-agent-owner` and the clipboard as the password. That's a second entry beside your sign-in password, which is saved under `market-agent`. Then clear the clipboard with `Set-Clipboard -Value ' '`.
- [ ] **Check that the entry synced** to your other PC's password manager.

## 2. Unlock the pages on each PC (after PR 3 is deployed)

- [x] **First PC:** open `/positions`. *(done 2026-11-15: unlocked, and `/positions` loads with the new key)* Your password manager should offer to fill the owner key; if it doesn't, paste it.
- [ ] **Second PC:** do the same.
- [ ] **Compare the figures** on `/positions` with tastytrade's own app: marks, quantities, Greeks. Claude can't see your values, so this check is yours.

## 3. Set the trade-copy key (after PR 4 is merged)

- [x] **Run the PowerShell steps** *(done 2026-12-19: `OWNER_VAULT_KEY` is deployed, and the app started with it and reads it)* in [docs/deployment.md §11](../docs/deployment.md) to set `OWNER_VAULT_KEY`.
- [x] **Save that key in your password manager too.** *(done 2026-12-19)* If it's lost, the stored copy can't be read, but tastytrade still has your full history, so the copy can be rebuilt with a new key.
- [x] **Open `/trades` once** *(done 2026-12-19: the copy's count matched tastytrade's history)* to fill the copy, then check its count against tastytrade's history.
- [x] **Check the Journal tab:** *(done 2026-12-19: the owner's export, run through the journal's code, matched tastytrade's totals to the cent, and the page showed the same total)* compare the realized P&L of a few closed trades with tastytrade's own figures.

## 4. Checks against tastytrade (during any session)

- [ ] **Your broker cross-checks:** compare the options page's figures with tastytrade for one or two tickers you trade.
- [ ] **Try the Live switch** on an options page's expiry and compare its bids and asks with tastytrade's app.
- [ ] **Look at the IV history panel** on an options page (with the owner key): IV and RV20 over a year, three years or all, from your tastytrade account.
- [ ] **Read every expiry** on an options page (the button in "Every expiry · tastytrade live"), and compare a few open interest figures with tastytrade's app.
- [x] **Leave the probe to Claude.** *(done 2026-11-16, 10:04 ET: the quotes are real-time, about a second old, and the IVs come as fractions; tasks/todo.md has the rest)* During the session it reads real-time quote ages, and whether tastytrade's IVs come as fractions. You don't need to do anything for it.

## 5. The public repo's settings (any time; the 2026-12-19 plan, step 5)

The repo is public. Each item is a few clicks, or say the word and Claude runs it with `gh`.

- [x] **Dependabot alerts:** *(done 2026-12-19 by Claude; no open alerts on the first read)* GitHub → the repo → Settings → Advanced Security → Dependabot alerts → Enable. Leave "Dependabot security updates" off for now: its PRs would fail CI until the Dockerfile's pin list follows them (`tests/test_dockerfile_deps.py`).
- [x] **Branch protection on `main`:** *(done 2026-12-19 by Claude, as below: no bypass, branches needn't be up to date, the checks only count from GitHub Actions)* Settings → Branches → Add classic branch protection rule, pattern `main`:
  - Require a pull request before merging, with **0** required approvals (you can't approve your own PR).
  - Require status checks to pass: `Backend — Unit Tests`, `Frontend — Lint, Typecheck, Tests, Build`, `Production Image — Build + Boot`, `Security — Secrets Scan (Gitleaks)`, and since 2026-12-21 `Frontend — Browser Tests (Playwright)`. Not the AI review: it's advisory.
  - Do not allow bypassing the above settings, so the rule holds for you too. A hotfix then goes through a PR (CI takes about two minutes).
- [x] **Delete the old IV Snapshot runs:** *(done 2026-12-21 by Claude: all 49 deleted, the 3 since #144 kept)* the 49 runs before #144 (2026-11-15 to 2026-12-18) have public logs that name the tickers you viewed. In PowerShell:

  ```powershell
  gh run list -R xuanbai01/Market-Analysis-Agent --workflow iv-snapshot.yml --limit 200 --json databaseId,createdAt --jq '.[] | select(.createdAt < "2026-12-19T00:15:00Z") | .databaseId' | ForEach-Object { gh run delete $_ -R xuanbai01/Market-Analysis-Agent }
  ```
- [x] **`/docs` in production:** *(closed 2026-12-22 at the owner's go-ahead)* decide whether to keep or close it. It lists every route and parameter to anyone. The routes are gated anyway, and the owner routes are left out of it. Closing it is a one-line change in `app/main.py` when `APP_ENV=prod`, which Claude can make.
- [x] **`docs/screenshots/`:** *(2026-12-22: kept on your PC and ignored by git, so they stay out of the public repo; delete the folder if you don't want them)* decide whether to commit or delete it. These are the five Strata design mockups (540 KB), linked from `tasks/archive-phases-1-5.md`. Their mock news rows credit made-up headlines to real outlets.

## 6. Back up the IV history (once a week; added 2026-12-22)

The daily IV snapshots can't be fetched again, and Neon's free plan restores only its last 6 hours. The file holds the tickers you viewed, so keep it on your PC.

- [x] **Take the first copy** *(taken 2026-12-22 by Claude: 143 rows, 71 snapshots and 72 totals, complete, in your Documents folder)* (PowerShell, from the repo), then once a week: `cmd /c "fly ssh console -C ""python -m app.services.snapshot_backup export"" > iv-history.jsonl"`. docs/deployment.md ("Back up the IV history") has the restore.

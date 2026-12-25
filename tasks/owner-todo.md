# Owner to-do: positions page and trade copy

**Where things stand (2026-12-24, evening):** everything you had to set up is done, and tastytrade access was renewed today (§4). Claude checked most of the live pages on the evening of Dec 24, on the server against tastytrade's own API (yes/no and counts only, not tastytrade's app): all matched (§2, §4, §7). Three checks are left for you (Do next, 2). The IV30 question is settled (§4): our IV30 is right, and tastytrade's own IV30 is a different measure, so the IV30 check now compares like with like.

**Do next, in this order:**

1. **Save the new tastytrade client secret and refresh token** in your password manager (§4). Five minutes, and the one item that can't wait: tastytrade shows each only once.
2. **The live checks left for you** (§4, §7). Claude checked the rest on Dec 24 (§2, §4, §7). The next session is Monday, Dec 28 (Dec 25 is a holiday, then the weekend), but none of these needs one:
   - two strategies priced in the builder against tastytrade's own analysis of the same trade (§4);
   - the roll panel's credit or debit against tastytrade's roll ticket (its quotes are already checked);
   - the pre-trade check's fees and record: it needs a priced strategy, so outside a session's evening switch on Live first, which prices it from tastytrade's quotes;
   - "Worth a look": does it flag what you'd expect?

   The roll panel and the Live switch read tastytrade's last quotes when the market is closed; if a strike shows no bid or ask on a weekend, leave the roll for Monday. A figure that's off comes back as a bug report: the ticker, the figure, and roughly how far off it is.
3. **Back up the IV history on Dec 29** (§6).
4. **The second PC:** unlock the pages, and check the password-manager entry synced (§1–2).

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
- [x] **Compare the figures** on `/positions` with tastytrade's own app: marks, quantities, Greeks. *(checked by Claude 2026-12-24, 20:30 ET, on the server against tastytrade's own API, yes/no only: both legs' quantity and side as tastytrade's positions, and their mark, delta, theta and vega as tastytrade's quotes. The tiles' dollar figures are worked out from those in the page, under its tests.)*

## 3. Set the trade-copy key (after PR 4 is merged)

- [x] **Run the PowerShell steps** *(done 2026-12-19: `OWNER_VAULT_KEY` is deployed, and the app started with it and reads it)* in [docs/deployment.md §11](../docs/deployment.md) to set `OWNER_VAULT_KEY`.
- [x] **Save that key in your password manager too.** *(done 2026-12-19)* If it's lost, the stored copy can't be read, but tastytrade still has your full history, so the copy can be rebuilt with a new key.
- [x] **Open `/trades` once** *(done 2026-12-19: the copy's count matched tastytrade's history)* to fill the copy, then check its count against tastytrade's history.
- [x] **Check the Journal tab:** *(done 2026-12-19: the owner's export, run through the journal's code, matched tastytrade's totals to the cent, and the page showed the same total)* compare the realized P&L of a few closed trades with tastytrade's own figures.

## 4. Checks against tastytrade (any day, except IV30 at the money: a session or its evening)

- [x] **Your broker cross-checks:** *(checked by Claude 2026-12-24, 20:30 ET, on the server against tastytrade's own API, yes/no only, the expiry 29 days out: tastytrade's at-the-money call and put IVs averaged were within half a point of our "IV30, at the money" for SPY and QQQ and within a point for NVDA and your holding, theirs a little higher each time; our IV from tastytrade's own mids was within half a point of it for all four.)* Compare the options page's figures with tastytrade for one or two tickers you trade. For IV30, compare like with like: in tastytrade's chain, take the expiry nearest 30 days, average the at-the-money call's and put's IVs, and set that against our "IV30, at the money" (expect within about a point). tastytrade's own IV30 and IV index are a different measure and run a few points higher.
- [x] **Try the Live switch** on an options page's expiry and compare its bids and asks with tastytrade's app. *(checked by Claude 2026-12-24, 20:30 ET, on the server against tastytrade's own API, yes/no only: the 8 strikes nearest the price, both sides, as tastytrade's quotes for SPY, QQQ, NVDA and your holding, 8 of 8 each.)*
- [x] **Look at the IV history panel** *(checked by Claude 2026-12-24, 20:30 ET, on the server against tastytrade's own API, yes/no only: its IV rank and percentile as tastytrade's market metrics for SPY, QQQ and NVDA, read as fractions. Look at the chart itself whenever you like.)* On an options page (with the owner key): IV and RV20 over a year, three years or all, from your tastytrade account.
- [x] **Read every expiry** on an options page (the button in "Every expiry · tastytrade live"), and compare a few open interest figures with tastytrade's app. *(checked by Claude 2026-12-24, 20:30 ET, on the server against tastytrade's own API, yes/no only: on the expiry 29 days out, its open interest (over DXLink) was exactly tastytrade's quotes' for QQQ and NVDA, every contract quoted, 4,028 and 582.)* **Found on the way:** Yahoo's open interest, which the delayed chain and the walls page show, was a session behind tastytrade's that evening (tastytrade's dated Dec 24 and mostly higher; Yahoo's unchanged on every strike since Dec 23's read). So the delayed chain's open interest can differ from tastytrade's app by a day's change; the Live switch and every expiry show tastytrade's. Claude is watching whether Yahoo is always a session late (tasks/todo.md).
- [ ] **Price two strategies** in the options page's strategy builder (say a credit vertical and an iron condor you'd trade) and set them against tastytrade's own analysis of the same legs: the cost or credit, max profit and loss, breakevens and the chance of profit. Expect cost, max profit and loss and breakevens to match at the same prices, and the chance of profit to be close but not equal (tastytrade's model isn't ours). Switch on Live first, so both price from tastytrade's quotes.
- [x] **Leave the probe to Claude.** *(done 2026-11-16, 10:04 ET: the quotes are real-time, about a second old, and the IVs come as fractions; tasks/todo.md has the rest. Run again 2026-12-24, 01:54 ET, after the grant was renewed: below.)* During the session it reads real-time quote ages, and whether tastytrade's IVs come as fractions. You don't need to do anything for it.
- [x] **Renew the tastytrade grant.** *(done 2026-12-24)* After a restart at 06:37 UTC, tastytrade refused the server's sign-in (a 400), so `/positions` and the other owner panels answered 503. The first new grant didn't work: the client secret was regenerated after it, and regenerating cancels every grant. Redone in order (regenerate the secret, delete the old grants, create a grant, import all three values), the server signed in again at 06:53 UTC. The probe then showed:
  - the grant is read-only: `read` and the account's owner scope, no `trade`;
  - quotes, the SPY chain, market metrics, candles back to 1995, and open interest and Greeks all come back;
  - your account, as counts: 1 account, 137 transactions since 2025-11, 2 open positions;
  - **but tastytrade's IV30 isn't within 2 points of our latest snapshot for NVDA, QQQ or SPY.** *Looked into the same day: our IV30 is right.* tastytrade's IV30, IV index and per-expiry IVs are its own measure, which it doesn't document; they ran 2 to 10 points above our at-the-money IVs, and above Cboe's VIX for SPY. One contract's IV from tastytrade's own quotes matched ours from Yahoo's within half a point. The pages now say which IV is whose (tasks/todo.md has the detail). The probe, run again in the session (13:07 ET, Dec 24), agreed: at the money, our IV from tastytrade's live quotes is within a point of ours from Yahoo's, and within a point of tastytrade's own call and put IVs averaged.
- [ ] **Save the new client secret and refresh token in your password manager.** tastytrade shows each only once; a lost one means a new grant. To renew again: regenerate the secret first, then create the grant ([docs/deployment.md §9](../docs/deployment.md)).
- [ ] **Avoid repeated refused sign-ins.** If tastytrade refuses the server again, keep `/positions` closed until the grant is fixed: enough refused sign-ins block the server's address for about 8 hours. Your own tastytrade login is never affected.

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

- [ ] **Next copy due 2026-12-29.** Same command as below; the file also holds open interest by strike since 2026-12-23.
- [x] **Take the first copy** *(taken 2026-12-22 by Claude: 143 rows, 71 snapshots and 72 totals, complete, in your Documents folder)* (PowerShell, from the repo), then once a week: `cmd /c "fly ssh console -C ""python -m app.services.snapshot_backup export"" > iv-history.jsonl"`. docs/deployment.md ("Back up the IV history") has the restore.

## 7. Check what shipped on 2026-12-23 and 24 (any day; the pre-trade check with Live on outside a session's evening)

Each of these compares a figure with tastytrade's own app. Claude can't see your values. A figure that's off comes back as a bug report: the ticker, the figure, and roughly how far off it is.

- [x] **Today's watchlist screener:** for two starred tickers, its IV rank and percentile against tastytrade's. *(checked by Claude 2026-12-24, 20:30 ET, on the server against tastytrade's own API, yes/no only: SPY, QQQ and NVDA, each as tastytrade's market metrics and as the IV history panel's.)*
- [ ] **The pre-trade check's fees** (under the strategy builder, with the owner key): the estimate to open and close against the fees tastytrade charged on a recent fill of the same kind.
- [ ] **The pre-trade check's record:** the rows for a structure and ticker you've traded against the Journal tab's "What works" grouped the same way. They share the same code, so they should match exactly.
- [ ] **"Worth a look" on `/positions`:** does it flag what you'd expect (a short strike near the money, a report before the expiry), and nothing you wouldn't?
- [ ] **The roll panel:** open "Roll this position" on a holding and compare its credit or debit, at mid and at the natural price, with tastytrade's roll ticket for the same expiry and strikes. *(Its quotes are checked: Claude found the roll route's quotes matching the Live switch's for 8 strikes on four tickers, Dec 24. The credit or debit against the ticket is yours.)*

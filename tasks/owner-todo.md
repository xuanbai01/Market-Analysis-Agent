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

- [ ] **Run the PowerShell steps** in [docs/deployment.md §11](../docs/deployment.md) to set `OWNER_VAULT_KEY`.
- [ ] **Save that key in your password manager too.** If it's lost, the stored copy can't be read, but tastytrade still has your full history, so the copy can be rebuilt with a new key.
- [ ] **Open `/trades` once** to fill the copy, then check its count against tastytrade's history.
- [ ] **Check the Journal tab:** compare the realized P&L of a few closed trades with tastytrade's own figures.

## 4. Checks against tastytrade (during any session)

- [ ] **Your broker cross-checks:** compare the options page's figures with tastytrade for one or two tickers you trade.
- [ ] **Try the Live switch** on an options page's expiry and compare its bids and asks with tastytrade's app.
- [ ] **Look at the IV history panel** on an options page (with the owner key): IV and RV20 over a year, three years or all, from your tastytrade account.
- [ ] **Read every expiry** on an options page (the button in "Every expiry · tastytrade live"), and compare a few open interest figures with tastytrade's app.
- [x] **Leave the probe to Claude.** *(done 2026-11-16, 10:04 ET: the quotes are real-time, about a second old, and the IVs come as fractions; tasks/todo.md has the rest)* During the session it reads real-time quote ages, and whether tastytrade's IVs come as fractions. You don't need to do anything for it.

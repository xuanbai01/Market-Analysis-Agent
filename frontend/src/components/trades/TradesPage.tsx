/**
 * /trades — the owner's tastytrade transactions from the encrypted copy
 * (ADR 0009, amended), behind the owner key. Each visit syncs the copy
 * first; when tastytrade can't be reached the copy is shown as it stands,
 * saying why. Two tabs: the journal (the trades read as positions, PR D)
 * and the transactions themselves. A CSV of the copy downloads from here.
 *
 * The trades live in this page's memory only (never persisted, gone when
 * the page or the key goes) and never reach a prompt.
 */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";

import { ApiError } from "../../lib/api";
import { clearOwnerKey, useOwnerKey } from "../../lib/owner";
import { fetchOwnerTrades, fetchOwnerTradesCsv, isOwnerKeyRefused } from "../../lib/owner-api";
import { cents, contractLabel, num, quantity, tradeTime } from "../../lib/trades-format";
import { ErrorBanner } from "../ErrorBanner";
import { useSignOutOn401 } from "../options/useSignOutOn401";
import { OwnerUnlock } from "../owner/OwnerUnlock";
import { JournalView } from "./JournalView";
import { SCROLL_FOCUS, scrollRegion } from "../../lib/scroll-region";

const ALL = "";
type Tab = "journal" | "transactions";
const TABS: { id: Tab; label: string }[] = [
  { id: "journal", label: "Journal" },
  { id: "transactions", label: "Transactions" },
];

function saveBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  // Clicked while in the page: some browsers ignore a detached link.
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000); // revoked at once, Safari can cancel the save
}

function Trades({ ownerKey }: { ownerKey: string }) {
  const query = useQuery({
    queryKey: ["owner-trades"],
    queryFn: () => fetchOwnerTrades(ownerKey),
    gcTime: 0, // gone from memory as soon as nothing shows it
    retry: false,
  });
  const [underlying, setUnderlying] = useState(ALL);
  const [tab, setTab] = useState<Tab>("journal");
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  // The download's failure counts like the list's: a 401 signs out, a refused key is forgotten.
  const [downloadFailure, setDownloadFailure] = useState<unknown>(null);
  const failure = query.error ?? downloadFailure;
  const unauthorized = useSignOutOn401(failure);
  const refused = isOwnerKeyRefused(failure);
  useEffect(() => {
    if (refused) clearOwnerKey();
  }, [refused]);
  const trades = useMemo(() => query.data?.trades ?? [], [query.data]);
  const underlyings = useMemo(() => [...new Set(trades.map((t) => t.underlying).filter((u): u is string => !!u))].sort(), [trades]);
  const shown = underlying === ALL ? trades : trades.filter((t) => t.underlying === underlying);
  const vaultError = query.error instanceof ApiError && query.error.status === 503 ? query.error.title : null;
  const vaultMissing = vaultError !== null && vaultError.includes("isn't set");

  async function download() {
    setDownloading(true);
    setDownloadError(null);
    setDownloadFailure(null);
    try {
      saveBlob(await fetchOwnerTradesCsv(ownerKey), "trades.csv");
    } catch (err) {
      setDownloadFailure(err);
      setDownloadError(err instanceof ApiError ? err.title : "Couldn't download the CSV.");
    } finally {
      setDownloading(false);
    }
  }

  return (
    <>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 data-testid="trades-title" className="font-mono text-xl text-strata-hi">Your trades</h1>
        {query.data && (
          <button
            type="button"
            onClick={() => void download()}
            disabled={downloading}
            className="rounded border border-strata-border px-2 py-1 text-caption text-strata-dim hover:text-strata-hi disabled:opacity-50"
          >
            {downloading ? "Preparing…" : "Download CSV"}
          </button>
        )}
      </div>
      {query.data && (
        <p data-testid="trades-status" className="mb-4 text-caption text-strata-muted">
          {query.data.trades.length} trades · a copy stored encrypted, read from tastytrade
          {!query.data.synced && (
            <span className="ml-2 text-strata-neg">not updated this visit: {query.data.reason ?? "tastytrade didn't answer"}</span>
          )}
        </p>
      )}
      {downloadError && <p role="alert" className="mb-3 text-sm text-strata-neg">{downloadError}</p>}
      {query.isPending && <p className="mt-6 text-sm text-strata-dim">Reading your trades…</p>}
      {vaultMissing && (
        <p data-testid="trades-no-vault" className="mt-6 text-sm text-strata-dim">
          The trade copy isn&rsquo;t set up on the server yet: its key (OWNER_VAULT_KEY) comes first, in docs/deployment.md §11.
        </p>
      )}
      {vaultError !== null && !vaultMissing && (
        <p data-testid="trades-vault-error" role="alert" className="mt-6 text-sm text-strata-neg">
          The trade copy can&rsquo;t be read: {vaultError}.
        </p>
      )}
      {query.error && !unauthorized && !refused && vaultError === null && <ErrorBanner error={query.error} />}
      {query.data && trades.length === 0 && (
        <p data-testid="trades-empty" className="mt-6 text-sm text-strata-dim">
          {query.data.synced ? "No trades yet." : "Nothing is stored yet, and tastytrade couldn't be read this visit."}
        </p>
      )}
      {trades.length > 0 && (
        <div role="tablist" className="mb-4 flex gap-1 border-b border-strata-border text-sm">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              data-testid={`trades-tab-${t.id}`}
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={`-mb-px border-b-2 px-3 py-1.5 ${tab === t.id ? "border-strata-highlight text-strata-hi" : "border-transparent text-strata-dim hover:text-strata-hi"}`}
            >
              {t.label}
            </button>
          ))}
        </div>
      )}
      {underlyings.length > 1 && (
        <label className="mb-3 flex items-center gap-2 text-caption text-strata-dim">
          Underlying
          <select
            data-testid="trades-underlying-filter"
            value={underlying}
            onChange={(e) => setUnderlying(e.target.value)}
            className="rounded border border-strata-border bg-strata-raise px-2 py-1 text-strata-hi"
          >
            <option value={ALL}>All</option>
            {underlyings.map((u) => (
              <option key={u} value={u}>{u}</option>
            ))}
          </select>
        </label>
      )}
      {tab === "journal" && query.data && trades.length > 0 && (
        <JournalView journal={query.data.journal} trades={trades} underlying={underlying} />
      )}
      {tab === "transactions" && shown.length > 0 && (
        <div className={`overflow-x-auto rounded-md border border-strata-border bg-strata-surface ${SCROLL_FOCUS}`} {...scrollRegion("Transactions")}>
          <table className="w-full min-w-[720px] text-xs" data-testid="trades-table">
            <thead className="text-left text-label text-strata-muted">
              <tr>
                <th className="px-3 py-2 font-normal">When</th>
                <th className="px-3 py-2 font-normal">Action</th>
                <th className="px-3 py-2 font-normal">Symbol</th>
                <th className="px-3 py-2 text-right font-normal">Qty</th>
                <th className="px-3 py-2 text-right font-normal">Price</th>
                <th className="px-3 py-2 text-right font-normal">Fees</th>
                <th className="px-3 py-2 text-right font-normal">Net</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((t) => (
                <tr key={t.id} className="border-t border-strata-line text-strata-fg" title={t.description ?? undefined}>
                  <td className="px-3 py-1.5 text-strata-dim">{tradeTime(t)}</td>
                  <td className="px-3 py-1.5">{t.action ?? t.sub_type ?? t.type ?? "—"}</td>
                  <td className="px-3 py-1.5" title={t.symbol ?? undefined}>{contractLabel(t.symbol ?? t.underlying)}</td>
                  <td className="px-3 py-1.5 text-right font-mono">{quantity(t.quantity)}</td>
                  <td className="px-3 py-1.5 text-right font-mono">{num(t.price)}</td>
                  <td className="px-3 py-1.5 text-right font-mono text-strata-dim">{t.fees ? t.fees.toFixed(2) : "—"}</td>
                  <td className={`px-3 py-1.5 text-right font-mono ${t.net_value === null ? "" : t.net_value >= 0 ? "text-strata-pos" : "text-strata-neg"}`}>
                    {t.net_value === null ? "—" : cents(t.net_value)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

export default function TradesPage() {
  const ownerKey = useOwnerKey();
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!ownerKey) {
      queryClient.removeQueries({ queryKey: ["owner-trades"] });
      queryClient.removeQueries({ queryKey: ["owner-held-to-expiry"] });
    }
  }, [ownerKey, queryClient]);
  return (
    <div className="mx-auto w-full max-w-screen-xl px-6 py-8 lg:px-8">
      {ownerKey ? <Trades ownerKey={ownerKey} /> : <OwnerUnlock />}
    </div>
  );
}

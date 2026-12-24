/**
 * /positions — the owner's open positions, live from tastytrade (ADR 0009,
 * amended), behind the owner key on top of the sign-in. The page leads
 * with its totals and a row per holding (`PositionsSummary`), then a card
 * per underlying.
 *
 * tastytrade's figures live in this page's memory only: never persisted,
 * never sent to a prompt, never in the demo. Every sentence is written in
 * code, and none says what to do.
 */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

import { clearOwnerKey, useOwnerKey } from "../../lib/owner";
import { useNow } from "../../lib/use-now";
import { fetchOwnerPositions, isOwnerKeyRefused } from "../../lib/owner-api";
import { valuedAt } from "../../lib/positions-math";
import { ErrorBanner } from "../ErrorBanner";
import { useSignOutOn401 } from "../options/useSignOutOn401";
import { OwnerUnlock } from "../owner/OwnerUnlock";
import { MAX_CONTEXT } from "../../lib/positions-queries";
import { PositionGroupCard } from "./PositionGroupCard";
import { PositionsWatch } from "./PositionsWatch";
import { PositionsSummary } from "./PositionsSummary";

const FIFTEEN_SECONDS = 15_000;
const FIVE_SECONDS = 5_000;

function Positions({ ownerKey }: { ownerKey: string }) {
  const query = useQuery({
    queryKey: ["owner-positions"],
    queryFn: () => fetchOwnerPositions(ownerKey),
    staleTime: FIFTEEN_SECONDS,
    // Read again as often as the server's copy turns over, while the tab shows
    // (TanStack pauses an interval in a background tab).
    refetchInterval: FIFTEEN_SECONDS,
    // Gone from memory as soon as nothing shows it (unmount, sign out).
    gcTime: 0,
    refetchOnWindowFocus: true,
    retry: false,
  });
  const unauthorized = useSignOutOn401(query.error);
  const refused = isOwnerKeyRefused(query.error);
  useEffect(() => {
    if (refused) clearOwnerKey(); // the page shows the unlock form again
  }, [refused]);
  const positions = query.data;
  const now = useNow(FIVE_SECONDS); // quote ages keep counting between reads
  // Outside a session the marks are the last close's: value from there.
  const valued = positions ? valuedAt(now, positions.priced_at, positions.as_of) : now;

  return (
    <>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 data-testid="positions-title" className="font-mono text-xl text-strata-hi">Your positions</h1>
        <button
          type="button"
          onClick={() => void query.refetch()}
          disabled={query.isFetching}
          className="rounded border border-strata-border px-2 py-1 text-caption text-strata-dim hover:text-strata-hi disabled:opacity-50"
        >
          {query.isFetching ? "Reading…" : "Refresh"}
        </button>
      </div>
      {positions && (
        <p data-testid="positions-asof" className="mb-6 text-caption text-strata-muted">
          Live · tastytrade · read {new Date(positions.as_of).toLocaleTimeString()} · {positions.accounts} account{positions.accounts === 1 ? "" : "s"}
          {positions.stale && <span className="ml-2 text-strata-neg">tastytrade isn&rsquo;t answering: this is the last copy read</span>}
          {positions.truncated && <span className="ml-2 text-strata-neg">more positions than one read takes: some are left out</span>}
        </p>
      )}
      {query.isPending && <p className="mt-6 font-mono text-sm text-strata-dim">Reading your positions from tastytrade…</p>}
      {query.error && !unauthorized && !refused && <ErrorBanner error={query.error} />}
      {positions && positions.groups.length > 0 && <PositionsSummary positions={positions} valuedAt={valued} />}
      {positions && positions.groups.length > 0 && <PositionsWatch positions={positions} valuedAt={valued} />}
      {positions && positions.groups.length === 0 && positions.unanalysed.length === 0 && (
        <p data-testid="positions-empty" className="mt-6 text-sm text-strata-dim">No open positions.</p>
      )}
      {positions?.groups.map((group, i) => (
        <PositionGroupCard key={group.underlying} group={group} now={now} valuedAt={valued} withContext={i < MAX_CONTEXT} />
      ))}
      {positions && positions.unanalysed.length > 0 && (
        <section data-testid="positions-unanalysed" className="mb-6 rounded-md border border-strata-border bg-strata-surface p-5">
          <h2 className="mb-2 text-label text-strata-muted">Listed, not analysed</h2>
          <ul className="space-y-1 font-mono text-xs text-strata-fg">
            {positions.unanalysed.map((p, i) => (
              <li key={`${p.account}-${p.symbol}-${i}`}>
                {p.symbol || "(no symbol)"} · {p.instrument_type}
                {p.quantity === null ? " · quantity unclear" : ` · ${p.quantity}`}
              </li>
            ))}
          </ul>
        </section>
      )}
      <p data-testid="positions-disclaimer" className="mt-4 text-xs text-strata-muted">
        Figures computed from tastytrade&rsquo;s live quotes and our own option chains. The chances are what option prices imply and what past moves show, not forecasts; nothing here is advice.
      </p>
    </>
  );
}

export default function PositionsPage() {
  const ownerKey = useOwnerKey();
  const queryClient = useQueryClient();
  useEffect(() => {
    // No key (refused, cleared in another tab, signed out): no positions in memory either.
    if (!ownerKey) queryClient.removeQueries({ queryKey: ["owner-positions"] });
  }, [ownerKey, queryClient]);
  return (
    <div className="mx-auto w-full max-w-screen-xl px-3 py-6 sm:px-6 sm:py-8 lg:px-8">
      {ownerKey ? <Positions ownerKey={ownerKey} /> : <OwnerUnlock />}
    </div>
  );
}

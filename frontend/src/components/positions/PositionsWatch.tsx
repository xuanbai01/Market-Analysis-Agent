/**
 * PositionsWatch — the positions page's digest (ADR 0010, feature 4): the
 * holdings worth a look, each with why, nearest first. A short strike in
 * the money or within a one-sigma move by its expiry, the price within a
 * normal day's move of a wall, a report before the first expiry
 * (`lib/positions-watch.ts`). Read from the cards' own queries
 * (`lib/positions-queries.ts`), so it adds no request.
 */
import { useQueries } from "@tanstack/react-query";

import { ApiError } from "../../lib/api";
import type { OwnerPositions } from "../../lib/owner-schemas";
import { firstExpiry } from "../../lib/positions-math";
import { MAX_CONTEXT, untrackedChain, untrackedReport } from "../../lib/positions-queries";
import { type WatchItem, watchItems, watchText } from "../../lib/positions-watch";

export interface WatchEntry {
  underlying: string;
  items: WatchItem[];
  /** What couldn't be read for it: the report (no walls or report), the
   * chain alone (no walls), or any price to judge it by. */
  missing: Missing[];
}

type Missing = "report" | "chain" | "price";

const MISSING: Record<Missing, (u: string) => string> = {
  report: (u) => `No walls or report for ${u}: its option data couldn't be read.`,
  chain: (u) => `No walls for ${u}: its chain couldn't be read.`,
  price: (u) => `No price for ${u} to judge it by.`,
};

/** In the money first, then the nearest short strike, then walls, then reports. */
function rank(item: WatchItem): number {
  return item.kind === "tested" ? 0 : item.kind === "short" ? 1 + item.sigmas : item.kind === "wall" ? 3 : 4;
}

export function PositionsWatchBody({ entries, reading, beyond }: { entries: WatchEntry[]; reading: boolean; beyond: number }) {
  const flagged = entries
    .filter((e) => e.items.length > 0)
    .map((e) => ({ ...e, first: Math.min(...e.items.map(rank)) }))
    .sort((a, b) => a.first - b.first);
  const notes = [
    ...(reading ? ["Reading the walls and reports…"] : []),
    ...entries.flatMap((e) => e.missing.map((m) => MISSING[m](e.underlying))),
    ...(beyond > 0 ? [`Walls and reports are read for the first ${MAX_CONTEXT} holdings; the other ${beyond} are judged by their short strikes only.`] : []),
  ];
  return (
    <section data-testid="positions-watch" className="mb-6 rounded-md border border-strata-border bg-strata-surface p-4 sm:p-5">
      <h2 className="text-label text-strata-muted">Worth a look</h2>
      {flagged.length > 0 ? (
        <ul className="mt-2 divide-y divide-strata-border/40">
          {flagged.map((entry) => (
            <li key={entry.underlying} data-testid="positions-watch-row" className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-1.5">
              <a href={`#position-${entry.underlying}`} className="w-16 font-mono text-sm text-strata-hi hover:text-strata-highlight hover:underline">
                {entry.underlying}
              </a>
              <ul className="flex min-w-0 flex-1 flex-wrap gap-1.5">
                {entry.items.map((item, i) => (
                  <li
                    key={i}
                    className={`rounded border px-2 py-0.5 text-caption ${item.kind === "tested" ? "border-strata-neg/60 text-strata-neg" : "border-strata-border text-strata-fg"}`}
                  >
                    {watchText(item)}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      ) : (
        !reading && (
          <p data-testid="positions-watch-none" className="mt-2 text-caption text-strata-dim">
            Nothing near: no short strike within a one-sigma move by its expiry, no wall within a day&apos;s move, no report before an expiry.
          </p>
        )
      )}
      <p className="mt-2 text-caption text-strata-muted">
        A short strike in the money or within a one-sigma move by its expiry, the price within a normal day&apos;s move of a wall, a
        report before the first expiry.
      </p>
      {notes.length > 0 && (
        <ul data-testid="positions-watch-notes" className="mt-1 space-y-0.5 text-caption text-strata-dim">
          {notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
    </section>
  );
}

const unauthorized = (e: unknown) => e instanceof ApiError && e.status === 401; // the cards sign out

export function PositionsWatch({ positions, valuedAt }: { positions: OwnerPositions; valuedAt: Date }) {
  const groups = positions.groups;
  const reads = groups.map((g, i) => i < MAX_CONTEXT && firstExpiry(g) !== null);
  const reports = useQueries({ queries: groups.map((g, i) => untrackedReport(g.symbol, reads[i])) });
  const chains = useQueries({
    queries: groups.map((g, i) => untrackedChain(g.symbol, firstExpiry(g), reads[i] && reports[i].isSuccess)),
  });
  const entries: WatchEntry[] = groups.map((group, i) => {
    const report = reports[i].data ?? null;
    // A chain whose read failed isn't drawn on, as on the card.
    const chain = chains[i].isError ? null : (chains[i].data ?? null);
    const spot = group.quote?.mark || report?.spot || null; // a mark of 0 (a halted stock) is no price
    const failed = (e: unknown) => reads[i] && e !== null && !unauthorized(e);
    // No price only once the report that could give one is in, or isn't read.
    const priceless = firstExpiry(group) !== null && !spot && !(reads[i] && reports[i].isPending);
    return {
      underlying: group.underlying,
      items: watchItems(group, { spot, chain, earnings: report?.earnings ?? null }, valuedAt),
      missing: [
        ...(failed(reports[i].error) ? (["report"] as const) : failed(chains[i].error) ? (["chain"] as const) : []),
        ...(priceless ? (["price"] as const) : []),
      ],
    };
  });
  // Pending, not loading: between the report and the chain's read starting, it's still reading.
  const reading = groups.some((_, i) => reads[i] && (reports[i].isPending || (reports[i].isSuccess && chains[i].isPending)));
  const beyond = groups.filter((g, i) => i >= MAX_CONTEXT && firstExpiry(g) !== null).length;
  return <PositionsWatchBody entries={entries} reading={reading} beyond={beyond} />;
}

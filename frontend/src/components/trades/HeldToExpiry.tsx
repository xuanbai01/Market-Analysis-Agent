/**
 * Held to expiry — what each option position closed early made, beside what
 * holding it to its expiry would have made at the expiry day's close (the
 * server's ``held_to_expiry``, from Yahoo's closes). Three figures, two
 * sentences, then each position as a pair on one scale: a dot for what it
 * made, a ring for holding, the line between green where closing early made
 * more and red where holding would have (the sign is in the figures too).
 * What wasn't compared is listed with the server's reason. Follows the
 * underlying filter; facts about past trades, no advice.
 *
 * The comparison lives in this page's memory only (``gcTime: 0``), like the
 * trades, and is read only when some position closed early.
 */
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";

import { ApiError } from "../../lib/api";
import { closedEarly, earlyEdge, heldCountSentence, heldSentence, heldSummary, scopeHeld } from "../../lib/journal-held";
import { clearOwnerKey, useOwnerKey } from "../../lib/owner";
import { fetchHeldToExpiry, isOwnerKeyRefused } from "../../lib/owner-api";
import type { HeldOut, HeldPosition, HeldToExpiry as HeldData, JournalPosition } from "../../lib/owner-schemas";
import { dateLabel } from "../../lib/options-text";
import { signedUsd } from "../../lib/positions-text";
import { useSignOutOn401 } from "../options/useSignOutOn401";
import { GAIN, LOSS, NEUTRAL, SURFACE, TOTAL, signedCents } from "./chart-kit";
import { SCROLL_FOCUS, scrollRegion } from "../../lib/scroll-region";

const SHOWN_FIRST = 10;
// The pair's track (whatever is left), made, held, early vs held; the name
// and dates take a line of their own above, so the track gets the width.
const COLUMNS = "grid-cols-[1fr_5.5rem_5.5rem_7rem]";
const CENT = 0.005;
const EDGE_CLASS = { early: "text-strata-pos", holding: "text-strata-neg", same: "text-strata-dim" } as const;

function edgeKind(edge: number): keyof typeof EDGE_CLASS {
  return edge > CENT ? "early" : edge < -CENT ? "holding" : "same";
}

function Figure({ testId, label, value, valueClass = "text-strata-hi" }: { testId: string; label: string; value: string; valueClass?: string }) {
  return (
    // A column, value at the foot: a label that wraps on a phone leaves the figures in line.
    <div data-testid={testId} className="flex flex-col justify-between">
      <p className="font-mono text-[10px] uppercase tracking-kicker text-strata-muted">{label}</p>
      <p className={`mt-0.5 text-xl font-semibold leading-tight ${valueClass}`}>{value}</p>
    </div>
  );
}

const Dot = ({ filled }: { filled: boolean }) => (
  <span
    aria-hidden="true"
    className="inline-block h-2.5 w-2.5 rounded-full align-middle"
    style={filled ? { background: TOTAL } : { border: `2px solid ${NEUTRAL}`, background: SURFACE }}
  />
);

/** One position as a pair on the shared scale [lo, hi]. */
function Pair({ p, name, lo, hi }: { p: HeldPosition; name: string; lo: number; hi: number }) {
  const at = (v: number) => ((v - lo) / (hi - lo)) * 100;
  const edge = earlyEdge(p);
  const kind = edgeKind(edge);
  const line = kind === "early" ? GAIN : kind === "holding" ? LOSS : NEUTRAL;
  const [from, to] = [at(Math.min(p.realized, p.held)), at(Math.max(p.realized, p.held))];
  const marker = "absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full";
  // Whose price: the underlying's close on the expiry day, not the option's.
  const sub = [p.closed_on ? `closed ${dateLabel(p.closed_on)}` : null, `expiry ${dateLabel(p.expiry)}, ${p.underlying} at $${p.settle.toFixed(2)}`]
    .filter(Boolean)
    .join(" · ");
  return (
    <div
      data-testid="held-row"
      data-id={p.id}
      title={`${name}: made ${signedCents(p.realized)}; held to expiry, ${signedCents(p.held)}`}
      className={`grid ${COLUMNS} items-center gap-x-3 rounded px-2 py-1 hover:bg-strata-raise`}
    >
      <p className="col-span-4 flex flex-wrap items-baseline gap-x-2">
        <span className="text-strata-fg">{name}</span>
        <span className="text-[10px] text-strata-dim">{sub}</span>
      </p>
      <div aria-hidden="true" className="relative h-4">
        <div className="absolute inset-y-0 w-px bg-strata-border" style={{ left: `${at(0)}%` }} />
        <div className="absolute top-1/2 h-0.5 -translate-y-1/2" style={{ left: `${from}%`, width: `${to - from}%`, background: line }} />
        <span data-testid="held-held-dot" className={marker} style={{ left: `${at(p.held)}%`, border: `2px solid ${NEUTRAL}`, background: SURFACE }} />
        <span data-testid="held-made-dot" className={marker} style={{ left: `${at(p.realized)}%`, background: TOTAL, boxShadow: `0 0 0 2px ${SURFACE}` }} />
      </div>
      <span className="text-right text-strata-hi">{signedCents(p.realized)}</span>
      <span className="text-right text-strata-dim">{signedCents(p.held)}</span>
      <span data-testid="held-row-edge" className={`text-right ${EDGE_CLASS[kind]}`}>
        {signedCents(edge)}
      </span>
    </div>
  );
}

function outLabel(o: HeldOut, byId: Map<string, JournalPosition>): string {
  const structure = byId.get(o.id)?.structure;
  const name = structure ? `${o.underlying} ${structure}` : o.underlying;
  return `${name}${o.expiry ? `, expiring ${dateLabel(o.expiry, true)}` : ""}: ${o.reason}`;
}

interface ViewProps {
  data: HeldData | undefined;
  pending: boolean;
  error: unknown;
  /** The whole journal's positions: names, and whether anything here closed early. */
  positions: JournalPosition[];
  underlying: string;
}

export function HeldToExpiryView({ data, pending, error, positions, underlying }: ViewProps) {
  const [all, setAll] = useState(false);
  const byId = useMemo(() => new Map(positions.map((p) => [p.id, p])), [positions]);
  const any = positions.some((p) => closedEarly(p) && (!underlying || p.underlying === underlying));
  if (!any) return null;
  const scope = data ? scopeHeld(data, underlying) : null;
  const summary = scope ? heldSummary(scope.positions) : null;
  const values = scope?.positions.flatMap((p) => [p.realized, p.held]) ?? [];
  const lo = Math.min(0, ...values);
  const hi = Math.max(0, ...values) === lo ? lo + 1 : Math.max(0, ...values);
  const rows = scope ? (all ? scope.positions : scope.positions.slice(0, SHOWN_FIRST)) : [];
  const notCompared = scope ? [...scope.notYet, ...scope.leftOut] : [];
  // Option positions that reached their expiry, or partly did: held already.
  const heldAlready = positions.filter(
    (p) => (!underlying || p.underlying === underlying) && p.status === "closed" && !closedEarly(p) && p.legs.some((l) => l.kind !== "stock"),
  ).length;
  const name = (p: HeldPosition) => {
    const structure = byId.get(p.id)?.structure;
    return structure ? `${p.underlying} ${structure}` : p.underlying;
  };

  return (
    <section data-testid="held-to-expiry" aria-label="Held to expiry" className="mb-6 rounded-md border border-strata-border bg-strata-surface p-4">
      <h2 className="font-mono text-[10px] uppercase tracking-kicker text-strata-muted">Held to expiry</h2>
      <p className="mb-3 font-mono text-[11px] text-strata-dim">
        What the option positions closed early made, against holding them to expiry at the expiry day&rsquo;s close
      </p>
      {pending && <p className="text-sm text-strata-dim">Reading each expiry day&rsquo;s close from Yahoo…</p>}
      {error !== null && error !== undefined && (
        <p role="alert" className="text-sm text-strata-neg">
          The positions closed early couldn&rsquo;t be compared: {error instanceof ApiError ? error.title : "the server didn't answer"}.
        </p>
      )}
      {scope && !summary && <p className="text-sm text-strata-dim">Nothing to compare yet.</p>}
      {summary && (
        <>
          <div className="mb-3 grid grid-cols-3 gap-3">
            <Figure testId="held-made" label="Made, closing early" value={signedUsd(summary.made)} />
            <Figure testId="held-held" label="Held to expiry" value={signedUsd(summary.held)} />
            <Figure
              testId="held-edge"
              label="Early vs held"
              value={signedUsd(summary.edge)}
              valueClass={EDGE_CLASS[edgeKind(Math.round(summary.edge))]}
            />
          </div>
          <p className="text-[13px] leading-snug text-strata-fg">{heldSentence(summary)}</p>
          <p className="mb-3 text-[13px] leading-snug text-strata-fg">{heldCountSentence(summary)}</p>
          <p data-testid="held-legend" className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[10px] text-strata-dim">
            <span>
              <Dot filled /> made, closing early
            </span>
            <span>
              <Dot filled={false} /> held to expiry, at the expiry day&rsquo;s close
            </span>
            <span>the line between: green where closing early made more, red where holding would have</span>
          </p>
          <div className={`overflow-x-auto ${SCROLL_FOCUS}`} {...scrollRegion("Each position closed early")}>
            <div className="min-w-[480px] font-mono text-xs">
              <div className={`grid ${COLUMNS} gap-3 px-2 pb-1 text-[10px] uppercase tracking-kicker text-strata-muted`}>
                <span>Each position: made against held</span>
                <span className="text-right">Made</span>
                <span className="text-right">Held</span>
                <span className="text-right">Early vs held</span>
              </div>
              {rows.map((p) => (
                <Pair key={p.id} p={p} name={name(p)} lo={lo} hi={hi} />
              ))}
            </div>
          </div>
          {scope && scope.positions.length > SHOWN_FIRST && (
            <button
              type="button"
              onClick={() => setAll(!all)}
              className="mt-2 font-mono text-[11px] text-strata-dim underline-offset-2 hover:text-strata-hi hover:underline"
            >
              {all ? `Show the ${SHOWN_FIRST} newest` : `Show all ${scope.positions.length}`}
            </button>
          )}
        </>
      )}
      {(heldAlready > 0 || notCompared.length > 0) && (
        <div data-testid="held-not-compared" className="mt-3 text-xs text-strata-dim">
          <p>Not compared:</p>
          <ul className="mt-1 list-inside list-disc">
            {heldAlready > 0 && (
              <li data-testid="held-others">
                {heldAlready} option position{heldAlready === 1 ? "" : "s"} that expired, {heldAlready === 1 ? "was" : "were"} assigned or
                exercised, or ended in parts: held already
              </li>
            )}
            {notCompared.map((o) => (
              <li key={o.id}>{outLabel(o, byId)}</li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

/** The panel with its data: read once something closed early, behind the owner key. */
export function HeldToExpiry({ positions, underlying }: { positions: JournalPosition[]; underlying: string }) {
  const ownerKey = useOwnerKey();
  const any = useMemo(() => positions.some(closedEarly), [positions]);
  const query = useQuery({
    queryKey: ["owner-held-to-expiry"],
    queryFn: () => fetchHeldToExpiry(ownerKey ?? ""),
    enabled: ownerKey !== null && any,
    gcTime: 0, // gone from memory as soon as nothing shows it
    staleTime: 5 * 60_000, // the server keeps the closes hours; a tab switch needn't ask again
    retry: false,
  });
  const unauthorized = useSignOutOn401(query.error);
  const refused = isOwnerKeyRefused(query.error);
  useEffect(() => {
    if (refused) clearOwnerKey();
  }, [refused]);
  return (
    <HeldToExpiryView
      data={query.data}
      pending={query.isLoading}
      error={unauthorized || refused ? null : query.error}
      positions={positions}
      underlying={underlying}
    />
  );
}

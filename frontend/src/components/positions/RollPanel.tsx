/**
 * RollPanel — what rolling a held position would credit or cost at
 * tastytrade's live quotes (ADR 0010, feature 4): its option legs on the
 * first expiry closed, the same sides opened at a later expiry and the
 * strikes picked, at mid and at the natural price, with the days it adds and
 * the breakevens after. Read on demand from `/v1/owner/options/{symbol}/roll`
 * (tastytrade's expiries first, then the new strikes' quotes), in memory only
 * (`gcTime: 0`); the arithmetic is `lib/roll.ts`. Nothing is suggested.
 */
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";

import { ApiError } from "../../lib/api";
import type { Basis } from "../../lib/options-strategy";
import { premium } from "../../lib/options-strategy";
import { dateLabel, strikeLabel } from "../../lib/options-text";
import { clearOwnerKey } from "../../lib/owner";
import { fetchRollQuotes } from "../../lib/owner-api";
import type { LiveQuote, PositionGroup, PositionLeg, RollQuotes } from "../../lib/owner-schemas";
import { type RollTarget, daysAdded, defaultTarget, rollBreakevens, rollNet, rollableLegs } from "../../lib/roll";
import { useSignOutOn401 } from "../options/useSignOutOn401";

const TEN_SECONDS = 10_000;
const dash = "—";

/** "Credit $390", "Debit $40": the sign taken after rounding. */
function netLabel(net: number | null): string {
  if (net === null) return dash;
  const rounded = Math.round(net);
  const word = rounded > 0 ? "Credit" : rounded < 0 ? "Debit" : "Even";
  return `${word} $${Math.abs(rounded).toLocaleString("en-US")}`;
}

/** "Credit $13.93", "Debit $6.79": a day's share, to the cent, its sign after rounding. */
function perDayLabel(perDay: number): string {
  const cents = Math.round(perDay * 100);
  const word = cents > 0 ? "Credit" : cents < 0 ? "Debit" : "Even";
  return `${word} $${(Math.abs(cents) / 100).toFixed(2)}`;
}

const legName = (leg: PositionLeg) => `${leg.quantity > 0 ? "Long" : "Short"} ${leg.strike === null ? "?" : strikeLabel(leg.strike)} ${leg.kind}`;

function midOf(quote: LiveQuote | null | undefined, side: 1 | -1): string {
  const p = quote ? premium({ bid: quote.bid ?? 0, ask: quote.ask ?? 0 }, side, "mid") : null;
  return p === null ? dash : p.toFixed(2);
}

interface BodyProps {
  group: PositionGroup;
  legs: PositionLeg[];
  /** tastytrade's open expiries. */
  expiries: string[];
  target: string | null;
  onTarget: (expiry: string) => void;
  /** The target expiry's listed strikes. */
  strikes: number[];
  /** The strike each leg moves to, in ``legs``' order. */
  chosen: number[];
  onStrike: (i: number, strike: number) => void;
  quotes: RollQuotes | null;
  /** Why there are no figures yet: reading, or what went wrong. */
  note: string | null;
}

export function RollPanelBody({ group, legs, expiries, target, onTarget, strikes, chosen, onStrike, quotes, note }: BodyProps) {
  const held = legs[0].expiry as string;
  const later = expiries.filter((e) => e > held);
  const targets: RollTarget[] = legs.map((leg, i) => ({ leg, strike: chosen[i] ?? (leg.strike as number) }));
  const net = (basis: Basis) => (quotes ? rollNet(targets, quotes, basis) : null);
  const [mid, natural] = [net("mid"), net("natural")];
  const days = target ? daysAdded(held, target) : 0;
  const evens = mid !== null ? rollBreakevens(group, targets, mid) : null;
  const cell = "px-2 py-1 text-right";
  return (
    <div data-testid="roll-panel" className="mt-3 space-y-3">
      {later.length > 0 && (
        <label className="flex flex-wrap items-center gap-2 text-caption text-strata-dim">
          Roll to
          <select
            data-testid="roll-expiry"
            value={target ?? ""}
            onChange={(e) => onTarget(e.target.value)}
            className="rounded-md border border-strata-border bg-strata-canvas px-2 py-1 text-strata-fg"
          >
            {later.map((e) => (
              <option key={e} value={e}>
                {`${dateLabel(e, true)} · +${daysAdded(held, e)} days`}
              </option>
            ))}
          </select>
        </label>
      )}
      <table className="w-full font-mono text-xs tabular-nums">
        <thead className="font-sans font-medium text-strata-muted">
          <tr className="border-b border-strata-border">
            <th className="px-2 py-1 text-left">Held leg</th>
            <th className={cell}>New strike</th>
            <th className={cell}>Close at mid</th>
            <th className={cell}>Open at mid</th>
          </tr>
        </thead>
        <tbody>
          {targets.map(({ leg, strike }, i) => {
            const row = quotes?.quotes.find((r) => r.strike === strike);
            const fresh = row ? (leg.kind === "call" ? row.call : row.put) : null;
            const options = strikes.includes(strike) ? strikes : [...strikes, strike].sort((a, b) => a - b);
            return (
              <tr key={leg.symbol} data-testid="roll-leg" className="border-b border-strata-border/40">
                <td className="px-2 py-1 text-left font-sans text-strata-hi">{legName(leg)}</td>
                <td className={cell}>
                  <select
                    aria-label={`New strike, ${legName(leg)}`}
                    value={String(strike)}
                    onChange={(e) => onStrike(i, Number(e.target.value))}
                    className="rounded border border-strata-border bg-strata-canvas px-1 py-0.5 text-strata-fg"
                  >
                    {options.map((k) => (
                      <option key={k} value={String(k)}>
                        {k}
                      </option>
                    ))}
                  </select>
                </td>
                <td className={cell}>{midOf(leg.quote, leg.quantity > 0 ? -1 : 1)}</td>
                <td className={cell}>{quotes ? midOf(fresh, leg.quantity > 0 ? 1 : -1) : dash}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {quotes === null ? (
        note && (
          <p data-testid="roll-note" className="text-caption text-strata-dim">
            {note}
          </p>
        )
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Figure testId="roll-net-mid" label="At mid" value={netLabel(mid)} />
            <Figure testId="roll-net-natural" label="At the natural price" value={netLabel(natural)} />
            <Figure testId="roll-days" label="Adds" value={`+${days} days`} />
            <Figure
              testId="roll-per-day"
              label="Per day added, at mid"
              value={mid === null || days <= 0 ? dash : perDayLabel(mid / days)}
            />
          </dl>
          {(mid === null || natural === null) && (
            <p data-testid="roll-unpriced" className="text-caption text-strata-dim">
              A leg has no price on that basis: no bid, or no offer, to trade it at.
            </p>
          )}
          {quotes.unlisted.length > 0 && (
            <p className="text-caption text-strata-dim">
              Not listed for {dateLabel(quotes.expiry)}: {quotes.unlisted.map(strikeLabel).join(", ")}.
            </p>
          )}
          <p className="text-caption text-strata-dim">
            <span data-testid="roll-breakevens-label">
              Breakevens at {target ? dateLabel(target) : "the new expiry"} after the roll, at mid:
            </span>{" "}
            <span data-testid="roll-breakevens" className="font-mono text-strata-hi">
              {mid === null
                ? "none without a mid to count the roll from"
                : evens === null
                  ? "not for this position (shares, a later leg or uneven sizes)"
                  : evens.length
                    ? evens.map((b) => `$${b.toFixed(2)}`).join(", ")
                    : "none"}
            </span>
            , counting what the position has taken in and paid so far.
          </p>
        </>
      )}
      <p className="text-caption text-strata-muted">
        The held legs closed at tastytrade&apos;s live quotes and the same sides opened at the new strikes; the natural price trades at the
        worse side of each. Per {legs.length === 1 ? "the position" : "the whole position"}, before fees. A figure, not a suggestion.
      </p>
    </div>
  );
}

function Figure({ testId, label, value }: { testId: string; label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-label text-strata-muted">{label}</dt>
      <dd data-testid={testId} className="mt-0.5 font-mono text-sm text-strata-hi">
        {value}
      </dd>
    </div>
  );
}

const reasonOf = (error: unknown) => (error instanceof ApiError ? error.title : "tastytrade didn't answer");

/** The roll, read from tastytrade on demand. */
export function RollPanel({ ownerKey, group }: { ownerKey: string; group: PositionGroup }) {
  const rollable = useMemo(() => rollableLegs(group), [group]);
  const legs = useMemo(() => ("legs" in rollable ? rollable.legs : []), [rollable]);
  const held = legs[0]?.expiry ?? null;
  const [target, setTarget] = useState<string | null>(null);
  const [chosen, setChosen] = useState<number[] | null>(null);
  const first = useQuery({
    queryKey: ["owner-roll", group.symbol, held, ""],
    queryFn: () => fetchRollQuotes(ownerKey, group.symbol, held as string, []),
    enabled: held !== null,
    staleTime: TEN_SECONDS,
    gcTime: 0, // tastytrade's quotes leave memory with the panel
    retry: false,
  });
  const expiries = first.data?.expiries ?? [];
  const tgt = target ?? (held ? defaultTarget(expiries, held) : null);
  const strikes = chosen ?? legs.map((leg) => leg.strike as number);
  // Each strike once: two legs (two accounts) can share one.
  const asked = [...new Set(strikes)].sort((a, b) => a - b);
  const second = useQuery({
    queryKey: ["owner-roll", group.symbol, tgt, asked.join(",")],
    queryFn: () => fetchRollQuotes(ownerKey, group.symbol, tgt as string, asked),
    enabled: tgt !== null,
    staleTime: TEN_SECONDS,
    gcTime: 0,
    retry: false,
  });
  const error = first.error ?? second.error;
  // Each read's own: a 401 on one mustn't hide behind the other's error.
  const unauthorized = [useSignOutOn401(first.error), useSignOutOn401(second.error)].some(Boolean);
  // Only a 403 says the key is wrong, as on the Live switch.
  const refused = [first.error, second.error].some((e) => e instanceof ApiError && e.status === 403);
  useEffect(() => {
    if (refused) clearOwnerKey();
  }, [refused]);
  // A strike the new expiry doesn't list moves to its nearest listed one; the rest, picked or held, stay.
  const read = second.data;
  const listed = read?.strikes;
  useEffect(() => {
    if (!read || read.unlisted.length === 0 || read.strikes.length === 0) return;
    const nearest = (k: number) => read.strikes.reduce((best, s) => (Math.abs(s - k) < Math.abs(best - k) ? s : best));
    setChosen((prev) => (prev ?? legs.map((leg) => leg.strike as number)).map((k) => (read.strikes.includes(k) ? k : nearest(k))));
  }, [read, legs]);

  if ("why" in rollable) {
    return <p data-testid="roll-why" className="mt-3 text-caption text-strata-dim">{rollable.why}</p>;
  }
  if (unauthorized || refused) return null;
  const note = error
    ? `tastytrade couldn't be read for the roll: ${reasonOf(error).replace(/\.$/, "")}.`
    : first.isPending
      ? "Reading tastytrade's expiries…"
      : tgt === null
        ? "tastytrade lists no later expiry to roll to."
        : "Reading tastytrade's quotes…";
  return (
    <RollPanelBody
      group={group}
      legs={legs}
      expiries={expiries}
      target={tgt}
      onTarget={setTarget} // picked strikes carry over; one the new expiry doesn't list moves to its nearest
      strikes={listed ?? []}
      chosen={strikes}
      onStrike={(i, k) => setChosen(strikes.map((s, j) => (j === i ? k : s)))}
      quotes={second.data && !second.isError ? second.data : null}
      note={note}
    />
  );
}

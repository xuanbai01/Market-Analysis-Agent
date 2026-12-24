/**
 * MacroEventsPanel — a fund's macro calendar on its options page (ADR 0008,
 * amended 2026-12-23): CPI, the jobs report and the FOMC's decisions in the
 * next 60 days, each with the move the options price over it beside a
 * normal day's, as two bars on one scale, and in dollars. An event the
 * listed expiries can't separate is shown with the server's reason.
 *
 * Read from /v1/options/{symbol}/macro after the report, under the same
 * ``track`` as the page; a fund only, since a stock's report is its event.
 */
import { useQuery } from "@tanstack/react-query";

import { inSentence, macroSentence, normalDayMove } from "../../lib/macro-text";
import { fetchOptionsMacro } from "../../lib/options-api";
import type { MacroEventMove, MacroMoves } from "../../lib/options-schemas";
import { GLOSSARY, dateLabel } from "../../lib/options-text";
import { ErrorBanner } from "../ErrorBanner";
import { Panel } from "./Panel";
import { useSignOutOn401 } from "./useSignOutOn401";

const FIVE_MINUTES = 5 * 60_000;
const pct = (v: number) => `${(v * 100).toFixed(2)}%`;

function weekdayLabel(iso: string): string {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
}

function Bars({ event, scale }: { event: MacroEventMove & { implied_move: number }; scale: number }) {
  const normal = normalDayMove(event.base_vol);
  const width = (v: number) => `${Math.max(2, (v / scale) * 100)}%`;
  const name = `${event.label} on ${dateLabel(event.day)}: ±${pct(event.implied_move)}${normal === null ? "" : ` against ±${pct(normal)} on a normal day`}`;
  return (
    <div role="img" aria-label={name} className="space-y-1">
      <div className="grid grid-cols-[minmax(0,1fr)_4.5rem] items-center gap-2">
        <div className="h-2 rounded-full bg-strata-line">
          <div className="h-2 rounded-full bg-strata-highlight" style={{ width: width(event.implied_move) }} />
        </div>
        <span className="text-right font-mono text-xs text-strata-hi">±{pct(event.implied_move)}</span>
      </div>
      {normal !== null && (
        <div className="grid grid-cols-[minmax(0,1fr)_4.5rem] items-center gap-2">
          <div className="h-2 rounded-full bg-strata-line">
            <div className="h-2 rounded-full bg-strata-muted" style={{ width: width(normal) }} />
          </div>
          <span className="text-right font-mono text-xs text-strata-dim">±{pct(normal)}</span>
        </div>
      )}
    </div>
  );
}

export function MacroEventsBody({ moves }: { moves: MacroMoves }) {
  const priced = moves.events.filter((e): e is MacroEventMove & { implied_move: number } => e.implied_move !== null);
  const scale = Math.max(0.0001, ...priced.map((e) => e.implied_move), ...priced.map((e) => normalDayMove(e.base_vol) ?? 0));
  return (
    <>
      {moves.unavailable && (
        <p data-testid="macro-unavailable" className="mb-3 text-sm text-strata-dim">
          No move could be read: {moves.unavailable}.
        </p>
      )}
      {moves.events.length === 0 ? (
        <p data-testid="macro-none" className="text-sm text-strata-dim">
          No CPI release, jobs report or FOMC decision in the next 60 days.
        </p>
      ) : (
        <>
          <div className="mb-2 flex gap-4 text-caption text-strata-dim" aria-hidden="true">
            <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-strata-highlight" />the event&rsquo;s session</span>
            <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-strata-muted" />a normal day</span>
          </div>
          <ul className="divide-y divide-strata-line">
            {moves.events.map((event) => (
              <li key={event.day} data-testid="macro-event" className="grid gap-x-4 gap-y-1 py-2 sm:grid-cols-[10rem_minmax(0,1fr)_5rem]">
                <div>
                  <p className="text-sm text-strata-hi">{event.label}</p>
                  <p className="text-caption text-strata-dim">{weekdayLabel(event.day)}</p>
                </div>
                {event.implied_move !== null ? (
                  <>
                    <Bars event={event as MacroEventMove & { implied_move: number }} scale={scale} />
                    <p className="self-center text-right font-mono text-xs text-strata-dim">
                      {moves.spot !== null ? `±$${(event.implied_move * moves.spot).toFixed(2)}` : ""}
                    </p>
                  </>
                ) : (
                  <p className="self-center text-caption text-strata-dim sm:col-span-2">
                    {moves.unavailable ? "—" : `No move for the ${inSentence(event.label)}: ${event.refused ?? "not read"}.`}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      <p data-testid="macro-calendar" className="mt-3 text-caption text-strata-muted">
        From BLS&rsquo;s and the Fed&rsquo;s published schedules, through {dateLabel(moves.calendar_through, true)}. Each move is the expected absolute move the options price over the event&rsquo;s session.
      </p>
    </>
  );
}

export function MacroEventsPanel({ symbol, track = true }: { symbol: string; track?: boolean }) {
  const query = useQuery({
    queryKey: ["options-macro", symbol, track],
    queryFn: () => fetchOptionsMacro(symbol, { track }),
    staleTime: FIVE_MINUTES,
    retry: false,
  });
  const unauthorized = useSignOutOn401(query.error);
  if (unauthorized) return null;
  return (
    <Panel
      title="Macro events"
      testId="options-macro-panel"
      info={GLOSSARY.macro}
      summary={query.data ? macroSentence(query.data.events) : null}
    >
      {query.isPending && <p className="font-mono text-xs text-strata-dim">Reading the expiries around CPI, the jobs report and the Fed…</p>}
      {query.error && <ErrorBanner error={query.error} />}
      {query.data && <MacroEventsBody moves={query.data} />}
    </Panel>
  );
}

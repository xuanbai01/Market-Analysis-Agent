/**
 * WallsPage — /walls (the front-door plan, step 2; ADR 0008, amended
 * 2026-12-23). Open interest by strike over a window of expiries, for SPY
 * and QQQ beside NVDA or any ticker the nightly run stores, so the walls
 * of a few days, a week or a month can be read side by side.
 *
 * - The window: expiries by days to expiry (≤1D, ≤7D, ≤30D, >30D, as
 *   optioncharts.io's picker has them) or one expiry; the open interest of
 *   every expiry in it is added up strike by strike (lib/walls.ts).
 * - The walls: the strike above the price with the most calls open, and
 *   the one below it with the most puts.
 * - Each chart spans the same share of its own price, so the price line
 *   and the walls line up across tickers.
 * - Stored data only (GET /v1/options/{symbol}/open-interest): each
 *   evening's chain, Yahoo's. No Yahoo call and no options lookup spent.
 *
 * The page's state lives in its URL, so a view can be linked to.
 */
import { useState, type FormEvent } from "react";
import { useQueries, type UseQueryResult } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router";

import { ApiError } from "../../lib/api";
import { fetchOpenInterest } from "../../lib/options-api";
import type { OpenInterestByStrike } from "../../lib/options-schemas";
import { expiryKind } from "../../lib/options-text";
import { ROUTES } from "../../lib/routes";
import {
  MAX_TICKERS,
  RANGES,
  WINDOWS,
  parseRange,
  parseTickers,
  parseWindow,
  sumWindow,
  walls,
  windowKey,
  type Window,
} from "../../lib/walls";
import { awayFromPrice, putsPerCall, strikeLabel, wallsSentence } from "../../lib/walls-text";
import { ErrorBanner } from "../ErrorBanner";
import { StatsTable, money, shortDate } from "../options/chart-kit";
import { OpenInterestBars, type Side } from "../options/OpenInterestBars";
import { useSignOutOn401 } from "../options/useSignOutOn401";

const SIDES: readonly { key: Side; label: string }[] = [
  { key: "both", label: "Calls and puts" },
  { key: "calls", label: "Calls" },
  { key: "puts", label: "Puts" },
];

function chipClass(on: boolean): string {
  return `rounded px-2.5 py-1 text-xs transition ${on ? "bg-strata-highlight text-strata-canvas" : "text-strata-dim hover:bg-strata-raise hover:text-strata-fg"}`;
}

export default function WallsPage() {
  const [params, setParams] = useSearchParams();
  const tickers = parseTickers(params.get("t"));
  const window = parseWindow(params.get("w"));
  const range = parseRange(params.get("r"));
  const side: Side = SIDES.find((s) => s.key === params.get("side"))?.key ?? "both";
  const session = params.get("d") ?? undefined;

  const queries = useQueries({
    queries: tickers.map((symbol) => ({
      queryKey: ["walls", symbol, session ?? "latest"],
      queryFn: () => fetchOpenInterest(symbol, session),
      staleTime: 5 * 60_000,
      retry: (n: number, error: unknown) => !(error instanceof ApiError && error.status < 500) && n < 2,
    })),
  });
  const unauthorized = useSignOutOn401(queries.find((q) => q.error)?.error ?? null);
  const loaded = queries.flatMap((q) => (q.data ? [q.data] : []));

  function update(changes: Record<string, string | null>) {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(changes)) {
      if (v === null) next.delete(k);
      else next.set(k, v);
    }
    setParams(next, { replace: true });
  }
  const setTickers = (list: string[]) => update({ t: list.join(",") });

  return (
    <div className="mx-auto w-full max-w-screen-2xl px-6 py-8 lg:px-8 xl:px-10">
      <h1 data-testid="walls-title" className="font-mono text-xl text-strata-hi">
        Walls
      </h1>
      <p className="mt-1 max-w-3xl text-caption text-strata-dim">
        {"Where open interest piles up by strike over a window of expiries: the call wall is the strike above the price " +
          "with the most calls open, the put wall the one below it with the most puts. From each evening's stored chain " +
          "(Yahoo's). It shows where positions sit, not where the price goes."}
      </p>

      <Controls
        window={window}
        range={range}
        side={side}
        loaded={loaded}
        session={session}
        onWindow={(w) => update({ w: windowKey(w) })}
        onRange={(r) => update({ r: String(Math.round(r * 100)) })}
        onSide={(s) => update({ side: s === "both" ? null : s })}
        onSession={(d) => update({ d })}
      />

      {unauthorized ? null : (
        <div className="flex flex-col gap-6">
          {tickers.map((symbol, i) => (
            <WallsCard
              key={symbol}
              symbol={symbol}
              query={queries[i]}
              window={window}
              range={range}
              side={side}
              session={session}
              onRemove={tickers.length > 1 ? () => setTickers(tickers.filter((t) => t !== symbol)) : undefined}
            />
          ))}
        </div>
      )}

      {tickers.length < MAX_TICKERS && <AddTicker tickers={tickers} onAdd={(t) => setTickers([...tickers, t])} />}
    </div>
  );
}

interface ControlsProps {
  window: Window;
  range: number;
  side: Side;
  loaded: OpenInterestByStrike[];
  session: string | undefined;
  onWindow: (w: Window) => void;
  onRange: (r: number) => void;
  onSide: (s: Side) => void;
  onSession: (d: string | null) => void;
}

function Controls({ window, range, side, loaded, session, onWindow, onRange, onSide, onSession }: ControlsProps) {
  // Every expiry any loaded ticker lists, with its days from that session;
  // a linked expiry none lists stays in the picker, so it shows what's drawn.
  const expiries = new Map<string, number | null>();
  for (const data of loaded) for (const e of data.expiries) if (!expiries.has(e.expiry)) expiries.set(e.expiry, e.days);
  if (window.kind === "expiry" && !expiries.has(window.expiry)) expiries.set(window.expiry, null);
  // Every loaded ticker's stored sessions, newest first, so the list doesn't
  // hang on which ticker answered first; a pinned one stays listed.
  const sessions = [...new Set([...loaded.flatMap((d) => d.sessions), ...(session ? [session] : [])])].sort().reverse();

  return (
    <div data-testid="walls-controls" className="my-6 flex flex-wrap items-center gap-x-6 gap-y-3 rounded-md border border-strata-border bg-strata-surface p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-label text-strata-muted">Expiries</span>
        <div role="group" aria-label="Expiries by days to expiry" className="flex gap-1">
          {WINDOWS.map((c) => {
            const on = windowKey(window) === c.key;
            return (
              <button key={c.key} type="button" aria-pressed={on} onClick={() => onWindow(c.window)} className={chipClass(on)}>
                {c.label}
              </button>
            );
          })}
        </div>
        <label className="sr-only" htmlFor="walls-expiry">
          One expiry
        </label>
        <select
          id="walls-expiry"
          value={window.kind === "expiry" ? window.expiry : ""}
          onChange={(e) => onWindow(e.target.value ? { kind: "expiry", expiry: e.target.value } : { kind: "within", days: 7 })}
          className="rounded border border-strata-border bg-strata-canvas px-2 py-1 font-mono text-xs text-strata-fg"
        >
          <option value="">One expiry…</option>
          {[...expiries].sort(([a], [b]) => a.localeCompare(b)).map(([iso, days]) => (
            <option key={iso} value={iso}>
              {days === null ? `${shortDate(iso)} · not listed` : `${shortDate(iso)} · ${days}d · ${expiryKind(iso)}`}
            </option>
          ))}
        </select>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-label text-strata-muted">Range</span>
        <div role="group" aria-label="Strikes shown around the price" className="flex gap-1">
          {RANGES.map((r) => (
            <button key={r} type="button" aria-pressed={r === range} onClick={() => onRange(r)} className={chipClass(r === range)}>
              {`±${Math.round(r * 100)}%`}
            </button>
          ))}
        </div>
      </div>

      <div role="group" aria-label="Calls, puts or both" className="flex flex-wrap gap-1">
        {SIDES.map((s) => (
          <button key={s.key} type="button" aria-pressed={s.key === side} onClick={() => onSide(s.key)} className={chipClass(s.key === side)}>
            {s.label}
          </button>
        ))}
      </div>

      {(sessions.length > 1 || session) && (
        <div className="flex items-center gap-2">
          <label htmlFor="walls-session" className="text-label text-strata-muted">
            As of
          </label>
          {/* Latest follows each night's run; a date pins the view to that session. */}
          <select
            id="walls-session"
            value={session ?? ""}
            onChange={(e) => onSession(e.target.value || null)}
            className="rounded border border-strata-border bg-strata-canvas px-2 py-1 font-mono text-xs text-strata-fg"
          >
            <option value="">Latest</option>
            {sessions.map((d) => (
              <option key={d} value={d}>
                {shortDate(d, true)}
              </option>
            ))}
          </select>
        </div>
      )}
    </div>
  );
}

interface CardProps {
  symbol: string;
  query: UseQueryResult<OpenInterestByStrike>;
  window: Window;
  range: number;
  side: Side;
  session: string | undefined;
  onRemove?: () => void;
}

function WallsCard({ symbol, query, window, range, side, session, onRemove }: CardProps) {
  const data = query.data;
  const notStored = query.error instanceof ApiError && query.error.status === 404;
  return (
    <section data-testid="walls-card" aria-label={`${symbol} walls`} className="min-w-0 rounded-md border border-strata-border bg-strata-surface p-5">
      <div className="mb-2 flex items-baseline justify-between gap-3">
        <h2 className="font-mono text-lg text-strata-hi">
          <Link to={ROUTES.options(symbol)} className="hover:underline" title={`${symbol} options page`}>
            {symbol}
          </Link>
          {data && (
            <span className="ml-3 text-caption font-normal text-strata-dim">
              {`${money(data.spot)} at the ${shortDate(data.trade_date)} close`}
            </span>
          )}
        </h2>
        {onRemove && (
          <button type="button" onClick={onRemove} aria-label={`Remove ${symbol}`} className="rounded px-2 py-1 text-caption text-strata-muted hover:text-strata-fg">
            Remove
          </button>
        )}
      </div>

      {query.isPending && <p className="font-mono text-sm text-strata-dim">{`Reading ${symbol}'s stored open interest…`}</p>}
      {notStored && (
        <p data-testid="walls-not-stored" className="text-sm text-strata-dim">
          {session
            ? `Nothing is stored for ${symbol} on ${shortDate(session, true)}.`
            : `${symbol}'s open interest by strike isn't stored: the nightly run stores QQQ, SPY and NVDA.`}
        </p>
      )}
      {query.error && !notStored && !(query.error instanceof ApiError && query.error.status === 401) && <ErrorBanner error={query.error} />}
      {data && <WallsBody data={data} window={window} range={range} side={side} />}
    </section>
  );
}

function WallsBody({ data, window, range, side }: { data: OpenInterestByStrike; window: Window; range: number; side: Side }) {
  const sum = sumWindow(data, window, range);
  const w = walls(sum.points, data.spot);
  const wall = (strike: number | null) => (strike === null ? "—" : `${strikeLabel(strike)} (${awayFromPrice(strike, data.spot)})`);
  return (
    <>
      <p data-testid="walls-summary" className="mb-3 text-sm leading-relaxed text-strata-fg">
        {wallsSentence(data.symbol, sum, w, data.spot, range)}
      </p>
      {sum.points.length === 0 && sum.expiries.length > 0 && (
        <p data-testid="walls-out-of-range" className="mb-2 text-caption text-strata-muted">
          {`Nothing in this window is open within ${Math.round(range * 100)}% of the price: widen the range.`}
        </p>
      )}
      {sum.points.length > 0 && (
        <OpenInterestBars
          points={sum.points}
          spot={data.spot}
          maxPain={sum.maxPain}
          walls={w}
          domain={[data.spot * (1 - range), data.spot * (1 + range)]}
          side={side}
          label={`${data.symbol} open interest by strike within ${Math.round(range * 100)}% of the price, over ${sum.expiries.length} expiries: calls above the line, puts below.`}
          testId="walls-oi"
        />
      )}
      {sum.expiries.length > 0 && (
        <>
          <StatsTable
            testId="walls-stats"
            rows={[
              { label: "Call wall", value: wall(w.call) },
              { label: "Put wall", value: wall(w.put) },
              {
                label: "Max pain",
                value: sum.expiries.length > 1 ? "one expiry at a time" : sum.maxPain === null ? "—" : strikeLabel(sum.maxPain),
              },
              { label: "Puts per call", value: putsPerCall(sum) },
            ]}
          />
          <p data-testid="walls-expiries" className="mt-2 text-caption text-strata-muted">
            {`Expiries: ${sum.expiries.map((e) => `${shortDate(e.expiry)} (${e.days}d)`).join(", ")}`}
          </p>
        </>
      )}
    </>
  );
}

function AddTicker({ tickers, onAdd }: { tickers: string[]; onAdd: (ticker: string) => void }) {
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const ticker = text.trim().toUpperCase();
    if (!/^[A-Z][A-Z0-9.-]{0,9}$/.test(ticker)) {
      setProblem("Enter a ticker, like NVDA.");
      return;
    }
    if (tickers.includes(ticker)) {
      setProblem(`${ticker} is already here.`);
      return;
    }
    setProblem(null);
    setText("");
    onAdd(ticker);
  }
  return (
    <form onSubmit={submit} className="mt-6 flex flex-wrap items-center gap-2">
      <label htmlFor="walls-add" className="text-label text-strata-muted">
        Add a ticker
      </label>
      <input
        id="walls-add"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setProblem(null);
        }}
        placeholder="AAPL"
        aria-describedby={problem ? "walls-add-problem" : undefined}
        className="w-28 rounded border border-strata-border bg-strata-canvas px-2 py-1 font-mono text-sm uppercase text-strata-hi placeholder-strata-muted"
      />
      <button type="submit" className="rounded border border-strata-border px-3 py-1 text-caption text-strata-dim hover:text-strata-hi">
        Add
      </button>
      <span id="walls-add-problem" aria-live="polite" className="text-caption text-strata-muted">
        {problem}
      </span>
    </form>
  );
}

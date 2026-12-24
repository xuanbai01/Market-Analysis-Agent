/**
 * KeyStats — the options page's overview (the front-door plan's step 4),
 * shaped like OptionCharts': three groups side by side.
 *
 *   Implied volatility        IV30, HV20 / HV60, rank and percentile, and
 *                             today's IV30 on its stored range with the
 *                             dates of the low and the high
 *   Open interest and volume  the last stored session's contracts open
 *                             and traded across every expiry, each against
 *                             the 30 before it (stored for a few tickers);
 *                             else puts per call over the expiries read
 *   The stock                 the day's range and the 52-week range with
 *                             the price on them, the open, volume against
 *                             its three-month average, the dividend yield
 *
 * Every figure is the report's (the stock's from Yahoo's quote); the
 * arithmetic is lib/key-stats.ts.
 */
import { useId, type ReactNode } from "react";

import {
  AVERAGE_SESSIONS, type SeriesRange, changeLabel, ivPoints, keyStatsSentence, rangePosition, spansYear, versusAverage, yearRange,
} from "../../lib/key-stats";
import type { OpenInterestTotal, OptionsReport, StockStats } from "../../lib/options-schemas";
import { GLOSSARY, compactCount, dateLabel, ivPercentileTile } from "../../lib/options-text";
import { money, pct } from "./chart-kit";
import { Panel } from "./Panel";

// The backend's rule (options_analysis.RANK_MIN_SESSIONS): IV rank from 126 stored sessions.
const RANK_SESSIONS = 126;

function Group({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id} className="min-w-0">
      <h3 id={id} className="mb-2 text-label text-strata-muted">{title}</h3>
      <div className="space-y-1.5">{children}</div>
    </div>
  );
}

function Row({ label, value, note, testId }: { label: string; value: string; note?: string | null; testId?: string }) {
  return (
    <div data-testid={testId} className="flex items-baseline justify-between gap-3">
      <span className="text-caption text-strata-dim">{label}</span>
      <span className="text-right">
        <span className="font-mono text-sm text-strata-hi">{value}</span>
        {note && <span className="ml-2 text-caption text-strata-dim">{note}</span>}
      </span>
    </div>
  );
}

/** A low-to-high range, shaded, with a dot where the value sits. A value
 *  outside it stretches the bar, so the dot isn't read as the low or high:
 *  the ends then show the value, and the shading the range. */
function RangeBar({ label, low, high, value, marker, format }: {
  label: string; low: number; high: number; value: number; marker: string; format: (v: number) => string;
}) {
  const start = Math.min(low, value);
  const end = Math.max(high, value);
  const from = rangePosition(start, end, low);
  const to = rangePosition(start, end, high);
  return (
    <div role="img" aria-label={`${label}: ${format(low)} to ${format(high)}, ${marker} ${format(value)}`} className="pt-1">
      <p className="mb-1 text-caption text-strata-dim">{label}</p>
      <div className="relative mx-1.5 h-1.5 rounded-full bg-strata-line">
        <div
          data-testid="range-span"
          className="absolute inset-y-0 rounded-full bg-strata-muted"
          style={{ left: `${from * 100}%`, width: `${(to - from) * 100}%` }}
        />
        <div
          data-testid="range-dot"
          className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-strata-surface bg-strata-highlight"
          style={{ left: `${rangePosition(start, end, value) * 100}%` }}
        />
      </div>
      <div className="mt-1 flex justify-between font-mono text-xs text-strata-dim">
        <span>{format(start)}</span>
        <span>{format(end)}</span>
      </div>
    </div>
  );
}

function IvGroup({ report }: { report: OptionsReport }) {
  const points = ivPoints(report);
  const range: SeriesRange | null = yearRange(points);
  const percentile = ivPercentileTile(report.history);
  const span = range && (spansYear(points) ? "IV30 over the past 52 weeks" : `IV30 over the ${range.sessions} sessions stored since ${dateLabel(range.since)}`);
  return (
    <Group title="Implied volatility">
      <Row testId="key-iv30" label="IV30, at the money" value={report.iv30 === null ? "—" : pct(report.iv30)} note={report.iv30_extrapolated ? "extrapolated" : null} />
      <Row
        testId="key-hv"
        label="HV20 / HV60"
        value={`${report.rv20 === null ? "—" : pct(report.rv20)} / ${report.rv60 === null ? "—" : pct(report.rv60)}`}
      />
      <Row
        testId="key-iv-rank"
        label="IV rank / percentile"
        value={`${report.history.rank === null ? "—" : Math.round(report.history.rank)} / ${percentile.value}`}
        note={report.history.percentile === null ? percentile.sub : report.history.rank === null ? `rank from ${RANK_SESSIONS} sessions` : null}
      />
      {range && span && report.iv30 !== null && (
        <>
          <RangeBar label={span} low={range.low.value} high={range.high.value} value={report.iv30} marker="now" format={pct} />
          <p data-testid="key-iv-range" className="text-caption text-strata-dim">
            low {pct(range.low.value)} on {dateLabel(range.low.date)} · high {pct(range.high.value)} on {dateLabel(range.high.date)}
          </p>
        </>
      )}
    </Group>
  );
}

/** A side's last stored figure and its change against the sessions before. */
function sideRow(history: readonly OpenInterestTotal[], pick: (t: OpenInterestTotal) => number | null) {
  const values = history.map(pick);
  const last = values[values.length - 1];
  if (last === null || last === undefined) return { value: "—", note: null };
  const known = values.every((v): v is number => v !== null);
  const vs = known ? versusAverage(values as number[]) : null;
  return { value: compactCount(last), note: vs ? `${changeLabel(vs.change)} vs ${vs.sessions}-session avg` : null };
}

function ratioRow(history: readonly OpenInterestTotal[], puts: (t: OpenInterestTotal) => number | null, calls: (t: OpenInterestTotal) => number | null) {
  const ratios = history.map((t) => {
    const p = puts(t);
    const c = calls(t);
    return p === null || c === null || c === 0 ? null : p / c;
  });
  const last = ratios[ratios.length - 1];
  if (last === null || last === undefined) return { value: "—", note: null };
  const before = ratios.slice(Math.max(0, ratios.length - 1 - AVERAGE_SESSIONS), -1).filter((v): v is number => v !== null);
  const average = before.length > 0 ? before.reduce((t, v) => t + v, 0) / before.length : null;
  return { value: last.toFixed(2), note: average === null ? null : `avg ${average.toFixed(2)}` };
}

function OpenInterestGroup({ report }: { report: OptionsReport }) {
  const history = report.open_interest_history;
  if (history.length === 0) {
    const read = report.expiries.length;
    return (
      <Group title="Open interest and volume">
        <Row
          testId="key-put-call-oi"
          label="Puts per call, open"
          value={report.put_call_open_interest === null ? "—" : report.put_call_open_interest.toFixed(2)}
        />
        <Row
          testId="key-put-call-volume"
          label="Puts per call, traded"
          value={report.put_call_volume === null ? "—" : report.put_call_volume.toFixed(2)}
        />
        <p data-testid="key-oi-note" className="pt-1 text-caption text-strata-dim">
          Over the {read} {read === 1 ? "expiry" : "expiries"} read. Open interest and volume across every expiry is stored each night for a few tickers only (QQQ, SPY, NVDA).
        </p>
      </Group>
    );
  }
  const last = history[history.length - 1];
  const callsOpen = sideRow(history, (t) => t.call);
  const putsOpen = sideRow(history, (t) => t.put);
  const callsTraded = sideRow(history, (t) => t.call_volume);
  const putsTraded = sideRow(history, (t) => t.put_volume);
  const openRatio = ratioRow(history, (t) => t.put, (t) => t.call);
  const tradedRatio = ratioRow(history, (t) => t.put_volume, (t) => t.call_volume);
  return (
    <Group title="Open interest and volume">
      <p className="text-caption text-strata-muted">{dateLabel(last.date)} session, every expiry</p>
      <Row testId="key-calls-open" label="Calls open" {...callsOpen} />
      <Row testId="key-puts-open" label="Puts open" {...putsOpen} />
      <Row testId="key-put-call-oi" label="Puts per call, open" {...openRatio} />
      <Row testId="key-calls-traded" label="Calls traded" {...callsTraded} />
      <Row testId="key-puts-traded" label="Puts traded" {...putsTraded} />
      <Row testId="key-put-call-volume" label="Puts per call, traded" {...tradedRatio} />
    </Group>
  );
}

function StockGroup({ stock, price }: { stock: StockStats; price: number | null }) {
  // The session's volume against Yahoo's three-month average: 180M on 200M is −10%.
  const volumeChange = stock.volume !== null && stock.average_volume ? stock.volume / stock.average_volume - 1 : null;
  const belowHigh = price !== null && stock.year_high !== null ? (stock.year_high - price) / stock.year_high : null;
  return (
    <Group title="The stock">
      {price !== null && stock.day_low !== null && stock.day_high !== null && (
        <RangeBar label="Day range" low={stock.day_low} high={stock.day_high} value={price} marker="price" format={money} />
      )}
      <Row testId="key-open" label="Open" value={stock.open === null ? "—" : money(stock.open)} />
      <Row
        testId="key-volume"
        label="Volume"
        value={stock.volume === null ? "—" : compactCount(stock.volume)}
        note={volumeChange === null ? null : `${changeLabel(volumeChange)} vs 3-month avg`}
      />
      {price !== null && stock.year_low !== null && stock.year_high !== null && (
        <>
          <RangeBar label="52-week range" low={stock.year_low} high={stock.year_high} value={price} marker="price" format={money} />
          {belowHigh !== null && (
            <p data-testid="key-year-gap" className="text-caption text-strata-dim">
              {belowHigh <= 0 ? "At a 52-week high" : `${pct(belowHigh)} below the 52-week high`}
            </p>
          )}
        </>
      )}
      <Row
        testId="key-dividend"
        label="Dividend yield, trailing"
        value={stock.dividend_yield === null ? "—" : `${(stock.dividend_yield * 100).toFixed(2)}%`}
      />
    </Group>
  );
}

export function KeyStats({ report }: { report: OptionsReport }) {
  return (
    <Panel title="Key stats" testId="options-key-stats" info={GLOSSARY.keyStats} summary={keyStatsSentence(report)}>
      <div className="grid gap-6 md:grid-cols-3">
        <IvGroup report={report} />
        <OpenInterestGroup report={report} />
        {report.stock && <StockGroup stock={report.stock} price={report.spot} />}
      </div>
    </Panel>
  );
}

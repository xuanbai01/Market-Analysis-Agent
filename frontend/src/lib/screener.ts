/**
 * The watchlist screener's words and sorting (the front-door plan's step
 * 5): figures from tastytrade's market metrics, as the server sends them.
 * Sorting a column is the reader's; nothing here ranks a ticker or says
 * what to trade (ADR 0010).
 */
import type { Screener, ScreenerRow } from "./owner-schemas";
import { type Sentence, dateLabel } from "./options-text";

/** The most the server reads at once. */
export const MAX_SCREENED = 40;

export type SortKey = "iv" | "rank" | "percentile" | "over" | "move" | "report";
export interface Sort {
  key: SortKey;
  desc: boolean;
}

/** IV30 less HV30: how far options price above (or below) what the stock moved. */
export function ivOverHv(row: ScreenerRow): number | null {
  const { iv30, hv30 } = row.metrics;
  return iv30 === null || hv30 === null ? null : iv30 - hv30;
}

const VALUE: Record<SortKey, (row: ScreenerRow) => number | null> = {
  iv: (r) => r.metrics.iv30,
  rank: (r) => r.metrics.iv_rank,
  percentile: (r) => r.metrics.iv_percentile,
  over: ivOverHv,
  move: (r) => r.expected_move_30d,
  report: (r) => r.days_to_report,
};

/** The rows by a column, a missing figure last either way; the watchlist's order unsorted. */
export function sortRows(rows: readonly ScreenerRow[], sort: Sort | null): ScreenerRow[] {
  if (sort === null) return [...rows];
  const value = VALUE[sort.key];
  return [...rows].sort((a, b) => {
    const x = value(a);
    const y = value(b);
    if (x === null || y === null) return x === null ? (y === null ? 0 : 1) : -1;
    return sort.desc ? y - x : x - y;
  });
}

const TIME = { BMO: "before the open", AMC: "after the close" } as const;

/** "Jan 28 · 36 days · after the close · est."; a dash with no report ahead. */
export function reportLabel(row: ScreenerRow): string {
  if (row.next_report === null || row.days_to_report === null) return "—";
  const days = row.days_to_report;
  const parts = [dateLabel(row.next_report), days === 0 ? "today" : days === 1 ? "1 day" : `${days} days`];
  if (row.report_time) parts.push(TIME[row.report_time]);
  // tastytrade's flag: an estimate, or unknown when it sent none (not "confirmed").
  if (row.report_estimated === true) parts.push("est.");
  else if (row.report_estimated === null) parts.push("unconfirmed");
  return parts.join(" · ");
}

/** How many have IV30 over HV30, and which reports next. */
export function screenerSentence(screen: Screener): Sentence | null {
  const parts: Sentence = [];
  const compared = screen.rows.filter((r) => ivOverHv(r) !== null);
  if (compared.length > 0) {
    const above = compared.filter((r) => (ivOverHv(r) as number) > 0).length;
    parts.push("IV30 is above HV30 for ", { strong: `${above} of ${compared.length}` });
  }
  const next = sortRows(screen.rows, { key: "report", desc: false })[0];
  if (next && next.next_report !== null && next.days_to_report !== null) {
    const when = next.days_to_report === 0 ? "today" : `in ${next.days_to_report === 1 ? "1 day" : `${next.days_to_report} days`}`;
    parts.push(parts.length > 0 ? "; " : "", { strong: next.symbol }, ` reports next, ${when} (${dateLabel(next.next_report)})`);
  }
  if (parts.length === 0) return null;
  parts.push(".");
  return parts;
}

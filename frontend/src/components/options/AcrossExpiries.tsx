/**
 * AcrossExpiries — each expiry the report reads, in a row: its kind and
 * days, at-the-money IV and expected move, contracts open and traded with
 * puts per call, max pain and how far that is from the price, and net
 * gamma and delta exposure (the key stats' every-expiry table, the
 * front-door plan's step 4). The owner's every-expiry read has no volume,
 * so it leaves that column out.
 */
import type { ExpirySummary } from "../../lib/options-schemas";
import { compactCount, compactUsd, daysLabel, expiryKind } from "../../lib/options-text";
import { money, pct, shortDate } from "./chart-kit";
import { SCROLL_FOCUS, scrollRegion } from "../../lib/scroll-region";

export function drawsAcross(expiries: ExpirySummary[]): boolean {
  return expiries.some((e) => e.max_pain !== null);
}

export function AcrossExpiries({ expiries, price, volume = true }: { expiries: ExpirySummary[]; price: number | null; volume?: boolean }) {
  const rows = [...expiries].sort((a, b) => a.days - b.days);
  if (!drawsAcross(rows)) return null;
  const cell = "whitespace-nowrap px-2 py-1 text-right";
  return (
    <div className={`overflow-x-auto ${SCROLL_FOCUS}`} {...scrollRegion("Each expiry")}>
      <table data-testid="options-across" className="w-full font-mono text-xs tabular-nums">
        <thead className="text-strata-muted">
          <tr className="border-b border-strata-border">
            <th className="px-2 py-1 text-left">Expiry</th>
            <th className={cell}>Days</th>
            <th className={cell}>IV</th>
            <th className={cell}>Move</th>
            <th className={cell}>Open</th>
            {volume && <th className={cell}>Traded</th>}
            <th className={cell}>Puts per call</th>
            <th className={cell}>Max pain</th>
            <th className={cell}>vs price</th>
            <th className={cell}>Net gamma, per 1%</th>
            <th className={cell}>Net delta, per 1%</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((e) => {
            const gap = e.max_pain !== null && price ? e.max_pain - price : null;
            return (
              <tr key={e.expiry} data-testid="options-across-row" className="border-b border-strata-border/40">
                <td className="whitespace-nowrap px-2 py-1 text-left text-strata-hi">
                  {shortDate(e.expiry, true)} <span className="text-strata-muted">· {expiryKind(e.expiry)}</span>
                </td>
                <td className={cell}>{daysLabel(e.days)}</td>
                <td className={cell}>{pct(e.atm_iv)}</td>
                <td className={cell}>±{pct(e.expected_move)}</td>
                <td className={cell}>{compactCount(e.call_open_interest + e.put_open_interest)}</td>
                {volume && <td className={cell}>{compactCount(e.call_volume + e.put_volume)}</td>}
                <td className={cell}>{e.call_open_interest ? (e.put_open_interest / e.call_open_interest).toFixed(2) : "—"}</td>
                <td className={cell}>{e.max_pain === null ? "—" : money(e.max_pain)}</td>
                <td className={cell}>
                  {gap === null || !price ? "—" : `${gap >= 0 ? "+" : "−"}${money(Math.abs(gap))} (${gap >= 0 ? "+" : "−"}${pct(Math.abs(gap) / price)})`}
                </td>
                <td className={cell}>{e.net_gex === null ? "—" : compactUsd(e.net_gex)}</td>
                <td className={cell}>{e.net_dex === null ? "—" : compactUsd(e.net_dex)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

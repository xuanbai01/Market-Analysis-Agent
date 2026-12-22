/** Formatting for the owner's trades: the transactions table and the journal. */
import type { OwnerTrade } from "./owner-schemas";

/** When a fill happened, in the reader's time ("Nov 3, 2026, 10:00 AM"); its
 *  date when there's no time. */
export function tradeTime(trade: OwnerTrade): string {
  if (trade.executed_at) return new Date(trade.executed_at).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });
  return trade.date ?? "—";
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
// An OCC option symbol: the root (up to 6 characters, space-padded or not),
// the expiry as YYMMDD, C or P, and the strike in thousandths of a dollar.
const OCC = /^([A-Z0-9.]{1,6})\s*(\d{2})(\d{2})(\d{2})([CP])(\d{8})$/;

/** A transaction's symbol as a reader says it: "SPY Dec 18 '26 $640 put" for
 *  an OCC option symbol, anything else (a stock, a future) as it is. */
export function contractLabel(symbol: string | null): string {
  if (!symbol) return "—";
  const m = OCC.exec(symbol.trim());
  if (!m) return symbol;
  const [, root, yy, mm, dd, side, thousandths] = m;
  const month = MONTHS[Number(mm) - 1];
  if (!month) return symbol;
  const strike = Number(thousandths) / 1000;
  const shown = Number.isInteger(strike) ? String(strike) : strike.toFixed(2);
  return `${root} ${month} ${Number(dd)} '${yy} $${shown} ${side === "C" ? "call" : "put"}`;
}

export const num = (v: number | null, digits = 2) => (v === null ? "—" : v.toFixed(digits));

/** To the cent, like the fees beside it: two nets a few cents apart don't read alike. */
export const cents = (v: number) => {
  const sign = v > 0.004 ? "+" : v < -0.004 ? "−" : "";
  return `${sign}$${Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

/** As many decimals as it has, up to 4: a fractional share isn't rounded to a whole one. */
export const quantity = (v: number | null) => (v === null ? "—" : v.toLocaleString("en-US", { maximumFractionDigits: 4 }));

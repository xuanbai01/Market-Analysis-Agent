/**
 * The pre-trade check's owner side (ADR 0010, feature 2): what the owner's
 * own trades say about a strategy before it's traded. The fees to open and
 * close it at their average per contract, against the most it can make, and
 * their record on its structure and its ticker, from the trade journal's
 * positions closed in full (`groupPositions`, so the Journal tab and the
 * check agree). Worked out in the page from the trades route's answer, in
 * memory only, never stored or sent anywhere (ADR 0009).
 */
import { type Group, groupPositions } from "./journal-groups";
import { type Sentence, dateLabel } from "./options-text";
import { CONTRACT_SIZE, type PricedLeg } from "./options-strategy";
import type { JournalPosition, OwnerTrade } from "./owner-schemas";
import { signedUsd } from "./positions-text";

const DAY_MS = 86_400_000;
// The fees of the year up to the newest fill: tastytrade's schedule changes.
const FEE_WINDOW_DAYS = 365;
const EQUITY_OPTION = "equity option";
// More contracts than any order of the owner's: a fill past it is a garbled one.
const MAX_FILL_CONTRACTS = 100_000;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** A real calendar day as YYYY-MM-DD (not a timestamp, not Feb 30). */
function isDay(value: string): boolean {
  if (!ISO_DAY.test(value)) return false;
  const t = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === value;
}

export interface FeeRates {
  /** Fees per contract to open, and to close by a trade; null with no such fills. */
  open: number | null;
  close: number | null;
  /** The contracts behind each rate. */
  opened: number;
  closed: number;
  /** The newest fill's day: the year counted ends there. */
  through: string | null;
}

interface Fill {
  day: string;
  opens: boolean;
  contracts: number;
  fees: number;
}

/** An equity option fill that opens or closes a position, or null: one
 * whose day or size doesn't read is left out, never let fail the page. */
function fillOf(trade: OwnerTrade): Fill | null {
  const action = (trade.action ?? "").toLowerCase();
  const opens = action.includes("to open");
  if (!opens && !action.includes("to close")) return null; // an expiry, assignment, money movement
  if ((trade.instrument_type ?? "").toLowerCase() !== EQUITY_OPTION) return null;
  const day = trade.date ?? trade.executed_at?.slice(0, 10) ?? null;
  const contracts = trade.quantity;
  if (day === null || !isDay(day) || !Number.isFinite(trade.fees)) return null;
  if (contracts === null || !Number.isInteger(contracts) || contracts <= 0 || contracts > MAX_FILL_CONTRACTS) return null;
  return { day, opens, contracts, fees: trade.fees };
}

/** The owner's fees per contract to open and to close, over their equity
 * option fills in the year up to the newest; a rebate counts against the
 * rest. A fill that was reversed, and its reversal, are left out, as the
 * journal leaves them out (`trade_journal.build_journal`). */
export function feeRates(trades: readonly OwnerTrade[]): FeeRates {
  const reversed = new Set(trades.map((t) => t.reverses_id).filter((id): id is number => id !== null));
  const fills = trades
    .filter((t) => t.reverses_id === null && !reversed.has(t.id))
    .map(fillOf)
    .filter((f): f is Fill => f !== null);
  if (fills.length === 0) return { open: null, close: null, opened: 0, closed: 0, through: null };
  const through = fills.reduce((latest, f) => (f.day > latest ? f.day : latest), fills[0].day);
  const from = new Date(Date.parse(`${through}T00:00:00Z`) - FEE_WINDOW_DAYS * DAY_MS).toISOString().slice(0, 10);
  const sums = { open: { contracts: 0, fees: 0 }, close: { contracts: 0, fees: 0 } };
  for (const f of fills) {
    if (f.day < from) continue;
    const side = f.opens ? sums.open : sums.close;
    side.contracts += f.contracts;
    side.fees += f.fees;
  }
  const rate = (s: { contracts: number; fees: number }) => (s.contracts > 0 ? s.fees / s.contracts : null);
  return { open: rate(sums.open), close: rate(sums.close), opened: sums.open.contracts, closed: sums.close.contracts, through };
}

export interface FeeEstimate {
  /** In dollars, one contract a leg; null where there's no rate to go by. */
  open: number | null;
  close: number | null;
  /** What's known of the two. */
  total: number | null;
  /** The total over the most the strategy can make; null without a cap or a profit to make. */
  share: number | null;
  covers: "both" | "open" | "close" | null;
}

/** The fees to open and close one contract of each leg at the owner's rates.
 * ``maxProfit`` is per share, as the builder has it; null for no cap. */
export function feeEstimate(rates: FeeRates, legs: number, maxProfit: number | null): FeeEstimate {
  const open = rates.open === null ? null : rates.open * legs;
  const close = rates.close === null ? null : rates.close * legs;
  const covers = open !== null && close !== null ? "both" : open !== null ? "open" : close !== null ? "close" : null;
  const total = covers === null ? null : (open ?? 0) + (close ?? 0);
  const most = maxProfit === null ? null : maxProfit * CONTRACT_SIZE;
  const share = total !== null && most !== null && most > 0 ? total / most : null;
  return { open, close, total, share, covers };
}

const usdCents = (v: number) => `${v < 0 ? "−" : ""}$${Math.abs(v).toFixed(2)}`;
const pct = (v: number) => `${(v * 100).toFixed(1)}%`;
const COVERS = { both: "to open and close", open: "to open", close: "to close" } as const;
const MISSING = { both: "", open: " (no closing fills to go by)", close: " (no opening fills to go by)" } as const;

/** The fees in words, against the most the strategy can make (``maxProfit``
 * per share, as the builder has it; null for no cap). */
export function feeSentence(fees: FeeEstimate, legs: number, maxProfit: number | null = null): Sentence {
  if (fees.covers === null || fees.total === null) return ["No option fills in your trades to estimate the fees from."];
  const what = legs === 1 ? "this leg" : `these ${legs} legs`;
  const parts: Sentence = ["About ", { strong: usdCents(fees.total) }, ` ${COVERS[fees.covers]} ${what} at your average per contract${MISSING[fees.covers]}`];
  if (fees.share !== null) parts.push(": ", { strong: pct(fees.share) }, " of the most it can make.");
  else if (maxProfit !== null) parts.push("; at these prices it makes no profit.");
  else parts.push("; the most it can make has no limit.");
  return parts;
}

/** Where the rates come from. */
export function feeBasis(rates: FeeRates): string | null {
  if (rates.through === null) return null;
  return `From ${rates.opened.toLocaleString("en-US")} contracts opened and ${rates.closed.toLocaleString("en-US")} closed in the year to ${dateLabel(rates.through, true)}.`;
}

const byStrike = (a: PricedLeg, b: PricedLeg) => a.strike - b.strike;

/** What the builder's legs are, named as the journal names a position from
 * the legs one order opened (`trade_structures.structure`): credit or debit
 * from the strategy's cost (per share, positive a debit). Anything else is
 * "custom, N legs", never a guess. */
export function structureOf(legs: readonly PricedLeg[], cost: number): string {
  const flow = cost > 0 ? ", debit" : cost < 0 ? ", credit" : "";
  const custom = `custom, ${legs.length} legs`;
  if (legs.length === 1) return `${legs[0].side === 1 ? "long" : "short"} ${legs[0].kind}`;
  if (legs.length === 2) {
    const [a, b] = legs;
    return a.kind === b.kind && a.side !== b.side ? `${a.kind} vertical${flow}` : custom;
  }
  if (legs.length === 4) {
    const puts = legs.filter((l) => l.kind === "put").sort(byStrike);
    const calls = legs.filter((l) => l.kind === "call").sort(byStrike);
    if (puts.length !== 2 || calls.length !== 2) return custom;
    const [longPut, shortPut] = puts;
    const [shortCall, longCall] = calls;
    const shape = longPut.side === 1 && shortPut.side === -1 && shortCall.side === -1 && longCall.side === 1;
    if (!shape || shortPut.strike > shortCall.strike) return custom;
    return `iron ${shortPut.strike === shortCall.strike ? "butterfly" : "condor"}${flow}`;
  }
  return custom;
}

/** One ticker in tastytrade's form (BRK/B) and Yahoo's (BRK-B). */
export function sameTicker(a: string, b: string): boolean {
  const norm = (t: string) => t.toUpperCase().replace(/[./]/g, "-");
  return norm(a) === norm(b);
}

export interface OwnerRecord {
  structure: Group | null;
  ticker: Group | null;
  both: Group | null;
}

/** The owner's positions closed in full on the structure, on the ticker, and on both. */
export function recordOn(positions: readonly JournalPosition[], structure: string, symbol: string): OwnerRecord {
  // One ticker, whichever form each position carries it in.
  const onTicker = positions.filter((p) => sameTicker(p.underlying, symbol)).map((p) => ({ ...p, underlying: symbol }));
  const find = (groups: Group[]) => groups.find((g) => g.label === structure) ?? null;
  return {
    structure: find(groupPositions([...positions], "structure")),
    ticker: groupPositions(onTicker, "underlying")[0] ?? null,
    both: find(groupPositions(onTicker, "structure")),
  };
}

/** "3 closed, 67% won, +$80". */
export function recordText(group: Group | null): string {
  if (group === null) return "none closed";
  const text = `${group.count} closed, ${Math.round(group.winRate * 100)}% won, ${signedUsd(group.total)}`;
  return group.small ? `${text} (few to go by)` : text;
}

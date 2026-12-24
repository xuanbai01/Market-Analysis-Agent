/**
 * The positions page's digest (ADR 0010, feature 4, "roll and manage"):
 * what about each holding is worth a look, each with how near. Three rules,
 * each said on the page:
 *
 * - a short strike in the money, or within a one-sigma move by its expiry:
 *   the move its options price, from the expiry's at-the-money IV (the held
 *   expiry's chain), else the leg's own live IV;
 * - the price within a normal day's one-sigma move of the call or put wall
 *   (the held expiry's chain: its IV over √252), by the distance shown;
 * - a report before the first expiry (`earningsBefore`, the card's rule).
 *
 * Figures from what the card already reads; nothing here ranks or advises.
 */
import type { EarningsBlock, ExpiryChain } from "./options-schemas";
import { dateLabel, strikeLabel } from "./options-text";
import type { PositionGroup } from "./owner-schemas";
import { earningsBefore } from "./positions-glance";
import { firstExpiry, yearsTo } from "./positions-math";

const SESSIONS_A_YEAR = 252;
// A short strike within this many sigmas of the price by its expiry.
const SHORT_SIGMAS = 1;

export interface WatchContext {
  /** The live price (tastytrade's mark), else the report's. */
  spot: number | null;
  /** The first expiry's chain, for its walls and IV; null when not read. */
  chain: ExpiryChain | null;
  earnings: EarningsBlock | null;
}

type Side = "call" | "put";

export type WatchItem =
  /** A short strike in the money; ``distance`` is the price over the strike, less one. */
  | { kind: "tested"; side: Side; strike: number; expiry: string; distance: number }
  /** A short strike within reach; ``distance`` is the strike over the price, less one. */
  | { kind: "short"; side: Side; strike: number; expiry: string; distance: number; sigmas: number }
  /** ``distance``: the wall over the price, less one; ``dayMove``: a day's one-sigma move. */
  | { kind: "wall"; side: Side; strike: number; distance: number; dayMove: number }
  | { kind: "report"; date: string; expiry: string; move: number | null };

const positive = (v: number | null | undefined): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;

const contract = (leg: PositionGroup["legs"][number]) => `${leg.kind}-${leg.strike}-${leg.expiry}`;

function shortStrikes(group: PositionGroup, ctx: WatchContext, spot: number, at: Date): WatchItem[] {
  // A contract's live IV from whichever account's leg has one.
  const legIv = new Map<string, number>();
  for (const leg of group.legs) if (positive(leg.quote?.iv) && !legIv.has(contract(leg))) legIv.set(contract(leg), leg.quote.iv);
  const seen = new Set<string>();
  const tested: WatchItem[] = [];
  const near: (WatchItem & { kind: "short" })[] = [];
  for (const leg of group.legs) {
    if (leg.kind === "stock" || leg.quantity >= 0 || leg.adjusted || !positive(leg.strike) || leg.expiry === null) continue;
    const key = contract(leg);
    if (seen.has(key)) continue; // one strike, across accounts
    seen.add(key);
    const years = yearsTo(leg.expiry, at, group.legs);
    if (years <= 0) continue; // it has expired
    const side = leg.kind;
    const inTheMoney = side === "call" ? spot > leg.strike : spot < leg.strike;
    if (inTheMoney) {
      tested.push({ kind: "tested", side, strike: leg.strike, expiry: leg.expiry, distance: spot / leg.strike - 1 });
      continue;
    }
    const iv = ctx.chain?.expiry === leg.expiry && positive(ctx.chain.atm_iv) ? ctx.chain.atm_iv : (legIv.get(key) ?? null);
    if (iv === null) continue; // no IV to tell how near it is
    const sigmas = Math.abs(Math.log(leg.strike / spot)) / (iv * Math.sqrt(years));
    if (sigmas <= SHORT_SIGMAS) {
      near.push({ kind: "short", side, strike: leg.strike, expiry: leg.expiry, distance: leg.strike / spot - 1, sigmas });
    }
  }
  return [...tested, ...near.sort((a, b) => a.sigmas - b.sigmas)];
}

function walls(ctx: WatchContext, spot: number): WatchItem[] {
  const positioning = ctx.chain?.positioning;
  const iv = ctx.chain?.atm_iv;
  if (!positioning || !positive(iv)) return [];
  const dayMove = iv / Math.sqrt(SESSIONS_A_YEAR);
  const found: WatchItem[] = [];
  for (const [side, strike] of [["call", positioning.call_wall], ["put", positioning.put_wall]] as const) {
    if (positive(strike) && Math.abs(strike / spot - 1) <= dayMove) {
      found.push({ kind: "wall", side, strike, distance: strike / spot - 1, dayMove });
    }
  }
  return found;
}

/** What about ``group`` is worth a look at ``at``: short strikes in the money,
 * then those within reach (nearest first), walls within a day's move, a report. */
export function watchItems(group: PositionGroup, ctx: WatchContext, at: Date): WatchItem[] {
  const spot = ctx.spot;
  if (!positive(spot)) return [];
  const items = [...shortStrikes(group, ctx, spot, at), ...walls(ctx, spot)];
  const expiry = firstExpiry(group);
  const report = earningsBefore(ctx.earnings, expiry);
  if (report !== null && expiry !== null) items.push({ kind: "report", date: report.date, expiry, move: report.move });
  return items;
}

const pct = (v: number) => `${(Math.abs(v) * 100).toFixed(1)}%`;
const way = (v: number) => (v >= 0 ? "above" : "below");

/** One item in a few words. */
export function watchText(item: WatchItem): string {
  switch (item.kind) {
    case "tested":
      return `short ${strikeLabel(item.strike)} ${item.side} in the money, the price ${pct(item.distance)} ${way(item.distance)} it`;
    case "short":
      return `short ${strikeLabel(item.strike)} ${item.side} ${pct(item.distance)} ${way(item.distance)}, ${item.sigmas.toFixed(1)}σ by ${dateLabel(item.expiry)}`;
    case "wall":
      return `${item.side} wall ${strikeLabel(item.strike)}, ${pct(item.distance)} ${way(item.distance)}, inside a day's ±${pct(item.dayMove)}`;
    case "report":
      return `reports ${dateLabel(item.date)}, before ${dateLabel(item.expiry)}${item.move === null ? "" : ` (±${pct(item.move)})`}`;
  }
}

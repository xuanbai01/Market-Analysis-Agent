/**
 * Words for the trade journal (tastytrade PR D), written in code from the
 * server's figures: facts about past trades, nothing about what to do next.
 */
import { type Group, SMALL_GROUP } from "./journal-groups";
import type { AfterSide, Ending, Holding, Shares, SizeBand } from "./journal-habits";
import type { Drawdown, Scorecard } from "./journal-stats";
import { dateLabel } from "./options-text";
import type { JournalPosition, TradeJournal } from "./owner-schemas";
import { signedUsd, usd } from "./positions-text";

/** "open", "partly closed", "expired", "assigned", "closed in parts". */
export function endingLabel(position: JournalPosition): string {
  if (position.status === "open") return "open";
  if (position.status === "partly_closed") return "partly closed";
  if (position.ended_by === "mixed") return "closed in parts";
  return position.ended_by ?? "closed";
}

/** "same day", "1 day", "20 days". */
export function heldLabel(days: number | null): string {
  if (days === null) return "—";
  if (days === 0) return "same day";
  return `${days} day${days === 1 ? "" : "s"}`;
}

/** "the short put opened Nov 1": another position, named in a sentence. */
export function positionName(position: JournalPosition): string {
  const day = position.opened_on ?? position.opened_at?.slice(0, 10);
  const opened = day ? dateLabel(day) : "on an unknown date";
  return `the ${position.structure} opened ${opened}`;
}

/** "2026-11" → "Nov 2026". */
export function monthLabel(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
}

const plural = (n: number) => (n === 1 ? "" : "s");

/** "2.4 days", "1 day", "same day": an average held, to a tenth of a day. */
export function averageHeld(days: number): string {
  const tenth = Math.round(days * 10) / 10;
  if (tenth === 0) return "same day";
  return `${tenth.toLocaleString("en-US", { maximumFractionDigits: 1 })} day${tenth === 1 ? "" : "s"}`;
}

/** Of the positions closed in full with a computed P&L, how many lost and how
 * many came out at exactly nothing; the rest are the totals' ``profitable``. */
export interface LossSplit {
  lost: number;
  even: number;
}

export function lossSplit(positions: JournalPosition[]): LossSplit {
  let lost = 0;
  let even = 0;
  for (const p of positions) {
    if (p.status !== "closed" || p.realized === null) continue;
    if (p.realized < 0) lost += 1;
    else if (p.realized === 0) even += 1;
  }
  return { lost, even };
}

export interface SummaryTiles {
  realized: { value: string; sign: "gain" | "loss" | "flat"; sub: string };
  /** Positions closed in full, by the sign of their P&L; null before one closes. */
  winRate: { value: string; won: number; lost: number; even: number; sub: string } | null;
  /** ``kept``: the share of what the positions made before fees that was kept,
   * when that reads (a gain before fees, still one after). */
  fees: { value: string; sub: string; kept: number | null };
  held: { value: string; sub: string } | null;
  note: string | null;
}

/** Fees in dollars, or to the cent under a dollar, where whole dollars would read "$0". */
function feesValue(v: number): string {
  if (Math.abs(v) < 0.005) return "$0";
  if (Math.abs(v) >= 1) return usd(v);
  return `${v < 0 ? "−" : ""}$${Math.abs(v).toFixed(2)}`;
}

function feesTile(totals: TradeJournal["totals"]): SummaryTiles["fees"] {
  const value = feesValue(totals.fees);
  if (Math.abs(totals.fees) < 0.005) return { value, sub: "none on what closed", kept: null };
  if (totals.fees < 0) return { value, sub: "a net rebate on what closed", kept: null };
  const gross = totals.realized + totals.fees; // what the positions made before fees
  // The words say gain or loss, so the amounts carry no sign.
  if (Math.abs(gross) < 0.5) return { value, sub: "on top of breaking even before fees", kept: null };
  if (gross < 0) return { value, sub: `on top of a ${usd(-gross)} loss before fees`, kept: null };
  if (totals.realized < 0) return { value, sub: `more than the ${usd(gross)} made before fees`, kept: null };
  return { value, sub: `${Math.round((totals.fees / gross) * 100)}% of the ${usd(gross)} made before fees`, kept: totals.realized / gross };
}

/** The journal's headline figures as tiles: what was realized (partial closes
 * included, and said so), how often a position closed at a profit, what went
 * to fees, how long positions were held. Null when nothing has closed. */
export function summaryTiles(totals: TradeJournal["totals"], split: LossSplit): SummaryTiles | null {
  if (totals.closed === 0 && totals.partly === 0) return null;
  const rounded = Math.round(totals.realized);
  const realizedSub =
    totals.closed === 0
      ? `from ${totals.partly} partly closed position${plural(totals.partly)}`
      : totals.partly > 0
        ? `${totals.closed} closed, ${totals.partly} partly closed`
        : `${totals.closed} position${plural(totals.closed)} closed`;
  let winRate: SummaryTiles["winRate"] = null;
  if (totals.closed > 0) {
    const won = totals.profitable;
    const words = [`${won} at a profit`];
    if (split.lost > 0) words.push(`${split.lost} at a loss`);
    if (split.even > 0) words.push(`${split.even} even`);
    winRate = { value: `${Math.round((won / totals.closed) * 100)}%`, won, lost: split.lost, even: split.even, sub: words.join(", ") };
  }
  return {
    realized: { value: signedUsd(totals.realized), sign: rounded > 0 ? "gain" : rounded < 0 ? "loss" : "flat", sub: realizedSub },
    winRate,
    fees: feesTile(totals),
    held: totals.closed > 0 && totals.average_days !== null ? { value: averageHeld(totals.average_days), sub: "on average, opened to closed" } : null,
    note: totals.unpriced > 0 ? `${totals.unpriced} more closed without a computed P&L.` : null,
  };
}

/** What the journal says when there are no tiles to show. */
export function nothingClosed(totals: TradeJournal["totals"]): string {
  if (totals.unpriced > 0) return `${totals.unpriced} position${plural(totals.unpriced)} closed without a computed P&L.`;
  return "Nothing closed yet.";
}

const percent = (share: number) => `${Math.round(share * 100)}%`;

/** The scorecard's headline: the average win and loss, the win rate those
 * sizes break even at, and the win rate achieved beside it. */
export function edgeSentence(card: Scorecard): string {
  const { count, wins, losses, averageWin, averageLoss, breakevenWinRate } = card;
  if (wins === 0 && losses === 0) return `All ${count} position${plural(count)} closed at exactly nothing.`;
  if (losses === 0 || averageLoss === null) return `None of the ${count} position${plural(count)} closed at a loss.`;
  if (wins === 0 || averageWin === null || breakevenWinRate === null) return `None of the ${count} position${plural(count)} closed at a profit.`;
  const gap = Math.round(card.winRate * 100) - Math.round(breakevenWinRate * 100);
  const against = gap === 0 ? "right at it" : `${Math.abs(gap)} point${Math.abs(gap) === 1 ? "" : "s"} ${gap > 0 ? "above" : "below"} it`;
  const of = card.even > 0 ? ` of the ${wins + losses} that won or lost` : "";
  return (
    `Your winning positions made ${usd(averageWin)} on average and your losing ones lost ${usd(averageLoss)}, ` +
    `so those sizes break even winning ${percent(breakevenWinRate)} of the time. You won ${percent(card.winRate)}${of}, ${against}.`
  );
}

const groupFacts = (g: Group, unit: string) => `${signedUsd(g.total)} over ${g.count}${unit} (${percent(g.winRate)} won)`;

/** What Works' headline: the groups that made the most and the least, from
 * those with enough positions to read (SMALL_GROUP or more). */
export function groupsSentence(groups: Group[]): string {
  const readable = groups.filter((g) => !g.small).sort((a, b) => b.total - a.total);
  if (readable.length === 0) return `No group has ${SMALL_GROUP} positions yet, so one position moves each of these.`;
  if (readable.length === 1) return `Only ${readable[0].label} has ${SMALL_GROUP} positions or more: ${groupFacts(readable[0], "")}.`;
  const most = readable[0];
  const least = readable[readable.length - 1];
  if (Math.round(most.total * 100) === Math.round(least.total * 100)) {
    return `The ${readable.length} groups with ${SMALL_GROUP} positions or more each made ${signedUsd(most.total)}.`;
  }
  return `Made the most: ${most.label}, ${groupFacts(most, " positions")}. Made the least: ${least.label}, ${groupFacts(least, " positions")}.`;
}

/** How long losers were held against winners, to a tenth of a day. */
export function holdingSentence(h: Holding): string {
  if (h.lossDays === null) return "No losing positions to compare.";
  if (h.winDays === null) return "No winning positions to compare.";
  const loss = Math.round(h.lossDays * 10);
  const win = Math.round(h.winDays * 10);
  if (loss === win) return `Losers and winners were held about as long: ${averageHeld(h.lossDays)} on average.`;
  return `Losers were held ${loss > win ? "longer" : "shorter"} than winners: ${averageHeld(h.lossDays)} on average, against ${averageHeld(h.winDays)}.`;
}

/** What came after a loss against what came after a win. */
export function afterSentence({ afterLoss, afterWin }: { afterLoss: AfterSide | null; afterWin: AfterSide | null }): string {
  if (afterLoss === null) return "No position opened after a loss yet.";
  if (afterWin === null) return "No position opened after a win yet.";
  const lossCount = `(${afterLoss.count} position${plural(afterLoss.count)})`;
  const lossPart =
    afterLoss.averageSize === null
      ? `the next position won ${percent(afterLoss.winRate)} of the time ${lossCount}`
      : `the next position's premium averaged ${usd(afterLoss.averageSize)} and it won ${percent(afterLoss.winRate)} of the time ${lossCount}`;
  const winPart =
    afterWin.averageSize === null ? `${percent(afterWin.winRate)} (${afterWin.count})` : `${usd(afterWin.averageSize)} and ${percent(afterWin.winRate)} (${afterWin.count})`;
  return `After a loss, ${lossPart}; after a win, ${winPart}.`;
}

/** What winners made and losers gave up, as a share of the premium: one
 * sentence for debit positions, one for credit ones, each when there are any. */
export function premiumSentences({ debit, credit }: { debit: Shares | null; credit: Shares | null }): string[] {
  const size = (share: number) => `${Math.round(Math.abs(share) * 100)}%`;
  const sentences: string[] = [];
  if (debit && (debit.winners !== null || debit.losers !== null)) {
    if (debit.winners !== null && debit.losers !== null) {
      sentences.push(`Debit positions that won made ${size(debit.winners)} of what they cost, on average; those that lost gave up ${size(debit.losers)}.`);
    } else if (debit.winners !== null) {
      sentences.push(`Debit positions that won made ${size(debit.winners)} of what they cost, on average; none lost.`);
    } else if (debit.losers !== null) {
      sentences.push(`None of the debit positions won; those that lost gave up ${size(debit.losers)} of what they cost, on average.`);
    }
  }
  if (credit && (credit.winners !== null || credit.losers !== null)) {
    if (credit.winners !== null && credit.losers !== null) {
      sentences.push(`Credit positions that won kept ${size(credit.winners)} of what they took in; those that lost gave back ${size(credit.losers)} of it.`);
    } else if (credit.winners !== null) {
      sentences.push(`Credit positions that won kept ${size(credit.winners)} of what they took in; none lost.`);
    } else if (credit.losers !== null) {
      sentences.push(`None of the credit positions won; those that lost gave back ${size(credit.losers)} of what they took in.`);
    }
  }
  return sentences;
}

const ENDED: Record<Ending["ending"], (n: number) => string> = {
  closed: (n) => `${n === 1 ? "was" : "were"} closed before expiry`,
  expired: () => "expired",
  assigned: (n) => `${n === 1 ? "was" : "were"} assigned`,
  exercised: (n) => `${n === 1 ? "was" : "were"} exercised`,
  mixed: (n) => `${n === 1 ? "was" : "were"} closed in parts`,
};

/** How the positions ended: the count and total of each ending. */
export function exitsSentence(endings: Ending[]): string {
  const all = endings.reduce((sum, e) => sum + e.count, 0);
  if (endings.length === 1) {
    const [only] = endings;
    return `All ${all} position${plural(all)} ${ENDED[only.ending](all)} (${signedUsd(only.total)}).`;
  }
  const phrases = endings.map((e, i) =>
    i === 0
      ? `${e.count} of ${all} positions ${ENDED[e.ending](e.count)} (${signedUsd(e.total)})`
      : `${e.count} ${ENDED[e.ending](e.count)} (${signedUsd(e.total)})`,
  );
  return `${phrases.slice(0, -1).join(", ")} and ${phrases[phrases.length - 1]}.`;
}

/** What fees took, as a share of the premium, on the smallest positions against the largest. */
export function feesSentence(bands: SizeBand[]): string | null {
  if (bands.length === 0) return null;
  const share = (b: SizeBand) => `${(b.feeShare * 100).toFixed(1)}%`;
  // "positions under $500", "positions of $500–$2,000": a bound reads as it is, a range takes "of".
  const sized = (b: SizeBand) => (/^(under|over) /.test(b.band) ? b.band : `of ${b.band}`);
  if (bands.length === 1) return `Fees were ${share(bands[0])} of the premium; every position was ${bands[0].band} in size.`;
  const small = bands[0];
  const large = bands[bands.length - 1];
  return `Fees were ${share(small)} of the premium on positions ${sized(small)}, against ${share(large)} on positions ${sized(large)}.`;
}

/** "1.72": gross wins over gross losses. */
export function profitFactorLabel(factor: number | null): string {
  return factor === null ? "no losses" : factor.toFixed(2);
}

/** "3 in a row", "1", "none": the longest run of losing positions. */
export function streakLabel(run: number): string {
  if (run === 0) return "none";
  return run === 1 ? "1" : `${run} in a row`;
}

/** The deepest fall of the running total, and from when to when. */
export function drawdownLabel(fall: Drawdown): { value: string; sub: string } {
  if (fall.amount < 0.005 || fall.to === null) return { value: "none", sub: "the running total never fell from a high" };
  const from = fall.from === null ? "from the start" : `from a high on ${dateLabel(fall.from)}`;
  return { value: usd(fall.amount), sub: `${from} to ${dateLabel(fall.to)}` };
}

/**
 * Scorecard — what the closed positions say beyond their total: the average
 * win against the average loss (two bars to one scale), the win rate those
 * sizes need to break even against the one achieved (a meter with the
 * break-even mark), and the figures behind them: the average per position,
 * the profit factor, the largest win and loss, the longest losing run and
 * the deepest fall of the running total. Positions closed in full only, for
 * whatever the underlying filter leaves (lib/journal-stats). Facts, no
 * advice; the words come from journal-text.
 */
import { closeDay, scorecard, type Extreme } from "../../lib/journal-stats";
import { drawdownLabel, edgeSentence, profitFactorLabel, streakLabel } from "../../lib/journal-text";
import { dateLabel } from "../../lib/options-text";
import type { JournalPosition } from "../../lib/owner-schemas";
import { signedUsd, usd } from "../../lib/positions-text";
import { GAIN, INK, LOSS } from "./chart-kit";

/** Below this many positions, one position moves the figures noticeably. */
const SMALL_SAMPLE = 10;

function Stat({ testId, label, value, sub }: { testId: string; label: string; value: string; sub?: string }) {
  return (
    <div data-testid={testId}>
      <dt className="font-mono text-[10px] uppercase tracking-kicker text-strata-muted">{label}</dt>
      <dd className="mt-0.5 text-lg font-semibold text-strata-hi">{value}</dd>
      {sub && <dd className="font-mono text-[11px] text-strata-dim">{sub}</dd>}
    </div>
  );
}

function Bar({ part, label, amount, share, color }: { part: "win" | "loss"; label: string; amount: string; share: number; color: string }) {
  return (
    <div className="grid grid-cols-[6.5rem_1fr_4rem] items-center gap-2 font-mono text-[11px]">
      <span className="text-strata-dim">{label}</span>
      <div className="h-2.5">
        <div data-testid="scorecard-bar" data-part={part} className="h-full rounded-r-full" style={{ width: `${share * 100}%`, background: color }} />
      </div>
      <span className="text-right text-strata-hi">{amount}</span>
    </div>
  );
}

/** The win rate as a fill on 0–100%, the break-even rate as a mark across it. */
function Meter({ winRate, breakeven }: { winRate: number; breakeven: number }) {
  const above = Math.round(winRate * 100) >= Math.round(breakeven * 100);
  const markPct = breakeven * 100;
  // The label sits on the side of its mark with room: starting at the mark in
  // the left half, ending at it in the right half, so it stays beside the mark
  // and inside the panel at either end.
  const labelSide = markPct > 50 ? { right: `${100 - markPct}%` } : { left: `${markPct}%` };
  return (
    <div className="font-mono text-[11px]">
      <div className="relative mb-1 h-4 text-strata-dim">
        <span data-testid="scorecard-breakeven-label" className="absolute whitespace-nowrap" style={labelSide}>
          break-even {Math.round(breakeven * 100)}%
        </span>
      </div>
      <div className="relative h-2.5 rounded-full bg-strata-raise">
        <div
          data-testid="scorecard-meter-fill"
          data-against={above ? "above" : "below"}
          className="h-full rounded-full"
          style={{ width: `${winRate * 100}%`, background: above ? GAIN : LOSS }}
        />
        <div
          data-testid="scorecard-breakeven"
          className="absolute -top-1 h-[18px] w-0.5 -translate-x-1/2 rounded-full"
          style={{ left: `${markPct}%`, background: INK }}
        />
      </div>
      <div className="mt-1 flex justify-between text-strata-muted">
        <span>0%</span>
        <span className="text-strata-hi">you won {Math.round(winRate * 100)}%</span>
        <span>100%</span>
      </div>
    </div>
  );
}

const named = (extreme: Extreme) => `${extreme.position.underlying} ${extreme.position.structure}, closed ${dateLabel(closeDay(extreme.position))}`;

export function Scorecard({ positions }: { positions: JournalPosition[] }) {
  const card = scorecard(positions);
  if (card === null) return null;
  const { averageWin, averageLoss, breakevenWinRate } = card;
  const fall = drawdownLabel(card.drawdown);
  const sizes = averageWin !== null && averageLoss !== null && breakevenWinRate !== null;
  const scale = sizes ? Math.max(averageWin, averageLoss) : 1;
  return (
    <section data-testid="scorecard" aria-label="Scorecard" className="mb-6 rounded-md border border-strata-border bg-strata-surface p-4">
      <h2 className="font-mono text-[10px] uppercase tracking-kicker text-strata-muted">Scorecard</h2>
      <p className="mb-3 font-mono text-[11px] text-strata-dim">
        {card.count} position{card.count === 1 ? "" : "s"} closed in full
        {card.count < SMALL_SAMPLE ? ": few enough that one position moves these figures" : ""}
      </p>
      <p data-testid="scorecard-edge" className="mb-4 max-w-3xl text-sm text-strata-fg">
        {edgeSentence(card)}
      </p>
      {sizes && (
        <div className="mb-5 grid gap-5 lg:grid-cols-2">
          <div className="space-y-2.5 self-center">
            <Bar part="win" label="Average win" amount={usd(averageWin)} share={averageWin / scale} color={GAIN} />
            <Bar part="loss" label="Average loss" amount={usd(averageLoss)} share={averageLoss / scale} color={LOSS} />
          </div>
          <Meter winRate={card.winRate} breakeven={breakevenWinRate} />
        </div>
      )}
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 md:grid-cols-3 xl:grid-cols-6">
        <Stat testId="stat-per-trade" label="Per position" value={signedUsd(card.perTrade)} sub="on average" />
        <Stat testId="stat-profit-factor" label="Profit factor" value={profitFactorLabel(card.profitFactor)} sub="won ÷ lost, in dollars" />
        <Stat
          testId="stat-largest-win"
          label="Largest win"
          value={card.largestWin ? signedUsd(card.largestWin.value) : "none"}
          sub={card.largestWin ? named(card.largestWin) : undefined}
        />
        <Stat
          testId="stat-largest-loss"
          label="Largest loss"
          value={card.largestLoss ? signedUsd(card.largestLoss.value) : "none"}
          sub={card.largestLoss ? named(card.largestLoss) : undefined}
        />
        <Stat testId="stat-streak" label="Longest losing run" value={streakLabel(card.longestLosingStreak)} />
        <Stat testId="stat-drawdown" label="Deepest fall" value={fall.value} sub={fall.sub} />
      </dl>
    </section>
  );
}

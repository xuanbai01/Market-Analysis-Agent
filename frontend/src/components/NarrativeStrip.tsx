/**
 * NarrativeStrip — Phase 4.4.B per-card narrative.
 *
 * Renders the LLM's 1-2 sentence headline+delta tagline at the bottom
 * of a dedicated dashboard card (Quality / Earnings / PerShareGrowth /
 * RiskDiff / Macro). Visual: faint inset card-within-card, raised
 * background, muted prose with the headline word in the high-contrast
 * foreground.
 *
 * Returns null when ``text`` is null / undefined / empty / whitespace
 * so older cached rows (pre-4.4.B) and sections where the model
 * declined to write one don't render an empty card-within-card.
 *
 * Usage in a card:
 *
 *   <section className="rounded-md border ...">
 *     ... data, charts, tiles ...
 *     <NarrativeStrip text={section.card_narrative} />
 *   </section>
 *
 * The strip carries no ticker / section context of its own — the
 * surrounding card supplies that. Keep it dumb.
 */
interface Props {
  text: string | null | undefined;
}

export function NarrativeStrip({ text }: Props) {
  if (text === null || text === undefined) return null;
  if (!text.trim()) return null;

  // Right under the data it reads, at the size of the page's other takeaway
  // sentences. Until 2026-12-22 ``mt-auto`` pinned it to the foot of a card
  // stretched to its row's height, which lined the strips up across a row
  // but left a hole of 230-370 px between a short card's data and its
  // sentence (Quality, Risk); the spare room now falls below it.
  return (
    <div className="pt-4">
      <p
        data-testid="card-narrative"
        className="rounded-md bg-strata-raise px-3 py-2 text-sm leading-relaxed text-strata-fg"
      >
        {text}
      </p>
    </div>
  );
}

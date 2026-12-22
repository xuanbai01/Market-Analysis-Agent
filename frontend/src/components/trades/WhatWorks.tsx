/**
 * WhatWorks — the closed positions grouped one way at a time (structure,
 * ticker, days to expiry when opened, time held, time of day opened,
 * weekday): each group's positions, win rate, total and average, the total
 * drawn as a bar from a middle line (gains right, losses left, the largest
 * to the edge). A group under SMALL_GROUP positions is marked as a small
 * sample, and the sentence above names only groups big enough to read.
 * Positions closed in full, for whatever the underlying filter leaves
 * (lib/journal-groups). Facts, no advice. The table is its own table view.
 */
import { useState } from "react";

import { type Dimension, availableDimensions, groupPositions } from "../../lib/journal-groups";
import { groupsSentence } from "../../lib/journal-text";
import type { JournalPosition } from "../../lib/owner-schemas";
import { signedUsd } from "../../lib/positions-text";
import { GAIN, LOSS } from "./chart-kit";
import { SCROLL_FOCUS, scrollRegion } from "../../lib/scroll-region";

/** A total as a bar from the cell's middle: right for a gain, left for a loss. */
function TotalBar({ total, largest }: { total: number; largest: number }) {
  const width = largest > 0 ? (Math.abs(total) / largest) * 50 : 0;
  const gain = total >= 0;
  return (
    <div aria-hidden="true" className="relative h-2.5 w-full min-w-[6rem]">
      <div className="absolute inset-y-[-3px] left-1/2 w-px bg-strata-border" />
      <div
        data-testid="group-bar"
        data-sign={gain ? "gain" : "loss"}
        className={`absolute inset-y-0 ${gain ? "rounded-r-full" : "rounded-l-full"}`}
        style={{ width: `${width}%`, [gain ? "left" : "right"]: "50%", background: gain ? GAIN : LOSS }}
      />
    </div>
  );
}

export function WhatWorks({ positions }: { positions: JournalPosition[] }) {
  const [picked, setPicked] = useState<Dimension>("structure");
  const dimensions = availableDimensions(positions);
  // The ticker grouping goes when the filter leaves one ticker: fall back to the first.
  const dimension = dimensions.some((d) => d.id === picked) ? picked : dimensions[0].id;
  const groups = groupPositions(positions, dimension);
  if (groups.length === 0) return null;
  const largest = Math.max(...groups.map((g) => Math.abs(g.total)));
  return (
    <section data-testid="what-works" aria-label="What works" className="mb-6 rounded-md border border-strata-border bg-strata-surface p-4">
      <h2 className="text-label text-strata-muted">What works</h2>
      <p className="mb-3 text-caption text-strata-dim">Positions closed in full, grouped one way at a time</p>
      <div role="tablist" aria-label="Group by" className="mb-3 flex flex-wrap gap-1 text-xs">
        {dimensions.map((d) => (
          <button
            key={d.id}
            type="button"
            role="tab"
            aria-selected={d.id === dimension}
            onClick={() => setPicked(d.id)}
            className={`rounded border px-2 py-1 ${d.id === dimension ? "border-strata-highlight text-strata-hi" : "border-strata-border text-strata-dim hover:text-strata-hi"}`}
          >
            {d.label}
          </button>
        ))}
      </div>
      <p data-testid="what-works-sentence" className="mb-3 max-w-3xl text-sm text-strata-fg">
        {groupsSentence(groups)}
      </p>
      <div className={`overflow-x-auto ${SCROLL_FOCUS}`} {...scrollRegion("What works, by group")}>
        <table className="w-full min-w-[560px] text-xs">
          <thead className="text-left text-label text-strata-muted">
            <tr>
              <th className="py-1.5 pr-3 font-normal">Group</th>
              <th className="py-1.5 pr-3 text-right font-normal">Positions</th>
              <th className="py-1.5 pr-3 text-right font-normal">Won</th>
              <th className="w-1/3 py-1.5 pr-3 font-normal">
                <span className="sr-only">Total, as a bar</span>
              </th>
              <th className="py-1.5 pr-3 text-right font-normal">Total</th>
              <th className="py-1.5 text-right font-normal">Average</th>
            </tr>
          </thead>
          <tbody>
            {groups.map((g) => (
              <tr key={g.label} data-testid="group-row" className={`border-t border-strata-line ${g.small ? "text-strata-dim" : "text-strata-fg"}`}>
                <td className="py-1.5 pr-3">
                  <span data-testid="group-label">{g.label}</span>
                  {g.small && (
                    <span className="ml-2 whitespace-nowrap rounded border border-strata-border px-1.5 py-px text-xs text-strata-muted">small sample</span>
                  )}
                </td>
                <td className="py-1.5 pr-3 text-right font-mono">{g.count}</td>
                <td className="py-1.5 pr-3 text-right font-mono">{Math.round(g.winRate * 100)}%</td>
                <td className="py-1.5 pr-3">
                  <TotalBar total={g.total} largest={largest} />
                </td>
                <td className="whitespace-nowrap py-1.5 pr-3 text-right font-mono">{signedUsd(g.total)}</td>
                <td className="whitespace-nowrap py-1.5 text-right font-mono">{signedUsd(g.average)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/**
 * OpenInterestChart — one expiry's open interest by strike on the options
 * page: calls above the line, puts below, the spot, max pain and the walls
 * marked.
 * The drawing is OpenInterestBars, shared with the walls page.
 */
import type { ExpiryChain } from "../../lib/options-schemas";
import { OpenInterestBars } from "./OpenInterestBars";

export function OpenInterestChart({ chain, spot }: { chain: ExpiryChain; spot: number | null }) {
  return (
    <OpenInterestBars
      points={chain.open_interest}
      spot={spot}
      maxPain={chain.positioning?.max_pain ?? null}
      walls={chain.positioning ? { call: chain.positioning.call_wall, put: chain.positioning.put_wall } : undefined}
      label={`Open interest by strike for ${chain.expiry}, calls above the line and puts below.`}
      testId="options-oi"
    />
  );
}

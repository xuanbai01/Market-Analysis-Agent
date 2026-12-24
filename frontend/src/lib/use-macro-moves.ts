/**
 * A fund's macro events with the moves its options price for them
 * (`/v1/options/{symbol}/macro`), under one query: the Macro events panel
 * and the strategy builder's pre-trade check share it, so the check adds no
 * read (each costs options lookups).
 */
import { useQuery } from "@tanstack/react-query";

import { fetchOptionsMacro } from "./options-api";

const FIVE_MINUTES = 5 * 60_000;

export function useMacroMoves(symbol: string, track: boolean, enabled = true) {
  return useQuery({
    queryKey: ["options-macro", symbol, track],
    queryFn: () => fetchOptionsMacro(symbol, { track }),
    staleTime: FIVE_MINUTES,
    retry: false,
    enabled,
  });
}

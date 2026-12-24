/**
 * The positions page's reads of the options routes, untracked (a holding
 * isn't a view): one set of query options, so each card and the digest
 * share the cache entries and a holding's report is read once. Keys of
 * their own: under the options page's, a later visit there would be served
 * this untracked copy and never record the view.
 */
import { queryOptions } from "@tanstack/react-query";

import { fetchOptionsChain, fetchOptionsReport } from "./options-api";

const UNTRACKED = "untracked";
const FIVE_MINUTES = 5 * 60_000;

/** Underlyings whose option context a page load reads: each cold read
 * spends one of the IP's options lookups an hour (60). */
export const MAX_CONTEXT = 10;

export function untrackedReport(symbol: string, enabled: boolean) {
  return queryOptions({
    queryKey: ["options", symbol, UNTRACKED],
    queryFn: () => fetchOptionsReport(symbol, { track: false }),
    staleTime: FIVE_MINUTES,
    enabled,
    retry: false,
  });
}

/** The held expiry's chain: asked for once the report is in, since the
 * report often read it already, which then costs no new lookup. */
export function untrackedChain(symbol: string, expiry: string | null, enabled: boolean) {
  return queryOptions({
    queryKey: ["options-chain", symbol, expiry, UNTRACKED],
    queryFn: () => fetchOptionsChain(symbol, expiry as string, { track: false }),
    staleTime: FIVE_MINUTES,
    enabled: enabled && expiry !== null,
    retry: false,
  });
}

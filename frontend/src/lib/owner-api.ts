/**
 * Fetchers for the owner's routes (ADR 0009, amended): the shared secret
 * plus ``X-Owner-Key``. Only the lazy owner pages import this. Answers are
 * never cached by the browser (``no-store`` both ways).
 */
import { ApiError, BACKEND_URL, authHeaders, extractErrorTitle, parseJsonAndValidate, parseRetryAfter } from "./api";
import {
  type HeldToExpiry,
  HeldToExpirySchema,
  type IvHistory,
  IvHistorySchema,
  type LiveChain,
  LiveChainSchema,
  type OwnerPositions,
  OwnerPositionsSchema,
  type OwnerStatus,
  OwnerStatusSchema,
  type OwnerTrades,
  OwnerTradesSchema,
  type RollQuotes,
  RollQuotesSchema,
  type Screener,
  ScreenerSchema,
  type WholeChain,
  WholeChainSchema,
} from "./owner-schemas";

export const OWNER_HEADER = "X-Owner-Key";

async function ownerGet<T>(path: string, key: string, parse: (resp: Response) => Promise<T>): Promise<T> {
  const resp = await fetch(`${BACKEND_URL}${path}`, {
    headers: { ...authHeaders(), [OWNER_HEADER]: key },
    cache: "no-store",
    // A redirect would carry the custom header to wherever it points.
    redirect: "error",
  });
  if (!resp.ok) {
    throw new ApiError({
      status: resp.status,
      title: await extractErrorTitle(resp),
      retryAfterSeconds: parseRetryAfter(resp.headers),
    });
  }
  return parse(resp);
}

/** A 200 says the key is right; it also says whether tastytrade is set up. */
export function fetchOwnerStatus(key: string): Promise<OwnerStatus> {
  return ownerGet("/v1/owner/status", key, (resp) => parseJsonAndValidate(resp, OwnerStatusSchema));
}

/** The owner's positions with tastytrade's live quotes, at most 15 s old. */
export function fetchOwnerPositions(key: string): Promise<OwnerPositions> {
  return ownerGet("/v1/owner/positions", key, (resp) => parseJsonAndValidate(resp, OwnerPositionsSchema));
}

/** The owner's trades from the encrypted copy, synced from tastytrade first. */
export function fetchOwnerTrades(key: string): Promise<OwnerTrades> {
  return ownerGet("/v1/owner/trades", key, (resp) => parseJsonAndValidate(resp, OwnerTradesSchema));
}

/** Each option position closed early beside holding it to expiry, from the copy as it stands. */
export function fetchHeldToExpiry(key: string): Promise<HeldToExpiry> {
  return ownerGet("/v1/owner/trades/held-to-expiry", key, (resp) => parseJsonAndValidate(resp, HeldToExpirySchema));
}

/** The stored copy as a CSV file to keep. */
export function fetchOwnerTradesCsv(key: string): Promise<Blob> {
  return ownerGet("/v1/owner/trades.csv", key, (resp) => resp.blob());
}

/** One expiry at tastytrade's live quotes (``expiry`` is YYYY-MM-DD), at most 10 s old. */
export function fetchLiveChain(key: string, symbol: string, expiry: string): Promise<LiveChain> {
  const ticker = encodeURIComponent(symbol.toUpperCase());
  return ownerGet(`/v1/owner/options/${ticker}/live/${encodeURIComponent(expiry)}`, key, (resp) =>
    parseJsonAndValidate(resp, LiveChainSchema),
  );
}

/** Ten years of the symbol's daily IV and realized volatility from tastytrade, with today's figures. */
export function fetchIvHistory(key: string, symbol: string): Promise<IvHistory> {
  const ticker = encodeURIComponent(symbol.toUpperCase());
  return ownerGet(`/v1/owner/options/${ticker}/history`, key, (resp) => parseJsonAndValidate(resp, IvHistorySchema));
}

/** Every expiry out to four months at tastytrade's live quotes, and the positioning across them. */
export function fetchWholeChain(key: string, symbol: string): Promise<WholeChain> {
  const ticker = encodeURIComponent(symbol.toUpperCase());
  return ownerGet(`/v1/owner/options/${ticker}/chain`, key, (resp) => parseJsonAndValidate(resp, WholeChainSchema));
}

/** What a roll to ``expiry`` needs: tastytrade's expiries, the expiry's
 * listed strikes and live quotes for ``strikes`` (at most 8), at most 10 s old. */
export function fetchRollQuotes(key: string, symbol: string, expiry: string, strikes: number[]): Promise<RollQuotes> {
  const ticker = encodeURIComponent(symbol.toUpperCase());
  const query = strikes.length ? `?strikes=${encodeURIComponent(strikes.join(","))}` : "";
  return ownerGet(`/v1/owner/options/${ticker}/roll/${encodeURIComponent(expiry)}${query}`, key, (resp) =>
    parseJsonAndValidate(resp, RollQuotesSchema),
  );
}

/** The watchlist's tastytrade market metrics, in one call (at most 40 tickers). */
export function fetchScreener(key: string, symbols: string[]): Promise<Screener> {
  const query = encodeURIComponent(symbols.map((s) => s.toUpperCase()).join(","));
  return ownerGet(`/v1/owner/screener?symbols=${query}`, key, (resp) => parseJsonAndValidate(resp, ScreenerSchema));
}

/** The server refused the owner key (wrong, or none configured there). */
export function isOwnerKeyRefused(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 403 || error.status === 404);
}

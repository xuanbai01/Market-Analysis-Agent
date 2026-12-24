/**
 * Zod schemas for the options page (ADR 0008), mirroring
 * app/schemas/options.py. Imported only by the lazy options page, so they
 * stay out of the main chunk. Unknown fields are ignored; an unknown
 * timing reads as "unknown".
 */
import * as z from "zod/mini";

import { ClaimSchema, ThesisPointSchema } from "./schemas";

const Num = z.number();
const MaybeNum = z.nullable(z.number());

export const TimingSchema = z.catch(z.enum(["before_open", "during", "after_close", "unknown"]), "unknown");
export type Timing = z.infer<typeof TimingSchema>;

export const ExpirySummarySchema = z.object({
  expiry: z.string(),
  days: Num,
  sessions: Num,
  forward: Num,
  forward_from_parity: z.boolean(),
  atm_iv: Num,
  expected_move: Num,
  low: Num,
  high: Num,
  straddle: z._default(MaybeNum, null),
  straddle_strike: z._default(MaybeNum, null),
  call_open_interest: Num,
  put_open_interest: Num,
  call_volume: Num,
  put_volume: Num,
  includes_earnings: z._default(z.boolean(), false),
  max_pain: z._default(MaybeNum, null),
  net_gex: z._default(MaybeNum, null),
  net_dex: z._default(MaybeNum, null),
});
export type ExpirySummary = z.infer<typeof ExpirySummarySchema>;

export const SmilePointSchema = z.object({
  strike: Num,
  log_moneyness: Num,
  iv: Num,
  side: z.enum(["put", "call"]),
});
export type SmilePoint = z.infer<typeof SmilePointSchema>;

export const ChainRowSchema = z.object({
  strike: Num,
  call_bid: Num,
  call_ask: Num,
  call_iv: MaybeNum,
  call_delta: MaybeNum,
  call_open_interest: Num,
  call_volume: Num,
  call_usable: z.boolean(),
  put_bid: Num,
  put_ask: Num,
  put_iv: MaybeNum,
  put_delta: MaybeNum,
  put_open_interest: Num,
  put_volume: Num,
  put_usable: z.boolean(),
});
export type ChainRow = z.infer<typeof ChainRowSchema>;

export const OpenInterestPointSchema = z.object({ strike: Num, call: Num, put: Num });
export type OpenInterestPoint = z.infer<typeof OpenInterestPointSchema>;

export const TopContractSchema = z.object({ strike: Num, side: z.enum(["call", "put"]), open_interest: Num });
export type TopContract = z.infer<typeof TopContractSchema>;

export const StrikeExposureSchema = z.object({ strike: Num, gex: Num, dex: Num });
export type StrikeExposure = z.infer<typeof StrikeExposureSchema>;

/** Where one expiry's open interest sits (options_positioning). Exposures
 * are dollars per 1% move, under the dealer assumption it states. */
export const PositioningSchema = z.object({
  call_open_interest: Num,
  put_open_interest: Num,
  put_call: MaybeNum,
  top: z._default(z.array(TopContractSchema), []),
  max_pain: MaybeNum,
  exposure: z._default(z.array(StrikeExposureSchema), []),
  call_gex: Num,
  put_gex: Num,
  net_gex: Num,
  call_dex: Num,
  put_dex: Num,
  net_dex: Num,
  call_wall: MaybeNum,
  put_wall: MaybeNum,
  gamma_flip: MaybeNum,
  assumption: z.string(),
});
export type Positioning = z.infer<typeof PositioningSchema>;

export const ExpiryChainSchema = z.object({
  expiry: z.string(),
  days: Num,
  forward: Num,
  atm_iv: MaybeNum,
  smile: z._default(z.array(SmilePointSchema), []),
  rows: z._default(z.array(ChainRowSchema), []),
  open_interest: z._default(z.array(OpenInterestPointSchema), []),
  positioning: z._default(z.nullable(PositioningSchema), null),
});
export type ExpiryChain = z.infer<typeof ExpiryChainSchema>;

export const PastMoveSchema = z.object({
  announced: z.string(),
  timing: TimingSchema,
  move: Num,
  spans_extra_day: z._default(z.boolean(), false),
});
export type PastMove = z.infer<typeof PastMoveSchema>;

export const EarningsBlockSchema = z.object({
  next_date: z.nullable(z.string()),
  next_timing: z.nullable(TimingSchema),
  estimated: z._default(z.boolean(), false),
  reaction_date: z.nullable(z.string()),
  implied_move: MaybeNum,
  implied_move_usd: MaybeNum,
  event_sigma: MaybeNum,
  base_vol: MaybeNum,
  method: z.nullable(z.string()),
  refused: z.nullable(z.string()),
  expiries: z._default(z.array(z.string()), []),
  past: z._default(z.array(PastMoveSchema), []),
  past_mean_abs: MaybeNum,
});
export type EarningsBlock = z.infer<typeof EarningsBlockSchema>;

/** One session's open interest over every listed expiry (option_oi_totals). */
/** One expiry's open interest by strike near the price, from the nightly
 * whole-chain read (app/schemas/options.py ``ExpiryOpenInterest``). */
export const ExpiryOpenInterestSchema = z.object({
  expiry: z.string(),
  days: Num,
  call_open_interest: Num,
  put_open_interest: Num,
  max_pain: MaybeNum,
  strikes: z.array(Num),
  calls: z.array(Num),
  puts: z.array(Num),
});
export type ExpiryOpenInterest = z.infer<typeof ExpiryOpenInterestSchema>;

/** A stored session's open interest by strike for every expiry read: what
 * the walls page adds up over a window of expiries. */
export const OpenInterestByStrikeSchema = z.object({
  symbol: z.string(),
  trade_date: z.string(),
  as_of: z.string(),
  spot: Num,
  band: Num,
  expiries: z.array(ExpiryOpenInterestSchema),
  sessions: z.array(z.string()),
});
export type OpenInterestByStrike = z.infer<typeof OpenInterestByStrikeSchema>;

export const OpenInterestTotalSchema = z.object({
  date: z.string(),
  call: Num,
  put: Num,
  // Each session's contracts traded; none from a report built before the field.
  call_volume: z._default(MaybeNum, null),
  put_volume: z._default(MaybeNum, null),
  expiries: Num,
  listed: Num,
});
export type OpenInterestTotal = z.infer<typeof OpenInterestTotalSchema>;

export const IvHistorySchema = z.object({
  points: z._default(z.array(z.object({ date: z.string(), iv30: Num })), []),
  sessions: Num,
  since: z.nullable(z.string()),
  percentile: MaybeNum,
  rank: MaybeNum,
});
export type IvHistory = z.infer<typeof IvHistorySchema>;

export const StockStatsSchema = z.object({
  open: z._default(MaybeNum, null),
  day_low: z._default(MaybeNum, null),
  day_high: z._default(MaybeNum, null),
  volume: z._default(MaybeNum, null),
  average_volume: z._default(MaybeNum, null),
  year_low: z._default(MaybeNum, null),
  year_high: z._default(MaybeNum, null),
  dividend_yield: z._default(MaybeNum, null),
});
export type StockStats = z.infer<typeof StockStatsSchema>;

export const OptionsReportSchema = z.object({
  symbol: z.string(),
  name: z._default(z.nullable(z.string()), null),
  status: z.enum(["ok", "no_options", "no_usable_quotes"]),
  spot: MaybeNum,
  // The underlying's day and year from Yahoo's quote; none when it sent neither.
  stock: z._default(z.nullable(StockStatsSchema), null),
  // The close of the session before the quote's (the day's change); a report
  // built before the field reads as none.
  previous_close: z._default(MaybeNum, null),
  quoted_at: z.string(),
  // The server says whether these are the close's quotes; one that
  // predates the field is read as a delayed print.
  at_close: z._default(z.boolean(), false),
  rate: Num,
  rate_assumed: z.boolean(),
  iv30: MaybeNum,
  iv30_extrapolated: z._default(z.boolean(), false),
  iv90: MaybeNum,
  skew25: MaybeNum,
  rv20: MaybeNum,
  rv60: MaybeNum,
  put_call_open_interest: MaybeNum,
  put_call_volume: MaybeNum,
  expiries: z._default(z.array(ExpirySummarySchema), []),
  listed_expiries: z._default(z.array(z.string()), []),
  chain: z.nullable(ExpiryChainSchema),
  earnings: z.nullable(EarningsBlockSchema),
  history: IvHistorySchema,
  open_interest_history: z._default(z.array(OpenInterestTotalSchema), []),
  claims: z._default(z.array(ClaimSchema), []),
  generated_at: z.string(),
});
export type OptionsReport = z.infer<typeof OptionsReportSchema>;

/** The cited read (GET /v1/options/{symbol}/read): points cite ``claims``
 * by index, the report's claims as they stood when it was written. */
export const OptionsReadSchema = z.object({
  symbol: z.string(),
  quoted_at: z.string(),
  at_close: z.boolean(),
  headline: z.string(),
  // No defaults: a read that lost its points or claims is an error, not
  // an uncited headline.
  points: z.array(ThesisPointSchema),
  claims: z.array(ClaimSchema),
  generated_at: z.string(),
});
export type OptionsRead = z.infer<typeof OptionsReadSchema>;

// The macro calendar's events and what the options price over each
// (/v1/options/{symbol}/macro; ADR 0008, amended 2026-12-23).
export const MacroEventMoveSchema = z.object({
  day: z.string(),
  kinds: z.array(z.enum(["cpi", "jobs", "fomc"])),
  label: z.string(),
  implied_move: MaybeNum,
  event_sigma: MaybeNum,
  base_vol: MaybeNum,
  method: z.nullable(z.enum(["before_and_after", "two_after"])),
  refused: z.nullable(z.string()),
  expiries: z._default(z.array(z.string()), []),
});
export type MacroEventMove = z.infer<typeof MacroEventMoveSchema>;

export const MacroMovesSchema = z.object({
  symbol: z.string(),
  quoted_at: z.string(),
  spot: MaybeNum,
  events: z.array(MacroEventMoveSchema),
  calendar_through: z.string(),
  unavailable: z._default(z.nullable(z.string()), null),
});
export type MacroMoves = z.infer<typeof MacroMovesSchema>;


/**
 * Schemas for the owner's routes (``app/schemas/owner.py``). Only the lazy
 * owner pages import this. Positions carry tastytrade's live figures: they
 * live in memory only (never persisted) and never reach a prompt.
 */
import * as z from "zod/mini";

import { ExpiryChainSchema, ExpirySummarySchema, PositioningSchema } from "./options-schemas";

const MaybeNum = z._default(z.nullable(z.number()), null);

export const OwnerStatusSchema = z.object({ tastytrade: z.boolean(), vault: z._default(z.boolean(), false) });
export type OwnerStatus = z.infer<typeof OwnerStatusSchema>;

export const LiveQuoteSchema = z.object({
  bid: MaybeNum,
  ask: MaybeNum,
  mark: MaybeNum,
  /** A fraction: 0.48 is 48%. */
  iv: MaybeNum,
  /** Per share, as tastytrade gives them. */
  delta: MaybeNum,
  gamma: MaybeNum,
  theta: MaybeNum,
  vega: MaybeNum,
  updated_at: z._default(z.nullable(z.string()), null),
});
export type LiveQuote = z.infer<typeof LiveQuoteSchema>;

export const PositionLegSchema = z.object({
  account: z.number(),
  kind: z.enum(["call", "put", "stock"]),
  symbol: z.string(),
  expiry: z._default(z.nullable(z.string()), null),
  strike: MaybeNum,
  /** Signed: short is negative. */
  quantity: z.number(),
  multiplier: z.number(),
  average_open: MaybeNum,
  adjusted: z._default(z.boolean(), false),
  /** When an option's expiry closes, from the server's calendar: 4 pm New
   * York, 1 pm on NYSE's half days. Null for stock. */
  expires_at: z._default(z.nullable(z.string()), null),
  quote: z._default(z.nullable(LiveQuoteSchema), null),
});
export type PositionLeg = z.infer<typeof PositionLegSchema>;

export const PositionGroupSchema = z.object({
  underlying: z.string(),
  symbol: z.string(),
  quote: z._default(z.nullable(LiveQuoteSchema), null),
  expiries: z._default(z.array(z.string()), []),
  legs: z.array(PositionLegSchema),
});
export type PositionGroup = z.infer<typeof PositionGroupSchema>;

export const UnanalysedPositionSchema = z.object({
  account: z.number(),
  instrument_type: z.string(),
  symbol: z.string(),
  quantity: MaybeNum,
});

export const OwnerPositionsSchema = z.object({
  as_of: z.string(),
  // When tastytrade's marks were made: as_of in a session, else the last close.
  priced_at: z._default(z.nullable(z.string()), null),
  accounts: z.number(),
  groups: z._default(z.array(PositionGroupSchema), []),
  unanalysed: z._default(z.array(UnanalysedPositionSchema), []),
  source: z.literal("tastytrade"),
  stale: z._default(z.boolean(), false),
  truncated: z._default(z.boolean(), false),
});
export type OwnerPositions = z.infer<typeof OwnerPositionsSchema>;

/** One of the owner's transactions from the encrypted copy. Money in is
 * positive, money out negative; fees are their total. */
export const OwnerTradeSchema = z.object({
  id: z.number(),
  account: z.number(),
  executed_at: z._default(z.nullable(z.string()), null),
  date: z._default(z.nullable(z.string()), null),
  type: z._default(z.nullable(z.string()), null),
  sub_type: z._default(z.nullable(z.string()), null),
  action: z._default(z.nullable(z.string()), null),
  symbol: z._default(z.nullable(z.string()), null),
  underlying: z._default(z.nullable(z.string()), null),
  instrument_type: z._default(z.nullable(z.string()), null),
  quantity: MaybeNum,
  price: MaybeNum,
  value: MaybeNum,
  fees: z._default(z.number(), 0),
  net_value: MaybeNum,
  description: z._default(z.nullable(z.string()), null),
  order_id: MaybeNum,
  reverses_id: MaybeNum,
});
export type OwnerTrade = z.infer<typeof OwnerTradeSchema>;

const JournalLegSchema = z.object({
  symbol: z.string(),
  kind: z.enum(["call", "put", "stock"]),
  expiry: z._default(z.nullable(z.string()), null),
  strike: MaybeNum,
  /** Signed: short is negative. */
  quantity: z.number(),
  closed: z._default(z.number(), 0),
});
export type JournalLeg = z.infer<typeof JournalLegSchema>;

export const JournalPositionSchema = z.object({
  id: z.string(),
  account: z.number(),
  underlying: z.string(),
  structure: z.string(),
  legs: z.array(JournalLegSchema),
  opened_at: z._default(z.nullable(z.string()), null),
  closed_at: z._default(z.nullable(z.string()), null),
  /** The trading days (YYYY-MM-DD), shown in place of the UTC timestamps. */
  opened_on: z._default(z.nullable(z.string()), null),
  closed_on: z._default(z.nullable(z.string()), null),
  days_held: MaybeNum,
  status: z.enum(["open", "closed", "partly_closed"]),
  ended_by: z._default(z.nullable(z.enum(["closed", "expired", "assigned", "exercised", "mixed"])), null),
  origin: z._default(z.nullable(z.enum(["assignment", "exercise"])), null),
  origin_position: z._default(z.nullable(z.string()), null),
  open_cash: MaybeNum,
  close_cash: MaybeNum,
  fees: z._default(z.number(), 0),
  /** On the closed part, fees in; null while open or when it can't be told. */
  realized: MaybeNum,
  rolled_from: z._default(z.nullable(z.string()), null),
  rolled_to: z._default(z.nullable(z.string()), null),
  note: z._default(z.nullable(z.string()), null),
  transactions: z._default(z.array(z.number()), []),
});
export type JournalPosition = z.infer<typeof JournalPositionSchema>;

const EMPTY_TOTALS = { realized: 0, closed: 0, profitable: 0, partly: 0, unpriced: 0, average_days: null, fees: 0 };

const MonthTotalsSchema = z._default(z.array(z.object({ month: z.string(), realized: z.number() })), []);

const JournalTotalsSchema = z._default(
  z.object({
    realized: z._default(z.number(), 0),
    closed: z._default(z.number(), 0),
    profitable: z._default(z.number(), 0),
    /** Closed in part: their closed parts are in ``realized``. */
    partly: z._default(z.number(), 0),
    /** Closed without a computed P&L (after a split): counted apart. */
    unpriced: z._default(z.number(), 0),
    average_days: MaybeNum,
    fees: z._default(z.number(), 0),
  }),
  EMPTY_TOTALS,
);

const TradeJournalSchema = z.object({
  positions: z._default(z.array(JournalPositionSchema), []),
  months: MonthTotalsSchema,
  /** Each underlying with something closed, its months and totals built as the whole journal's are. */
  underlyings: z._default(
    z.array(z.object({ underlying: z.string(), realized: z.number(), months: MonthTotalsSchema, totals: JournalTotalsSchema })),
    [],
  ),
  totals: JournalTotalsSchema,
  unmatched: z._default(
    z.array(
      z.object({
        id: z.number(),
        date: z._default(z.nullable(z.string()), null),
        symbol: z._default(z.nullable(z.string()), null),
        reason: z.string(),
      }),
    ),
    [],
  ),
});
export type TradeJournal = z.infer<typeof TradeJournalSchema>;
export type JournalScope = Pick<TradeJournal, "months" | "totals">;
/** What a journal filtered to an underlying with nothing closed shows. */
export const EMPTY_SCOPE: JournalScope = { months: [], totals: EMPTY_TOTALS };

export const OwnerTradesSchema = z.object({
  trades: z._default(z.array(OwnerTradeSchema), []),
  /** False when tastytrade couldn't be reached: the copy as it stood. */
  synced: z.boolean(),
  reason: z._default(z.nullable(z.string()), null),
  /** The trades read as positions, computed by the server on each visit. */
  journal: z._default(TradeJournalSchema, { positions: [], months: [], underlyings: [], totals: EMPTY_TOTALS, unmatched: [] }),
});
export type OwnerTrades = z.infer<typeof OwnerTradesSchema>;

/** A position closed early that isn't compared: its expiry is still ahead,
 * or it can't be valued, and why (the server's words). */
const HeldOutSchema = z.object({
  id: z.string(),
  underlying: z.string(),
  expiry: z._default(z.nullable(z.string()), null),
  reason: z.string(),
});
export type HeldOut = z.infer<typeof HeldOutSchema>;

/** Each option position closed early beside what holding it to expiry
 * would have made (``held_to_expiry``): the opening cash plus each leg's
 * value at the expiry day's close, ``settle``, in the terms it opened on. */
const HeldPositionSchema = z.object({
  id: z.string(),
  underlying: z.string(),
  expiry: z.string(),
  closed_on: z._default(z.nullable(z.string()), null),
  settle: z.number(),
  realized: z.number(),
  held: z.number(),
});
export type HeldPosition = z.infer<typeof HeldPositionSchema>;

export const HeldToExpirySchema = z.object({
  positions: z._default(z.array(HeldPositionSchema), []),
  not_yet: z._default(z.array(HeldOutSchema), []),
  left_out: z._default(z.array(HeldOutSchema), []),
});
export type HeldToExpiry = z.infer<typeof HeldToExpirySchema>;

/** One expiry at tastytrade's live quotes, shaped like the delayed chain
 * (our own IVs from their mids). The owner's only; never persisted. */
/** One strike's call and put at tastytrade's live quotes, for a roll; null
 * for a side tastytrade sent nothing for. */
const RollStrikeSchema = z.object({
  strike: z.number(),
  call: z._default(z.nullable(LiveQuoteSchema), null),
  put: z._default(z.nullable(LiveQuoteSchema), null),
});

/** What a roll to ``expiry`` needs (`owner_roll`): tastytrade's open
 * expiries, the expiry's listed strikes and quotes for the strikes asked. */
export const RollQuotesSchema = z.object({
  symbol: z.string(),
  expiry: z.string(),
  quoted_at: z.string(),
  spot: MaybeNum,
  expiries: z._default(z.array(z.string()), []),
  strikes: z._default(z.array(z.number()), []),
  quotes: z._default(z.array(RollStrikeSchema), []),
  unlisted: z._default(z.array(z.number()), []),
  source: z.literal("tastytrade"),
});
export type RollQuotes = z.infer<typeof RollQuotesSchema>;

export const LiveChainSchema = z.object({
  symbol: z.string(),
  expiry: z.string(),
  spot: z.number(),
  quoted_at: z.string(),
  updated_at: z._default(z.nullable(z.string()), null),
  chain: ExpiryChainSchema,
  source: z.literal("tastytrade"),
});
export type LiveChain = z.infer<typeof LiveChainSchema>;


// The owner's IV history from tastytrade (/v1/owner/options/{symbol}/history).
// Every figure is a fraction (0.41 = 41%), range-checked on the server.
export const IvPointSchema = z.object({
  date: z.string(),
  close: MaybeNum,
  iv: MaybeNum,
  rv20: MaybeNum,
});
export type IvPoint = z.infer<typeof IvPointSchema>;

// tastytrade's market metrics for one ticker, as fractions.
export const IvMetricsSchema = z.object({
  iv_index: MaybeNum,
  iv30: MaybeNum,
  iv_rank: MaybeNum,
  iv_percentile: MaybeNum,
  hv30: MaybeNum,
  hv60: MaybeNum,
  hv90: MaybeNum,
  updated_at: z._default(z.nullable(z.string()), null),
});

export const IvHistorySchema = z.object({
  symbol: z.string(),
  as_of: z.string(),
  metrics: IvMetricsSchema,
  points: z._default(z.array(IvPointSchema), []),
  year: z.object({
    sessions: z._default(z.number(), 0),
    iv_low: MaybeNum,
    iv_high: MaybeNum,
    iv_median: MaybeNum,
    iv_rank: MaybeNum,
    iv_percentile: MaybeNum,
  }),
  iv_since: z._default(z.nullable(z.string()), null),
  complete: z._default(z.boolean(), true),
  source: z.literal("tastytrade"),
});
export type IvHistory = z.infer<typeof IvHistorySchema>;

// The owner's whole chain from tastytrade (/v1/owner/options/{symbol}/chain):
// every expiry to max_days, and the positioning added up across them.
export const WholeChainSchema = z.object({
  symbol: z.string(),
  spot: z.number(),
  quoted_at: z.string(),
  as_of: z.string(),
  updated_at: z._default(z.nullable(z.string()), null),
  expiries: z._default(z.array(ExpirySummarySchema), []),
  positioning: PositioningSchema,
  max_days: z.number(),
  strike_range: z.number(),
  options_read: z.number(),
  options_quoted: z.number(),
  left_out: z._default(z.array(z.string()), []),
  capped: z._default(z.boolean(), false),
  source: z.literal("tastytrade"),
});
export type WholeChain = z.infer<typeof WholeChainSchema>;


// The watchlist screener (/v1/owner/screener): tastytrade's market metrics
// for the owner's watchlist, live; never persisted.
export const ScreenerRowSchema = z.object({
  symbol: z.string(),
  metrics: IvMetricsSchema,
  expected_move_30d: MaybeNum,
  next_report: z._default(z.nullable(z.string()), null),
  report_time: z._default(z.nullable(z.enum(["BMO", "AMC"])), null),
  report_estimated: z._default(z.nullable(z.boolean()), null),
  days_to_report: z._default(MaybeNum, null),
});
export type ScreenerRow = z.infer<typeof ScreenerRowSchema>;

export const ScreenerSchema = z.object({
  as_of: z.string(),
  rows: z.array(ScreenerRowSchema),
  missing: z._default(z.array(z.string()), []),
  source: z.literal("tastytrade"),
});
export type Screener = z.infer<typeof ScreenerSchema>;

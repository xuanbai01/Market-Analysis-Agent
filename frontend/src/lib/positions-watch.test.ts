import { describe, expect, it } from "vitest";

import type { EarningsBlock, ExpiryChain } from "./options-schemas";
import type { PositionGroup, PositionLeg } from "./owner-schemas";
import { type WatchContext, watchItems, watchText } from "./positions-watch";

const AT = new Date("2026-11-16T15:00:00Z"); // a Monday, 10 am in New York
const EXPIRY = "2026-12-11";

function option(kind: "call" | "put", strike: number, quantity: number, iv: number | null = 0.58, extra: Partial<PositionLeg> = {}): PositionLeg {
  return {
    account: 1, kind, symbol: `NVDA ${kind} ${strike}`, expiry: EXPIRY, strike, quantity, multiplier: 100, average_open: 4,
    adjusted: false, expires_at: `${EXPIRY}T21:00:00Z`,
    quote: { bid: 3, ask: 3.4, mark: 3.2, iv, delta: null, gamma: null, theta: null, vega: null, updated_at: null },
    ...extra,
  };
}

function group(legs: PositionLeg[]): PositionGroup {
  const expiries = [...new Set(legs.map((l) => l.expiry).filter((e): e is string => e !== null))].sort();
  return { underlying: "NVDA", symbol: "NVDA", quote: null, expiries, legs };
}

const CHAIN = {
  expiry: EXPIRY, days: 25, forward: 163.5, atm_iv: 0.6, smile: [], rows: [], open_interest: [],
  positioning: {
    call_open_interest: 1000, put_open_interest: 800, put_call: 0.8, max_pain: 160, call_gex: 1, put_gex: -1, net_gex: 0,
    call_dex: 1, put_dex: -1, net_dex: 0, call_wall: 165, put_wall: 150, gamma_flip: null, assumption: "",
  },
} as unknown as ExpiryChain;

const EARNINGS = {
  next_date: "2026-11-19", next_timing: "after_close", estimated: false, reaction_date: "2026-11-20", implied_move: 0.071,
  implied_move_usd: null, event_sigma: null, base_vol: null, method: null, refused: null, expiries: [], past: [], past_mean_abs: null,
} as unknown as EarningsBlock;

const ctx = (extra: Partial<WatchContext> = {}): WatchContext => ({ spot: 163.2, chain: null, earnings: null, ...extra });

describe("watchItems", () => {
  it("flags a short strike within a one-sigma move by its expiry, with how far in sigmas", () => {
    // 175 is 7.0% up; 0.58 × √(25.25 / 365) is a 15.3% sigma: about 0.46σ.
    const [item] = watchItems(group([option("call", 175, -1)]), ctx(), AT);
    expect(item).toMatchObject({ kind: "short", side: "call", strike: 175, expiry: EXPIRY });
    expect(item.kind === "short" && item.sigmas).toBeCloseTo(0.457, 2);
    expect(watchItems(group([option("call", 240, -1)]), ctx(), AT)).toEqual([]); // 2.5σ away
  });

  it("flags a short strike in the money first", () => {
    const items = watchItems(group([option("call", 175, -1), option("put", 170, -1)]), ctx(), AT);
    expect(items.map((i) => i.kind)).toEqual(["tested", "short"]);
    expect(items[0]).toMatchObject({ side: "put", strike: 170 });
  });

  it("leaves out long legs, adjusted ones, a leg with no IV to go by, and an expiry that has closed", () => {
    expect(watchItems(group([option("call", 170, 1)]), ctx(), AT)).toEqual([]);
    expect(watchItems(group([option("call", 170, -1, 0.58, { adjusted: true })]), ctx(), AT)).toEqual([]);
    expect(watchItems(group([option("call", 175, -1, null)]), ctx(), AT)).toEqual([]);
    const closed = option("call", 175, -1, 0.58, { expiry: "2026-11-13", expires_at: "2026-11-13T21:00:00Z" });
    expect(watchItems(group([closed]), ctx(), AT)).toEqual([]);
  });

  it("takes the chain's IV for a leg tastytrade sent none for, on the chain's expiry", () => {
    const [item] = watchItems(group([option("call", 175, -1, null)]), ctx({ chain: CHAIN }), AT);
    expect(item).toMatchObject({ kind: "short", strike: 175 });
  });

  it("measures the sigma by the expiry's at-the-money IV, the move its options price, before the leg's own", () => {
    // The leg's 30% would put 175 at 0.88σ; the expiry's 60% puts it at 0.44σ.
    const [item] = watchItems(group([option("call", 175, -1, 0.3)]), ctx({ chain: CHAIN }), AT);
    expect(item.kind === "short" && item.sigmas).toBeCloseTo(0.442, 2);
    const [own] = watchItems(group([option("call", 175, -1, 0.3)]), ctx(), AT);
    expect(own.kind === "short" && own.sigmas).toBeCloseTo(0.885, 2);
  });

  it("takes the IV of any account's leg on the contract", () => {
    const twice = [option("call", 175, -1, null), { ...option("call", 175, -2), account: 2 }];
    const [item] = watchItems(group(twice), ctx(), AT);
    expect(item).toMatchObject({ kind: "short", strike: 175 });
  });

  it("judges a wall by the distance it shows", () => {
    // A day's 3.78% at 60%: 103.85 is 3.85% up, outside, though its log distance (3.78%) isn't.
    const chain = { ...CHAIN, positioning: { ...CHAIN.positioning!, call_wall: 103.85, put_wall: 50 } } as ExpiryChain;
    expect(watchItems(group([option("call", 240, -1)]), ctx({ spot: 100, chain }), AT)).toEqual([]);
  });

  it("counts one short strike once, across accounts", () => {
    const twice = [option("call", 175, -1), { ...option("call", 175, -2), account: 2 }];
    expect(watchItems(group(twice), ctx(), AT)).toHaveLength(1);
  });

  it("flags the price within a normal day's move of a wall", () => {
    // A day's sigma at 60% IV is 3.8%: the call wall at 165 is 1.1% up, the put wall at 150 8.4% down.
    const walls = watchItems(group([option("call", 240, -1)]), ctx({ chain: CHAIN }), AT);
    expect(walls).toEqual([{ kind: "wall", side: "call", strike: 165, distance: expect.closeTo(0.011, 3), dayMove: expect.closeTo(0.0378, 3) }]);
  });

  it("flags a report before the first expiry, with its implied move", () => {
    const items = watchItems(group([option("call", 240, -1)]), ctx({ earnings: EARNINGS }), AT);
    expect(items).toEqual([{ kind: "report", date: "2026-11-19", expiry: EXPIRY, move: 0.071 }]);
  });

  it("says nothing without the price", () => {
    expect(watchItems(group([option("call", 175, -1)]), ctx({ spot: null, chain: CHAIN }), AT)).toEqual([]);
  });
});

describe("watchText", () => {
  it("says each in a few words", () => {
    const [short] = watchItems(group([option("call", 175, -1)]), ctx(), AT);
    expect(watchText(short)).toBe("short $175 call 7.2% above, 0.5σ by Dec 11");
    const [tested] = watchItems(group([option("put", 170, -1)]), ctx(), AT);
    expect(watchText(tested)).toBe("short $170 put in the money, the price 4.0% below it");
    const [testedCall] = watchItems(group([option("call", 160, -1)]), ctx(), AT);
    expect(watchText(testedCall)).toBe("short $160 call in the money, the price 2.0% above it");
    expect(watchText({ kind: "wall", side: "put", strike: 160, distance: -0.02, dayMove: 0.03 })).toBe("put wall $160, 2.0% below, inside a day's ±3.0%");
    expect(watchText({ kind: "report", date: "2026-11-19", expiry: EXPIRY, move: 0.071 })).toBe("reports Nov 19, before Dec 11 (±7.1%)");
    expect(watchText({ kind: "report", date: "2026-11-19", expiry: EXPIRY, move: null })).toBe("reports Nov 19, before Dec 11");
  });
});

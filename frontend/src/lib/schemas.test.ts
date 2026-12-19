/**
 * Schema-shape tests. The point isn't to exhaustively test Zod — Zod
 * tests itself. The point is to lock in the contract with the backend
 * so that if a Pydantic field renames, our parse fails here in one
 * place.
 *
 * These shapes are copy-pasted from realistic backend responses
 * (taken from a live ``POST /v1/research/AAPL`` round-trip during
 * dogfooding). If you regenerate, regenerate from a real response.
 */
import { describe, it, expect } from "vitest";
import {
  ClaimHistoryPointSchema,
  ClaimSchema,
  LayoutSignalsSchema,
  LensReportSchema,
  ResearchReportSchema,
  ResearchReportSummariesSchema,
  ResearchReportSummarySchema,
  SectionSchema,
  SourceSchema,
} from "./schemas";

describe("ResearchReportSchema", () => {
  it("parses a minimal but realistic report", () => {
    const payload = {
      symbol: "AAPL",
      generated_at: "2026-04-29T14:05:00+00:00",
      sections: [
        {
          title: "Valuation",
          claims: [
            {
              description: "Trailing P/E",
              value: 28.5,
              source: {
                tool: "yfinance.fundamentals",
                fetched_at: "2026-04-29T14:00:00+00:00",
                url: "https://finance.yahoo.com/quote/AAPL",
                detail: "Ticker.info[trailingPE]",
              },
            },
          ],
          summary: "Trades at 28.5x trailing earnings.",
          confidence: "high",
        },
      ],
      overall_confidence: "high",
      tool_calls_audit: ["fetch_fundamentals: ok"],
    };

    const parsed = ResearchReportSchema.parse(payload);

    expect(parsed.symbol).toBe("AAPL");
    expect(parsed.sections).toHaveLength(1);
    expect(parsed.sections[0].claims[0].value).toBe(28.5);
    expect(parsed.sections[0].claims[0].source.url).toBe(
      "https://finance.yahoo.com/quote/AAPL",
    );
  });

  it("accepts a null claim value (e.g. 'data unavailable')", () => {
    const payload = {
      symbol: "AAPL",
      generated_at: "2026-04-29T14:05:00+00:00",
      sections: [
        {
          title: "Quality",
          claims: [
            {
              description: "ROIC",
              value: null,
              source: {
                tool: "yfinance.fundamentals",
                fetched_at: "2026-04-29T14:00:00+00:00",
              },
            },
          ],
          summary: "",
          confidence: "low",
        },
      ],
      overall_confidence: "low",
      tool_calls_audit: [],
    };
    expect(() => ResearchReportSchema.parse(payload)).not.toThrow();
  });

  it("accepts a string claim value (e.g. a date or qualitative note)", () => {
    const payload = {
      symbol: "AAPL",
      generated_at: "2026-04-29T14:05:00+00:00",
      sections: [
        {
          title: "Earnings",
          claims: [
            {
              description: "Next reporting date",
              value: "2026-05-01",
              source: {
                tool: "yfinance.earnings",
                fetched_at: "2026-04-29T14:00:00+00:00",
              },
            },
          ],
          summary: "",
          confidence: "medium",
        },
      ],
      overall_confidence: "medium",
      tool_calls_audit: [],
    };
    expect(() => ResearchReportSchema.parse(payload)).not.toThrow();
  });

  it("rejects an unknown confidence level", () => {
    const payload = {
      symbol: "AAPL",
      generated_at: "2026-04-29T14:05:00+00:00",
      sections: [],
      overall_confidence: "uncertain", // not one of high/medium/low
      tool_calls_audit: [],
    };
    expect(() => ResearchReportSchema.parse(payload)).toThrow();
  });
});

// ── Phase 4.4.B: Section.card_narrative ──────────────────────────────

describe("SectionSchema with card_narrative", () => {
  const baseSource = {
    tool: "yfinance.fundamentals",
    fetched_at: "2026-04-29T14:00:00+00:00",
  };

  it("parses a section with a populated card_narrative", () => {
    const parsed = SectionSchema.parse({
      title: "Quality",
      claims: [
        {
          description: "Gross margin",
          value: 0.745,
          source: baseSource,
        },
      ],
      summary: "Apple's margin profile is exceptional.",
      card_narrative:
        "Trajectory positive, level positive. Gross margin stable in mid-40s.",
      confidence: "high",
    });
    expect(parsed.card_narrative).toBe(
      "Trajectory positive, level positive. Gross margin stable in mid-40s.",
    );
    expect(parsed.summary).toBe("Apple's margin profile is exceptional.");
  });

  it("treats card_narrative as falsy when the field is absent", () => {
    // Pre-4.4.B cached JSONB rows have no card_narrative key — must
    // round-trip without throwing. The rendering layer's check
    // (``narrative ? <strip /> : null``) handles undefined / null /
    // empty uniformly so the strip stays hidden in all three cases.
    const parsed = SectionSchema.parse({
      title: "Valuation",
      claims: [],
      summary: "Trades premium.",
      confidence: "medium",
    });
    expect(parsed.card_narrative ?? null).toBeNull();
  });

  it("accepts an explicit null card_narrative", () => {
    const parsed = SectionSchema.parse({
      title: "Macro",
      claims: [],
      summary: "",
      card_narrative: null,
      confidence: "low",
    });
    expect(parsed.card_narrative).toBeNull();
  });
});

// ── Phase 4.5: LayoutSignals ─────────────────────────────────────────

describe("LayoutSignalsSchema", () => {
  it("parses an explicit healthy default", () => {
    const parsed = LayoutSignalsSchema.parse({
      is_unprofitable_ttm: false,
      beat_rate_below_30pct: false,
      cash_runway_quarters: null,
      gross_margin_negative: false,
      debt_rising_cash_falling: false,
    });
    expect(parsed.is_unprofitable_ttm).toBe(false);
    expect(parsed.cash_runway_quarters).toBeNull();
  });

  it("parses an all-distressed payload with a numeric runway", () => {
    const parsed = LayoutSignalsSchema.parse({
      is_unprofitable_ttm: true,
      beat_rate_below_30pct: true,
      cash_runway_quarters: 4.5,
      gross_margin_negative: true,
      debt_rising_cash_falling: true,
    });
    expect(parsed.is_unprofitable_ttm).toBe(true);
    expect(parsed.cash_runway_quarters).toBe(4.5);
  });

  it("defaults every flag to its healthy value when fields are absent", () => {
    // The LayoutSignals object embedded in a pre-4.5 cached report
    // will be missing entirely; per-flag defaults guard the case
    // where a partial object slips through (e.g. only one signal set).
    const parsed = LayoutSignalsSchema.parse({});
    expect(parsed.is_unprofitable_ttm).toBe(false);
    expect(parsed.beat_rate_below_30pct).toBe(false);
    expect(parsed.cash_runway_quarters).toBeNull();
    expect(parsed.gross_margin_negative).toBe(false);
    expect(parsed.debt_rising_cash_falling).toBe(false);
  });
});

describe("ResearchReportSchema layout_signals", () => {
  it("defaults layout_signals to healthy when the field is absent", () => {
    // Pre-4.5 cached JSONB rows have no layout_signals key. They must
    // round-trip with the field as a healthy default so the
    // dashboard's adaptive UI stays in its non-distressed mode.
    const payload = {
      symbol: "AAPL",
      generated_at: "2026-04-29T14:05:00+00:00",
      sections: [],
      overall_confidence: "high",
      tool_calls_audit: [],
    };
    const parsed = ResearchReportSchema.parse(payload);
    expect(parsed.layout_signals.is_unprofitable_ttm).toBe(false);
    expect(parsed.layout_signals.cash_runway_quarters).toBeNull();
  });

  it("threads layout_signals through when present in the payload", () => {
    const payload = {
      symbol: "RIVN",
      generated_at: "2026-04-29T14:05:00+00:00",
      sections: [],
      overall_confidence: "low",
      tool_calls_audit: [],
      layout_signals: {
        is_unprofitable_ttm: true,
        beat_rate_below_30pct: true,
        cash_runway_quarters: 4.5,
        gross_margin_negative: true,
        debt_rising_cash_falling: true,
      },
    };
    const parsed = ResearchReportSchema.parse(payload);
    expect(parsed.layout_signals.is_unprofitable_ttm).toBe(true);
    expect(parsed.layout_signals.cash_runway_quarters).toBe(4.5);
  });
});

describe("ResearchReportSummarySchema", () => {
  it("parses a sidebar-shaped row", () => {
    const payload = {
      symbol: "AAPL",
      focus: "full",
      report_date: "2026-04-29",
      generated_at: "2026-04-29T14:05:00+00:00",
      overall_confidence: "high",
    };

    const parsed = ResearchReportSummarySchema.parse(payload);
    expect(parsed.symbol).toBe("AAPL");
    expect(parsed.report_date).toBe("2026-04-29");
  });

  it("rejects a bad date shape (full ISO instead of YYYY-MM-DD)", () => {
    const payload = {
      symbol: "AAPL",
      focus: "full",
      report_date: "2026-04-29T14:05:00+00:00",
      generated_at: "2026-04-29T14:05:00+00:00",
      overall_confidence: "high",
    };
    expect(() => ResearchReportSummarySchema.parse(payload)).toThrow();
  });

  it("array form parses an empty list", () => {
    expect(ResearchReportSummariesSchema.parse([])).toEqual([]);
  });
});

// ── Phase 3.1: Claim.history ─────────────────────────────────────────

describe("ClaimHistoryPointSchema", () => {
  it("parses a quarterly point", () => {
    const p = ClaimHistoryPointSchema.parse({
      period: "2024-Q4",
      value: 2.18,
    });
    expect(p.period).toBe("2024-Q4");
    expect(p.value).toBe(2.18);
  });

  it("rejects a non-numeric value (only floats sparkline)", () => {
    expect(() =>
      ClaimHistoryPointSchema.parse({ period: "2024-Q4", value: "2.18" }),
    ).toThrow();
  });

  it("rejects an empty period label", () => {
    expect(() =>
      ClaimHistoryPointSchema.parse({ period: "", value: 2.18 }),
    ).toThrow();
  });
});

describe("ClaimSchema with history", () => {
  const validSource = {
    tool: "yfinance.fundamentals",
    fetched_at: "2026-04-29T14:00:00+00:00",
  };

  it("parses a claim with populated history", () => {
    const claim = ClaimSchema.parse({
      description: "EPS",
      value: 2.18,
      source: validSource,
      history: [
        { period: "2024-Q3", value: 2.05 },
        { period: "2024-Q4", value: 2.18 },
      ],
    });
    expect(claim.history).toHaveLength(2);
    expect(claim.history[0].period).toBe("2024-Q3");
    expect(claim.history[1].value).toBe(2.18);
  });

  it("defaults history to [] when the field is missing", () => {
    // Backwards-compat: a Claim payload from before Phase 3.1 has no
    // ``history`` key. Zod fills in the default so the renderer can
    // always read ``claim.history`` without optional-chaining.
    const claim = ClaimSchema.parse({
      description: "P/E",
      value: 28.5,
      source: validSource,
    });
    expect(claim.history).toEqual([]);
  });

  it("rejects a history with a non-numeric value", () => {
    expect(() =>
      ClaimSchema.parse({
        description: "EPS",
        value: 2.18,
        source: validSource,
        history: [{ period: "2024-Q4", value: "two-eighteen" }],
      }),
    ).toThrow();
  });
});

describe("ClaimSchema unit", () => {
  const source = { tool: "yfinance.fundamentals", fetched_at: "2026-11-08T14:00:00+00:00" };

  it("accepts percentage_points", () => {
    const claim = ClaimSchema.parse({
      description: "Gross margin, year-over-year change",
      value: 0.0188,
      source,
      unit: "percentage_points",
    });
    expect(claim.unit).toBe("percentage_points");
  });

  it("reads a unit it doesn't know as null instead of rejecting the claim", () => {
    // The backend can add a unit and deploy before the frontend does.
    const claim = ClaimSchema.parse({ description: "New metric", value: 1.5, source, unit: "furlongs" });
    expect(claim.unit).toBeNull();
    expect(claim.value).toBe(1.5);
  });
});

describe("ResearchReportSchema thesis", () => {
  const base = {
    symbol: "KO",
    generated_at: "2026-11-08T14:00:00+00:00",
    overall_confidence: "high",
    sections: [],
  };

  it("defaults to null for reports from before the analyst view", () => {
    expect(ResearchReportSchema.parse(base).thesis).toBeNull();
  });

  it("parses a thesis with claim refs", () => {
    const report = ResearchReportSchema.parse({
      ...base,
      thesis: {
        headline: "Priced for durability.",
        bull: [{ text: "Margins widen.", claim_refs: [{ section: "Quality", index: 1 }] }],
      },
    });
    expect(report.thesis?.bull[0].claim_refs[0]).toEqual({ section: "Quality", index: 1 });
    expect(report.thesis?.watch).toEqual([]);
  });

  it("reads a malformed thesis as null instead of failing the report", () => {
    const report = ResearchReportSchema.parse({ ...base, thesis: { bull: "nope" } });
    expect(report.thesis).toBeNull();
    expect(report.symbol).toBe("KO");
  });
});

describe("SourceSchema — links are web addresses or nothing (2026-11)", () => {
  const base = { tool: "yfinance.news", fetched_at: "2026-11-13T17:00:00+00:00" };

  it("keeps an http(s) address", () => {
    expect(SourceSchema.parse({ ...base, url: "https://www.sec.gov/Archives/x.htm" }).url).toBe(
      "https://www.sec.gov/Archives/x.htm",
    );
  });

  it("drops anything a browser would run or that isn't a web address", () => {
    for (const url of ["javascript:alert(1)", "data:text/html,x", "ftp://x.test/a", "not a url", ""]) {
      expect(SourceSchema.parse({ ...base, url }).url).toBeNull();
    }
  });

  it("leaves a missing or null link as it is", () => {
    expect(SourceSchema.parse(base).url).toBeUndefined();
    expect(SourceSchema.parse({ ...base, url: null }).url).toBeNull();
  });
});

describe("SourceSchema — the datetimes Pydantic writes (Zod 4, 2026-12)", () => {
  const base = { tool: "fetch_fundamentals" };

  it("accepts UTC as Z or +00:00, other offsets, and microseconds", () => {
    for (const fetched_at of [
      "2026-12-19T08:24:16Z",
      "2026-12-19T08:24:16.123456Z",
      "2026-12-19T08:24:16+00:00",
      "2026-12-19T08:24:16.123456-05:00",
    ]) {
      expect(SourceSchema.safeParse({ ...base, fetched_at }).success).toBe(true);
    }
  });

  it("refuses a datetime without its offset, or without seconds", () => {
    // Zod 3 took the last two. Pydantic and isoformat() never write them.
    for (const fetched_at of ["2026-12-19T08:24:16", "2026-12-19", "2026-12-19T08:24:16+0000", "2026-12-19T08:24+00:00"]) {
      expect(SourceSchema.safeParse({ ...base, fetched_at }).success).toBe(false);
    }
  });

  it("holds for the reports' generated_at too, which shares the rule", () => {
    const report = (generated_at: string) => ({ symbol: "KO", generated_at, overall_confidence: "high" });
    const summary = (generated_at: string) => ({ ...report(generated_at), focus: "full", report_date: "2026-12-19" });
    for (const [at, ok] of [["2026-12-19T08:24:16.123456Z", true], ["2026-12-19T08:24:16+00:00", true], ["2026-12-19T08:24:16", false]] as const) {
      expect(ResearchReportSchema.safeParse(report(at)).success).toBe(ok);
      expect(ResearchReportSummarySchema.safeParse(summary(at)).success).toBe(ok);
    }
  });
});


describe("LensReportSchema", () => {
  const OLD_SHAPE = {
    id: "megacap-capex",
    title: "Megacap tech capex",
    description: "d",
    tickers: ["AAA"],
    method: "m",
    years: [2025],
    companies: [
      {
        ticker: "AAA",
        name: "Alpha",
        points: [{ year: 2025, capex: 40e9, revenue: 160e9, ocf: 50e9, capex_intensity: 0.25, capex_to_ocf: 0.8 }],
      },
    ],
    stats: [
      { year: 2025, companies: 1, median: 0.25, p25: 0.25, p75: 0.25, low: 0.25, low_ticker: "AAA", high: 0.25, high_ticker: "AAA", total_capex: 40e9 },
    ],
    facts: [],
    narrative: null,
    generated_at: "2026-11-14T00:00:00+00:00",
  };

  it("reads a capex lens in the shape before lenses took a metric", () => {
    // The API and the dashboard deploy separately; for a minute one is
    // ahead of the other.
    const parsed = LensReportSchema.parse(OLD_SHAPE);
    expect(parsed.companies[0].points[0]).toMatchObject({ value: 40e9, intensity: 0.25, to_ocf: 0.8 });
    expect(parsed.stats[0].total).toBe(40e9);
    expect(parsed.metric).toMatchObject({ key: "capex", label: "Capex", short: "capex" });
    expect(parsed.excluded).toEqual([]);
  });

  it("reads the metric-agnostic shape as is", () => {
    const parsed = LensReportSchema.parse({
      ...OLD_SHAPE,
      metric: { key: "rnd", label: "R&D", short: "R&D", definition: "R&D expense." },
      companies: [{ ticker: "AAA", name: "Alpha", points: [{ year: 2025, value: 20e9, revenue: 160e9, ocf: 50e9, intensity: 0.125, to_ocf: 0.4 }] }],
      stats: [{ ...OLD_SHAPE.stats[0], total_capex: undefined, total: 20e9 }],
      excluded: ["AMZN"],
    });
    expect(parsed.metric.label).toBe("R&D");
    expect(parsed.companies[0].points[0].value).toBe(20e9);
    expect(parsed.stats[0].total).toBe(20e9);
    expect(parsed.excluded).toEqual(["AMZN"]);
  });
});

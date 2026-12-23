import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "../../lib/api";
import { fetchOpenInterest } from "../../lib/options-api";
import type { OpenInterestByStrike } from "../../lib/options-schemas";
import WallsPage from "./WallsPage";

vi.mock("../../lib/options-api", () => ({ fetchOpenInterest: vi.fn() }));

/** A made-up session: a weekly tomorrow, one next week, the monthly in 23 days. */
function stored(symbol: string, spot: number): OpenInterestByStrike {
  const k = (pct: number) => Math.round(spot * (1 + pct));
  return {
    symbol, trade_date: "2026-12-22", as_of: "2026-12-22T21:00:00Z", spot, band: 0.3,
    sessions: ["2026-12-22", "2026-12-19"],
    expiries: [
      { expiry: "2026-12-23", days: 1, call_open_interest: 1_000, put_open_interest: 800, max_pain: k(0),
        strikes: [k(-0.03), k(0.02)], calls: [10, 300], puts: [200, 5] },
      { expiry: "2026-12-30", days: 8, call_open_interest: 2_000, put_open_interest: 1_500, max_pain: k(-0.01),
        strikes: [k(-0.05), k(0.04)], calls: [20, 700], puts: [900, 10] },
      { expiry: "2027-01-15", days: 24, call_open_interest: 50_000, put_open_interest: 60_000, max_pain: k(0.05),
        strikes: [k(-0.08), k(0.06)], calls: [100, 9_000], puts: [12_000, 50] },
    ],
  };
}

const SESSIONS: Record<string, OpenInterestByStrike> = {
  SPY: stored("SPY", 700),
  QQQ: stored("QQQ", 600),
  NVDA: stored("NVDA", 140),
};

function Where() {
  const loc = useLocation();
  return <p data-testid="where">{loc.pathname + loc.search}</p>;
}

function renderPage(path = "/walls") {
  vi.mocked(fetchOpenInterest).mockImplementation(async (symbol: string) => {
    const data = SESSIONS[symbol];
    if (!data) throw new ApiError({ status: 404, title: "No open interest by strike is stored" });
    return data;
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/walls" element={<><WallsPage /><Where /></>} />
          <Route path="/login" element={<p>sign-in page</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const card = (symbol: string) => within(screen.getByRole("region", { name: `${symbol} walls` }));

afterEach(() => vi.mocked(fetchOpenInterest).mockReset());

describe("WallsPage", () => {
  it("shows SPY, QQQ and NVDA over the next week, with each one's walls", async () => {
    renderPage();
    expect(await screen.findAllByTestId("walls-summary")).toHaveLength(3);
    expect(fetchOpenInterest).toHaveBeenCalledWith("SPY", undefined);
    // ≤7D: tomorrow's expiry only (next week's is 8 days out).
    expect(card("SPY").getByTestId("walls-summary")).toHaveTextContent(
      "1,800 contracts open across every strike of 1 expiry. Within 10% of the price, most calls above it are at $714 (+2.0%), and most puts below it are at $679 (−3.0%).",
    );
    expect(card("SPY").getByTestId("walls-stats")).toHaveTextContent("Max pain$700");
    expect(card("NVDA").getByTestId("walls-oi")).toBeInTheDocument();
    expect(card("QQQ").getByText(/at the Dec 22 close/)).toBeInTheDocument();
  });

  it("adds a window's expiries up, and says when max pain needs one expiry", async () => {
    renderPage();
    await screen.findAllByTestId("walls-summary");
    fireEvent.click(screen.getByRole("button", { name: "≤30D" }));
    expect(screen.getByTestId("where")).toHaveTextContent("w=30");
    expect(card("SPY").getByTestId("walls-summary")).toHaveTextContent("115K contracts open across every strike of 3 expiries");
    expect(card("SPY").getByTestId("walls-stats")).toHaveTextContent("Max painone expiry at a time");
    expect(card("SPY").getByTestId("walls-expiries")).toHaveTextContent("Dec 23 (1d), Dec 30 (8d), Jan 15 (24d)");
  });

  it("reads one expiry from the picker, with its max pain", async () => {
    renderPage();
    await screen.findAllByTestId("walls-summary");
    const picker = screen.getByLabelText("One expiry");
    expect(within(picker).getByRole("option", { name: "Jan 15 · 24d · monthly" })).toBeInTheDocument();
    fireEvent.change(picker, { target: { value: "2027-01-15" } });
    expect(screen.getByTestId("where")).toHaveTextContent("w=e%3A2027-01-15");
    expect(card("NVDA").getByTestId("walls-stats")).toHaveTextContent("Max pain$147");
    // The chips show none chosen while one expiry is.
    for (const chip of ["≤1D", "≤7D", "≤30D", ">30D"]) {
      expect(screen.getByRole("button", { name: chip })).toHaveAttribute("aria-pressed", "false");
    }
  });

  it("keeps a linked expiry no ticker lists in the picker, so the control matches the charts", async () => {
    renderPage("/walls?w=e%3A2027-02-19");
    await screen.findAllByTestId("walls-summary");
    const picker = screen.getByLabelText("One expiry") as HTMLSelectElement;
    expect(picker.value).toBe("2027-02-19");
    expect(within(picker).getByRole("option", { name: "Feb 19 · not listed" })).toBeInTheDocument();
    expect(card("SPY").getByTestId("walls-summary")).toHaveTextContent("SPY lists no expiry in this window.");
  });

  it("steps back through every ticker's stored sessions, with a way back to the latest", async () => {
    // NVDA keeps a session SPY doesn't: the picker pools them (#187's second review).
    const nvda = SESSIONS.NVDA;
    SESSIONS.NVDA = { ...nvda, sessions: ["2026-12-22", "2026-12-19", "2026-12-18"] };
    try {
      renderPage();
      await screen.findAllByTestId("walls-summary");
      const asOf = screen.getByLabelText("As of") as HTMLSelectElement;
      expect([...asOf.options].map((o) => o.textContent)).toEqual(["Latest", "Dec 22, 2026", "Dec 19, 2026", "Dec 18, 2026"]);
      expect(asOf.value).toBe("");
      fireEvent.change(asOf, { target: { value: "2026-12-18" } });
      expect(screen.getByTestId("where")).toHaveTextContent("d=2026-12-18");
      expect(fetchOpenInterest).toHaveBeenCalledWith("SPY", "2026-12-18");
      // Choosing the newest date pins it; Latest is what follows each night's run.
      fireEvent.change(screen.getByLabelText("As of"), { target: { value: "" } });
      expect(screen.getByTestId("where")).not.toHaveTextContent("d=");
    } finally {
      SESSIONS.NVDA = nvda;
    }
  });

  it("keeps the session picker for a pinned session, even when only one is stored", async () => {
    SESSIONS.SPY.sessions = ["2026-12-22"];
    try {
      renderPage("/walls?t=SPY&d=2026-12-22");
      await screen.findAllByTestId("walls-summary");
      expect((screen.getByLabelText("As of") as HTMLSelectElement).value).toBe("2026-12-22");
      expect(screen.queryByRole("button", { name: "Remove SPY" })).toBeNull(); // never the last ticker
    } finally {
      SESSIONS.SPY.sessions = ["2026-12-22", "2026-12-19"];
    }
  });

  it("says why a chart is missing when nothing in the window sits within the range", async () => {
    renderPage("/walls?t=SPY&w=e%3A2027-01-15&r=5");
    // Jan 15's strikes are 8% below and 6% above the price.
    expect(await card("SPY").findByTestId("walls-out-of-range")).toHaveTextContent(
      "Nothing in this window is open within 5% of the price: widen the range.",
    );
    expect(card("SPY").queryByTestId("walls-oi")).toBeNull();
  });

  it("gives a dash, not a reason, for one expiry whose max pain isn't known", async () => {
    SESSIONS.SPY.expiries[0].max_pain = null;
    try {
      renderPage("/walls?t=SPY&w=1");
      expect(await card("SPY").findByTestId("walls-stats")).toHaveTextContent("Max pain—");
    } finally {
      SESSIONS.SPY.expiries[0].max_pain = 700;
    }
  });

  it("draws calls only when asked", async () => {
    renderPage("/walls?side=calls");
    await screen.findAllByTestId("walls-summary");
    const chart = card("SPY").getByTestId("walls-oi");
    expect(within(chart).queryAllByTestId("walls-oi-put")).toHaveLength(0);
    expect(within(chart).getAllByTestId("walls-oi-call").length).toBeGreaterThan(0);
    expect(within(chart).queryByTestId("walls-oi-put-wall")).toBeNull();
  });

  it("names a ticker the nightly run doesn't store, and the others still show", async () => {
    renderPage("/walls?t=SPY,AAPL");
    expect(await card("AAPL").findByTestId("walls-not-stored")).toHaveTextContent(
      "AAPL's open interest by strike isn't stored: the nightly run stores QQQ, SPY and NVDA.",
    );
    expect(await card("SPY").findByTestId("walls-summary")).toBeInTheDocument();
  });

  it("adds and removes tickers in the URL, refusing what isn't one", async () => {
    renderPage("/walls?t=SPY,QQQ");
    await screen.findAllByTestId("walls-summary");
    const input = screen.getByLabelText("Add a ticker");
    fireEvent.change(input, { target: { value: "spy" } });
    fireEvent.submit(input.closest("form") as HTMLFormElement);
    expect(screen.getByText("SPY is already here.")).toBeInTheDocument();
    fireEvent.change(input, { target: { value: "../x" } });
    fireEvent.submit(input.closest("form") as HTMLFormElement);
    expect(screen.getByText("Enter a ticker, like NVDA.")).toBeInTheDocument();
    fireEvent.change(input, { target: { value: "nvda" } });
    fireEvent.submit(input.closest("form") as HTMLFormElement);
    expect(screen.getByTestId("where")).toHaveTextContent("t=SPY%2CQQQ%2CNVDA");
    expect(await card("NVDA").findByTestId("walls-summary")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Remove QQQ" }));
    expect(screen.queryByRole("region", { name: "QQQ walls" })).toBeNull();
  });

  it("sends a stale sign-in back to sign-in", async () => {
    vi.mocked(fetchOpenInterest).mockRejectedValue(new ApiError({ status: 401, title: "Unauthorized" }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/walls"]}>
          <Routes>
            <Route path="/walls" element={<WallsPage />} />
            <Route path="/login" element={<p>sign-in page</p>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByText("sign-in page")).toBeInTheDocument();
  });
});

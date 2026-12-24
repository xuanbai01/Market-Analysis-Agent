import { describe, expect, it } from "vitest";

import golden from "./early-closes.golden.json";
import holidays from "./market-holidays.golden.json";
import { isEarlyClose, isHoliday } from "./market-calendar";

describe("isEarlyClose", () => {
  it("matches the backend's early closes on every day of the golden's years", () => {
    const listed = new Set(golden.days);
    const wrong: string[] = [];
    for (let year = golden.years[0]; year <= golden.years[1]; year++) {
      for (let t = Date.UTC(year, 0, 1); t < Date.UTC(year + 1, 0, 1); t += 86_400_000) {
        const day = new Date(t).toISOString().slice(0, 10);
        const [y, m, d] = day.split("-").map(Number);
        if (isEarlyClose(y, m, d) !== listed.has(day)) wrong.push(day);
      }
    }
    expect(wrong).toEqual([]);
  });

  it("holds each kind of half day", () => {
    expect(isEarlyClose(2025, 7, 3)).toBe(true); // a Thursday
    expect(isEarlyClose(2026, 7, 3)).toBe(false); // a Friday: the observed Fourth of July
    expect(isEarlyClose(2026, 11, 27)).toBe(true); // the day after Thanksgiving
    expect(isEarlyClose(2026, 12, 24)).toBe(true);
    expect(isEarlyClose(2027, 12, 24)).toBe(false); // a Friday: the observed Christmas
    expect(isEarlyClose(2026, 12, 18)).toBe(false);
  });
});

describe("isHoliday", () => {
  it("matches the backend's holidays on every day of the golden's years", () => {
    const listed = new Set(holidays.days);
    const wrong: string[] = [];
    for (let year = holidays.years[0]; year <= holidays.years[1]; year++) {
      for (let t = Date.UTC(year, 0, 1); t < Date.UTC(year + 1, 0, 1); t += 86_400_000) {
        const day = new Date(t).toISOString().slice(0, 10);
        const [y, m, d] = day.split("-").map(Number);
        if (isHoliday(y, m, d) !== listed.has(day)) wrong.push(day);
      }
    }
    expect(wrong).toEqual([]);
  });

  it("holds each kind of holiday", () => {
    expect(isHoliday(2026, 4, 3)).toBe(true); // Good Friday, from Easter
    expect(isHoliday(2026, 11, 26)).toBe(true); // Thanksgiving
    expect(isHoliday(2026, 7, 3)).toBe(true); // the Fourth on a Saturday, observed on the Friday
    expect(isHoliday(2027, 12, 24)).toBe(true); // Christmas on a Saturday, observed on the Friday
    expect(isHoliday(2022, 12, 30)).toBe(false); // New Year's on a Saturday: no Friday off
    expect(isHoliday(2025, 1, 9)).toBe(true); // a closure outside the rules
    expect(isHoliday(2026, 12, 18)).toBe(false);
  });
});

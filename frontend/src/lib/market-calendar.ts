/**
 * NYSE's calendar, as the backend has it (`market_calendar`): its 1 pm
 * closes (`early_closes`): 3 July, the day after Thanksgiving and Christmas
 * Eve, each when it's a session. 3 July and 24 December aren't when they fall
 * on a weekend, or on a Friday, when they're the observed holiday for the
 * Saturday after. And its holidays (`holidays`), for the sessions left to an
 * expiry. Each is held to the backend by a golden file a backend test writes
 * from its own rule (`early-closes.golden.json`, `market-holidays.golden.json`).
 */
const MONDAY = 1;
const THURSDAY = 4;
const SATURDAY = 6;
const SUNDAY = 0;

/** 0 for Sunday to 6 for Saturday, for a calendar date. */
function weekdayOf(year: number, month: number, day: number): number {
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

/** Monday to Thursday: a session, and not a Friday standing in for a holiday. */
function mondayToThursday(year: number, month: number, day: number): boolean {
  const weekday = weekdayOf(year, month, day);
  return weekday >= 1 && weekday <= THURSDAY;
}

/** Whether a New York calendar date (month 1–12) closes at 1 pm. */
export function isEarlyClose(year: number, month: number, day: number): boolean {
  if (month === 7 && day === 3) return mondayToThursday(year, 7, 3);
  if (month === 12 && day === 24) return mondayToThursday(year, 12, 24);
  if (month !== 11) return false;
  const firstThursday = 1 + ((THURSDAY - weekdayOf(year, 11, 1) + 7) % 7);
  return day === firstThursday + 21 + 1;
}

/** Gregorian Easter Sunday (the anonymous algorithm), as [month, day]. */
function easter(year: number): [number, number] {
  const a = year % 19;
  const [b, c] = [Math.floor(year / 100), year % 100];
  const [d, e] = [Math.floor(b / 4), b % 4];
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const [i, k] = [Math.floor(c / 4), c % 4];
  const m = (32 + 2 * e + 2 * i - h - k) % 7;
  const n = Math.floor((a + 11 * h + 22 * m) / 451);
  return [Math.floor((h + m - 7 * n + 114) / 31), ((h + m - 7 * n + 114) % 31) + 1];
}

/** The date ``days`` after (or before) a calendar date, as YYYY-MM-DD. */
function shifted(year: number, month: number, day: number, days: number): string {
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

/** The ``n``th ``weekday`` of a month. */
function nthWeekday(year: number, month: number, weekday: number, n: number): string {
  return shifted(year, month, 1, ((weekday - weekdayOf(year, month, 1) + 7) % 7) + 7 * (n - 1));
}

/** The last ``weekday`` of a month. */
function lastWeekday(year: number, month: number, weekday: number): string {
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return shifted(year, month, last, -((weekdayOf(year, month, last) - weekday + 7) % 7));
}

/** A fixed-date holiday moved off a weekend: Saturday's to the Friday, Sunday's to the Monday. */
function observed(year: number, month: number, day: number): string {
  const weekday = weekdayOf(year, month, day);
  return shifted(year, month, day, weekday === SATURDAY ? -1 : weekday === SUNDAY ? 1 : 0);
}

// Weekdays NYSE closed outside its rules (market_calendar.UNSCHEDULED_CLOSURES).
const UNSCHEDULED_CLOSURES = new Set(["2025-01-09"]); // national day of mourning, President Carter

const holidaysByYear = new Map<number, Set<string>>();

function holidaysOf(year: number): Set<string> {
  const known = holidaysByYear.get(year);
  if (known) return known;
  const [easterMonth, easterDay] = easter(year);
  const days = new Set([
    nthWeekday(year, 1, MONDAY, 3), // Martin Luther King Jr. Day
    nthWeekday(year, 2, MONDAY, 3), // Washington's Birthday
    shifted(year, easterMonth, easterDay, -2), // Good Friday
    lastWeekday(year, 5, MONDAY), // Memorial Day
    observed(year, 6, 19), // Juneteenth
    observed(year, 7, 4), // Independence Day
    nthWeekday(year, 9, MONDAY, 1), // Labor Day
    nthWeekday(year, 11, THURSDAY, 4), // Thanksgiving
    observed(year, 12, 25), // Christmas
  ]);
  // New Year's on a Saturday isn't observed on the Friday before (a year's last day).
  if (weekdayOf(year, 1, 1) !== SATURDAY) days.add(observed(year, 1, 1));
  for (const day of UNSCHEDULED_CLOSURES) if (day.startsWith(`${year}-`)) days.add(day);
  holidaysByYear.set(year, days);
  return days;
}

/** Whether NYSE is closed on a weekday for a holiday (month 1–12). */
export function isHoliday(year: number, month: number, day: number): boolean {
  return holidaysOf(year).has(`${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`);
}

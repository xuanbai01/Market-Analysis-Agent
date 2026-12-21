/**
 * NYSE's 1 pm closes, as the backend has them (`market_calendar.early_closes`):
 * 3 July, the day after Thanksgiving and Christmas Eve, each when it's a
 * session. 3 July and 24 December aren't when they fall on a weekend, or on
 * a Friday, when they're the observed holiday for the Saturday after. The
 * two are held together by `early-closes.golden.json`, which a backend test
 * writes from its own rule.
 */
const THURSDAY = 4;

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

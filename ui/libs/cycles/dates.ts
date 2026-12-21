// Cycle dates, for the preview. The same rules as start_cycle in
// supabase/migrations/20261225000000_create_cycles.sql, and tests/cycles-dates.test.ts
// runs both on one table of cases.
//
// A date is a calendar date: a `YYYY-MM-DD` string. There is no clock, no time
// zone and no millisecond arithmetic, so daylight saving cannot change a result.

export const CADENCES = ["two_week", "month"] as const;
export type Cadence = (typeof CADENCES)[number];

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

const isLeap = (year: number) => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;

function daysInMonth(year: number, month: number): number {
  if (month === 2) return isLeap(year) ? 29 : 28;
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

type Parts = { year: number; month: number; day: number };

/** The parts of a real calendar date, or null for anything else. */
function parse(date: string): Parts | null {
  const match = DATE.exec(date);
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) {
    return null;
  }
  return { year, month, day };
}

const pad = (n: number, width: number) => String(n).padStart(width, "0");
const format = ({ year, month, day }: Parts) => `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`;

export const isCalendarDate = (date: string) => parse(date) !== null;

/** The date `days` calendar days after `date`. */
export function addDays(date: string, days: number): string {
  const parts = parse(date);
  if (!parts || !Number.isInteger(days) || days < 0) throw new RangeError("Invalid date");
  let { year, month, day } = parts;
  for (let left = days; left > 0; left--) {
    if (day < daysInMonth(year, month)) {
      day++;
    } else {
      day = 1;
      if (month === 12) {
        month = 1;
        year++;
      } else {
        month++;
      }
    }
  }
  return format({ year, month, day });
}

/** The same day of the next month, or its last day when the next month is shorter. */
export function addOneMonth(date: string): string {
  const parts = parse(date);
  if (!parts) throw new RangeError("Invalid date");
  const year = parts.month === 12 ? parts.year + 1 : parts.year;
  const month = parts.month === 12 ? 1 : parts.month + 1;
  return format({ year, month, day: Math.min(parts.day, daysInMonth(year, month)) });
}

/**
 * When a cycle that starts on `start` is ready for review: 14 calendar days later,
 * or the corresponding date next month, clamped to the last day.
 * Returns null while `start` is not a real date, so a form can wait for one.
 */
export function reviewDate(cadence: Cadence, start: string): string | null {
  if (!isCalendarDate(start)) return null;
  return cadence === "two_week" ? addDays(start, 14) : addOneMonth(start);
}

/** Today's calendar date in an IANA time zone, or null for an unknown zone. */
export function todayIn(timezone: string, now: Date = new Date()): string | null {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(now);
    const get = (type: string) => parts.find((part) => part.type === type)?.value;
    const date = `${get("year")}-${get("month")}-${get("day")}`;
    return isCalendarDate(date) ? date : null;
  } catch {
    return null;
  }
}

export function isValidTimezone(timezone: string): boolean {
  return todayIn(timezone) !== null;
}

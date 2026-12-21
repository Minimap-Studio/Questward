// The preview's date rules (libs/cycles/dates.ts). The SQL side runs the same table
// in tests/db/cycles.test.ts.
import { describe, expect, it } from "vitest";
import { addDays, isCalendarDate, isValidTimezone, reviewDate, todayIn } from "@/libs/cycles/dates";
import { REVIEW_DATE_CASES } from "./support/cycle-date-cases";

describe("reviewDate", () => {
  it.each(REVIEW_DATE_CASES)("$name", ({ cadence, start, review }) => {
    expect(reviewDate(cadence, start)).toBe(review);
  });

  it("is null until the start is a real date", () => {
    for (const bad of ["", "2027-02-30", "2027-13-01", "2027-1-1", "not a date", "2027-00-10"]) {
      expect(reviewDate("month", bad), bad).toBeNull();
      expect(reviewDate("two_week", bad), bad).toBeNull();
    }
  });
});

describe("dates", () => {
  it("adds calendar days over month, year and leap boundaries", () => {
    expect(addDays("2027-12-31", 1)).toBe("2028-01-01");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDays("2027-02-28", 1)).toBe("2027-03-01");
    expect(addDays("2027-03-07", 0)).toBe("2027-03-07");
  });

  it("knows real dates from impossible ones", () => {
    expect(isCalendarDate("2028-02-29")).toBe(true);
    expect(isCalendarDate("2027-02-29")).toBe(false);
    expect(isCalendarDate("2100-02-29")).toBe(false);
    expect(isCalendarDate("2000-02-29")).toBe(true);
  });

  it("finds today's date in a time zone, which can differ from UTC", () => {
    const instant = new Date("2027-03-07T03:30:00Z");
    expect(todayIn("UTC", instant)).toBe("2027-03-07");
    expect(todayIn("America/New_York", instant)).toBe("2027-03-06");
    expect(todayIn("Pacific/Auckland", instant)).toBe("2027-03-07");
  });

  it("rejects an unknown time zone", () => {
    expect(isValidTimezone("America/New_York")).toBe(true);
    expect(isValidTimezone("Mars/Olympus")).toBe(false);
    expect(todayIn("Mars/Olympus")).toBeNull();
  });
});

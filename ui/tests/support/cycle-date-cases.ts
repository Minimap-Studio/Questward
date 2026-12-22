// One table of review-date cases. tests/cycles-dates.test.ts runs it through the TS
// helper and tests/db/cycles.test.ts through the SQL function, so the preview and
// the saved date cannot disagree.
export const REVIEW_DATE_CASES: {
  name: string;
  cadence: "two_week" | "month";
  start: string;
  review: string;
}[] = [
  { name: "AC1: Jan 31 monthly clamps to Feb 28", cadence: "month", start: "2027-01-31", review: "2027-02-28" },
  { name: "AC1: leap-year Jan 31 gives Feb 29", cadence: "month", start: "2028-01-31", review: "2028-02-29" },
  { name: "Mar 31 clamps to Apr 30", cadence: "month", start: "2027-03-31", review: "2027-04-30" },
  { name: "Feb 28 gives Mar 28", cadence: "month", start: "2027-02-28", review: "2027-03-28" },
  { name: "Dec 15 rolls over the year", cadence: "month", start: "2027-12-15", review: "2028-01-15" },
  { name: "Dec 31 rolls over the year", cadence: "month", start: "2027-12-31", review: "2028-01-31" },
  { name: "Feb 29 in a leap year gives Mar 29", cadence: "month", start: "2028-02-29", review: "2028-03-29" },
  { name: "AC2: two weeks across DST starting in spring", cadence: "two_week", start: "2027-03-07", review: "2027-03-21" },
  { name: "AC2: two weeks across DST ending in autumn", cadence: "two_week", start: "2027-10-31", review: "2027-11-14" },
  { name: "two weeks across a month end", cadence: "two_week", start: "2027-01-25", review: "2027-02-08" },
  { name: "two weeks across the year end", cadence: "two_week", start: "2027-12-25", review: "2028-01-08" },
  { name: "two weeks across a leap day", cadence: "two_week", start: "2028-02-20", review: "2028-03-05" },
  { name: "two weeks across a non-leap Feb", cadence: "two_week", start: "2027-02-20", review: "2027-03-06" },
];

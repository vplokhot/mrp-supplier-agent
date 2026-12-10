import { describe, expect, it } from "vitest";
import { isIsoDate } from "./iso-date.js";

describe("isIsoDate", () => {
  it.each(["2027-01-01", "2027-12-31", "2028-02-29", "2000-02-29"])(
    "AC1: accepts real calendar date %j",
    (value) => {
      expect(isIsoDate(value)).toBe(true);
    },
  );

  it.each([
    ["2027-02-30", "Feb 30"],
    ["2027-02-29", "not a leap year"],
    ["1900-02-29", "century, not a leap year"],
    ["2027-04-31", "April has 30 days"],
    ["2027-00-10", "month 00"],
    ["2027-13-10", "month 13"],
    ["2027-01-00", "day 00"],
    ["2027-01-32", "day 32"],
  ])("AC2: rejects nonexistent date %j (%s)", (value) => {
    expect(isIsoDate(value)).toBe(false);
  });

  it.each([
    "2027-2-3",
    "2027-02-3",
    "27-02-03",
    "02027-02-03",
    "2027/02/03",
    "20270203",
    "03-02-2027",
  ])("AC3: rejects malformed shape %j", (value) => {
    expect(isIsoDate(value)).toBe(false);
  });

  it.each([
    ["", "empty string"],
    [" 2027-02-03", "leading space"],
    ["2027-02-03 ", "trailing space"],
    ["2027-02-03\n", "trailing newline"],
  ])("AC4: rejects empty or whitespace variant %j (%s)", (value) => {
    expect(isIsoDate(value)).toBe(false);
  });

  it.each([
    "2027-02-03T00:00:00Z",
    "2027-02-03T10:00:00+02:00",
    "2027-02-03 10:00",
  ])("AC5: rejects timestamp or date-time %j", (value) => {
    expect(isIsoDate(value)).toBe(false);
  });
});

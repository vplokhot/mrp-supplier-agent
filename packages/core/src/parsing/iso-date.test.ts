import { describe, expect, it } from "vitest";
import { isIsoDate } from "./iso-date.js";

describe("isIsoDate", () => {
  it.each(["2027-01-01", "2027-12-31", "2028-02-29", "2000-02-29"])(
    "accepts a real calendar date %j",
    (value) => {
      expect(isIsoDate(value)).toBe(true);
    },
  );

  it.each([
    ["0001-01-01", "first supported date"],
    ["9999-12-31", "last supported date"],
  ])("accepts boundary date %j (%s)", (value) => {
    expect(isIsoDate(value)).toBe(true);
  });

  it.each([
    ["2027-02-30", "Feb 30"],
    ["2027-02-29", "not a leap year"],
    ["1900-02-29", "century, not a leap year"],
    ["2027-04-31", "April has 30 days"],
    ["2027-00-10", "month 00"],
    ["2027-13-10", "month 13"],
    ["2027-01-00", "day 00"],
    ["2027-01-32", "day 32"],
  ])("rejects a nonexistent calendar date %j (%s)", (value) => {
    expect(isIsoDate(value)).toBe(false);
  });

  it.each([
    "2027-2-3",
    "2027-02-3",
    "27-02-03",
    "2027/02/03",
    "20270203",
    "03-02-2027",
  ])("rejects a malformed shape %j", (value) => {
    expect(isIsoDate(value)).toBe(false);
  });

  it("rejects an empty string", () => {
    expect(isIsoDate("")).toBe(false);
  });

  it.each([
    "2027-02-03T00:00:00Z",
    "2027-02-03T10:00:00+02:00",
    "2027-02-03 10:00",
  ])("rejects a timestamp or date-time %j", (value) => {
    expect(isIsoDate(value)).toBe(false);
  });

  it.each([
    ["0000-01-01", "year 0000"],
    ["0000-02-29", "year 0000 with leap day"],
    ["0000-12-31", "year 0000, last day"],
  ])("rejects year zero %j (%s)", (value) => {
    expect(isIsoDate(value)).toBe(false);
  });

  it.each([
    ["-2027-02-03", "negative year"],
    ["-0001-01-01", "negative year one"],
    ["+2027-02-03", "leading plus"],
    ["+002027-02-03", "expanded year with plus"],
    ["10000-01-01", "5-digit year"],
    ["02027-02-03", "5-digit year, zero padded"],
  ])("rejects a signed or out-of-range year %j (%s)", (value) => {
    expect(isIsoDate(value)).toBe(false);
  });

  it.each([
    [
      "\u0662\u0660\u0662\u0667-\u0660\u0662-\u0660\u0663",
      "Arabic-Indic digits",
    ],
    ["\uFF12\uFF10\uFF12\uFF17-\uFF10\uFF12-\uFF10\uFF13", "fullwidth digits"],
    ["\u06622027-02-03", "one Arabic-Indic digit prefixed to year"],
    ["\u0662027-02-03", "Arabic-Indic digit replacing first year digit"],
    ["2027-\uFF1002-03", "fullwidth digit replacing first month digit"],
    ["2027-02-0\u0663", "Arabic-Indic digit replacing last day digit"],
  ])("rejects non-ASCII digits %j (%s)", (value) => {
    expect(isIsoDate(value)).toBe(false);
  });

  it.each([
    [" 2027-02-03", "leading space"],
    ["2027-02-03 ", "trailing space"],
    ["2027- 02-03", "internal space"],
    ["2027-02 -03", "internal space before separator"],
    ["\t2027-02-03", "leading tab"],
    ["2027-02\t-03", "internal tab"],
    ["2027-02-03\t", "trailing tab"],
    ["\u00002027-02-03", "leading NUL"],
    ["2027-02\u0000-03", "internal NUL"],
    ["2027-02-03\u0000", "trailing NUL"],
    ["\u200B2027-02-03", "leading zero-width space"],
    ["2027\u200B-02-03", "internal zero-width space"],
    ["2027-02-03\u200B", "trailing zero-width space"],
    ["\n2027-02-03", "leading LF"],
    ["2027-02-03\n", "trailing LF"],
    ["2027-02-03\r\n", "trailing CRLF"],
    ["\uFEFF2027-02-03", "leading BOM"],
    ["2027-02-03\uFEFF", "trailing BOM"],
    ["\u00A02027-02-03", "leading NBSP"],
    ["2027-02\u00A0-03", "internal NBSP"],
    ["2027-02-03\u00A0", "trailing NBSP"],
  ])("rejects whitespace or invisible characters %j (%s)", (value) => {
    expect(isIsoDate(value)).toBe(false);
  });

  it.each([
    ["2027-02-03T10:00", "T time part"],
    ["2027-02-03t10:00", "lowercase t time part"],
    ["2027-02-03t10:00:00", "lowercase t with full time"],
    ["2027-02-03T10:00:00", "T with full time"],
    ["2027-02-03T", "bare T"],
    ["2027-02-03t", "bare lowercase t"],
    ["2027-02-03Z", "trailing Z"],
    ["2027-02-03z", "trailing lowercase z"],
  ])("rejects a time part or zone suffix %j (%s)", (value) => {
    expect(isIsoDate(value)).toBe(false);
  });
});

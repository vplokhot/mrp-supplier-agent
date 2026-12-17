import { afterEach, describe, expect, it, vi } from "vitest";
import { parseDate, toPlantDate } from "./dates.js";

const TZ = "America/Vancouver";
// 2027-03-15 12:00 PDT: plant date 2027-03-15 (a Monday).
const SENT = "2027-03-15T12:00:00-07:00";

const resolved = (date: string) => ({ status: "resolved", date });
const ambiguous = (reason: string) => ({ status: "ambiguous", reason });

type Case = [
  quote: string,
  expected: ReturnType<typeof resolved | typeof ambiguous>,
];

function run(cases: Case[], sentAt = SENT, tz = TZ) {
  it.each(cases)("%j", (quote, expected) => {
    expect(parseDate(quote, sentAt, tz)).toEqual(expected);
  });
}

afterEach(() => {
  vi.useRealTimers();
});

describe("C1: ISO dates", () => {
  run([
    ["2027-03-15", resolved("2027-03-15")],
    ["2027-01-01", resolved("2027-01-01")],
    ["2027-12-31", resolved("2027-12-31")],
    ["2028-02-29", resolved("2028-02-29")],
    ["  2027-03-15  ", resolved("2027-03-15")],
  ]);
});

describe("C2: month-name dates with a year", () => {
  run([
    ["March 15, 2027", resolved("2027-03-15")],
    ["March 15 2027", resolved("2027-03-15")],
    ["Mar 15, 2027", resolved("2027-03-15")],
    ["Sept 15, 2027", resolved("2027-09-15")],
    ["Sep 15, 2027", resolved("2027-09-15")],
    ["15 March 2027", resolved("2027-03-15")],
    ["15-Mar-2027", resolved("2027-03-15")],
    ["March 15th, 2027", resolved("2027-03-15")],
    ["15th of March 2027", resolved("2027-03-15")],
    ["March 1st, 2027", resolved("2027-03-01")],
    ["March 2nd, 2027", resolved("2027-03-02")],
    ["March 3rd, 2027", resolved("2027-03-03")],
    ["2 March 2027", resolved("2027-03-02")],
    ["3rd of March 2027", resolved("2027-03-03")],
    ["MARCH 15, 2027", resolved("2027-03-15")],
    ["march 15, 2027", resolved("2027-03-15")],
    ["mArCh 15, 2027", resolved("2027-03-15")],
    ["15-MAR-2027", resolved("2027-03-15")],
    ["December 31, 2027", resolved("2027-12-31")],
    // S2: no space after the comma.
    ["March 15,2027", resolved("2027-03-15")],
    ["Mar 15,2027", resolved("2027-03-15")],
  ]);

  const months = [
    ["January", "Jan", "01"],
    ["February", "Feb", "02"],
    ["March", "Mar", "03"],
    ["April", "Apr", "04"],
    ["May", "May", "05"],
    ["June", "Jun", "06"],
    ["July", "Jul", "07"],
    ["August", "Aug", "08"],
    ["September", "Sep", "09"],
    ["October", "Oct", "10"],
    ["November", "Nov", "11"],
    ["December", "Dec", "12"],
  ] as const;

  it.each(months)("%s / %s resolve to month %s", (full, abbr, mm) => {
    expect(parseDate(`${full} 10, 2027`, SENT, TZ)).toEqual(
      resolved(`2027-${mm}-10`),
    );
    expect(parseDate(`${abbr} 10, 2027`, SENT, TZ)).toEqual(
      resolved(`2027-${mm}-10`),
    );
    expect(parseDate(`10 ${full} 2027`, SENT, TZ)).toEqual(
      resolved(`2027-${mm}-10`),
    );
  });
});

describe("C3: numeric dates with a year", () => {
  run([
    ["15/03/2027", resolved("2027-03-15")],
    ["03/15/2027", resolved("2027-03-15")],
    ["15-03-2027", resolved("2027-03-15")],
    ["03-15-2027", resolved("2027-03-15")],
    ["15.03.2027", resolved("2027-03-15")],
    ["03.15.2027", resolved("2027-03-15")],
    ["05/05/2027", resolved("2027-05-05")],
    ["05-05-2027", resolved("2027-05-05")],
    ["12.12.2027", resolved("2027-12-12")],
    ["31/12/2027", resolved("2027-12-31")],
    ["12/31/2027", resolved("2027-12-31")],
    ["29/02/2028", resolved("2028-02-29")],
  ]);

  // One separator used twice: mixed separators are not a numeric date.
  run([
    ["15/03-2027", ambiguous("no_date")],
    ["15-03/2027", ambiguous("no_date")],
    ["15.03/2027", ambiguous("no_date")],
    ["15/03.2027", ambiguous("no_date")],
  ]);
});

describe("C4: swappable and invalid numeric dates", () => {
  run([
    ["03/04/2027", ambiguous("day_month_swappable")],
    ["04/03/2027", ambiguous("day_month_swappable")],
    ["01-02-2027", ambiguous("day_month_swappable")],
    ["12.11.2027", ambiguous("day_month_swappable")],
    ["25/25/2027", ambiguous("invalid_date")],
    ["13/13/2027", ambiguous("invalid_date")],
    ["15/13/2027", ambiguous("invalid_date")],
    ["31/04/2027", ambiguous("invalid_date")],
    ["04/31/2027", ambiguous("invalid_date")],
    ["30/02/2027", ambiguous("invalid_date")],
  ]);
});

describe("C5: two-digit years and digit counts", () => {
  run([
    ["03/15/27", resolved("2027-03-15")], // year-first reading has month 15
    ["15 Mar 27", resolved("2027-03-15")],
    ["March 15, 27", ambiguous("no_year")],
    ["15 Mar 99", resolved("2099-03-15")],
    ["15 Mar 00", resolved("2000-03-15")],
    ["03/04/27", ambiguous("day_month_swappable")],
    // 3 and 5 digit years are not date expressions; a month and day left
    // over is still a year-less date, and bare numbers are no date.
    ["15/03/027", ambiguous("no_date")],
    ["15/03/20270", ambiguous("no_date")],
    ["March 15, 027", ambiguous("no_year")],
    ["15 Mar 20270", ambiguous("no_year")],
  ]);
});

describe("B7: two-digit-year numeric dates with a valid year-first reading", () => {
  run([
    // Changed rows (were resolved 2027-03-15 before the clarification).
    ["15/03/27", ambiguous("day_month_swappable")],
    ["15-03-27", ambiguous("day_month_swappable")],
    ["15.03.27", ambiguous("day_month_swappable")],
    // Examples from the task.
    ["28-03-27", ambiguous("day_month_swappable")],
    ["15/03/99", resolved("2099-03-15")],
    // Neighbours.
    ["31/12/27", ambiguous("day_month_swappable")],
    ["30/01/31", ambiguous("day_month_swappable")],
    ["15/03/00", resolved("2000-03-15")],
    ["20/03/99", resolved("2099-03-20")],
    ["03/15/27", resolved("2027-03-15")],
    // Four-digit years and month-name dates are unaffected.
    ["15/03/2027", resolved("2027-03-15")],
    ["15 Mar 27", resolved("2027-03-15")],
  ]);
});

describe("B4: a two-digit year counts only when it ends the expression", () => {
  run([
    ["March 15 30 pcs", ambiguous("no_year")],
    ["ship March 15 50 units", ambiguous("no_year")],
    ["15 Mar 30 units", ambiguous("no_year")],
    ["Mar 27, 28 pcs", ambiguous("no_year")],
    ["March 15, 27 pcs", ambiguous("no_year")],
    ["15 Mar 27 please", ambiguous("no_year")],
    ["15 Mar 27", resolved("2027-03-15")],
    ["15 Mar 27.", resolved("2027-03-15")],
    ["(15 Mar 27)", resolved("2027-03-15")],
    ["ship 15 Mar 27, thanks", resolved("2027-03-15")],
  ]);
});

describe("C6: month and day without a year", () => {
  run([
    ["March 15", ambiguous("no_year")],
    ["15 March", ambiguous("no_year")],
    ["Mar 15th", ambiguous("no_year")],
    ["03/15", ambiguous("no_year")],
    ["15/03", ambiguous("no_year")],
    ["3-15", ambiguous("no_year")],
    ["03-15", ambiguous("no_year")],
    ["15.03", ambiguous("no_year")],
    ["by March 15", ambiguous("no_year")],
  ]);
});

describe("S2: fractions and version numbers are not dates", () => {
  run([
    ["1.5", ambiguous("no_date")],
    ["1.5 pcs", ambiguous("no_date")],
    ["Rev 1.2", ambiguous("no_date")],
    ["version 2.1", ambiguous("no_date")],
    ["1/2", ambiguous("no_date")],
    ["3/4 inch", ambiguous("no_date")],
    // They do not count toward multiple_dates.
    ["Rev 1.2 ships 2027-03-15", resolved("2027-03-15")],
    ["3/4 inch bolts by March 15, 2027", resolved("2027-03-15")],
    ["2027-03-15, 1/2 inch", resolved("2027-03-15")],
  ]);
});

describe("C7: invalid calendar days", () => {
  run([
    ["2027-02-30", ambiguous("invalid_date")],
    ["2027-13-01", ambiguous("invalid_date")],
    ["2027-00-10", ambiguous("invalid_date")],
    ["2027-01-00", ambiguous("invalid_date")],
    ["2027-04-31", ambiguous("invalid_date")],
    ["0000-01-01", ambiguous("invalid_date")],
    ["February 29, 2027", ambiguous("invalid_date")],
    ["April 31, 2027", ambiguous("invalid_date")],
    ["2100-02-29", ambiguous("invalid_date")],
    ["2000-02-29", resolved("2000-02-29")],
    ["February 29, 2028", resolved("2028-02-29")],
    ["2027-02-28", resolved("2027-02-28")],
  ]);
});

describe("C8: counted offsets from the plant sent date", () => {
  run([
    ["today", resolved("2027-03-15")],
    ["Today", resolved("2027-03-15")],
    ["TODAY", resolved("2027-03-15")],
    ["tomorrow", resolved("2027-03-16")],
    ["Tomorrow", resolved("2027-03-16")],
    ["in 1 day", resolved("2027-03-16")],
    ["in a day", resolved("2027-03-16")],
    ["in 3 days", resolved("2027-03-18")],
    ["IN 3 DAYS", resolved("2027-03-18")],
    ["in three days", resolved("2027-03-18")],
    ["in Twelve days", resolved("2027-03-27")],
    ["in 17 days", resolved("2027-04-01")],
    ["in a week", resolved("2027-03-22")],
    ["in 1 week", resolved("2027-03-22")],
    ["in 2 weeks", resolved("2027-03-29")],
    ["in two weeks", resolved("2027-03-29")],
    ["in TWO weeks", resolved("2027-03-29")],
    ["in 12 weeks", resolved("2027-06-07")],
    ["in twelve weeks", resolved("2027-06-07")],
    ["in one week", resolved("2027-03-22")],
    ["We ship in 2 weeks, thanks", resolved("2027-03-29")],
    // S1: up to 3 digits.
    ["in 100 days", resolved("2027-06-23")],
  ]);

  const words = [
    "one",
    "two",
    "three",
    "four",
    "five",
    "six",
    "seven",
    "eight",
    "nine",
    "ten",
    "eleven",
    "twelve",
  ];
  it.each(words.map((w, i) => [w, i + 1] as const))(
    "word %s means %i days",
    (w, n) => {
      const sent = "2027-03-01T12:00:00-08:00";
      const expected = `2027-03-${String(1 + n).padStart(2, "0")}`;
      expect(parseDate(`in ${w} days`, sent, TZ)).toEqual(resolved(expected));
      expect(parseDate(`in ${String(n)} days`, sent, TZ)).toEqual(
        resolved(expected),
      );
    },
  );

  describe("month ends, year ends, leap days", () => {
    const cases: [string, string, string][] = [
      ["2027-01-31T12:00:00-08:00", "tomorrow", "2027-02-01"],
      ["2027-01-31T12:00:00-08:00", "in 2 weeks", "2027-02-14"],
      ["2027-04-30T12:00:00-07:00", "tomorrow", "2027-05-01"],
      ["2027-12-31T12:00:00-08:00", "tomorrow", "2028-01-01"],
      ["2027-12-31T12:00:00-08:00", "in 1 week", "2028-01-07"],
      ["2027-12-25T12:00:00-08:00", "in 2 weeks", "2028-01-08"],
      ["2027-02-28T12:00:00-08:00", "tomorrow", "2027-03-01"],
      ["2028-02-28T12:00:00-08:00", "tomorrow", "2028-02-29"],
      ["2028-02-29T12:00:00-08:00", "tomorrow", "2028-03-01"],
      ["2028-02-28T12:00:00-08:00", "in 2 days", "2028-03-01"],
      ["2028-02-22T12:00:00-08:00", "in a week", "2028-02-29"],
      ["2028-02-23T12:00:00-08:00", "in a week", "2028-03-01"],
      ["2027-02-22T12:00:00-08:00", "in a week", "2027-03-01"],
      ["2100-02-28T12:00:00-08:00", "tomorrow", "2100-03-01"],
      ["2000-02-28T12:00:00-08:00", "tomorrow", "2000-02-29"],
      ["2027-03-13T12:00:00-08:00", "in 3 days", "2027-03-16"],
      ["2027-11-05T12:00:00-07:00", "in 3 days", "2027-11-08"],
    ];
    it.each(cases)("sent %s, %s gives %s", (sent, quote, expected) => {
      expect(parseDate(quote, sent, TZ)).toEqual(resolved(expected));
    });
  });

  it("uses the plant day, not the offset written in sentAt", () => {
    // 2027-03-16T03:00:00Z is 2027-03-15 20:00 in Vancouver.
    expect(parseDate("today", "2027-03-16T03:00:00Z", TZ)).toEqual(
      resolved("2027-03-15"),
    );
    expect(parseDate("tomorrow", "2027-03-16T03:00:00Z", TZ)).toEqual(
      resolved("2027-03-16"),
    );
    // Written +09:00 on the 16th, but still the 15th in Vancouver.
    expect(parseDate("tomorrow", "2027-03-16T10:00:00+09:00", TZ)).toEqual(
      resolved("2027-03-16"),
    );
    // Same instant in different time zones gives different days.
    expect(parseDate("today", "2027-03-16T03:00:00Z", "Asia/Tokyo")).toEqual(
      resolved("2027-03-16"),
    );
  });
});

describe("S1: offset size and the year 0001-9999 limit", () => {
  // N is 1 to 3 digits; four digits is not a counted offset.
  run([
    ["in 9999 weeks", ambiguous("relative_unresolved")],
    ["in 1000 days", ambiguous("relative_unresolved")],
    ["in 9999 days", ambiguous("relative_unresolved")],
  ]);

  describe("results outside year 0001-9999", () => {
    const end = "9999-12-31T12:00:00-08:00";
    run([["today", resolved("9999-12-31")]], end);
    run(
      [
        ["tomorrow", ambiguous("invalid_date")],
        ["in 1 day", ambiguous("invalid_date")],
        ["in 2 weeks", ambiguous("invalid_date")],
      ],
      end,
    );
    run([["in 100 days", ambiguous("invalid_date")]], "9999-12-01T12:00:00Z");
    run([["in 999 weeks", ambiguous("invalid_date")]], "9999-06-01T12:00:00Z");
    run(
      [
        ["today", resolved("0001-01-01")],
        ["tomorrow", resolved("0001-01-02")],
      ],
      "0001-01-01T12:00:00Z",
    );
  });

  run([
    ["0001-01-01", resolved("0001-01-01")],
    ["9999-12-31", resolved("9999-12-31")],
    ["0000-12-31", ambiguous("invalid_date")],
    ["10000-01-01", ambiguous("no_date")],
  ]);

  it("toPlantDate throws RangeError when the plant day is outside the range", () => {
    // 10000-01-01 in Tokyo.
    expect(() => toPlantDate("9999-12-31T23:59:59Z", "Asia/Tokyo")).toThrow(
      RangeError,
    );
    // 0000-12-31 in Vancouver.
    expect(() => toPlantDate("0001-01-01T00:00:00Z", TZ)).toThrow(RangeError);
    expect(toPlantDate("9999-12-31T23:59:59Z", "UTC")).toBe("9999-12-31");
    expect(toPlantDate("0001-01-01T12:00:00Z", TZ)).toBe("0001-01-01");
  });

  it("parseDate throws RangeError when the plant day is outside the range", () => {
    expect(() =>
      parseDate("2027-03-15", "9999-12-31T23:59:59Z", "Asia/Tokyo"),
    ).toThrow(RangeError);
    expect(() => parseDate("soon", "0001-01-01T00:00:00Z", TZ)).toThrow(
      RangeError,
    );
  });
});

describe("C9: weekdays are ambiguous", () => {
  run([
    ["Friday", ambiguous("weekday")],
    ["this Friday", ambiguous("weekday")],
    ["next Friday", ambiguous("weekday")],
    ["by Fri", ambiguous("weekday")],
    ["FRIDAY", ambiguous("weekday")],
    ["friday", ambiguous("weekday")],
    ["Monday", ambiguous("weekday")],
    ["Mon", ambiguous("weekday")],
    ["Tuesday", ambiguous("weekday")],
    ["tue", ambiguous("weekday")],
    ["Wednesday", ambiguous("weekday")],
    ["WED", ambiguous("weekday")],
    ["Thursday", ambiguous("weekday")],
    ["Thu", ambiguous("weekday")],
    ["Saturday", ambiguous("weekday")],
    ["Sat", ambiguous("weekday")],
    ["Sunday", ambiguous("weekday")],
    ["sun", ambiguous("weekday")],
    ["We will deliver by next Friday", ambiguous("weekday")],
  ]);
});

describe("S3: a weekday attached to a date must match it", () => {
  // 2027-03-15 is a Monday; 2027-03-16 a Tuesday; 2028-02-29 a Tuesday.
  run([
    ["Monday, March 15, 2027", resolved("2027-03-15")],
    ["Mon, March 15, 2027", resolved("2027-03-15")],
    ["Monday March 15 2027", resolved("2027-03-15")],
    ["MONDAY, 15 March 2027", resolved("2027-03-15")],
    ["Monday 2027-03-15", resolved("2027-03-15")],
    ["Monday, 15/03/2027", resolved("2027-03-15")],
    ["Tuesday, 2027-03-16", resolved("2027-03-16")],
    ["Tuesday, February 29, 2028", resolved("2028-02-29")],
    ["Monday, March 15, 2027 (2027-03-15)", resolved("2027-03-15")],
    // Mismatch is invalid_date.
    ["Friday, March 15, 2027", ambiguous("invalid_date")],
    ["Fri, March 15, 2027", ambiguous("invalid_date")],
    ["Friday 2027-03-15", ambiguous("invalid_date")],
    ["Fri 2027-03-15", ambiguous("invalid_date")],
    ["Sunday, 15 March 2027", ambiguous("invalid_date")],
    ["Tuesday, March 15, 2027", ambiguous("invalid_date")],
    ["Wednesday, February 29, 2028", ambiguous("invalid_date")],
    // A weekday that is not attached to the date is a second expression.
    ["Monday or 2027-03-15", ambiguous("multiple_dates")],
    ["Friday, 2027-03-15 or 2027-03-16", ambiguous("multiple_dates")],
    ["next Friday, 2027-03-15", ambiguous("multiple_dates")],
  ]);
});

describe("C10: relative to the order", () => {
  run([
    ["2 weeks ARO", ambiguous("relative_to_order")],
    ["2 weeks aro", ambiguous("relative_to_order")],
    ["3 weeks after receipt of order", ambiguous("relative_to_order")],
    ["2 weeks after order", ambiguous("relative_to_order")],
    ["ARO + 10 days", ambiguous("relative_to_order")],
    ["10 days ARO", ambiguous("relative_to_order")],
    ["Lead time is 2 weeks ARO", ambiguous("relative_to_order")],
  ]);
});

describe("C11: other relative phrases and no date", () => {
  run([
    ["next week", ambiguous("relative_unresolved")],
    ["end of month", ambiguous("relative_unresolved")],
    ["end of March", ambiguous("relative_unresolved")],
    ["early next month", ambiguous("relative_unresolved")],
    ["in 2 months", ambiguous("relative_unresolved")],
    ["in two months", ambiguous("relative_unresolved")],
    ["in 5 business days", ambiguous("relative_unresolved")],
    ["in 5 working days", ambiguous("relative_unresolved")],
    ["within 2 weeks", ambiguous("relative_unresolved")],
    ["2 weeks from now", ambiguous("relative_unresolved")],
    ["ASAP", ambiguous("relative_unresolved")],
    ["asap", ambiguous("relative_unresolved")],
    ["soon", ambiguous("relative_unresolved")],
    ["Next Week", ambiguous("relative_unresolved")],
  ]);

  run([
    ["confirmed, thanks", ambiguous("no_date")],
    ["12.50", ambiguous("no_date")],
    ["PO-12345", ambiguous("no_date")],
    ["", ambiguous("no_date")],
    ["   ", ambiguous("no_date")],
    ["\n\t", ambiguous("no_date")],
    ["1000 pcs", ambiguous("no_date")],
  ]);
});

describe("S2: more relative phrases", () => {
  run([
    ["in about 2 weeks", ambiguous("relative_unresolved")],
    ["in approximately 2 weeks", ambiguous("relative_unresolved")],
    ["about 2 weeks", ambiguous("relative_unresolved")],
    ["mid-March", ambiguous("relative_unresolved")],
    ["mid March", ambiguous("relative_unresolved")],
    ["Mid-March", ambiguous("relative_unresolved")],
    ["yesterday", ambiguous("relative_unresolved")],
    ["Yesterday", ambiguous("relative_unresolved")],
    ["2 weeks", ambiguous("relative_unresolved")],
    ["two weeks", ambiguous("relative_unresolved")],
    ["3 days", ambiguous("relative_unresolved")],
  ]);
});

describe("B1: compound offsets are not a plain offset", () => {
  run([
    ["the day after tomorrow", ambiguous("relative_unresolved")],
    ["day after tomorrow", ambiguous("relative_unresolved")],
    ["2 days after tomorrow", ambiguous("relative_unresolved")],
    ["2 weeks from tomorrow", ambiguous("relative_unresolved")],
    ["a week from tomorrow", ambiguous("relative_unresolved")],
    ["tomorrow + 1 week", ambiguous("relative_unresolved")],
    ["tomorrow + 2 days", ambiguous("relative_unresolved")],
    ["1 week from today", ambiguous("relative_unresolved")],
    ["3 days after today", ambiguous("relative_unresolved")],
    ["today + 2 weeks", ambiguous("relative_unresolved")],
    ["in 2 weeks and 3 days", ambiguous("relative_unresolved")],
    ["in two weeks and three days", ambiguous("relative_unresolved")],
    ["in 1 week, 2 days", ambiguous("relative_unresolved")],
    ["in 2 weeks from the 20th", ambiguous("relative_unresolved")],
    ["in a week or two", ambiguous("relative_unresolved")],
    ["in 2 or 3 weeks", ambiguous("relative_unresolved")],
    ["in 2 to 3 weeks", ambiguous("relative_unresolved")],
    // The plain forms still resolve.
    ["tomorrow", resolved("2027-03-16")],
    ["in 2 weeks", resolved("2027-03-29")],
  ]);
});

describe("B2: an offset applied to a date", () => {
  run([
    ["2027-03-15 + 2 days", ambiguous("relative_unresolved")],
    ["2027-03-15 + 1 week", ambiguous("relative_unresolved")],
    ["3 weeks after 2027-03-15", ambiguous("relative_unresolved")],
    ["10 days after 2027-03-15", ambiguous("relative_unresolved")],
    ["March 15, 2027 + 2 days", ambiguous("relative_unresolved")],
    ["2 days after March 15, 2027", ambiguous("relative_unresolved")],
    ["15/03/2027 + 2 weeks", ambiguous("relative_unresolved")],
  ]);
});

describe("B3: a time of day beside a date", () => {
  run([
    ["2027-03-15 10:00", ambiguous("relative_unresolved")],
    ["2027-03-15 at 10am", ambiguous("relative_unresolved")],
    ["2027-03-15 at 23:00 UTC", ambiguous("relative_unresolved")],
    ["2027-03-15 5pm", ambiguous("relative_unresolved")],
    ["March 15, 2027 at 3pm", ambiguous("relative_unresolved")],
    ["March 15, 2027 10:30", ambiguous("relative_unresolved")],
    ["15/03/2027 14:00", ambiguous("relative_unresolved")],
    ["10:00 on 2027-03-15", ambiguous("relative_unresolved")],
    ["2027-03-15 at 10:00 PST", ambiguous("relative_unresolved")],
  ]);
});

describe("S4: qualifiers make the quote unresolved", () => {
  run([
    ["not tomorrow", ambiguous("relative_unresolved")],
    ["before tomorrow", ambiguous("relative_unresolved")],
    ["until tomorrow", ambiguous("relative_unresolved")],
    ["2027-03-15 or later", ambiguous("relative_unresolved")],
    ["in 2 weeks or later", ambiguous("relative_unresolved")],
    ["the week of 2027-03-15", ambiguous("relative_unresolved")],
    ["not 2027-03-15", ambiguous("relative_unresolved")],
    ["not before 2027-03-15", ambiguous("relative_unresolved")],
    ["before 2027-03-15", ambiguous("relative_unresolved")],
    ["until March 15, 2027", ambiguous("relative_unresolved")],
    ["March 15, 2027 or later", ambiguous("relative_unresolved")],
    ["week of March 15, 2027", ambiguous("relative_unresolved")],
    ["Not Tomorrow", ambiguous("relative_unresolved")],
    // "by" and "after" are not qualifiers.
    ["by March 15, 2027", resolved("2027-03-15")],
    ["by 2027-03-15", resolved("2027-03-15")],
    ["by tomorrow", resolved("2027-03-16")],
    ["after March 15, 2027", resolved("2027-03-15")],
  ]);
});

describe("C12: dates inside sentences", () => {
  run([
    ["We can deliver on March 15, 2027 to your dock", resolved("2027-03-15")],
    ["Ship date: 2027-03-15.", resolved("2027-03-15")],
    ["(2027-03-15)", resolved("2027-03-15")],
    ["Delivery 15/03/2027, dock 4", resolved("2027-03-15")],
    ["Promise date is 15th of March 2027!", resolved("2027-03-15")],
    ["Qty 500 will arrive 2027-03-15 as agreed", resolved("2027-03-15")],
  ]);
});

describe("C13: multiple dates", () => {
  run([
    ["March 15, 2027 or March 22, 2027", ambiguous("multiple_dates")],
    ["2027-03-15 or next Friday", ambiguous("multiple_dates")],
    ["next Friday or 2027-03-15", ambiguous("multiple_dates")],
    ["2027-03-15 and 2027-03-16", ambiguous("multiple_dates")],
    ["2027-03-15 or 2027-02-30", ambiguous("multiple_dates")],
    ["tomorrow or 2027-03-20", ambiguous("multiple_dates")],
    ["March 15, 2027 or in 2 weeks", ambiguous("multiple_dates")],
    ["2027-03-15, 2027-03-16, 2027-03-17", ambiguous("multiple_dates")],
    ["March 15, 2027 (2027-03-15)", resolved("2027-03-15")],
    ["2027-03-15 (March 15, 2027)", resolved("2027-03-15")],
    ["15/03/2027 aka 2027-03-15", resolved("2027-03-15")],
    ["2027-03-15 or 2027-03-15", resolved("2027-03-15")],
  ]);
});

describe("C14: dates glued to letters or digits", () => {
  run([
    ["12027-03-15", ambiguous("no_date")],
    ["x2027-03-15", ambiguous("no_date")],
    ["2027-03-15T10:00:00Z", ambiguous("no_date")],
    ["2027-03-15T10:00:00-08:00", ambiguous("no_date")],
    ["2027-03-155", ambiguous("no_date")],
    ["a15/03/2027", ambiguous("no_date")],
    ["15/03/20271", ambiguous("no_date")],
    ["2027-03-15x", ambiguous("no_date")],
    ["abc2027-03-15def", ambiguous("no_date")],
    // The month and day left over is an expression of its own.
    ["March 15, 20271", ambiguous("no_year")],
  ]);

  it("another expression of its own is still found", () => {
    expect(parseDate("x2027-03-15 but 2027-03-20 works", SENT, TZ)).toEqual(
      resolved("2027-03-20"),
    );
  });
});

describe("B6: attached to any Unicode letter, number, mark or underscore", () => {
  run([
    ["\u0416" + "2027-03-15", ambiguous("no_date")], // Cyrillic before
    ["2027-03-15" + "\u0436", ambiguous("no_date")], // Cyrillic after
    ["\u03b1" + "15 March 2027", ambiguous("no_date")], // Greek before
    ["March 15, 2027" + "\u03b1", ambiguous("no_year")],
    ["2027-03-15_x", ambiguous("no_date")],
    ["_2027-03-15", ambiguous("no_date")],
    ["2027-03-15" + "\u0301", ambiguous("no_date")], // combining acute after
    ["x" + "\u0301" + "2027-03-15", ambiguous("no_date")],
    ["2027-03-15\u0663", ambiguous("no_date")], // Arabic-Indic digit after
    ["2027-03-15\u00b2", ambiguous("no_date")], // superscript two after
    ["\u0416" + "2027-03-15 but 2027-03-20 works", resolved("2027-03-20")],
  ]);
});

describe("C15: ASCII digits, English names, whitespace, NFC", () => {
  run([
    [
      "\uff12\uff10\uff12\uff17-\uff10\uff13-\uff11\uff15",
      ambiguous("no_date"),
    ],
    ["2027-\uff10\uff13-15", ambiguous("no_date")],
    ["March \uff11\uff15, 2027", ambiguous("no_date")],
    [
      "\u0662\u0660\u0662\u0667-\u0660\u0663-\u0661\u0665",
      ambiguous("no_date"),
    ],
    ["15 mars 2027", ambiguous("no_date")],
    ["15 M\u00e4rz 2027", ambiguous("no_date")],
    ["marzo 15, 2027", ambiguous("no_date")],
    ["15 de marzo de 2027", ambiguous("no_date")],
    ["15 janvier 2027", ambiguous("no_date")],
    ["vendredi", ambiguous("no_date")],
    ["Freitag", ambiguous("no_date")],
    ["March   15,   2027", resolved("2027-03-15")],
    ["March\u00a015,\u00a02027", resolved("2027-03-15")],
    ["15\u00a0March\u00a02027", resolved("2027-03-15")],
    ["March\n15,\r\n2027", resolved("2027-03-15")],
    ["March\t15,  2027", resolved("2027-03-15")],
    ["Caf\u00e9 dock: deliver March 15, 2027", resolved("2027-03-15")],
    ["Cafe\u0301 dock: deliver March 15, 2027", resolved("2027-03-15")],
  ]);

  it("NFD and NFC spellings of the same quote give the same result", () => {
    const nfc = "Caf\u00e9 \u2013 2027-03-15";
    const nfd = "Cafe\u0301 \u2013 2027-03-15";
    expect(nfd).not.toBe(nfc);
    expect(parseDate(nfd, SENT, TZ)).toEqual(resolved("2027-03-15"));
    expect(parseDate(nfd, SENT, TZ)).toEqual(parseDate(nfc, SENT, TZ));
  });
});

describe("R2-1: a day range is multiple_dates", () => {
  run([
    ["15-16 March 2027", ambiguous("multiple_dates")],
    ["15/16 March 2027", ambiguous("multiple_dates")],
    ["15 or 16 March 2027", ambiguous("multiple_dates")],
    ["15th-16th March 2027", ambiguous("multiple_dates")],
    ["between 15 and 16 March 2027", ambiguous("multiple_dates")],
    ["2027-03-15/16", ambiguous("multiple_dates")],
    ["2027-03-15-16", ambiguous("multiple_dates")],
    ["2027-03-15 or 16", ambiguous("multiple_dates")],
    // Neighbours: each joiner, ordinals, en dash.
    ["15 \u2013 16 March 2027", ambiguous("multiple_dates")],
    ["15\u201316 March 2027", ambiguous("multiple_dates")],
    ["15 to 16 March 2027", ambiguous("multiple_dates")],
    ["15 & 16 March 2027", ambiguous("multiple_dates")],
    ["15 and 16 March 2027", ambiguous("multiple_dates")],
    ["15th and 16th March 2027", ambiguous("multiple_dates")],
    ["15th or 16th March 2027", ambiguous("multiple_dates")],
    ["2027-03-15 to 16", ambiguous("multiple_dates")],
    ["2027-03-15 and 16", ambiguous("multiple_dates")],
    ["2027-03-15 & 16", ambiguous("multiple_dates")],
    ["2027-03-15 - 16", ambiguous("multiple_dates")],
    ["2027-03-15 \u2013 16", ambiguous("multiple_dates")],
    ["2027-03-15 or 16th", ambiguous("multiple_dates")],
    ["March 15, 2027 or 16", ambiguous("multiple_dates")],
    ["15/03/2027 or 16", ambiguous("multiple_dates")],
    ["Monday, 2027-03-15/16", ambiguous("multiple_dates")],
    // Controls: no bare day joined to the date.
    ["15 March 2027", resolved("2027-03-15")],
    ["2027-03-15, 16 pcs", resolved("2027-03-15")],
    ["2027-03-15 16 pcs", resolved("2027-03-15")],
    ["2027-03-15 (16 pcs)", resolved("2027-03-15")],
  ]);
});

describe("R2-2: two-digit and four-digit year guards", () => {
  run([
    ["March 15 12.50", ambiguous("no_year")],
    ["March 15 30%", ambiguous("no_year")],
    ["March 15 30-40 pcs", ambiguous("no_year")],
    // Neighbours: each follower of a two-digit "year".
    ["March 15 12,50", ambiguous("no_year")],
    ["March 15 30/40", ambiguous("no_year")],
    ["March 15 30.5", ambiguous("no_year")],
    ["15 Mar 12.50", ambiguous("no_year")],
    ["15 Mar 30%", ambiguous("no_year")],
    ["15 Mar 27-28", ambiguous("no_year")],
    // Four-digit number after a year-less date, no comma.
    ["ship March 15 5000 units", ambiguous("no_year")],
    ["March 15 5000", ambiguous("no_year")],
    ["March 15 2027 500", ambiguous("no_year")],
    ["March 15 2027 pcs", ambiguous("no_year")],
    ["ship March 15 1000 pieces", ambiguous("no_year")],
    // Mar 27, 28: comma then a two-digit "year" from 01 to 31.
    ["Mar 27, 28", ambiguous("no_year")],
    ["Mar 27, 01", ambiguous("no_year")],
    ["Mar 27, 31", ambiguous("no_year")],
    ["March 15, 30", ambiguous("no_year")],
    // Controls that keep resolving.
    ["March 15 2027", resolved("2027-03-15")],
    ["March 15 2027.", resolved("2027-03-15")],
    ["ship March 15 2027 please", resolved("2027-03-15")],
    ["March 15, 2027 500 pcs", resolved("2027-03-15")],
    ["March 15 2027, 500 pcs", resolved("2027-03-15")],
    ["15 Mar 27", resolved("2027-03-15")],
  ]);
});

describe("R2-3: an offset with an anchor", () => {
  run([
    // Anchor other than the order: relative_unresolved.
    ["in 2 weeks from now", ambiguous("relative_unresolved")],
    ["in 2 weeks after receipt of payment", ambiguous("relative_unresolved")],
    ["in 10 days after deposit", ambiguous("relative_unresolved")],
    ["in 2 weeks from shipment", ambiguous("relative_unresolved")],
    ["tomorrow after payment", ambiguous("relative_unresolved")],
    // Neighbours.
    ["today after payment", ambiguous("relative_unresolved")],
    ["tomorrow from shipment", ambiguous("relative_unresolved")],
    ["tomorrow upon approval", ambiguous("relative_unresolved")],
    ["tomorrow following approval", ambiguous("relative_unresolved")],
    ["in 3 days following approval", ambiguous("relative_unresolved")],
    ["in 3 days upon receipt of deposit", ambiguous("relative_unresolved")],
    ["in a week from approval", ambiguous("relative_unresolved")],
    ["in two weeks following shipment", ambiguous("relative_unresolved")],
    ["in 2 weeks after payment", ambiguous("relative_unresolved")],
    ["in 5 days from now", ambiguous("relative_unresolved")],
    // Anchor is the order, PO or receipt of order: relative_to_order.
    ["in 2 weeks from order", ambiguous("relative_to_order")],
    ["in 2 weeks from PO", ambiguous("relative_to_order")],
    ["in 2 weeks after order", ambiguous("relative_to_order")],
    ["in 2 weeks after PO", ambiguous("relative_to_order")],
    ["in 2 weeks after receipt of order", ambiguous("relative_to_order")],
    ["in 2 weeks from receipt of order", ambiguous("relative_to_order")],
    ["in 2 weeks following receipt of order", ambiguous("relative_to_order")],
    ["in 2 weeks upon receipt of PO", ambiguous("relative_to_order")],
    ["in 10 days from order", ambiguous("relative_to_order")],
    ["in a week from PO", ambiguous("relative_to_order")],
    ["IN 2 WEEKS FROM ORDER", ambiguous("relative_to_order")],
    // Controls.
    ["in 2 weeks", resolved("2027-03-29")],
    ["tomorrow", resolved("2027-03-16")],
  ]);
});

describe("R2-4: hedged or double offsets", () => {
  run([
    ["in a week or so", ambiguous("relative_unresolved")],
    ["in 2 weeks or so", ambiguous("relative_unresolved")],
    ["in 2 weeks and a half", ambiguous("relative_unresolved")],
    ["in 2 weeks, maybe 3", ambiguous("relative_unresolved")],
    ["tomorrow or the day after", ambiguous("relative_unresolved")],
    ["tomorrow or the next day", ambiguous("relative_unresolved")],
    // Neighbours.
    ["in 3 days or so", ambiguous("relative_unresolved")],
    ["in two weeks or so", ambiguous("relative_unresolved")],
    ["in 2 days, maybe 3", ambiguous("relative_unresolved")],
    ["in a day and a half", ambiguous("relative_unresolved")],
    ["tomorrow or the following day", ambiguous("relative_unresolved")],
    ["Tomorrow or the day after", ambiguous("relative_unresolved")],
    ["today or the day after", ambiguous("relative_unresolved")],
    // Controls.
    ["in a week", resolved("2027-03-22")],
    ["in 2 weeks", resolved("2027-03-29")],
  ]);
});

describe("R2-5: the day or week after a date, prior to a date", () => {
  run([
    ["the day after 2027-03-15", ambiguous("relative_unresolved")],
    ["the week after 2027-03-15", ambiguous("relative_unresolved")],
    ["the following day after 2027-03-15", ambiguous("relative_unresolved")],
    ["prior to 2027-03-15", ambiguous("relative_unresolved")],
    // Neighbours.
    ["the day after March 15, 2027", ambiguous("relative_unresolved")],
    ["the week after March 15, 2027", ambiguous("relative_unresolved")],
    ["the day after 15/03/2027", ambiguous("relative_unresolved")],
    ["day after 2027-03-15", ambiguous("relative_unresolved")],
    ["The Day After 2027-03-15", ambiguous("relative_unresolved")],
    [
      "the following day after March 15, 2027",
      ambiguous("relative_unresolved"),
    ],
    ["prior to March 15, 2027", ambiguous("relative_unresolved")],
    ["prior to tomorrow", ambiguous("relative_unresolved")],
    ["Prior to 2027-03-15", ambiguous("relative_unresolved")],
    // Controls.
    ["after March 15, 2027", resolved("2027-03-15")],
    ["by 2027-03-15", resolved("2027-03-15")],
  ]);
});

describe("R2-6: more times of day beside a date", () => {
  run([
    ["2027-03-15 10 a.m.", ambiguous("relative_unresolved")],
    ["2027-03-15 10 p.m.", ambiguous("relative_unresolved")],
    ["2027-03-15 at noon", ambiguous("relative_unresolved")],
    ["2027-03-15 midnight", ambiguous("relative_unresolved")],
    ["2027-03-15 1700 hrs", ambiguous("relative_unresolved")],
    ["2027-03-15 17h00", ambiguous("relative_unresolved")],
    // Neighbours.
    ["2027-03-15 at 10 a.m.", ambiguous("relative_unresolved")],
    ["2027-03-15 10 A.M.", ambiguous("relative_unresolved")],
    ["2027-03-15 at 3 p.m.", ambiguous("relative_unresolved")],
    ["2027-03-15 noon", ambiguous("relative_unresolved")],
    ["2027-03-15 at midnight", ambiguous("relative_unresolved")],
    ["2027-03-15 at 1700 hrs", ambiguous("relative_unresolved")],
    ["2027-03-15 0800 hrs", ambiguous("relative_unresolved")],
    ["2027-03-15 08h30", ambiguous("relative_unresolved")],
    ["2027-03-15 17h", ambiguous("relative_unresolved")],
    ["March 15, 2027 at noon", ambiguous("relative_unresolved")],
    ["March 15, 2027 10 a.m.", ambiguous("relative_unresolved")],
    ["15/03/2027 1700 hrs", ambiguous("relative_unresolved")],
    ["15 March 2027 at midnight", ambiguous("relative_unresolved")],
    ["noon on 2027-03-15", ambiguous("relative_unresolved")],
    ["midnight 2027-03-15", ambiguous("relative_unresolved")],
    ["by 1700 hrs on 2027-03-15", ambiguous("relative_unresolved")],
    ["10 a.m. on March 15, 2027", ambiguous("relative_unresolved")],
    ["tomorrow at noon", ambiguous("relative_unresolved")],
    ["tomorrow 10 a.m.", ambiguous("relative_unresolved")],
    // Controls.
    ["2027-03-15", resolved("2027-03-15")],
    ["2027-03-15, 1700 pcs", resolved("2027-03-15")],
  ]);
});

describe("R2-7: not by / on / for", () => {
  run([
    ["not by tomorrow", ambiguous("relative_unresolved")],
    ["not by 2027-03-15", ambiguous("relative_unresolved")],
    ["not on 2027-03-15", ambiguous("relative_unresolved")],
    ["not for 2027-03-15", ambiguous("relative_unresolved")],
    ["not on tomorrow", ambiguous("relative_unresolved")],
    ["not for tomorrow", ambiguous("relative_unresolved")],
    ["not by March 15, 2027", ambiguous("relative_unresolved")],
    ["not on March 15, 2027", ambiguous("relative_unresolved")],
    ["not for March 15, 2027", ambiguous("relative_unresolved")],
    ["Not By Tomorrow", ambiguous("relative_unresolved")],
    ["NOT ON 2027-03-15", ambiguous("relative_unresolved")],
    // Controls.
    ["by tomorrow", resolved("2027-03-16")],
    ["on 2027-03-15", resolved("2027-03-15")],
    ["for 2027-03-15", resolved("2027-03-15")],
  ]);
});

describe("R2-8: more qualifiers and negation words", () => {
  run([
    ["no earlier than 2027-03-15", ambiguous("relative_unresolved")],
    ["no earlier than tomorrow", ambiguous("relative_unresolved")],
    ["no earlier than March 15, 2027", ambiguous("relative_unresolved")],
    ["No Earlier Than 2027-03-15", ambiguous("relative_unresolved")],
    ["2027-03-15 at the earliest", ambiguous("relative_unresolved")],
    ["tomorrow at the earliest", ambiguous("relative_unresolved")],
    ["March 15, 2027 at the earliest", ambiguous("relative_unresolved")],
    ["in 2 weeks at the earliest", ambiguous("relative_unresolved")],
    ["2027-03-15 or after", ambiguous("relative_unresolved")],
    ["March 15, 2027 or after", ambiguous("relative_unresolved")],
    ["in 2 weeks or after", ambiguous("relative_unresolved")],
    ["tomorrow or after", ambiguous("relative_unresolved")],
    // Negation words anywhere in the quote.
    ["cannot deliver on 2027-03-15", ambiguous("relative_unresolved")],
    ["CANNOT deliver on 2027-03-15", ambiguous("relative_unresolved")],
    ["can't deliver on March 15, 2027", ambiguous("relative_unresolved")],
    ["won't ship tomorrow", ambiguous("relative_unresolved")],
    ["unable to ship 2027-03-15", ambiguous("relative_unresolved")],
    ["we are not able to ship on 2027-03-15", ambiguous("relative_unresolved")],
    ["2027-03-15 is not possible", ambiguous("relative_unresolved")],
    ["2027-03-15 cannot be met", ambiguous("relative_unresolved")],
    ["ship 2027-03-15, not 2027-03-20", ambiguous("relative_unresolved")],
    ["unable: in 2 weeks", ambiguous("relative_unresolved")],
    // Controls: similar words, no negation; and the required rows.
    ["Notice: ships March 15, 2027", resolved("2027-03-15")],
    ["March 15 2027", resolved("2027-03-15")],
    ["by March 15, 2027", resolved("2027-03-15")],
    ["We can ship March 15, 2027 to your dock", resolved("2027-03-15")],
    ["in 2 weeks", resolved("2027-03-29")],
    ["tomorrow", resolved("2027-03-16")],
  ]);
});

describe("R3-2: more day ranges are multiple_dates", () => {
  run([
    ["15th to the 16th of March 2027", ambiguous("multiple_dates")],
    ["15./16.03.2027", ambiguous("multiple_dates")],
    ["2027-03-15 thru 16", ambiguous("multiple_dates")],
    ["2027-03-15 through 16", ambiguous("multiple_dates")],
    // Neighbours: optional "the", thru/through, case, ordinals.
    ["15 to the 16 March 2027", ambiguous("multiple_dates")],
    ["15th to 16th of March 2027", ambiguous("multiple_dates")],
    ["15th and the 16th of March 2027", ambiguous("multiple_dates")],
    ["15th or the 16th of March 2027", ambiguous("multiple_dates")],
    ["15 thru 16 March 2027", ambiguous("multiple_dates")],
    ["15 through 16 March 2027", ambiguous("multiple_dates")],
    ["15th through the 16th of March 2027", ambiguous("multiple_dates")],
    ["2027-03-15 THRU 16", ambiguous("multiple_dates")],
    ["2027-03-15 Through 16", ambiguous("multiple_dates")],
    ["2027-03-15 thru 16th", ambiguous("multiple_dates")],
    ["2027-03-15 through the 16th", ambiguous("multiple_dates")],
    ["2027-03-15 to the 16th", ambiguous("multiple_dates")],
    ["March 15, 2027 thru 16", ambiguous("multiple_dates")],
    ["March 15, 2027 through 16", ambiguous("multiple_dates")],
    ["15/03/2027 thru 16", ambiguous("multiple_dates")],
    ["ship 15./16.03.2027", ambiguous("multiple_dates")],
    ["01./02.03.2027", ambiguous("multiple_dates")],
    // Controls that keep resolving.
    ["15th of March 2027", resolved("2027-03-15")],
    ["15.03.2027", resolved("2027-03-15")],
    ["2027-03-15 through 16 pcs", resolved("2027-03-15")],
    ["2027-03-15", resolved("2027-03-15")],
  ]);
});

describe("R3-3: n't contractions, never and impossible", () => {
  run([
    ["2027-03-15 isn't possible", ambiguous("relative_unresolved")],
    ["don't ship 2027-03-15", ambiguous("relative_unresolved")],
    ["never 2027-03-15", ambiguous("relative_unresolved")],
    ["2027-03-15 impossible", ambiguous("relative_unresolved")],
    // Curly apostrophe.
    ["2027-03-15 isn\u2019t possible", ambiguous("relative_unresolved")],
    ["don\u2019t ship 2027-03-15", ambiguous("relative_unresolved")],
    ["doesn\u2019t work: 2027-03-15", ambiguous("relative_unresolved")],
    // Other contractions.
    ["doesn't work: 2027-03-15", ambiguous("relative_unresolved")],
    ["2027-03-15 wasn't confirmed", ambiguous("relative_unresolved")],
    ["we couldn't do 2027-03-15", ambiguous("relative_unresolved")],
    ["we wouldn't ship March 15, 2027", ambiguous("relative_unresolved")],
    ["shouldn't be 2027-03-15", ambiguous("relative_unresolved")],
    ["it hasn't shipped, 2027-03-15", ambiguous("relative_unresolved")],
    ["aren't ready until 2027-03-15", ambiguous("relative_unresolved")],
    ["weren't able: tomorrow", ambiguous("relative_unresolved")],
    ["didn't make it, in 2 weeks", ambiguous("relative_unresolved")],
    ["haven't shipped, tomorrow", ambiguous("relative_unresolved")],
    ["DON'T ship 2027-03-15", ambiguous("relative_unresolved")],
    ["Don\u2019t ship tomorrow", ambiguous("relative_unresolved")],
    // never and impossible, other dates and cases.
    ["never ship tomorrow", ambiguous("relative_unresolved")],
    ["Never March 15, 2027", ambiguous("relative_unresolved")],
    ["NEVER 2027-03-15", ambiguous("relative_unresolved")],
    ["March 15, 2027 impossible", ambiguous("relative_unresolved")],
    ["tomorrow is impossible", ambiguous("relative_unresolved")],
    ["Impossible: 2027-03-15", ambiguous("relative_unresolved")],
    ["in 2 weeks impossible", ambiguous("relative_unresolved")],
    // Whole words only: these are not negations.
    ["nevertheless ships 2027-03-15", resolved("2027-03-15")],
    ["Neverland dock, 2027-03-15", resolved("2027-03-15")],
    ["impossibly early 2027-03-15", resolved("2027-03-15")],
    // Controls.
    ["by March 15, 2027", resolved("2027-03-15")],
    ["2027-03-15", resolved("2027-03-15")],
  ]);
});

describe("R3-4: on or after and earliest", () => {
  run([
    ["on or after 2027-03-15", ambiguous("relative_unresolved")],
    ["on or after tomorrow", ambiguous("relative_unresolved")],
    ["2027-03-15 earliest", ambiguous("relative_unresolved")],
    // Neighbours.
    ["on or after March 15, 2027", ambiguous("relative_unresolved")],
    ["On Or After 2027-03-15", ambiguous("relative_unresolved")],
    ["on or after in 2 weeks", ambiguous("relative_unresolved")],
    ["on or after 15/03/2027", ambiguous("relative_unresolved")],
    ["March 15, 2027 earliest", ambiguous("relative_unresolved")],
    ["tomorrow earliest", ambiguous("relative_unresolved")],
    ["in 2 weeks earliest", ambiguous("relative_unresolved")],
    ["earliest 2027-03-15", ambiguous("relative_unresolved")],
    ["earliest tomorrow", ambiguous("relative_unresolved")],
    ["Earliest March 15, 2027", ambiguous("relative_unresolved")],
    ["EARLIEST 2027-03-15", ambiguous("relative_unresolved")],
    ["2027-03-15 earliest possible", ambiguous("relative_unresolved")],
    // Controls: "on" alone is not a qualifier.
    ["on 2027-03-15", resolved("2027-03-15")],
    ["on March 15, 2027", resolved("2027-03-15")],
    ["on tomorrow", resolved("2027-03-16")],
  ]);
});

describe("R3-5: hedge qualifiers", () => {
  run([
    ["around 2027-03-15", ambiguous("relative_unresolved")],
    ["~2027-03-15", ambiguous("relative_unresolved")],
    ["2027-03-15 tentative", ambiguous("relative_unresolved")],
    ["TBC 2027-03-15", ambiguous("relative_unresolved")],
    // around
    ["around March 15, 2027", ambiguous("relative_unresolved")],
    ["around tomorrow", ambiguous("relative_unresolved")],
    ["around in 2 weeks", ambiguous("relative_unresolved")],
    ["Around 2027-03-15", ambiguous("relative_unresolved")],
    ["AROUND 2027-03-15", ambiguous("relative_unresolved")],
    ["2027-03-15 around", ambiguous("relative_unresolved")],
    // approx, approx., approximately
    ["approx 2027-03-15", ambiguous("relative_unresolved")],
    ["approx. 2027-03-15", ambiguous("relative_unresolved")],
    ["Approx. March 15, 2027", ambiguous("relative_unresolved")],
    ["approx tomorrow", ambiguous("relative_unresolved")],
    ["approximately 2027-03-15", ambiguous("relative_unresolved")],
    ["approximately March 15, 2027", ambiguous("relative_unresolved")],
    ["approximately tomorrow", ambiguous("relative_unresolved")],
    ["Approximately 2027-03-15", ambiguous("relative_unresolved")],
    ["2027-03-15 approx", ambiguous("relative_unresolved")],
    ["2027-03-15 approx.", ambiguous("relative_unresolved")],
    ["2027-03-15 approximately", ambiguous("relative_unresolved")],
    // tilde
    ["~ 2027-03-15", ambiguous("relative_unresolved")],
    ["~March 15, 2027", ambiguous("relative_unresolved")],
    ["~tomorrow", ambiguous("relative_unresolved")],
    ["~in 2 weeks", ambiguous("relative_unresolved")],
    ["2027-03-15 ~", ambiguous("relative_unresolved")],
    ["ship ~2027-03-15", ambiguous("relative_unresolved")],
    // tentative, tentatively, TBC
    ["tentative 2027-03-15", ambiguous("relative_unresolved")],
    ["Tentative: March 15, 2027", ambiguous("relative_unresolved")],
    ["tentatively 2027-03-15", ambiguous("relative_unresolved")],
    ["2027-03-15 tentatively", ambiguous("relative_unresolved")],
    ["tentatively tomorrow", ambiguous("relative_unresolved")],
    ["March 15, 2027 tentative", ambiguous("relative_unresolved")],
    ["tomorrow tentative", ambiguous("relative_unresolved")],
    ["in 2 weeks tentative", ambiguous("relative_unresolved")],
    ["2027-03-15 TBC", ambiguous("relative_unresolved")],
    ["tbc 2027-03-15", ambiguous("relative_unresolved")],
    ["TBC March 15, 2027", ambiguous("relative_unresolved")],
    ["TBC tomorrow", ambiguous("relative_unresolved")],
    ["March 15, 2027 (TBC)", ambiguous("relative_unresolved")],
    ["2027-03-15 (tentative)", ambiguous("relative_unresolved")],
    ["in 2 weeks, TBC", ambiguous("relative_unresolved")],
  ]);

  describe("whole words only", () => {
    run([
      ["Notice: ships March 15, 2027", resolved("2027-03-15")],
      ["Tilde dock: ships 2027-03-15", resolved("2027-03-15")],
      ["Tildes: ships 2027-03-15", resolved("2027-03-15")],
      ["aroundabout 2027-03-15", resolved("2027-03-15")],
      ["2027-03-15 aroundabout", resolved("2027-03-15")],
      ["roundabout 2027-03-15", resolved("2027-03-15")],
      ["approximate 2027-03-15", resolved("2027-03-15")],
      ["tentativeness 2027-03-15", resolved("2027-03-15")],
      ["2027-03-15 tentativeness", resolved("2027-03-15")],
      ["TBCD 2027-03-15", resolved("2027-03-15")],
      ["2027-03-15 ATBC", resolved("2027-03-15")],
      ["approxim 2027-03-15", resolved("2027-03-15")],
    ]);
  });

  describe("controls keep resolving", () => {
    run([
      ["by March 15, 2027", resolved("2027-03-15")],
      ["2027-03-15", resolved("2027-03-15")],
      ["March 15, 2027", resolved("2027-03-15")],
      ["in 2 weeks", resolved("2027-03-29")],
    ]);
  });
});

describe("C16: plant date from sentAt", () => {
  it.each([
    ["2027-03-15T02:00:00Z", "2027-03-14"],
    ["2027-03-14T23:30:00-08:00", "2027-03-15"],
    ["2027-03-15T07:30:00Z", "2027-03-15"],
    ["2027-03-14T07:59:59Z", "2027-03-13"],
    ["2027-03-14T08:00:00Z", "2027-03-14"],
    ["2027-03-15T06:59:59Z", "2027-03-14"],
    ["2027-03-15T07:00:00Z", "2027-03-15"],
    ["2027-11-08T07:59:59Z", "2027-11-07"],
    ["2027-11-08T08:00:00Z", "2027-11-08"],
    ["2027-01-01T07:59:59Z", "2026-12-31"],
    ["2027-01-01T08:00:00Z", "2027-01-01"],
    ["2028-03-01T07:59:59Z", "2028-02-29"],
    ["2027-03-15T20:00:00+09:00", "2027-03-15"],
    ["2027-03-16T03:00:00+09:00", "2027-03-15"],
    ["2027-03-15T12:00:00.123Z", "2027-03-15"],
    ["2027-03-15T12:00:00+00:00", "2027-03-15"],
  ])("%s gives %s in America/Vancouver", (sentAt, expected) => {
    expect(toPlantDate(sentAt, TZ)).toBe(expected);
  });

  it("is the same day for the same instant written with different offsets", () => {
    expect(toPlantDate("2027-03-14T23:30:00-08:00", TZ)).toBe(
      toPlantDate("2027-03-15T07:30:00Z", TZ),
    );
  });

  it("follows the given time zone", () => {
    expect(toPlantDate("2027-03-15T02:00:00Z", "Asia/Tokyo")).toBe(
      "2027-03-15",
    );
    expect(toPlantDate("2027-03-15T02:00:00Z", "UTC")).toBe("2027-03-15");
    expect(toPlantDate("2027-03-15T02:00:00Z", "America/Vancouver")).toBe(
      "2027-03-14",
    );
  });
});

describe("C17: invalid sentAt or timeZone throws RangeError", () => {
  const badSentAt = [
    "",
    "not a date",
    "2027-03-15",
    "2027-03-15T10:00:00",
    "2027-03-15 10:00:00Z",
    "2027-02-30T10:00:00Z",
    "2027-13-01T10:00:00Z",
    "2027-03-15T25:00:00Z",
    "2027-03-15T10:61:00Z",
    "March 15, 2027 10:00 PST",
    "1710500000",
  ];
  const badZones = ["", "Not/AZone", "Mars/Olympus", "America/Vancouver "];
  // B5: only an IANA region name (Area/Location) or UTC is a time zone.
  const badZonesB5 = [
    "-08:00",
    "+00:00",
    "+08:00",
    "Z",
    "PST",
    "EST",
    "GMT",
    "EST5EDT",
    "PST8PDT",
  ];

  it.each(badSentAt)("toPlantDate rejects sentAt %j", (s) => {
    expect(() => toPlantDate(s, TZ)).toThrow(RangeError);
  });
  it.each(badSentAt)("parseDate rejects sentAt %j", (s) => {
    expect(() => parseDate("2027-03-15", s, TZ)).toThrow(RangeError);
  });
  it.each([...badZones, ...badZonesB5])(
    "toPlantDate rejects timeZone %j",
    (z) => {
      expect(() => toPlantDate(SENT, z)).toThrow(RangeError);
    },
  );
  it.each([...badZones, ...badZonesB5])(
    "parseDate rejects timeZone %j",
    (z) => {
      expect(() => parseDate("2027-03-15", SENT, z)).toThrow(RangeError);
    },
  );

  it("B5: accepts UTC and region names", () => {
    expect(toPlantDate(SENT, "UTC")).toBe("2027-03-15");
    expect(toPlantDate(SENT, "Asia/Tokyo")).toBe("2027-03-16");
    expect(toPlantDate(SENT, "America/Argentina/Buenos_Aires")).toBe(
      "2027-03-15",
    );
  });

  it("throws even when the quote has no date", () => {
    expect(() => parseDate("", "garbage", TZ)).toThrow(RangeError);
    expect(() => parseDate("soon", SENT, "Not/AZone")).toThrow(RangeError);
    expect(() => parseDate("soon", SENT, "PST")).toThrow(RangeError);
  });
});

describe("C18: determinism, no clock", () => {
  it("returns identical results for identical inputs", () => {
    for (const q of [
      "tomorrow",
      "2027-03-15",
      "03/04/2027",
      "Friday",
      "soon",
      "",
    ]) {
      expect(parseDate(q, SENT, TZ)).toEqual(parseDate(q, SENT, TZ));
    }
    expect(toPlantDate(SENT, TZ)).toBe(toPlantDate(SENT, TZ));
  });

  it("does not read the current time", () => {
    vi.useFakeTimers();
    const quotes = [
      "today",
      "tomorrow",
      "in 2 weeks",
      "March 15, 2027",
      "15 Mar 27",
      "Friday",
    ];
    vi.setSystemTime(new Date("2020-01-01T00:00:00Z"));
    const first = quotes.map((q) => parseDate(q, SENT, TZ));
    const firstPlant = toPlantDate(SENT, TZ);
    vi.setSystemTime(new Date("2035-12-31T23:59:59Z"));
    const second = quotes.map((q) => parseDate(q, SENT, TZ));
    expect(second).toEqual(first);
    expect(toPlantDate(SENT, TZ)).toBe(firstPlant);
    expect(first[0]).toEqual(resolved("2027-03-15"));
  });

  it("does not depend on the process time zone", () => {
    const original = process.env.TZ;
    try {
      process.env.TZ = "Pacific/Auckland";
      expect(toPlantDate("2027-03-15T02:00:00Z", TZ)).toBe("2027-03-14");
      expect(parseDate("today", "2027-03-15T02:00:00Z", TZ)).toEqual(
        resolved("2027-03-14"),
      );
      process.env.TZ = "Asia/Tokyo";
      expect(toPlantDate("2027-03-15T02:00:00Z", TZ)).toBe("2027-03-14");
    } finally {
      if (original === undefined) delete process.env.TZ;
      else process.env.TZ = original;
    }
  });
});

// T4b date-phrase hardening (docs/tasks/date-hardening.md). Every row pins its
// exact reason. Non-ASCII characters are built from char codes.
const PLUS_MINUS = String.fromCharCode(0xb1);
const FULLWIDTH_QUESTION = String.fromCharCode(0xff1f);
const unresolved = ambiguous("relative_unresolved");
const multiple = ambiguous("multiple_dates");

describe("T4b C1: a bare number offset after a date or offset", () => {
  run([
    ["tomorrow + 1", unresolved],
    ["tomorrow +1", unresolved],
    ["tomorrow - 1", unresolved],
    ["today + 1", unresolved],
    ["2027-03-15 + 1", unresolved],
    ["2027-03-15+1", unresolved],
    ["2027-03-15 +1d", unresolved],
    ["2027-03-15 - 1", unresolved],
    ["in 2 days + 1", unresolved],
    ["TOMORROW + 1", unresolved],
  ]);
  describe("T4b R1-2: a minus number of any length after today, tomorrow or an offset", () => {
    run([
      ["today-1", unresolved],
      ["tomorrow-1", unresolved],
      ["today - 14", unresolved],
      ["tomorrow - 10", unresolved],
      ["tomorrow -10", unresolved],
      ["in 2 weeks -10", unresolved],
      // `2027-03-15 - 16` (single-digit limit after a date) is pinned in R2-1.
    ]);
  });
});

describe("T4b C2: a list of days sharing one month and year", () => {
  // `2027-03-15 & 16` is already pinned in R2-1; `2027-03-15 & 1/2 pallet`
  // is pinned below (T4b R1-1).
  run([
    ["15, 16 March 2027", multiple],
    ["15th, 16th March 2027", multiple],
    ["15, or 16 March 2027", multiple],
    ["15 + 16 March 2027", multiple],
    ["15 and/or 16 March 2027", multiple],
    ["2027-03-15, 16", multiple],
    ["2027-03-15, or 16", multiple],
    ["2027-03-15, and 16", multiple],
    ["March 15, 2027, or 16", multiple],
    ["2027-03-15 and/or 16", multiple],
    ["2027-03-15..16", multiple],
    ["15 /or 16 March 2027", multiple],
    ["15 AND/OR 16 March 2027", multiple],
    ["March 15, 2027, to your dock", resolved("2027-03-15")],
  ]);
  describe("T4b R1-4: spacing variants of the list joiners", () => {
    run([
      ["15 , 16 March 2027", multiple],
      ["15 ,or 16 March 2027", multiple],
      ["2027-03-15 ,16", multiple],
      ["2027-03-15 , 16", multiple],
      ["15 and / or 16 March 2027", multiple],
    ]);
  });
  describe("T4b R1-1: every older joiner keeps multiple_dates before a fraction or decimal", () => {
    run([
      ["2027-03-15 or 16/17", multiple],
      ["2027-03-15 & 1/2 pallet", multiple],
      ["2027-03-15 to 1.5 pallets", multiple],
      ["March 15, 2027 & 1/2", multiple],
      ["2027-03-15 through 16/17", multiple],
      ["15/03/2027 to 16/17", multiple],
      ["2027-03-15/16/17", multiple],
      // `2027-03-15, 1/2 inch` (fraction guard on the comma joiners) is pinned in the existing row near line 208.
    ]);
  });
});

describe("T4b C3: negation and exclusion words", () => {
  run([
    ["no, 2027-03-15", unresolved],
    ["No 2027-03-15", unresolved],
    ["2027-03-15 no", unresolved],
    ["2027-03-15 instead of 2027-03-22", unresolved],
    ["2027-03-15 rather than tomorrow", unresolved],
    ["everything except 2027-03-15", unresolved],
    ["excluding 2027-03-15", unresolved],
    ["other than 2027-03-15", unresolved],
    ["2027-03-15 cancelled", unresolved],
    ["2027-03-15 canceled", unresolved],
    ["tomorrow CANCELLED", unresolved],
    ["March 15, 2027 EXCEPT the rest", unresolved],
  ]);
  describe("longer words are unaffected", () => {
    run([
      ["November 15, 2027", resolved("2027-11-15")],
      ["note 2027-03-15", resolved("2027-03-15")],
      ["notice 2027-03-15", resolved("2027-03-15")],
      ["nothing 2027-03-15", resolved("2027-03-15")],
      ["2027-03-15 cancellation", resolved("2027-03-15")],
    ]);
  });
});

describe("T4b C4: week-start and week-end forms", () => {
  run([
    ["wk of 2027-03-15", unresolved],
    ["w/c 2027-03-15", unresolved],
    ["week commencing 2027-03-15", unresolved],
    ["week beginning March 15, 2027", unresolved],
    ["week 2027-03-15", unresolved],
    ["wk 2027-03-15", unresolved],
    ["w/c tomorrow", unresolved],
    ["week ending 2027-03-15", unresolved],
    ["w/e 2027-03-15", unresolved],
    ["W/E 2027-03-15", unresolved],
    ["Week Ending March 15, 2027", unresolved],
    ["w/e tomorrow", unresolved],
  ]);
  describe("T4b R1-5: hyphenated and spaced forms", () => {
    run([
      ["week-ending 2027-03-15", unresolved],
      ["week-commencing 2027-03-15", unresolved],
      ["week-beginning 2027-03-15", unresolved],
      ["w / c 2027-03-15", unresolved],
      ["w / e 2027-03-15", unresolved],
    ]);
  });
});

describe("T4b C5: more hedges", () => {
  // `in about 2 weeks` is already pinned in C11 / S2.
  run([
    ["about 2027-03-15", unresolved],
    ["roughly tomorrow", unresolved],
    ["circa March 15, 2027", unresolved],
    ["ca. 2027-03-15", unresolved],
    ["c. 2027-03-15", unresolved],
    ["est. 2027-03-15", unresolved],
    ["estimated 2027-03-15", unresolved],
    ["maybe 2027-03-15", unresolved],
    ["possibly 2027-03-15", unresolved],
    ["perhaps 2027-03-15", unresolved],
    ["probably 2027-03-15", unresolved],
    ["hopefully 2027-03-15", unresolved],
    ["2027-03-15?", unresolved],
    ["2027-03-15 ?", unresolved],
    ["+/- 2027-03-15", unresolved],
    ["2027-03-15 +/- 2 days", unresolved],
    [`${PLUS_MINUS} 2027-03-15`, unresolved],
    [`2027-03-15 ${PLUS_MINUS} 2 days`, unresolved],
    ["ABOUT 2027-03-15", unresolved],
    ["item c. ships 2027-03-15", resolved("2027-03-15")],
  ]);
  describe("T4b R1-3: c., ca. and est. directly before a date", () => {
    run([
      ["c.2027-03-15", unresolved],
      ["ca.2027-03-15", unresolved],
      ["est.2027-03-15", unresolved],
      ["c.March 15, 2027", unresolved],
    ]);
  });
  describe("T4b R1-7: a question mark directly after a date or offset", () => {
    run([
      ["2027-03-15? Thanks", unresolved],
      ["2027-03-15?)", unresolved],
      ["2027-03-15 (?)", unresolved],
      [`2027-03-15${FULLWIDTH_QUESTION}`, unresolved],
      [`2027-03-15${FULLWIDTH_QUESTION} Thanks`, unresolved],
      [`tomorrow${FULLWIDTH_QUESTION}`, unresolved],
      ["tomorrow? Thanks", unresolved],
    ]);
  });
});

describe("T4b C6: time words next to a date or offset", () => {
  run([
    ["2027-03-15 EOD", unresolved],
    ["tomorrow COB", unresolved],
    ["2027-03-15 end of day", unresolved],
    ["2027-03-15 close of business", unresolved],
    ["2027-03-15 morning", unresolved],
    ["2027-03-15 afternoon", unresolved],
    ["2027-03-15 evening", unresolved],
    ["tonight 2027-03-15", unresolved],
    ["tomorrow at 10", unresolved],
    ["2027-03-15 at 10", unresolved],
    ["2027-03-15 at 10:30", unresolved],
    ["2027-03-15 by 5pm", unresolved],
    ["tomorrow by 5pm", unresolved],
    ["eod tomorrow", unresolved],
    ["March 15, 2027 Morning", unresolved],
  ]);
  describe("T4b R1-6: at N and by N before the start of a date is not a time", () => {
    run([
      ["by 15 March 2027", resolved("2027-03-15")],
      ["by 15/03/2027", resolved("2027-03-15")],
      ["at 15 March 2027", resolved("2027-03-15")],
      ["by 15th March 2027", resolved("2027-03-15")],
      ["by 15 Mar 2027", resolved("2027-03-15")],
      ["by 5pm 2027-03-15", unresolved],
      ["at 10 tomorrow", unresolved],
      ["tomorrow at 10:30", unresolved],
    ]);
  });
});

describe("T4b C7: words that mark an old or replaced date", () => {
  run([
    ["2027-03-15 was the original", unresolved],
    ["2027-03-15 were", unresolved],
    ["originally 2027-03-15", unresolved],
    ["previously promised 2027-03-15", unresolved],
    ["formerly 2027-03-15", unresolved],
    ["moved from 2027-03-15", unresolved],
    ["delayed from 2027-03-15", unresolved],
    ["changed from 2027-03-15", unresolved],
    ["pushed from 2027-03-15", unresolved],
    ["slipped from 2027-03-15", unresolved],
    ["Moved From March 15, 2027", unresolved],
    ["2027-03-15 instead of tomorrow", unresolved],
  ]);
});

describe("T4b C8: a count of time after the PO", () => {
  // `in 2 weeks after PO` is already pinned in R2-3.
  const toOrder = ambiguous("relative_to_order");
  run([
    ["2 weeks after PO", toOrder],
    ["2 weeks after the PO", toOrder],
    ["3 days after PO date", toOrder],
    ["2 weeks from PO", toOrder],
    ["2 months after PO", toOrder],
    ["2 WEEKS AFTER PO", toOrder],
    ["2 weeks ARO + 1", toOrder],
  ]);
});

describe("T4b C9: nothing that resolved starts to resolve differently", () => {
  run([
    ["abouts 2027-03-15", resolved("2027-03-15")],
    ["waste 2027-03-15", resolved("2027-03-15")],
    ["2027-03-15 waste", resolved("2027-03-15")],
    ["morningside 2027-03-15", resolved("2027-03-15")],
    ["2027-03-15 estimate", resolved("2027-03-15")],
    ["nonstop 2027-03-15", resolved("2027-03-15")],
    ["exceptional 2027-03-15", resolved("2027-03-15")],
    ["cobalt 2027-03-15", resolved("2027-03-15")],
  ]);
  // The plain rows that resolve today (`2027-03-15`, `March 15, 2027`,
  // `We can deliver on March 15, 2027 to your dock`, `tomorrow`, `in 2 weeks`)
  // are already pinned in C1, C2, C8, C12 and R3-5.
});

describe("T4b C10: purity, linear time, no date stays no_date", () => {
  run([
    ["no problem", ambiguous("no_date")],
    ["maybe", ambiguous("no_date")],
    ["cancelled", ambiguous("no_date")],
    ["except that", ambiguous("no_date")],
  ]);

  it("parses a 100,000-character quote of listed words in linear time", () => {
    const words = "no maybe about except instead of cancelled was EOD ";
    const noDate = words.repeat(2000);
    const withDate = `2027-03-15 ${noDate}`;
    expect(noDate.length).toBeGreaterThanOrEqual(100_000);
    let start = performance.now();
    expect(parseDate(noDate, SENT, TZ)).toEqual(ambiguous("no_date"));
    expect(performance.now() - start).toBeLessThan(1000);
    start = performance.now();
    expect(parseDate(withDate, SENT, TZ)).toEqual(unresolved);
    expect(performance.now() - start).toBeLessThan(1000);
  });

  it("parses a 100,000-character day list in linear time", () => {
    // No two days sit next to the month, so there is no date at all.
    const noMonthPair = `${"15, ".repeat(25_000)}March 2027`;
    expect(noMonthPair.length).toBeGreaterThanOrEqual(100_000);
    let start = performance.now();
    expect(parseDate(noMonthPair, SENT, TZ)).toEqual(ambiguous("no_date"));
    expect(performance.now() - start).toBeLessThan(1000);
    // A real day list: the last two days share the month and year.
    const realList = `${"15, ".repeat(25_000)}16 March 2027`;
    expect(realList.length).toBeGreaterThanOrEqual(100_000);
    start = performance.now();
    expect(parseDate(realList, SENT, TZ)).toEqual(multiple);
    expect(performance.now() - start).toBeLessThan(1000);
  });

  it("keeps no state between calls", () => {
    const quotes = [
      "tomorrow + 1",
      "week ending 2027-03-15",
      "2027-03-15",
      "no problem",
      "15, 16 March 2027",
      "in 2 weeks",
    ];
    const forward = quotes.map((q) => parseDate(q, SENT, TZ));
    const backward = [...quotes]
      .reverse()
      .map((q) => parseDate(q, SENT, TZ))
      .reverse();
    expect(backward).toEqual(forward);
  });
});

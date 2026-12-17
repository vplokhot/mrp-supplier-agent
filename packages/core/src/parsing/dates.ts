import { isIsoDate } from "./iso-date.js";

export type DateAmbiguity =
  | "no_date"
  | "no_year"
  | "day_month_swappable"
  | "invalid_date"
  | "weekday"
  | "relative_to_order"
  | "relative_unresolved"
  | "multiple_dates";

export type DateParse =
  | { status: "resolved"; date: string }
  | { status: "ambiguous"; reason: DateAmbiguity };

const SENT_AT =
  /^([0-9]{4}-[0-9]{2}-[0-9]{2})T([0-9]{2}):([0-9]{2}):([0-9]{2})(?:\.[0-9]+)?(Z|[+-][0-9]{2}:[0-9]{2})$/;

const TIME_ZONE = /^(?:UTC|[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+)+)$/;

function pad(n: number, width: number): string {
  return String(n).padStart(width, "0");
}

/** The calendar day of `sentAt` in the plant time zone. Throws RangeError on bad input. */
export function toPlantDate(sentAt: string, timeZone: string): string {
  if (!TIME_ZONE.test(timeZone)) {
    throw new RangeError(`timeZone is not an IANA region name or UTC`);
  }
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    calendar: "gregory",
    numberingSystem: "latn",
    era: "short",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });

  const m = SENT_AT.exec(sentAt);
  if (!m) throw new RangeError(`sentAt is not an ISO 8601 time with offset`);
  const datePart = m[1] ?? "";
  const hour = Number(m[2]);
  const minute = Number(m[3]);
  const second = Number(m[4]);
  const offset = m[5] ?? "";
  if (!isIsoDate(datePart) || hour > 23 || minute > 59 || second > 59) {
    throw new RangeError(`sentAt is not a real instant`);
  }

  let offsetMinutes = 0;
  if (offset !== "Z") {
    const oh = Number(offset.slice(1, 3));
    const om = Number(offset.slice(4, 6));
    if (oh > 23 || om > 59) throw new RangeError(`sentAt has a bad offset`);
    offsetMinutes = (oh * 60 + om) * (offset.startsWith("-") ? -1 : 1);
  }

  const local = new Date(0);
  local.setUTCFullYear(
    Number(datePart.slice(0, 4)),
    Number(datePart.slice(5, 7)) - 1,
    Number(datePart.slice(8, 10)),
  );
  local.setUTCHours(hour, minute, second, 0);
  const instant = new Date(local.getTime() - offsetMinutes * 60_000);

  const parts = formatter.formatToParts(instant);
  const part = (type: string): number =>
    Number(parts.find((p) => p.type === type)?.value);
  const era = parts.find((p) => p.type === "era")?.value ?? "";
  const date = `${pad(part("year"), 4)}-${pad(part("month"), 2)}-${pad(part("day"), 2)}`;
  if (/^b/i.test(era) || !isIsoDate(date)) {
    throw new RangeError(`the plant date is outside years 0001-9999`);
  }
  return date;
}

function addDays(isoDate: string, days: number): string {
  const d = new Date(0);
  d.setUTCFullYear(
    Number(isoDate.slice(0, 4)),
    Number(isoDate.slice(5, 7)) - 1,
    Number(isoDate.slice(8, 10)) + days,
  );
  return `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1, 2)}-${pad(d.getUTCDate(), 2)}`;
}

const WORD = "[\\p{L}\\p{N}\\p{M}_]";

function rx(source: string, fragment = false): RegExp {
  const behind = fragment ? "(?<![0-9][-/.])" : "";
  const ahead = fragment ? "(?![-/.][0-9])" : "";
  return new RegExp(
    `(?<!${WORD})${behind}(?:${source})(?!${WORD})${ahead}`,
    "giu",
  );
}

const MONTH_KEYS = [
  "jan",
  "feb",
  "mar",
  "apr",
  "may",
  "jun",
  "jul",
  "aug",
  "sep",
  "oct",
  "nov",
  "dec",
];
const MONTH =
  "january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec";
const MONTH_MAX_DAY = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const NUMBER_WORDS = [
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
const WORDS = NUMBER_WORDS.join("|");
// Offsets that resolve: 1 to 3 digits, "a", or one to twelve.
const NUM = `[0-9]{1,3}|a|${WORDS}`;
// Any count, for phrases that never resolve.
const NUM_ANY = `[0-9]+|a|${WORDS}`;
const NUM_NO_A = `[0-9]+|${WORDS}`;
const UNIT = "(?:day|week)s?";
const UNIT_ANY = "(?:(?:business|working) )?(?:day|week|month|year)s?";
const ORD = "(?:st|nd|rd|th)?";
// A two-digit year counts only when it ends the expression (B4, R2-2): not
// before another word or number, "12.50", "30/40", "30-40" or "30%".
const YEAR2 = "[0-9]{2}(?! [\\p{L}\\p{N}])(?![.,/-][0-9])(?!%)";
const YEAR = `[0-9]{4}|${YEAR2}`;
// "Month D, YY": a two-digit year 01-31 after a comma is more likely a day.
const YEAR_AFTER_COMMA = `[0-9]{4}|(?:00|3[2-9]|[4-9][0-9])(?! [\\p{L}\\p{N}])(?![.,/-][0-9])(?!%)`;
// "Month D YYYY" without a comma: a 19xx or 20xx year that is not followed by
// another number or a quantity word ("March 15 5000 units").
const QUANTITY_WORD = "pcs|pc|pieces|piece|units|unit|ea|each|items|item|qty";
const YEAR_NO_COMMA = `(?:19|20)[0-9]{2}(?! [0-9])(?! (?:${QUANTITY_WORD})(?![\\p{L}\\p{N}_]))|${YEAR2}`;
// A bare day of the month, and the words or marks that join two days (R2-1).
const DAY = "(?:3[01]|[12][0-9]|0?[1-9])";
const JOIN = "(?: ?[-–/&] ?| (?:or|and|to|thru|through) (?:the )?)";
// T4b C2, R1-4: list joiners (", ", ", or", "+", "and/or", "/or", "..").
const LIST_JOIN =
  "(?: ?\\+ ?| ?, ?(?:(?:or|and) )?| and ?/ ?or | ?/or | ?\\.\\. ?)";
const WEEKDAY =
  "monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|wed|thu|fri|sat|sun";
const WEEKDAY_KEYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
// A weekday directly attached to a date (S3), but not "next Friday, ...".
const WD_PREFIX = `(?:(?<!(?:this|next) )(?<wd>${WEEKDAY}),? )?`;

const BEFORE_QUALIFIER =
  /(?<![\p{L}\p{N}_])(?:not|before|until|week of|no earlier than|prior to)\s+$/iu;
const AFTER_QUALIFIER =
  /^\s+(?:or later|or after|at the earliest)(?![\p{L}\p{N}_])/iu;

function monthNumber(name: string): number {
  return MONTH_KEYS.indexOf(name.slice(0, 3).toLowerCase()) + 1;
}

function countOf(word: string): number {
  const lower = word.toLowerCase();
  if (lower === "a") return 1;
  const idx = NUMBER_WORDS.indexOf(lower);
  return idx >= 0 ? idx + 1 : Number(lower);
}

function fullYear(digits: string): number {
  return digits.length === 2 ? 2000 + Number(digits) : Number(digits);
}

function weekdayOf(isoDate: string): string {
  const d = new Date(0);
  d.setUTCFullYear(
    Number(isoDate.slice(0, 4)),
    Number(isoDate.slice(5, 7)) - 1,
    Number(isoDate.slice(8, 10)),
  );
  return WEEKDAY_KEYS[d.getUTCDay()] ?? "";
}

function fromParts(year: number, month: number, day: number): DateParse {
  const date = `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`;
  return isIsoDate(date)
    ? { status: "resolved", date }
    : { status: "ambiguous", reason: "invalid_date" };
}

function amb(reason: DateAmbiguity): DateParse {
  return { status: "ambiguous", reason };
}

function numericWithYear(a: number, b: number, year: number): DateParse {
  if (a > 12 && b > 12) return amb("invalid_date");
  if (a > 12) return fromParts(year, b, a);
  if (b > 12) return fromParts(year, a, b);
  if (a === 0 || b === 0) return amb("invalid_date");
  if (a !== b) return amb("day_month_swappable");
  return fromParts(year, a, b);
}

function plausibleMonthDay(month: number, day: number): boolean {
  return (
    month >= 1 &&
    month <= 12 &&
    day >= 1 &&
    day <= (MONTH_MAX_DAY[month - 1] ?? 0)
  );
}

// Date expressions without capture groups, for compound phrases (B1, B2).
const ISO_SRC = "[0-9]{4}-[0-9]{2}-[0-9]{2}";
const MDY_SRC = `(?:${MONTH}) [0-9]{1,2}${ORD}(?:, ?| )(?:[0-9]{4}|[0-9]{2})`;
const DMY_SRC = `[0-9]{1,2}${ORD}(?: of | |-)(?:${MONTH})(?:,? |-)(?:[0-9]{4}|[0-9]{2})`;
const NUMERIC_SRC = `[0-9]{1,2}(?:/[0-9]{1,2}/|-[0-9]{1,2}-|\\.[0-9]{1,2}\\.)(?:[0-9]{4}|[0-9]{2})`;
// The same shapes with a four-digit year only, for a day joined after a date.
const FOUR_YEAR_DATE = [MDY_SRC, DMY_SRC, NUMERIC_SRC]
  .map((src) => src.replace("(?:[0-9]{4}|[0-9]{2})", "[0-9]{4}"))
  .join("|");
const ANCHOR = `(?:${ISO_SRC}|${MDY_SRC}|${DMY_SRC}|${NUMERIC_SRC}|today|tomorrow)`;

interface Found {
  key: string;
  parse: DateParse;
}

export function parseDate(
  quote: string,
  sentAt: string,
  timeZone: string,
): DateParse {
  const plantDate = toPlantDate(sentAt, timeZone);

  let text = quote.normalize("NFC").replace(/\s+/g, " ").trim();
  const hasTime = rx(
    [
      "[0-9]{1,2}:[0-9]{2}(?::[0-9]{2})?(?: ?(?:am|pm))?",
      "[0-9]{1,2} ?(?:am|pm|[ap]\\.m\\.)",
      "noon|midnight",
      // R2-6: 24-hour forms such as "1700 hrs" and "17h00".
      "[0-9]{4} ?hrs?",
      "[0-9]{1,2}h(?:[0-9]{2})?",
    ].join("|"),
  ).test(text);
  // R2-8, R3-3, R3-4, R3-5: negations, qualifiers and hedges, whole words only.
  const hasNegation = rx(
    [
      "not|cannot|unable|never|impossible",
      "[\\p{L}]+n['’]t",
      "on or after|earliest",
      "around|approx\\.?|approximately|tentative|tentatively|tbc",
      // T4b C3: negation and exclusion.
      "no|instead of|rather than|except|excluding|other than|cancelled|canceled",
      // T4b C4: week-start and week-end forms.
      `wk|w ?/ ?c|w ?/ ?e|week[- ](?:commencing|beginning|ending)|week(?= ?(?:[0-9]|${MONTH}|today|tomorrow)(?![\\p{L}]))`,
      // T4b C5: more hedges. "c." counts only directly before a date.
      `about|roughly|circa|ca\\.|est\\.|estimated|maybe|possibly|perhaps|probably|hopefully|c\\.(?= ?(?:[0-9]|${MONTH}|today|tomorrow))`,
      // T4b C6: time words.
      "eod|cob|end of day|close of business|morning|afternoon|evening|tonight",
      // R1-6: not when the number starts a date.
      `(?:at|by) [0-9]{1,2}(?::[0-9]{2})?(?!(?: of | |-)(?:${MONTH})(?!${WORD}))(?![/.-][0-9])`,
      // T4b C7: an old or replaced date.
      "was|were|previously|originally|formerly|(?:moved|delayed|changed|pushed|slipped) from",
    ].join("|"),
  ).test(text);
  // R1-3: "c.", "ca." and "est." directly before a date, with no space.
  const hasDirectHedge = new RegExp(
    `(?<!${WORD})(?:c|ca|est)\\.(?=[0-9]|(?:${MONTH}|today|tomorrow)(?!${WORD}))`,
    "iu",
  ).test(text);
  const hasTilde =
    hasDirectHedge ||
    text.includes("~") ||
    text.includes(String.fromCharCode(0xb1)) ||
    text.includes("+/-") ||
    text.endsWith("?");
  // R1-7: a "?" (ASCII or fullwidth) directly after a date or offset.
  const QUESTION_AFTER = new RegExp(
    `^ ?\\(?[?${String.fromCharCode(0xff1f)}]`,
    "u",
  );
  const seen = { questioned: false };
  const found: Found[] = [];
  const monthDayEnds: number[] = [];

  const scan = (
    pattern: RegExp,
    handler: (m: RegExpMatchArray) => DateParse | null,
  ): void => {
    for (const m of [...text.matchAll(pattern)]) {
      let parse = handler(m);
      if (!parse) continue;
      const start = m.index;
      const end = start + m[0].length;
      if (QUESTION_AFTER.test(text.slice(end))) seen.questioned = true;
      if (parse.status === "resolved") {
        const wd = m.groups?.wd;
        if (wd && weekdayOf(parse.date) !== wd.slice(0, 3).toLowerCase()) {
          // S3: the weekday does not match the date.
          parse = amb("invalid_date");
        } else if (
          BEFORE_QUALIFIER.test(text.slice(0, start)) ||
          AFTER_QUALIFIER.test(text.slice(end))
        ) {
          // S4: "not", "before", "until", "or later", "week of".
          parse = amb("relative_unresolved");
        }
      }
      const key =
        parse.status === "resolved"
          ? `r:${parse.date}`
          : `a:${m[0].toLowerCase()}`;
      found.push({ key, parse });
      text =
        text.slice(0, start) + "\u0001".repeat(m[0].length) + text.slice(end);
    }
  };
  const g = (m: RegExpMatchArray, name: string): string =>
    m.groups?.[name] ?? "";
  const offset = (days: number): DateParse => {
    const date = addDays(plantDate, days);
    return isIsoDate(date) ? { status: "resolved", date } : amb("invalid_date");
  };

  // B1, B2: compound offsets and offsets applied to a date.
  scan(
    rx(
      [
        "(?:the )?day after tomorrow",
        `(?:${NUM_ANY}) ${UNIT} (?:after|from|before) ${ANCHOR}`,
        `${ANCHOR} ?\\+ ?(?:${NUM_ANY}) ${UNIT}`,
        `in (?:${NUM_ANY}) ${UNIT}(?:,? and |, | from )(?:${NUM_NO_A}) ${UNIT}`,
        `in (?:${NUM_ANY}) ${UNIT} from the [0-9]{1,2}(?:st|nd|rd|th)`,
        `in (?:${NUM_ANY}) ${UNIT} (?:or|to) (?:${NUM_NO_A})(?: ${UNIT})?`,
        `in (?:${NUM_ANY}) (?:or|to) (?:${NUM_NO_A}) ${UNIT}`,
        // R2-4: hedged or double offsets.
        `in (?:${NUM_ANY}) ${UNIT}(?: or so| and a half|,? maybe (?:${NUM_NO_A}))`,
        "(?:today|tomorrow) or the (?:day after|next day|following day)",
        // R2-5: the day or week after a date.
        `(?:the )?(?:following )?(?:day|week) after ${ANCHOR}`,
        // T4b C1: a bare number offset after a date or an offset.
        `(?:${ANCHOR}|in (?:${NUM_ANY}) ${UNIT})(?: ?\\+ ?[0-9]+| - ?[0-9](?![0-9]))(?:d|days?)?`,
        // R1-2: after today, tomorrow or an offset a minus number of any length.
        `(?:today|tomorrow|in (?:${NUM_ANY}) ${UNIT}) ?- ?[0-9]+(?:d|days?)?`,
      ].join("|"),
    ),
    () => amb("relative_unresolved"),
  );

  // R2-3: an offset with an anchor. The order is relative_to_order.
  const OFFSET_HEAD = `(?:in (?:${NUM_ANY}) ${UNIT_ANY}|today|tomorrow) (?:from|after|following|upon)`;
  scan(rx(`${OFFSET_HEAD} (?:receipt of )?(?:the )?(?:order|po)`), () =>
    amb("relative_to_order"),
  );
  scan(rx(OFFSET_HEAD), () => amb("relative_unresolved"));

  // R2-1: a day range is more than one date.
  const range = (): DateParse => amb("multiple_dates");
  scan(
    rx(
      `${DAY}${ORD}(?:${JOIN}|${LIST_JOIN})${DAY}${ORD}(?: of | |-)(?:${MONTH})`,
    ),
    range,
  );
  // R3-2: "15./16.03.2027".
  scan(rx(`${DAY}\\. ?/ ?${DAY}\\.[0-9]{1,2}\\.(?:[0-9]{4}|[0-9]{2})`), range);
  // A quantity after the joined number ("2027-03-15 through 16 pcs") is not a day.
  const NOT_QTY = `(?! (?:${QUANTITY_WORD})(?![\\p{L}\\p{N}_]))`;
  // R1-1: only the list joiners refuse a following "/" or "." and a digit.
  const LIST_NOT_QTY = `(?![/.][0-9])${NOT_QTY}`;
  scan(
    rx(
      `${ISO_SRC}(?:(?:\\.|${JOIN})${DAY}${ORD}${NOT_QTY}|${LIST_JOIN}${DAY}${ORD}${LIST_NOT_QTY})`,
    ),
    range,
  );
  scan(
    rx(
      `(?:${FOUR_YEAR_DATE})(?:${JOIN}${DAY}${ORD}${NOT_QTY}|${LIST_JOIN}${DAY}${ORD}${LIST_NOT_QTY})`,
    ),
    range,
  );

  // C1, C7: ISO dates. A date followed directly by "-", "/" or "." and a digit
  // is not a date (R2-1).
  scan(
    rx(
      `${WD_PREFIX}(?<y>[0-9]{4})-(?<mo>[0-9]{2})-(?<d>[0-9]{2})(?![-/.][0-9])`,
    ),
    (m) => fromParts(Number(g(m, "y")), Number(g(m, "mo")), Number(g(m, "d"))),
  );

  // C2, C5: month-name dates with a year.
  const monthDayYear = (m: RegExpMatchArray): DateParse =>
    fromParts(fullYear(g(m, "y")), monthNumber(g(m, "mon")), Number(g(m, "d")));
  scan(
    rx(
      `${WD_PREFIX}(?<mon>${MONTH}) (?<d>[0-9]{1,2})${ORD}, ?(?<y>${YEAR_AFTER_COMMA})`,
    ),
    monthDayYear,
  );
  scan(
    rx(
      `${WD_PREFIX}(?<mon>${MONTH}) (?<d>[0-9]{1,2})${ORD} (?<y>${YEAR_NO_COMMA})`,
    ),
    monthDayYear,
  );
  scan(
    rx(
      `${WD_PREFIX}(?<d>[0-9]{1,2})${ORD}(?: of | |-)(?<mon>${MONTH})(?:,? |-)(?<y>${YEAR})`,
    ),
    (m) =>
      fromParts(
        fullYear(g(m, "y")),
        monthNumber(g(m, "mon")),
        Number(g(m, "d")),
      ),
  );

  // C3, C4, C5, B7: numeric dates with a year.
  scan(
    rx(
      `${WD_PREFIX}(?<a>[0-9]{1,2})(?<sep>[-/.])(?<b>[0-9]{1,2})\\k<sep>(?<y>${YEAR})`,
      true,
    ),
    (m) => {
      const a = Number(g(m, "a"));
      const b = Number(g(m, "b"));
      const ys = g(m, "y");
      if (ys.length === 2) {
        // B7: a valid year-first reading (yy-mm-dd) makes it swappable.
        const yearFirst = `${pad(2000 + a, 4)}-${pad(b, 2)}-${ys}`;
        if (isIsoDate(yearFirst)) return amb("day_month_swappable");
      }
      return numericWithYear(a, b, fullYear(ys));
    },
  );

  // C10: relative to the order.
  scan(
    rx(
      `aro ?\\+ ?(?:${NUM_ANY}) ${UNIT_ANY}|(?:(?:in |within )?(?:${NUM_ANY}) ${UNIT_ANY} )?(?:aro|after (?:receipt of )?(?:the )?order)|(?:in |within )?(?:${NUM_ANY}) ${UNIT_ANY} (?:after|from) (?:receipt of )?(?:the )?(?:order|po)(?: date)?`,
    ),
    () => amb("relative_to_order"),
  );

  // C8: counted offsets that resolve.
  scan(rx("today"), () => offset(0));
  scan(rx("tomorrow"), () => offset(1));
  scan(rx(`in (?<n>${NUM}) (?<u>day|week)s?`), (m) => {
    const n = countOf(g(m, "n"));
    return offset(g(m, "u").toLowerCase() === "week" ? n * 7 : n);
  });

  // C11, S2: other relative phrases.
  const unresolved = [
    `(?:in|within) (?:${NUM_ANY}) ${UNIT_ANY}`,
    `(?:in )?(?:about|approximately|around|roughly) (?:${NUM_ANY}) ${UNIT_ANY}`,
    `(?:${NUM_ANY}) ${UNIT_ANY} from now`,
    "(?:(?:early|late|mid-?) ?)?(?:this|next|following|coming) (?:week|month|quarter|year)",
    `(?:end|beginning|start|middle) of (?:the )?(?:(?:this|next|coming) )?(?:week|month|quarter|year|${MONTH})`,
    `(?:early|mid|late)[- ](?:${MONTH})`,
    "asap|soon|yesterday",
    `(?:${NUM_ANY}) ${UNIT_ANY}`,
  ];
  scan(rx(unresolved.join("|")), () => amb("relative_unresolved"));

  // C9: weekdays.
  scan(rx(`(?:(?:this|next) )?(?:${WEEKDAY})`), () => amb("weekday"));

  // C6: month and day without a year.
  const noYear = (m: RegExpMatchArray): DateParse => {
    monthDayEnds.push((m.index ?? 0) + m[0].length);
    return plausibleMonthDay(monthNumber(g(m, "mon")), Number(g(m, "d")))
      ? amb("no_year")
      : amb("invalid_date");
  };
  scan(rx(`${WD_PREFIX}(?<mon>${MONTH}) (?<d>[0-9]{1,2})${ORD}`), noYear);
  scan(
    rx(`${WD_PREFIX}(?<d>[0-9]{1,2})${ORD}(?: of | |-)(?<mon>${MONTH})`),
    noYear,
  );
  // Only a part above 12 makes a fragment a date; "1.5" and "3/4" are not.
  // A number right after a year-less month and day ("March 15 30.5") is a
  // quantity, not a second date.
  scan(rx("(?<a>[0-9]{1,2})[-/.](?<b>[0-9]{1,2})", true), (m) => {
    if (monthDayEnds.includes((m.index ?? 0) - 1)) return null;
    const a = Number(g(m, "a"));
    const b = Number(g(m, "b"));
    if (a > 12 && b <= 12)
      return plausibleMonthDay(b, a) ? amb("no_year") : null;
    if (b > 12 && a <= 12)
      return plausibleMonthDay(a, b) ? amb("no_year") : null;
    return null;
  });

  // B3, R2-8: a time of day or a negation word beside a date.
  if (
    found.length > 0 &&
    (hasTime || hasNegation || hasTilde || seen.questioned)
  )
    return amb("relative_unresolved");

  const distinct = new Map(found.map((f) => [f.key, f.parse]));
  if (distinct.size === 0) return amb("no_date");
  if (distinct.size > 1) return amb("multiple_dates");
  return [...distinct.values()][0] ?? amb("no_date");
}

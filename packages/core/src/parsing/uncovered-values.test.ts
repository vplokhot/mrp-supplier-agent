import type { ReplyExtraction } from "@mrp/schemas";
import { describe, expect, it } from "vitest";
import type { UomAliases } from "./normalize-uom.js";
import { resolveFields, type ResolveContext } from "./resolve-fields.js";
import {
  findUncoveredValues,
  type UncoveredInput,
  type UncoveredValue,
} from "./uncovered-values.js";
import { endsMidToken, startsMidToken } from "./verify-quotes.js";

// Sent 2027-03-10 09:00 in Vancouver (UTC-8 in March): plant date 2027-03-10.
const context: ResolveContext = {
  sentAt: "2027-03-10T17:00:00Z",
  timeZone: "America/Vancouver",
  uomAliases: {
    pcs: "EA",
    ea: "EA",
    each: "EA",
    m: "M",
    kg: "KG",
    kgs: "KG",
  } satisfies UomAliases,
};

type Field = ReplyExtraction["lineRef"];
type Source = UncoveredValue["source"];

const none: Field = { state: "not_stated", quotes: [] };
const said = (...quotes: string[]): Field =>
  quotes.length === 0
    ? none
    : { state: quotes.length === 1 ? "stated" : "ambiguous", quotes };

function extraction(overrides: Partial<ReplyExtraction> = {}): ReplyExtraction {
  return {
    replyType: "other",
    replyTypeQuote: null,
    lineRef: none,
    quantity: none,
    uom: none,
    unitPrice: none,
    currency: none,
    priceBasis: none,
    promisedDate: none,
    shipDate: none,
    deliverySplits: [],
    acceptanceQuote: null,
    caveatQuote: null,
    ...overrides,
  };
}

// Line values are chosen so that none of them collide with the numbers and
// dates used below unless a test means them to.
// quantity 777, unit price 43.21, line total 33,574.17.
const baseLine: UncoveredInput["line"] = {
  quantity: 777,
  unitPrice: 4321,
  requestedDate: "2027-09-09",
  promisedDate: null,
};

interface Scenario {
  newMessage?: string;
  attachmentsText?: string;
  extraction?: Partial<ReplyExtraction>;
  line?: Partial<UncoveredInput["line"]>;
  ignoredTexts?: string[];
  context?: ResolveContext;
}

function buildInput(s: Scenario = {}): UncoveredInput {
  const ex = extraction(s.extraction);
  return {
    texts: {
      newMessage: s.newMessage ?? "",
      attachmentsText: s.attachmentsText ?? "",
    },
    extraction: ex,
    resolved: resolveFields(ex, context),
    line: { ...baseLine, ...s.line },
    ignoredTexts: s.ignoredTexts ?? [],
    context: s.context ?? context,
  };
}

const scan = (s: Scenario): UncoveredValue[] =>
  findUncoveredValues(buildInput(s));

const tok = (
  kind: UncoveredValue["kind"],
  text: string,
  source: Source = "newMessage",
): UncoveredValue => ({ kind, source, text });
const num = (text: string, source: Source = "newMessage") =>
  tok("number", text, source);
const date = (text: string, source: Source = "newMessage") =>
  tok("date", text, source);
const rel = (text: string, source: Source = "newMessage") =>
  tok("relative_date", text, source);
const word = (text: string, source: Source = "newMessage") =>
  tok("number_word", text, source);

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

const arabicIndic = String.fromCharCode(0x0661, 0x0662, 0x0663);
const fullwidth = String.fromCharCode(0xff11, 0xff12);
const vulgarHalf = String.fromCharCode(0x00bd);

describe("C1: numbers", () => {
  it.each([
    ["12", "12"],
    ["12.50", "12.50"],
    ["1,234.56", "1,234.56"],
    ["1.234,56", "1.234,56"],
    ["0.5", "0.5"],
    ["ABC12345", "12345"],
    ["12345kg", "12345"],
    ["A4", "4"],
    ["3pm", "3"],
    ["1st", "1"],
    [arabicIndic, arabicIndic],
    [fullwidth, fullwidth],
    [vulgarHalf, vulgarHalf],
  ])("C1: %j gives one number %j", (input, expected) => {
    expect(scan({ newMessage: input })).toEqual([num(expected)]);
  });

  it.each([
    ["see 12345.", ["12345"]],
    ["see 12345, then", ["12345"]],
    ["12345. 678", ["12345", "678"]],
    ["12,", ["12"]],
  ])(
    "C1: a trailing joiner is not part of the token in %j",
    (input, expected) => {
      expect(scan({ newMessage: input })).toEqual(expected.map((t) => num(t)));
    },
  );
});

describe("C2: numeric dates", () => {
  it.each([
    "2027-03-15",
    "15/03/2027",
    "03/15/27",
    "15.03.2027",
    "3/15",
    "03-15",
    "2027-03",
  ])("C2: %j is one date", (input) => {
    expect(scan({ newMessage: `ship ${input} ok` })).toEqual([date(input)]);
  });

  it("C2: a two-group token with a full stop is a number", () => {
    expect(scan({ newMessage: "price 12.50" })).toEqual([num("12.50")]);
  });

  it("C2: a token never starts or ends next to another digit", () => {
    expect(scan({ newMessage: "20271-03-15" })).toEqual([
      num("20271"),
      date("03-15"),
    ]);
  });

  it("C2: groups joined by different separators are not one date", () => {
    expect(scan({ newMessage: "2027-03/15" })).toEqual([
      date("2027-03"),
      num("15"),
    ]);
  });
});

describe("C3: month-name dates", () => {
  it.each([
    "15 March 2027",
    "15th of March, 2027",
    "March 15",
    "March 15th, 2027",
    "Mar. 15 2027",
    "15-Mar-2027",
    "March 2027",
    "15 March 27",
    "MARCH 15",
    "march 15",
    "Sept 3",
    "sept. 3",
    "May 15",
    "15 May",
    "15 May 2027",
    "May 2027",
  ])("C3: %j is one date", (input) => {
    expect(scan({ newMessage: `ship ${input} ok` })).toEqual([date(input)]);
  });

  it.each([
    ["delivery in March", "March"],
    ["delivery in JUNE", "JUNE"],
    ["delivery in jan", "jan"],
    ["delivery in Dec.", "Dec."],
  ])("C3: a lone month name %j is a date", (input, expected) => {
    expect(scan({ newMessage: input })).toEqual([date(expected)]);
  });

  it.each([
    "I may ship soon",
    "May",
    "may",
    "Market opens",
    "Decimal",
    "Marching",
  ])("C3: %j is not a date", (input) => {
    expect(scan({ newMessage: input })).toEqual([]);
  });
});

describe("C4: relative dates", () => {
  it.each([
    "today",
    "Tomorrow",
    "YESTERDAY",
    "tonight",
    "ASAP",
    "eod",
    "COB",
    "eow",
    "EOM",
    "Friday",
    "friday",
    "MONDAY",
    "Mon",
    "Tue",
    "Tues",
    "Wed",
    "Thu",
    "Thur",
    "Thurs",
    "Fri",
    "Sat",
    "Sun",
    "next week",
    "this Friday",
    "coming month",
    "following quarter",
    "previous weekend",
    "upcoming year",
    "last week",
    "NEXT WEEK",
    "end of month",
    "end of the month",
    "beginning of March",
    "start of the year",
    "middle of week",
    "mid-March",
    "mid March",
    "late week",
    "early month",
    "in 2 weeks",
    "within three business days",
    "2 weeks ARO",
    "in a week",
    "within a month",
    "after 5 calendar days",
    "5 days",
    "two weeks",
    "in 2 working days from now",
    "within 5 days from today",
    "3 wks after the PO",
    "10 days after order",
    "in 3 months",
    "in 1 year",
  ])("C4: %j is one relative date", (input) => {
    expect(scan({ newMessage: `we ship ${input} ok` })).toEqual([rel(input)]);
  });

  it.each(["mon", "sat", "sun", "a week", "week", "next", "end of", "weekly"])(
    "C4: %j is not a relative date",
    (input) => {
      expect(scan({ newMessage: `we ship ${input} ok` })).toEqual([]);
    },
  );
});

describe("C5: number words", () => {
  it.each([
    "two",
    "Three",
    "seven",
    "Twenty",
    "NINETY",
    "thirty",
    "forty",
    "fifty",
    "sixty",
    "seventy",
    "eighty",
    "hundred",
    "thousand",
    "million",
    "billion",
    "dozen",
    "half",
    "halves",
    "twenty-five",
    "Thirty-Two",
  ])("C5: %j is one number word", (input) => {
    expect(scan({ newMessage: `we have ${input} pallets` })).toEqual([
      word(input),
    ]);
  });

  it.each([
    "one",
    "zero",
    "second",
    "third",
    "couple",
    "few",
    "double",
    "pair",
    "often",
    "tent",
    "halfway",
    "twofold",
    "stone",
    "network",
  ])("C5: %j is not counted", (input) => {
    expect(scan({ newMessage: `we have ${input} pallets` })).toEqual([]);
  });

  it("C5: separate words are separate tokens", () => {
    expect(scan({ newMessage: "five hundred and twenty five" })).toEqual([
      word("five"),
      word("hundred"),
      word("twenty"),
      word("five"),
    ]);
  });
});

describe("C6: one token per value, order and source", () => {
  it("C6: a date is not also reported as numbers", () => {
    expect(scan({ newMessage: "15 March 2027" })).toEqual([
      date("15 March 2027"),
    ]);
  });

  it("C6: a relative date is not also reported as a number or number word", () => {
    expect(
      scan({ newMessage: "in 2 weeks", attachmentsText: "in two weeks" }),
    ).toEqual([rel("in 2 weeks"), rel("in two weeks", "attachmentsText")]);
  });

  it("C6: March 15, 2027 and 16 is a date and a number", () => {
    expect(scan({ newMessage: "March 15, 2027 and 16" })).toEqual([
      date("March 15, 2027"),
      num("16"),
    ]);
  });

  it("C6: tokens come in text order, newMessage first, with their source", () => {
    expect(
      scan({
        newMessage: "March 3 then 5",
        attachmentsText: "7 and tomorrow, 8",
      }),
    ).toEqual([
      date("March 3"),
      num("5"),
      num("7", "attachmentsText"),
      rel("tomorrow", "attachmentsText"),
      num("8", "attachmentsText"),
    ]);
  });

  it("C6: text only in attachmentsText has that source", () => {
    expect(scan({ attachmentsText: "qty 9" })).toEqual([
      num("9", "attachmentsText"),
    ]);
  });
});

describe("C7: nothing to report", () => {
  it.each([
    ["", ""],
    ["no values here", ""],
    ["", "just words and punctuation!?"],
    ["   \n\t ", "  "],
  ])("C7: %j and %j give []", (newMessage, attachmentsText) => {
    expect(scan({ newMessage, attachmentsText })).toEqual([]);
  });
});

describe("C8: normalization", () => {
  it("C8: line breaks and runs of spaces collapse before scanning", () => {
    expect(scan({ newMessage: "15\nMarch  2027" })).toEqual([
      date("15 March 2027"),
    ]);
    expect(scan({ attachmentsText: "in\n\t2  weeks" })).toEqual([
      rel("in 2 weeks", "attachmentsText"),
    ]);
  });

  it("C8: a quote with different whitespace still covers", () => {
    expect(
      scan({
        newMessage: "ordered 500\nEA today",
        extraction: { quantity: said("500 EA") },
      }),
    ).toEqual([rel("today")]);
  });

  it("C8: decomposed text and composed ignored text match after NFC", () => {
    const decomposed = `cafe${String.fromCharCode(0x0301)}`;
    const composed = `caf${String.fromCharCode(0x00e9)}`;
    expect(decomposed).not.toBe(composed);
    expect(
      scan({
        newMessage: `${decomposed} 12345 ok`,
        ignoredTexts: [`${composed} 12345`],
      }),
    ).toEqual([]);
  });

  it("C8: composed text and decomposed ignored text match after NFC", () => {
    const decomposed = `cafe${String.fromCharCode(0x0301)}`;
    const composed = `caf${String.fromCharCode(0x00e9)}`;
    expect(
      scan({
        newMessage: `${composed} 12345 ok`,
        ignoredTexts: [`${decomposed} 12345`],
      }),
    ).toEqual([]);
  });
});

describe("C9: own quote, quantity", () => {
  it("C9: the quantity inside its quote is covered", () => {
    expect(
      scan({
        newMessage: "Qty 500 EA confirmed",
        extraction: { quantity: said("500 EA") },
      }),
    ).toEqual([]);
  });

  it("C9: a delivery split quantity is covered by its quote", () => {
    expect(
      scan({
        newMessage: "100 on March 15, 2027",
        extraction: {
          deliverySplits: [{ quantity: "100", date: "March 15, 2027" }],
        },
      }),
    ).toEqual([]);
  });

  it("C9: a number outside the quote is not covered, even with the same value", () => {
    expect(
      scan({
        newMessage: "500 EA now and 500 later",
        extraction: { quantity: said("500 EA") },
      }),
    ).toEqual([num("500")]);
  });

  it("C9: a different number inside the quote's neighbourhood is reported", () => {
    expect(
      scan({
        newMessage: "Qty 500 EA, 600 more",
        extraction: { quantity: said("500 EA") },
      }),
    ).toEqual([num("600")]);
  });
});

describe("C10: own quote, price", () => {
  it("C10: the price inside its quote is covered", () => {
    expect(
      scan({
        newMessage: "Price USD 12.50 each",
        extraction: { unitPrice: said("12.50") },
      }),
    ).toEqual([]);
  });

  it("C10: a number in the price basis quote that is not the price is reported", () => {
    expect(
      scan({
        newMessage: "12.50 per 100 kg",
        extraction: {
          unitPrice: said("12.50"),
          priceBasis: said("per 100 kg"),
        },
      }),
    ).toEqual([num("100")]);
  });

  it("C10: a price that differs from the resolved price is reported", () => {
    expect(
      scan({
        newMessage: "12.50 each, 13.00 in bulk",
        extraction: { unitPrice: said("12.50") },
      }),
    ).toEqual([num("13.00")]);
  });
});

describe("C11: own quote, dates", () => {
  it("C11: promised, ship and split dates inside their quotes are covered", () => {
    expect(
      scan({
        newMessage: "promise 2027-03-15 ship 2027-03-20 split March 25, 2027",
        extraction: {
          promisedDate: said("2027-03-15"),
          shipDate: said("2027-03-20"),
          deliverySplits: [{ quantity: null, date: "March 25, 2027" }],
        },
      }),
    ).toEqual([]);
  });

  it("C11: a relative date that parseDate resolves is covered", () => {
    expect(
      scan({
        newMessage: "We deliver tomorrow",
        extraction: { promisedDate: said("tomorrow") },
      }),
    ).toEqual([]);
  });

  it.each([
    ["Friday", rel("Friday")],
    ["next week", rel("next week")],
    ["15 March", date("15 March")],
  ])(
    "C11: %j is ambiguous under parseDate and never covered",
    (quote, expected) => {
      expect(
        scan({
          newMessage: `Delivery ${quote}`,
          extraction: { promisedDate: said(quote) },
        }),
      ).toEqual([expected]);
    },
  );

  it("C11: another date next to the quoted one is reported", () => {
    expect(
      scan({
        newMessage: "March 15, 2027 or March 16, 2027",
        extraction: { promisedDate: said("March 15, 2027") },
      }),
    ).toEqual([date("March 16, 2027")]);
  });
});

describe("C12: line values", () => {
  it.each(["777", "777 pcs", "43.21", "USD 43.21", "33,574.17", "33574.17"])(
    "C12: %j equals a line value and is covered",
    (input) => {
      expect(scan({ newMessage: `we have ${input}` })).toEqual([]);
    },
  );

  it.each([
    ["778", "778"],
    ["43.22", "43.22"],
    ["33574.18", "33574.18"],
    ["4321", "4321"],
  ])("C12: %j does not equal a line value", (input, expected) => {
    expect(scan({ newMessage: `we have ${input}` })).toEqual([num(expected)]);
  });

  it("C12: line values cover in both texts", () => {
    expect(scan({ attachmentsText: "777 and 43.21" })).toEqual([]);
  });

  it.each(["2027-09-09", "September 9, 2027", "9 September 2027"])(
    "C12: %j resolves to the requested date and is covered",
    (input) => {
      expect(scan({ newMessage: `need ${input}` })).toEqual([]);
    },
  );

  it("C12: the promised date covers", () => {
    expect(
      scan({
        newMessage: "October 10, 2027",
        line: { promisedDate: "2027-10-10" },
      }),
    ).toEqual([]);
  });

  it("C12: a null promised date covers nothing", () => {
    expect(
      scan({ newMessage: "2027-10-10", line: { promisedDate: null } }),
    ).toEqual([date("2027-10-10")]);
  });

  it("C12: a relative date that resolves to a line date is covered", () => {
    expect(
      scan({
        newMessage: "today",
        line: { requestedDate: "2027-03-10" },
      }),
    ).toEqual([]);
    expect(
      scan({ newMessage: "today", line: { requestedDate: "2027-03-11" } }),
    ).toEqual([rel("today")]);
  });

  it("C12: a date that parseDate cannot resolve is not covered", () => {
    expect(scan({ newMessage: "9 September" })).toEqual([date("9 September")]);
  });
});

describe("C13: strict coverage", () => {
  it("C13: a token only partly inside a quote is reported", () => {
    expect(
      scan({
        newMessage: "price 12.50",
        extraction: { quantity: said("12") },
      }),
    ).toEqual([num("12.50")]);
    expect(
      scan({
        newMessage: "price 12.50",
        extraction: { quantity: said("50") },
      }),
    ).toEqual([num("12.50")]);
  });

  it("C13: a quantity quote with two numbers leaves both reported", () => {
    expect(
      scan({
        newMessage: "500 or 600",
        extraction: { quantity: said("500 or 600") },
      }),
    ).toEqual([num("500"), num("600")]);
  });

  it("C13: an agent-ambiguous field covers nothing", () => {
    expect(
      scan({
        newMessage: "500 and 600",
        extraction: { quantity: said("500", "600") },
      }),
    ).toEqual([num("500"), num("600")]);
  });

  it("C13: a field the parser rejects covers nothing", () => {
    expect(
      scan({
        newMessage: "0 units",
        extraction: { quantity: said("0") },
      }),
    ).toEqual([num("0")]);
  });

  it("C13: a field that is not stated covers nothing", () => {
    expect(scan({ newMessage: "500 EA" })).toEqual([num("500")]);
  });

  it("C13: a quantity number inside the shipDate quote is not covered", () => {
    expect(
      scan({
        newMessage: "Ship 500 pcs 2027-03-15",
        extraction: {
          quantity: said("500 EA"),
          shipDate: said("500 pcs 2027-03-15"),
          promisedDate: said("2027-03-15"),
        },
      }),
    ).toEqual([num("500")]);
  });

  it.each(["two", "twenty-five", "dozen", "half"])(
    "C13: number word %j is reported even inside quotes of resolved fields",
    (w) => {
      expect(
        scan({
          newMessage: `we have ${w} pallets`,
          extraction: {
            quantity: said(w),
            lineRef: said(w),
          },
          ignoredTexts: [],
        }),
      ).toEqual([word(w)]);
    },
  );

  it("C13: a number word equal to a line quantity is still reported", () => {
    expect(scan({ newMessage: "three", line: { quantity: 3 } })).toEqual([
      word("three"),
    ]);
  });
});

describe("C14: quote occurrences", () => {
  it("C14: every occurrence of the same quote covers", () => {
    expect(
      scan({
        newMessage: "500 pcs now, 500 pcs later",
        attachmentsText: "also 500 pcs",
        extraction: { quantity: said("500 pcs") },
      }),
    ).toEqual([]);
  });

  it("C14: a quote that is not found covers nothing", () => {
    expect(
      scan({
        newMessage: "Qty 500",
        extraction: { quantity: said("500 pcs") },
      }),
    ).toEqual([num("500")]);
  });

  it("C14: a quote that would start mid-token is not an occurrence", () => {
    expect(
      scan({
        newMessage: "x500",
        extraction: { quantity: said("500") },
      }),
    ).toEqual([num("500")]);
  });

  it("C14: a quote that would end mid-token is not an occurrence", () => {
    expect(
      scan({
        newMessage: "500kg",
        extraction: { quantity: said("500") },
      }),
    ).toEqual([num("500")]);
  });

  it("C14: an occurrence in one text does not cover a token in the other", () => {
    expect(
      scan({
        newMessage: "qty 500",
        attachmentsText: "qty 500 EA",
        extraction: { quantity: said("500 EA") },
      }),
    ).toEqual([num("500")]);
  });

  it("C14: a quote found in the attachments covers the token there", () => {
    expect(
      scan({
        newMessage: "ok",
        attachmentsText: "qty 500 EA",
        extraction: { quantity: said("500 EA") },
      }),
    ).toEqual([]);
  });
});

describe("C15: lineRef quotes are ignored", () => {
  it("C15: tokens inside a lineRef quote are not reported", () => {
    expect(
      scan({
        newMessage: "see line 2 please",
        extraction: { lineRef: said("line 2") },
      }),
    ).toEqual([]);
  });

  it("C15: every occurrence is ignored", () => {
    expect(
      scan({
        newMessage: "line 2 is late, line 2 again",
        attachmentsText: "line 2",
        extraction: { lineRef: said("line 2") },
      }),
    ).toEqual([]);
  });

  it("C15: ignored in any field state, including ambiguous", () => {
    expect(
      scan({
        newMessage: "line 3 and line 4",
        extraction: { lineRef: said("line 3", "line 4") },
      }),
    ).toEqual([]);
  });

  it("C15: a number outside the quote is still reported", () => {
    expect(
      scan({
        newMessage: "line 2 has 9 left",
        extraction: { lineRef: said("line 2") },
      }),
    ).toEqual([num("9")]);
  });

  it("C15: a quote that would end mid-token hides nothing", () => {
    expect(
      scan({
        newMessage: "line 25",
        extraction: { lineRef: said("line 2") },
      }),
    ).toEqual([num("25")]);
  });

  it("C15: an item reference quote is ignored", () => {
    expect(
      scan({
        newMessage: "about item 3 only",
        extraction: { lineRef: said("item 3") },
      }),
    ).toEqual([]);
  });

  it("C15: a longer lineRef quote that parseLineRef rejects ignores nothing", () => {
    expect(
      scan({
        newMessage: "Line 1 now 900 pcs at $50",
        extraction: { lineRef: said("Line 1 now 900 pcs at $50") },
      }),
    ).toEqual([num("1"), num("900"), num("50")]);
  });

  it("C15: in an ambiguous field each quote that parses is ignored and the others are not", () => {
    expect(
      scan({
        newMessage: "line 3 and Line 1 now 900 pcs at $50",
        extraction: {
          lineRef: said("line 3", "Line 1 now 900 pcs at $50"),
        },
      }),
    ).toEqual([num("1"), num("900"), num("50")]);
    expect(
      scan({
        newMessage: "line 3, item 4 and 9",
        extraction: { lineRef: said("line 3", "item 4") },
      }),
    ).toEqual([num("9")]);
  });

  it("C15: a date token only partly inside an ignored lineRef quote is still reported", () => {
    expect(
      scan({
        newMessage: "line 2 weeks",
        extraction: { lineRef: said("line 2") },
      }),
    ).toEqual([rel("2 weeks")]);
  });

  it.each(["item 3/15/27/28", "item 3/15/2027/28"])(
    "C15: %j with the quote item 3 and a covering line date reports the trailing 28",
    (text) => {
      expect(
        scan({
          newMessage: text,
          extraction: { lineRef: said("item 3") },
          line: { requestedDate: "2027-03-15" },
        }),
      ).toEqual([num("28")]);
    },
  );

  it.each(["item 3/15/27/28", "item 3/15/2027/28"])(
    "C15: control without the lineRef quote also reports 28 for %j",
    (text) => {
      expect(
        scan({ newMessage: text, line: { requestedDate: "2027-03-15" } }),
      ).toEqual([num("28")]);
    },
  );

  it("C15: the 2 inside in 2 weeks is not part of the ignored occurrence Line 2", () => {
    expect(
      scan({
        newMessage: "Line 2: delivery in 2 weeks",
        extraction: { lineRef: said("Line 2") },
      }),
    ).toEqual([rel("in 2 weeks")]);
  });
});

describe("C16: ignoredTexts", () => {
  it("C16: every occurrence in both texts is ignored", () => {
    expect(
      scan({
        newMessage: "Re: PO 12345 shipping, PO 12345.",
        attachmentsText: "PO 12345",
        ignoredTexts: ["PO 12345"],
      }),
    ).toEqual([]);
  });

  it("C16: ignored text is normalized and trimmed", () => {
    expect(
      scan({
        newMessage: "PO 12345 shipping",
        ignoredTexts: ["  PO  12345\n"],
      }),
    ).toEqual([]);
  });

  it("C16: an occurrence touching a digit is not ignored", () => {
    expect(scan({ newMessage: "123456", ignoredTexts: ["12345"] })).toEqual([
      num("123456"),
    ]);
    expect(scan({ newMessage: "612345", ignoredTexts: ["12345"] })).toEqual([
      num("612345"),
    ]);
  });

  it("C16: an occurrence touching a letter is not ignored", () => {
    expect(scan({ newMessage: "ABC12345", ignoredTexts: ["12345"] })).toEqual([
      num("12345"),
    ]);
    expect(scan({ newMessage: "12345X", ignoredTexts: ["12345"] })).toEqual([
      num("12345"),
    ]);
  });

  it("C16: an occurrence beside punctuation is ignored", () => {
    expect(scan({ newMessage: "PO#12345.", ignoredTexts: ["12345"] })).toEqual(
      [],
    );
  });

  it("C16: other numbers are still reported", () => {
    expect(
      scan({
        newMessage: "PO 12345 qty 9",
        ignoredTexts: ["PO 12345"],
      }),
    ).toEqual([num("9")]);
  });

  it("C16: blank strings are skipped", () => {
    expect(
      scan({ newMessage: "5 6", ignoredTexts: ["", "   ", "\n"] }),
    ).toEqual([num("5"), num("6")]);
  });

  it("C16: an ignored stretch separates tokens beside it", () => {
    expect(scan({ newMessage: "1,99,2", ignoredTexts: ["99"] })).toEqual([
      num("1"),
      num("2"),
    ]);
    expect(scan({ newMessage: "12345,6", ignoredTexts: ["12345"] })).toEqual([
      num("6"),
    ]);
  });

  it("C16: ignored text PO 2 against PO 2 weeks still reports the partly overlapped relative date", () => {
    expect(scan({ newMessage: "PO 2 weeks", ignoredTexts: ["PO 2"] })).toEqual([
      rel("2 weeks"),
    ]);
  });

  it("C16: a numeric date only partly inside an ignored stretch is still reported", () => {
    expect(
      scan({ newMessage: "ship 2027-03-15", ignoredTexts: ["2027"] }),
    ).toEqual([date("2027-03-15")]);
  });

  it("C16: ignored text 2027 on 2027-03-15-44 reports the date whole and the trailing 44", () => {
    expect(
      scan({ newMessage: "2027-03-15-44", ignoredTexts: ["2027"] }),
    ).toEqual([date("2027-03-15"), num("44")]);
  });

  it("C16: control without the ignored text also reports the date and 44", () => {
    expect(scan({ newMessage: "2027-03-15-44" })).toEqual([
      date("2027-03-15"),
      num("44"),
    ]);
  });

  it("C16: a date wholly inside an ignored stretch is not reported", () => {
    expect(
      scan({
        newMessage: "Ref 2027-03-15 ok",
        ignoredTexts: ["Ref 2027-03-15"],
      }),
    ).toEqual([]);
    expect(
      scan({
        newMessage: "PO 5 in 2 weeks",
        ignoredTexts: ["PO 5 in 2 weeks"],
      }),
    ).toEqual([]);
  });

  it("C16: number words are still reported inside an ignored stretch", () => {
    expect(
      scan({ newMessage: "PO 5 two", ignoredTexts: ["PO 5 two"] }),
    ).toEqual([word("two")]);
  });

  it("C16: March 15.03.2027 with ignored text 03.2027 keeps March and the date", () => {
    expect(
      scan({ newMessage: "March 15.03.2027", ignoredTexts: ["03.2027"] }),
    ).toEqual([date("March"), date("15.03.2027")]);
  });

  it("C16: control without ignored text reports March and 15.03.2027", () => {
    expect(scan({ newMessage: "March 15.03.2027" })).toEqual([
      date("March"),
      date("15.03.2027"),
    ]);
  });

  it("C16: due Sept 1.2.2027 with ignored text 2.2027 keeps Sept and the date", () => {
    expect(
      scan({ newMessage: "due Sept 1.2.2027", ignoredTexts: ["2.2027"] }),
    ).toEqual([date("Sept"), date("1.2.2027")]);
  });

  it("C16: control without ignored text reports Sept and 1.2.2027", () => {
    expect(scan({ newMessage: "due Sept 1.2.2027" })).toEqual([
      date("Sept"),
      date("1.2.2027"),
    ]);
  });
});

describe("C17: invalid context", () => {
  const badContexts: [string, ResolveContext][] = [
    ["date-only sentAt", { ...context, sentAt: "2027-03-10" }],
    ["garbage sentAt", { ...context, sentAt: "not a time" }],
    ["empty sentAt", { ...context, sentAt: "" }],
    ["garbage timeZone", { ...context, timeZone: "not-a-zone" }],
    ["empty timeZone", { ...context, timeZone: "" }],
  ];

  it.each(badContexts)(
    "C17: %s throws RangeError with empty texts",
    (_n, ctx) => {
      expect(() => scan({ context: ctx })).toThrow(RangeError);
    },
  );

  it.each(badContexts)("C17: %s throws RangeError with text", (_n, ctx) => {
    expect(() => scan({ newMessage: "5 March 2027", context: ctx })).toThrow(
      RangeError,
    );
  });
});

describe("C18: pure and non-mutating", () => {
  it("C18: frozen inputs are accepted and not mutated", () => {
    const input = deepFreeze(
      buildInput({
        newMessage: "Qty 500 EA by March 15, 2027 and 9",
        attachmentsText: "in 2 weeks",
        extraction: {
          quantity: said("500 EA"),
          lineRef: said("line 2"),
          deliverySplits: [{ quantity: "100", date: null }],
        },
        ignoredTexts: ["PO 1"],
      }),
    );
    const before = structuredClone(input);
    const result = findUncoveredValues(input);
    expect(result).toEqual([
      date("March 15, 2027"),
      num("9"),
      rel("in 2 weeks", "attachmentsText"),
    ]);
    expect(input).toEqual(before);
  });

  it("C18: the same input gives the same output every time", () => {
    const input = buildInput({
      newMessage: "March 3, 5, two, tomorrow",
      attachmentsText: "7",
    });
    const first = findUncoveredValues(input);
    expect(findUncoveredValues(input)).toEqual(first);
    expect(findUncoveredValues(structuredClone(input))).toEqual(first);
  });

  it("C18: the returned array is new each call", () => {
    const input = buildInput({ newMessage: "5" });
    expect(findUncoveredValues(input)).not.toBe(findUncoveredValues(input));
  });
});

describe("C19: hostile inputs", () => {
  const LIMIT = 200_000;

  it("C19: a run of digits", () => {
    const text = "1".repeat(LIMIT);
    expect(scan({ newMessage: text })).toEqual([num(text)]);
  });

  it("C19: 1. repeated is one number up to the last digit", () => {
    // The longest token wins: the number "1.1.1. ... 1" outlasts any date.
    const result = scan({ newMessage: "1.".repeat(LIMIT / 2) });
    expect(result).toEqual([num("1.".repeat(LIMIT / 2 - 1) + "1")]);
  });

  it("C19: 1. repeated in the attachments", () => {
    const result = scan({ attachmentsText: "1. ".repeat(66_666) });
    expect(result).toHaveLength(66_666);
  });

  it("C19: March repeated", () => {
    const result = scan({ newMessage: "March ".repeat(33_333) });
    expect(result).toHaveLength(33_333);
    expect(result[0]).toEqual(date("March"));
  });

  it("C19: in repeated", () => {
    expect(scan({ newMessage: "in ".repeat(66_666) })).toEqual([]);
  });

  it("C19: two repeated", () => {
    const result = scan({ newMessage: "two ".repeat(50_000) });
    expect(result).toHaveLength(50_000);
    expect(result[0]).toEqual(word("two"));
  });

  it("C19: next repeated", () => {
    expect(scan({ newMessage: "next ".repeat(40_000) })).toEqual([]);
  });

  it("C19: in 2 repeated gives one number per 2", () => {
    // "in 2 in" is no offset (no unit follows), so each 2 stands alone.
    const result = scan({ newMessage: "in 2 ".repeat(40_000) });
    expect(result).toEqual(Array.from({ length: 40_000 }, () => num("2")));
  });

  it("C19: a quote repeated 20,000 times with many occurrences", () => {
    const result = scan({
      newMessage: "500 EA ".repeat(20_000),
      attachmentsText: "500 EA ".repeat(20_000),
      extraction: { quantity: said("500 EA"), lineRef: said("500 EA") },
    });
    expect(result).toEqual([]);
  });

  it("C19: a long quote that is never found", () => {
    const result = scan({
      newMessage: "500 ".repeat(LIMIT / 4),
      extraction: { quantity: said("500 ".repeat(1000) + "EA") },
    });
    expect(result).toHaveLength(LIMIT / 4);
  });

  // No self-overlapping long lineRef test: parseLineRef accepts only a label,
  // an optional marker and one number of 1 to 4 digits, so an accepted quote
  // is at most a few characters once whitespace is collapsed, and a longer
  // quote is not ignored at all. The ignored-text version below covers it.

  it("C19: 2,000 accepted lineRef quotes on a 200,000-character text", () => {
    const quotes = Array.from(
      { length: 2000 },
      (_v, i) => `line ${String(i + 1)}`,
    );
    const text = `${quotes.join(" ")} ${"line 7 ".repeat(LIMIT / 7)}`.slice(
      0,
      LIMIT,
    );
    expect(text.length).toBe(LIMIT);
    expect(
      scan({ newMessage: text, extraction: { lineRef: said(...quotes) } }),
    ).toEqual([]);
  }, 5000);

  it("C19: 5,000 delivery splits on a 200,000-character text", () => {
    const quotes = Array.from(
      { length: 5000 },
      (_v, i) => `${String(i + 1)} pcs`,
    );
    const text = `${quotes.join(" ")} ${"x ".repeat(LIMIT / 2)}`.slice(
      0,
      LIMIT,
    );
    expect(text.length).toBe(LIMIT);
    expect(
      scan({
        newMessage: text,
        extraction: {
          deliverySplits: quotes.map((q) => ({ quantity: q, date: null })),
        },
      }),
    ).toEqual([]);
  }, 5000);

  it("C19: 10,000 ignoredTexts on a 200,000-character text", () => {
    const ignored = Array.from(
      { length: 10_000 },
      (_v, i) => `PO ${String(i + 10_000)}`,
    );
    const text = `${ignored.join(" ")} ${"x ".repeat(LIMIT / 2)}`.slice(
      0,
      LIMIT,
    );
    expect(text.length).toBe(LIMIT);
    expect(scan({ newMessage: text, ignoredTexts: ignored })).toEqual([]);
  }, 5000);

  it("C19: a self-overlapping ignored text on a 200,000-character text", () => {
    const quote = "a ".repeat(2000).trim();
    const text = "a ".repeat(LIMIT / 2);
    expect(scan({ newMessage: text, ignoredTexts: [quote] })).toEqual([]);
  });

  it("C19: a self-overlapping quantity quote that is found everywhere", () => {
    const quote = "5 ".repeat(2000).trim();
    const text = "5 ".repeat(LIMIT / 2);
    const result = scan({
      newMessage: text,
      extraction: { quantity: said(quote) },
    });
    // The quote holds many numbers, so it resolves nothing and covers nothing.
    expect(result).toHaveLength(LIMIT / 2);
  });

  it("C19: 200 long lineRef quotes on a long text", () => {
    const quotes = Array.from(
      { length: 200 },
      (_v, i) => `Line ${String(i)} ${"x ".repeat(399)}x`,
    );
    const text = quotes.join(" ");
    expect(text.length).toBeGreaterThan(150_000);
    // None of them parses as a line reference, so each leaves its number.
    expect(
      scan({ newMessage: text, extraction: { lineRef: said(...quotes) } }),
    ).toEqual(Array.from({ length: 200 }, (_v, i) => num(String(i))));
  });

  it("C19: many ignored occurrences", () => {
    expect(
      scan({
        newMessage: "PO 12345 ".repeat(20_000),
        ignoredTexts: ["PO 12345"],
      }),
    ).toEqual([]);
  });

  it("C19: 80 distinct self-overlapping priceBasis quotes of about 2,000 characters on a 200,000-character text", () => {
    const quotes = Array.from({ length: 80 }, (_v, i) =>
      "a ".repeat(1000 + i).trim(),
    );
    // The price in the text gives the owner quotes a token to cover.
    const text = "USD 5.00 " + "a ".repeat(99_995);
    expect(text.length).toBeLessThanOrEqual(LIMIT);
    expect(text.length).toBeGreaterThan(199_000);
    expect(
      scan({
        newMessage: text,
        extraction: {
          unitPrice: said("USD 5.00"),
          priceBasis: said(...quotes),
        },
      }),
    ).toEqual([]);
  }, 2000);

  it("C19: 50 distinct self-overlapping ignoredTexts of about 2,000 characters", () => {
    const ignored = Array.from({ length: 50 }, (_v, i) =>
      "a ".repeat(1000 + i).trim(),
    );
    const text = "a ".repeat(LIMIT / 2);
    expect(text.length).toBe(LIMIT);
    expect(scan({ newMessage: text, ignoredTexts: ignored })).toEqual([]);
  }, 5000);

  it("C19: 2,000 distinct short self-overlapping ignoredTexts", () => {
    const ignored = Array.from({ length: 2000 }, (_v, i) =>
      "a ".repeat(2 + i).trim(),
    );
    expect(new Set(ignored).size).toBe(2000);
    const text = "a ".repeat(LIMIT / 2);
    expect(text.length).toBe(LIMIT);
    expect(scan({ newMessage: text, ignoredTexts: ignored })).toEqual([]);
  }, 5000);

  // Review round 4: owner quotes on texts of the shape "USD 5.00 1 1 1 ...".
  // The only uncovered values are the "1" tokens: no quote below parses to
  // the resolved price, so none of them covers a "1".
  const ONES_TEXT = "USD 5.00 " + "1 ".repeat(99_995);
  const onesExpected = (): UncoveredValue[] =>
    (["newMessage", "attachmentsText"] as const).flatMap((source) =>
      Array.from({ length: 99_995 }, () => num("1", source)),
    );

  function runOnes(
    extractionOverrides: Partial<ReplyExtraction>,
  ): UncoveredValue[] {
    expect(ONES_TEXT.length).toBeLessThanOrEqual(LIMIT);
    const scenario: Scenario = {
      newMessage: ONES_TEXT,
      attachmentsText: ONES_TEXT,
      extraction: { unitPrice: said("USD 5.00"), ...extractionOverrides },
    };
    // The owner quotes only count while the unit price stays resolved.
    expect(buildInput(scenario).resolved.unitPrice.state).toBe("resolved");
    return scan(scenario);
  }

  it("C19: 200 distinct periodic priceBasis and currency quotes over both texts", () => {
    const basis = Array.from({ length: 100 }, (_v, i) =>
      "1 ".repeat(1000 + i).trim(),
    );
    const currency = Array.from({ length: 100 }, (_v, i) =>
      "1 ".repeat(1200 + i).trim(),
    );
    expect(new Set([...basis, ...currency]).size).toBe(200);
    expect(
      runOnes({ priceBasis: said(...basis), currency: said(...currency) }),
    ).toEqual(onesExpected());
  }, 2000);

  it("C19: 1,000 short distinct periodic priceBasis quotes", () => {
    const quotes = Array.from({ length: 1000 }, (_v, i) =>
      "1 ".repeat(2 + i).trim(),
    );
    expect(new Set(quotes).size).toBe(1000);
    expect(runOnes({ priceBasis: said(...quotes) })).toEqual(onesExpected());
  }, 2000);

  // --- seeded differential tests against a naive per-occurrence oracle -------

  // mulberry32: deterministic, no Math.random.
  function prng(seed: number): () => number {
    let a = seed;
    return () => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const ALPHABET = ["a", "1", " ", ".", "-"];

  // A periodic text over the alphabet with no dates in it (no digit-hyphen-
  // digit and no digit.digit.digit) and single spaces only.
  function periodicText(rand: () => number): string {
    const pick = (n: number): number => Math.floor(rand() * n);
    const chars = (n: number): string =>
      Array.from({ length: n }, () => ALPHABET[pick(ALPHABET.length)]).join("");
    for (;;) {
      const text = (chars(pick(4)) + chars(1 + pick(4)).repeat(2 + pick(7)))
        .replace(/ +/g, " ")
        .trim();
      if (text !== "" && !/\d-\d|\d\.\d+\.\d/.test(text)) return text;
    }
  }

  const TOKEN = /\d+(?:[.,]\d+)*/g;
  const isWord = (c: string): boolean => /[a-z0-9]/.test(c);

  // Oracle (a): an ignored text is in force at an occurrence that touches no
  // letter or digit on either side; tokens are scanned on what is left.
  function oracleIgnored(text: string, ignored: string[]): string[] {
    const hidden = Array.from({ length: text.length }, () => false);
    for (const q of ignored) {
      for (let at = text.indexOf(q); at !== -1; at = text.indexOf(q, at + 1)) {
        const end = at + q.length;
        if (!isWord(text[at - 1] ?? " ") && !isWord(text[end] ?? " ")) {
          hidden.fill(true, at, end);
        }
      }
    }
    const found: string[] = [];
    let from = 0;
    for (let i = 0; i <= text.length; i += 1) {
      if (i < text.length && !hidden[i]) continue;
      found.push(...(text.slice(from, i).match(TOKEN) ?? []));
      from = i + 1;
    }
    return found;
  }

  it("C19: differential, ignoredTexts hide exactly what a naive oracle hides", () => {
    const rand = prng(20270310);
    const pick = (n: number): number => Math.floor(rand() * n);
    let hiddenSome = 0;
    for (let n = 0; n < 400; n += 1) {
      const text = periodicText(rand);
      const ignored: string[] = [];
      for (let k = 1 + pick(3); k > 0; k -= 1) {
        const start = pick(text.length);
        const piece = text.slice(start, start + 1 + pick(6)).trim();
        if (piece !== "") ignored.push(piece);
      }
      const expected = oracleIgnored(text, ignored);
      if (expected.length < (text.match(TOKEN) ?? []).length) hiddenSome += 1;
      const actual = scan({ newMessage: text, ignoredTexts: ignored });
      expect(
        actual.map((v) => v.text),
        JSON.stringify({ text, ignored }),
      ).toEqual(expected);
      expect(
        actual.filter((v) => v.kind !== "number"),
        JSON.stringify({ text, ignored }),
      ).toEqual([]);
    }
    // The cases do exercise hiding.
    expect(hiddenSome).toBeGreaterThan(50);
  });

  // Oracle (b): a quantity quote is located with verifyQuotes' rules; a token
  // wholly inside such an occurrence is covered when its value is the quantity.
  function oracleQuantity(
    text: string,
    quote: string,
    value: number,
  ): string[] {
    const kept: [number, number][] = [];
    for (
      let at = text.indexOf(quote);
      at !== -1;
      at = text.indexOf(quote, at + 1)
    ) {
      const end = at + quote.length;
      if (!startsMidToken(text, at, quote) && !endsMidToken(text, end, quote)) {
        kept.push([at, end]);
      }
    }
    const found: string[] = [];
    for (const m of text.matchAll(TOKEN)) {
      const from = m.index;
      const to = from + m[0].length;
      const covered =
        /^\d+$/.test(m[0]) &&
        Number(m[0]) === value &&
        kept.some(([s, e]) => s <= from && to <= e);
      if (!covered) found.push(m[0]);
    }
    return found;
  }

  it("C19: differential, a quantity quote covers exactly what a naive oracle covers", () => {
    const rand = prng(20270311);
    const pick = (n: number): number => Math.floor(rand() * n);
    let coveredSome = 0;
    for (let n = 0; n < 400; n += 1) {
      const text = periodicText(rand);
      const quote = "1".repeat(1 + pick(3));
      const value = Number(quote);
      const scenario: Scenario = {
        newMessage: text,
        extraction: { quantity: said(quote) },
      };
      expect(buildInput(scenario).resolved.quantity).toMatchObject({
        state: "resolved",
        value,
      });
      const expected = oracleQuantity(text, quote, value);
      if (expected.length < (text.match(TOKEN) ?? []).length) coveredSome += 1;
      expect(
        scan(scenario).map((v) => v.text),
        JSON.stringify({ text, quote }),
      ).toEqual(expected);
    }
    expect(coveredSome).toBeGreaterThan(20);
  });
});

describe("C14: price owners via periodic priceBasis and currency quotes", () => {
  const FIVE = "5.00";
  const repeat = (n: number): string => Array(n).fill(FIVE).join(" ");

  function priceScenario(
    text: string,
    field: "priceBasis" | "currency",
    quote: string,
  ): Scenario {
    return {
      newMessage: text,
      extraction: { unitPrice: said("USD 5.00"), [field]: said(quote) },
    };
  }

  const resolvedAt500 = (s: Scenario): void => {
    expect(buildInput(s).resolved.unitPrice).toMatchObject({
      state: "resolved",
      value: 500,
    });
  };

  const run8 = "x 5.00 5.00 5.00 5.00 5.00 5.00 5.00 5.00 9";
  const changed = "5.00 5.00 5.00 5.00 5.00 5.00 5.0a 5.00 5.00 5.00 5.00 5.00";

  it.each([
    ["priceBasis", repeat(3)],
    ["priceBasis", repeat(2)],
    ["currency", repeat(3)],
    ["currency", repeat(2)],
  ] as const)(
    "R6: %s quote %j covers every 5.00 inside a kept run of occurrences",
    (field, quote) => {
      const s = priceScenario(run8, field, quote);
      resolvedAt500(s);
      expect(scan(s)).toEqual([num("9")]);
    },
  );

  it("R6: a changed character mid-run leaves exactly the broken token reported", () => {
    const s = priceScenario(changed, "priceBasis", repeat(3));
    resolvedAt500(s);
    expect(scan(s)).toEqual([num("5.0")]);
  });

  it("R6: a changed character mid-run, currency quote of two repeats", () => {
    const s = priceScenario(changed, "currency", repeat(2));
    resolvedAt500(s);
    expect(scan(s)).toEqual([num("5.0")]);
  });

  it("R6: an occurrence starting mid-token does not cover the token it starts in", () => {
    const s = priceScenario(
      "15.00 5.00 5.00 5.00 5.00 5.00",
      "priceBasis",
      repeat(3),
    );
    resolvedAt500(s);
    expect(scan(s)).toEqual([num("15.00")]);
  });

  it("R6: an occurrence ending mid-token does not cover the token it ends in", () => {
    const s = priceScenario(
      "5.00 5.00 5.00 5.00 5.005",
      "priceBasis",
      repeat(3),
    );
    resolvedAt500(s);
    expect(scan(s)).toEqual([num("5.005")]);
  });

  it("R6: a run shorter than the quote covers nothing", () => {
    const s = priceScenario("5.00 5.00 9 5.00 5.00", "currency", repeat(3));
    resolvedAt500(s);
    expect(scan(s)).toEqual([
      num("5.00"),
      num("5.00"),
      num("9"),
      num("5.00"),
      num("5.00"),
    ]);
  });

  it("R6: seeded differential against a naive oracle for periodic price owners", () => {
    let state = 424242;
    const rand = (): number => {
      state = (state + 0x6d2b79f5) | 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const pick = (n: number): number => Math.floor(rand() * n);
    const singles = ["5.00", "5.0", "5", "x"];
    const changes = ["5.0", "5", "x"];

    function buildText(): string {
      const target = 60 + pick(241);
      const parts: string[] = [];
      let length = 0;
      while (length < target) {
        let segment: string[];
        if (rand() < 0.6) {
          segment = Array.from({ length: 5 + pick(8) }, () => FIVE);
          const edits = pick(3);
          for (let e = 0; e < edits; e += 1) {
            segment[pick(segment.length)] =
              changes[pick(changes.length)] ?? "x";
          }
        } else {
          segment = [singles[pick(singles.length)] ?? "x"];
        }
        const joined = segment.join(" ");
        if (length + joined.length + 1 > 300) break;
        parts.push(joined);
        length += joined.length + 1;
      }
      return parts.join(" ");
    }

    const TOKEN_RE = /\d+(?:[.,]\d+)*/g;
    let runCases = 0;
    for (let n = 0; n < 300; n += 1) {
      const text = buildText();
      const quote = repeat(2 + pick(3));
      const field = pick(2) === 0 ? "priceBasis" : "currency";
      const s = priceScenario(text, field, quote);
      resolvedAt500(s);

      const startEdge = quote.slice(0, 2);
      const endEdge = quote.slice(-2);
      const kept: number[] = [];
      for (
        let at = text.indexOf(quote);
        at !== -1;
        at = text.indexOf(quote, at + 1)
      ) {
        if (
          !startsMidToken(text, at, startEdge) &&
          !endsMidToken(text, at + quote.length, endEdge)
        ) {
          kept.push(at);
        }
      }
      const expected: UncoveredValue[] = [];
      let covered = 0;
      for (const m of text.matchAll(TOKEN_RE)) {
        const start = m.index;
        const end = start + m[0].length;
        const inside =
          m[0] === FIVE &&
          kept.some((at) => at <= start && end <= at + quote.length);
        if (inside) covered += 1;
        else expected.push(num(m[0]));
      }
      let chain = 0;
      let best = 0;
      kept.forEach((at, i) => {
        chain =
          i > 0 && at === (kept[i - 1] ?? 0) + FIVE.length + 1 ? chain + 1 : 1;
        best = Math.max(best, chain);
      });
      if (covered > 0 && best >= 5) runCases += 1;

      expect(scan(s), JSON.stringify({ text, quote, field })).toEqual(expected);
    }
    expect(runCases).toBeGreaterThan(20);
  });
});

// Ordinal day of month that matches a line date (task ordinal-day-covered).
// Line dates are on the 10th (2027-03-10); the reply states 2027-03-12.
describe("ordinal day covered by a line date", () => {
  const onTenth = { requestedDate: "2027-03-10", promisedDate: "2027-03-10" };
  const stated = { promisedDate: said("2027-03-12") };
  const withDate = (newMessage: string, over: Scenario = {}): Scenario => ({
    newMessage,
    extraction: { replyType: "date_change", ...stated },
    line: onTenth,
    ...over,
  });

  it("C1: the ordinal day of a line date is covered when a promised date is stated", () => {
    expect(scan(withDate("Deliver on 2027-03-12 instead of the 10th"))).toEqual(
      [],
    );
  });

  it.each(["10th", "10TH", "10Th", "10tH"])(
    "C1: suffix case %s is covered",
    (ord) => {
      expect(
        scan(withDate(`Deliver on 2027-03-12 instead of the ${ord}`)),
      ).toEqual([]);
    },
  );

  it.each([
    ["1st", "2027-03-01"],
    ["2nd", "2027-03-02"],
    ["3rd", "2027-03-03"],
    ["21st", "2027-03-21"],
    ["31st", "2027-03-31"],
  ])("C1: %s is covered by a line date on that day", (ord, lineDate) => {
    expect(
      scan(
        withDate(`Deliver on 2027-03-12 instead of the ${ord}`, {
          line: { requestedDate: lineDate, promisedDate: lineDate },
        }),
      ),
    ).toEqual([]);
  });

  it("C12: a day that matches only the requested date stays uncovered while a promised date is set", () => {
    expect(
      scan(
        withDate("Deliver on 2027-03-12 instead of the 5th", {
          line: { requestedDate: "2027-03-05", promisedDate: "2027-03-10" },
        }),
      ),
    ).toEqual([num("5")]);
  });

  it("C1: the promised date's day covers it when the requested date's day differs", () => {
    expect(
      scan(
        withDate("Deliver on 2027-03-12 instead of the 10th", {
          line: { requestedDate: "2027-03-05", promisedDate: "2027-03-10" },
        }),
      ),
    ).toEqual([]);
  });

  it.each([
    ["the 11th", "11"],
    ["the 9th", "9"],
    ["the 1st", "1"],
    ["the 20th", "20"],
    ["the 12th", "12"],
  ])(
    "C2: %s is not the current promised date's day and stays uncovered",
    (phrase, token) => {
      expect(
        scan(withDate(`Deliver on 2027-03-12 instead of ${phrase}`)),
      ).toEqual([num(token)]);
    },
  );

  it("C2: the day of the line date in a different month still matches by day only", () => {
    // 2027-04-10 has day 10, so "10th" is covered; "11th" is not.
    const line = { requestedDate: "2027-04-10", promisedDate: "2027-04-10" };
    expect(scan(withDate("2027-03-12 instead of the 10th", { line }))).toEqual(
      [],
    );
    expect(scan(withDate("2027-03-12 instead of the 11th", { line }))).toEqual([
      num("11"),
    ]);
  });

  it.each([
    ["not_stated", none],
    ["ambiguous", said("2027-03-12", "2027-03-13")],
    ["unresolved", said("soon")],
  ])(
    "C3: a %s promised date leaves the matching ordinal uncovered",
    (_n, promisedDate) => {
      const out = scan({
        newMessage: "Will ship 2027-03-12 instead of the 10th",
        extraction: { replyType: "date_change", promisedDate },
        line: onTenth,
      });
      expect(out).toContainEqual(num("10"));
    },
  );

  it("C3: with no promised date the ordinal alone is the only uncovered value", () => {
    expect(
      scan({
        newMessage: "Will ship instead of the 10th",
        extraction: { replyType: "date_change" },
        line: onTenth,
      }),
    ).toEqual([num("10")]);
  });

  it("C3: a stated ship date alone does not unlock the cover", () => {
    const out = scan({
      newMessage: "Ships 2027-03-12 instead of the 10th",
      extraction: {
        replyType: "date_change",
        shipDate: said("2027-03-12"),
      },
      line: onTenth,
    });
    expect(out).toContainEqual(num("10"));
  });

  it.each(["the 10", "10", "on 10", "the 10,"])(
    "C4: a bare number (%s) with no ordinal suffix stays uncovered",
    (phrase) => {
      const out = scan(withDate(`Deliver on 2027-03-12 instead of ${phrase}`));
      expect(out).toContainEqual(num("10"));
    },
  );

  it("C5: only the matching ordinal is dropped; another number is still returned", () => {
    expect(
      scan(
        withDate("Deliver on 2027-03-12 instead of the 10th, plus $99 freight"),
      ),
    ).toEqual([num("99")]);
  });

  it("C5: a second ordinal that does not match is still returned", () => {
    expect(
      scan(withDate("Deliver on 2027-03-12 instead of the 10th, now the 12th")),
    ).toEqual([num("12")]);
  });

  it("C5: a year-less month-day form stays uncovered beside a matching ordinal", () => {
    expect(
      scan(withDate("Deliver March 10th or 2027-03-12 instead of the 10th")),
    ).toEqual([date("March 10th")]);
  });

  it("C5: an ordinal in the attachment text is covered and reported by source", () => {
    expect(
      scan(
        withDate("See attached", {
          attachmentsText:
            "Deliver on 2027-03-12 instead of the 10th, now moved; fee $99",
        }),
      ),
    ).toEqual([num("99", "attachmentsText")]);
  });

  it.each([
    ["0th", "0"],
    ["00th", "00"],
    ["32nd", "32"],
    ["99th", "99"],
    ["40th", "40"],
  ])("C6: the out-of-range ordinal %s stays uncovered", (ord, token) => {
    expect(
      scan(withDate(`Deliver on 2027-03-12 instead of the ${ord}`)),
    ).toEqual([num(token)]);
  });

  it("C7: a null promisedDate uses only the requested date's day", () => {
    const line = { requestedDate: "2027-03-10", promisedDate: null };
    expect(scan(withDate("2027-03-12 instead of the 10th", { line }))).toEqual(
      [],
    );
    expect(scan(withDate("2027-03-12 instead of the 11th", { line }))).toEqual([
      num("11"),
    ]);
  });

  it("C7: a null promisedDate does not cover a day that only the promised date would have", () => {
    const line = { requestedDate: "2027-03-05", promisedDate: null };
    expect(scan(withDate("2027-03-12 instead of the 10th", { line }))).toEqual([
      num("10"),
    ]);
  });

  it.each([
    ["confirmation", "Confirmed 2027-03-12 instead of the 10th"],
    ["other", "Thanks, 2027-03-12 instead of the 10th"],
    ["irrelevant", "Is it right? 2027-03-12 instead of the 10th"],
  ] as const)(
    "C9: a %s reply that states no new date leaves the ordinal uncovered",
    (replyType, text) => {
      const out = scan({
        newMessage: text,
        extraction: {
          replyType,
          acceptanceQuote: replyType === "confirmation" ? "Confirmed" : null,
        },
        line: onTenth,
      });
      expect(out).toContainEqual(num("10"));
    },
  );
});

// The narrowed cover: lead-in words, what may follow the suffix, and the
// current promised date only.
describe("ordinal day cover: lead-ins, endings and other contexts", () => {
  const scanOn = (
    newMessage: string,
    day = "10",
    promisedDate: string | null = `2027-03-${day}`,
  ) =>
    scan({
      newMessage,
      extraction: {
        replyType: "date_change",
        promisedDate: said("2027-03-12"),
      },
      line: { requestedDate: `2027-03-${day}`, promisedDate },
    });

  it.each([
    "instead of the",
    "Instead Of The",
    "INSTEAD OF THE",
    "instead  of\tthe",
    "instead\nof\r\nthe",
  ])("C1: the lead-in %j covers the matching ordinal", (leadIn) => {
    expect(scanOn(`Deliver on 2027-03-12 ${leadIn} 10th`)).toEqual([]);
  });

  it.each([
    "not the",
    "Not The",
    "NOT THE",
    "not \n the",
    "was the",
    "Was The",
    "WAS THE",
    "was\t\tthe",
  ])("C12: the dropped lead-in %j leaves the ordinal uncovered", (leadIn) => {
    expect(scanOn(`Deliver on 2027-03-12 ${leadIn} 10th`)).toEqual([num("10")]);
  });

  it.each([
    "",
    " ",
    "   \n\t ",
    ".",
    ",",
    ". ",
    ".\n",
    ". Thanks",
    ", thanks",
    ",\nthanks",
    ". Regards, Sam",
    ", as discussed.",
    ". Maybe call us",
  ])("C1: the ending %j after the suffix is covered", (ending) => {
    expect(
      scanOn(`Deliver on 2027-03-12 instead of the 10th${ending}`),
    ).toEqual([]);
  });

  it("C7: with a null promisedDate the requested date's day is covered after the lead-in", () => {
    expect(scanOn("2027-03-12 instead of the 10th.", "10", null)).toEqual([]);
  });

  it.each(["instead of the", "not the", "was the"])(
    "C7: after %j the requested date is ignored when a promised date is set",
    (leadIn) => {
      expect(
        scan({
          newMessage: `Deliver on 2027-03-12 ${leadIn} 5th.`,
          extraction: {
            replyType: "date_change",
            promisedDate: said("2027-03-12"),
          },
          line: { requestedDate: "2027-03-05", promisedDate: "2027-03-10" },
        }),
      ).toEqual([num("5")]);
    },
  );

  // Every one of these must be flagged: [text, day of the line date].
  const flagged: [string, string][] = [
    // Listed in C12.
    ["May the 10th", "10"],
    ["the 10th in May", "10"],
    ["the 10th, May", "10"],
    ["cut by a 10th", "10"],
    ["1st shipment", "01"],
    ["rest on the 10th business day", "10"],
    ["$10th", "10"],
    ["-10th", "10"],
    ["cannot the 10th", "10"],
    ["instead of the 10th please", "10"],
    // No lead-in, or a near miss of one.
    ["10th", "10"],
    ["the 10th", "10"],
    ["on the 10th.", "10"],
    ["May the 10th.", "10"],
    ["instead of 10th", "10"],
    ["instead of a 10th", "10"],
    ["instead the 10th", "10"],
    ["instead of, the 10th", "10"],
    ["not a 10th", "10"],
    ["not, the 10th", "10"],
    ["cannot the 10th.", "10"],
    ["knot the 10th", "10"],
    ["was that 10th", "10"],
    ["Texas the 10th", "10"],
    ["was then 10th", "10"],
    ["not there 10th", "10"],
    ["instead of the $10th", "10"],
    ["instead of the -10th", "10"],
    ["not the #10th", "10"],
    ["balance on May the 10th", "10"],
    ["quantity cut by a 10th", "10"],
    ["1st shipment on 2027-03-03, remainder to follow", "01"],
    // A lead-in, but something else follows the suffix.
    ["instead of the 10th in May", "10"],
    ["instead of the 10th May", "10"],
    ["instead of the 10th of May", "10"],
    ["not the 10th business day", "10"],
    ["was the 10th shipment", "10"],
    ["not the 1st shipment", "01"],
    ["instead of the 10th please", "10"],
    ["instead of the 10th and 11th", "10"],
    ["instead of the 10th!", "10"],
    ["instead of the 10th?", "10"],
    ["instead of the 10th;", "10"],
    ["instead of the 10th:", "10"],
    ["instead of the 10th)", "10"],
    ["instead of the 10th - half only", "10"],
    ["instead of the 10th-12th", "10"],
    ["instead of the 10th/11th", "10"],
    ["instead of the 10th.5", "10"],
    ["instead of the 10th,000", "10"],
    ["instead of the 10th.May", "10"],
    ["instead of the 10th,May", "10"],
    ["instead of the 10th..", "10"],
    ["instead of the 10th business day", "10"],
    ["instead of the 10th shipment", "10"],
    ["instead of the 1st shipment", "01"],
  ];

  it.each(flagged)("C12: %j is flagged", (text, day) => {
    const token = String(Number(day));
    expect(scanOn(`Deliver on 2027-03-12 ${text}`, day)).toContainEqual(
      expect.objectContaining({
        text: expect.stringContaining(token) as string,
      }),
    );
  });

  const months = [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Sept",
    "Oct",
    "Nov",
    "Dec",
    "may",
    "MAY",
  ];

  it.each(months)(
    "C12: the month %s as the next word after a comma or period leaves the ordinal uncovered",
    (month) => {
      for (const joint of [", ", ". ", ",\n", ".\n\n"]) {
        expect(
          scanOn(`Deliver on 2027-03-12 instead of the 10th${joint}${month}`),
        ).toContainEqual(num("10"));
      }
    },
  );
});

describe("ordinal day cover: a lead-in alone does not unlock it", () => {
  const line = { requestedDate: "2027-03-10", promisedDate: "2027-03-10" };

  it.each([
    ["not_stated", none],
    ["ambiguous", said("2027-03-12", "2027-03-13")],
    ["unresolved", said("soon")],
  ])(
    "C3: a %s promised date leaves a led-in ordinal uncovered",
    (_n, promisedDate) => {
      expect(
        scan({
          newMessage: "Ships 2027-03-12 instead of the 10th.",
          extraction: { replyType: "date_change", promisedDate },
          line,
        }),
      ).toContainEqual(num("10"));
    },
  );

  it.each(["confirmation", "other", "irrelevant"] as const)(
    "C9: a %s reply that states no new date leaves a led-in ordinal uncovered",
    (replyType) => {
      expect(
        scan({
          newMessage: "The date is instead of the 10th.",
          extraction: { replyType },
          line,
        }),
      ).toEqual([num("10")]);
    },
  );
});

describe("ordinal day cover: a month anywhere later in the same text", () => {
  const onTenth = { requestedDate: "2027-03-10", promisedDate: "2027-03-10" };
  const base = {
    extraction: {
      replyType: "date_change" as const,
      promisedDate: said("2027-03-12"),
    },
    line: onTenth,
  };

  it.each([
    "instead of the 10th, in May",
    "instead of the 10th. Of May",
    "instead of the 10th, thanks. June",
    "instead of the 10th. We will confirm the rest in Sept.",
    "instead of the 10th, as agreed on the call,\nbalance follows\n\nDEC",
    "instead of the 10th. We may call you",
    "instead of the 10th, see you (Apr)",
  ])("C1: %j leaves the ordinal uncovered", (text) => {
    expect(
      scan({ ...base, newMessage: `Deliver on 2027-03-12 ${text}` }),
    ).toContainEqual(num("10"));
  });

  it("C1: a later month in the attachment text is judged within that text", () => {
    expect(
      scan({
        ...base,
        newMessage: "See attached",
        attachmentsText:
          "Deliver on 2027-03-12 instead of the 10th, moved. June",
      }),
    ).toContainEqual(num("10", "attachmentsText"));
  });

  it.each([
    [
      "a month before the ordinal",
      "In March: 2027-03-12 instead of the 10th.",
      "",
    ],
    ["a month in the other text", "2027-03-12 instead of the 10th.", "June"],
    [
      "a word that only starts like a month",
      "2027-03-12 instead of the 10th. Maybe Marked",
      "",
    ],
  ])("C1: %s does not block the cover", (_n, newMessage, attachmentsText) => {
    // The bare month may be reported itself; only the ordinal must be covered.
    expect(scan({ ...base, newMessage, attachmentsText })).not.toContainEqual(
      num("10"),
    );
  });
});

describe("ordinal day cover: the lead-in directly follows the new date", () => {
  const scanOn = (
    newMessage: string,
    over: {
      current?: string;
      stated?: string;
      quote?: string;
      attachmentsText?: string;
    } = {},
  ) => {
    const current = over.current ?? "2027-03-10";
    return scan({
      newMessage,
      attachmentsText: over.attachmentsText ?? "",
      extraction: {
        replyType: "date_change",
        promisedDate: said(over.quote ?? over.stated ?? "2027-03-12"),
      },
      line: { requestedDate: current, promisedDate: current },
    });
  };

  it.each([
    "Deliver on 2027-03-12 instead of the 10th",
    "Deliver on 2027-03-12   instead of the 10th",
    "Deliver on 2027-03-12\ninstead of the 10th",
    "Deliver on 2027-03-12\t\r\nINSTEAD  OF\nTHE 10TH.",
    "DELIVER ON 2027-03-12 Instead Of The 10Th, thanks",
  ])("C1: %j is covered", (text) => {
    expect(scanOn(text)).toEqual([]);
  });

  it("C1: a month-name new date before the lead-in is covered", () => {
    expect(
      scanOn("Deliver on March 12, 2027 instead of the 10th", {
        quote: "March 12, 2027",
      }),
    ).toEqual([]);
  });

  it.each([
    ",",
    ", ",
    ".",
    ". Balance",
    " Balance",
    " -",
    ";",
    " (",
    ". The rest in May, not the",
    " and the rest",
  ])("C12: %j between the new date and the lead-in blocks the cover", (gap) => {
    expect(
      scanOn(`Deliver on 2027-03-12${gap} instead of the 10th`),
    ).toContainEqual(num("10"));
  });

  it("C12: a different date before the lead-in leaves the ordinal uncovered", () => {
    expect(
      scanOn("Deliver on 2027-03-12, rest 2027-03-20 instead of the 10th"),
    ).toContainEqual(num("10"));
    expect(
      scanOn("Deliver on 2027-03-12, rest 2027-03-10 instead of the 10th"),
    ).toEqual([num("10")]);
  });

  it("C1: the date before the lead-in must be covered by the promised date quote", () => {
    expect(
      scanOn("Deliver March 12, 2027. Also 2027-03-12 instead of the 10th", {
        quote: "March 12, 2027",
      }),
    ).toContainEqual(num("10"));
  });

  it("C1: a new date in the other text does not count", () => {
    expect(
      scanOn("Deliver on 2027-03-12", {
        attachmentsText: "instead of the 10th",
      }),
    ).toEqual([num("10", "attachmentsText")]);
  });

  it("C1: a stated date equal to the current promised date covers nothing", () => {
    expect(
      scanOn("for 2027-03-10 instead of the 10th", { stated: "2027-03-10" }),
    ).toEqual([num("10")]);
  });
});

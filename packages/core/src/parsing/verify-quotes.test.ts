import type { ExtractedField, ReplyExtraction } from "@mrp/schemas";
import { describe, expect, it } from "vitest";
import { verifyQuotes } from "./verify-quotes.js";

interface Source {
  subject: string | null;
  newMessage: string;
  attachmentsText: string;
}

const notStated: ExtractedField = { state: "not_stated", quotes: [] };
const stated = (quote: string): ExtractedField => ({
  state: "stated",
  quotes: [quote],
});
const ambiguous = (...quotes: string[]): ExtractedField => ({
  state: "ambiguous",
  quotes,
});

function extraction(overrides: Partial<ReplyExtraction> = {}): ReplyExtraction {
  return {
    replyType: "other",
    replyTypeQuote: null,
    lineRef: notStated,
    quantity: notStated,
    uom: notStated,
    unitPrice: notStated,
    currency: notStated,
    priceBasis: notStated,
    promisedDate: notStated,
    shipDate: notStated,
    deliverySplits: [],
    acceptanceQuote: null,
    caveatQuote: null,
    ...overrides,
  };
}

const source = (newMessage: string, rest: Partial<Source> = {}): Source => ({
  subject: null,
  newMessage,
  attachmentsText: "",
  ...rest,
});

// Verifies a single quote placed in quantity.quotes[0].
const verifyOne = (quote: string, src: Source) =>
  verifyQuotes(extraction({ quantity: stated(quote) }), src);

describe("C1: result shape", () => {
  it("C1: ok with no failures when every quote is found", () => {
    const result = verifyQuotes(
      extraction({
        replyType: "confirmation",
        replyTypeQuote: "confirmed",
        quantity: stated("500 pcs"),
        acceptanceQuote: "we accept",
      }),
      source("PO confirmed, 500 pcs, we accept"),
    );
    expect(result).toEqual({ ok: true, failures: [] });
  });

  it("C1: not ok when a quote fails, with ok false exactly when failures exist", () => {
    const result = verifyOne("999 pcs", source("500 pcs"));
    expect(result.ok).toBe(false);
    expect(result.failures).toHaveLength(1);
  });

  it("C1: accepts a null subject", () => {
    expect(verifyOne("500 pcs", source("500 pcs", { subject: null }))).toEqual({
      ok: true,
      failures: [],
    });
  });
});

describe("C2: every quote is checked", () => {
  const fieldNames = [
    "lineRef",
    "quantity",
    "uom",
    "unitPrice",
    "currency",
    "priceBasis",
    "promisedDate",
    "shipDate",
  ] as const;

  it.each(fieldNames)(
    "C2: a fabricated quote in %s is reported at its path",
    (name) => {
      const result = verifyQuotes(
        extraction({ [name]: stated("fabricated text") }),
        source("nothing relevant here"),
      );
      expect(result).toEqual({
        ok: false,
        failures: [
          {
            path: name + ".quotes[0]",
            quote: "fabricated text",
            reason: "not_found",
          },
        ],
      });
    },
  );

  it.each(fieldNames)("C2: a real quote in %s passes", (name) => {
    const result = verifyQuotes(
      extraction({ [name]: stated("real text") }),
      source("some real text here"),
    );
    expect(result).toEqual({ ok: true, failures: [] });
  });

  it("C2: every quote of an ambiguous field is checked", () => {
    const result = verifyQuotes(
      extraction({ quantity: ambiguous("500 pcs", "600 pcs") }),
      source("500 pcs"),
    );
    expect(result.failures).toEqual([
      { path: "quantity.quotes[1]", quote: "600 pcs", reason: "not_found" },
    ]);
  });

  it("C2: a fabricated replyTypeQuote is reported", () => {
    const result = verifyQuotes(
      extraction({ replyType: "confirmation", replyTypeQuote: "all good" }),
      source("see you"),
    );
    expect(result.failures).toEqual([
      { path: "replyTypeQuote", quote: "all good", reason: "not_found" },
    ]);
  });

  it("C2: a fabricated acceptanceQuote is reported", () => {
    const result = verifyQuotes(
      extraction({ acceptanceQuote: "we accept the order as is" }),
      source("we will look into it"),
    );
    expect(result.failures).toEqual([
      {
        path: "acceptanceQuote",
        quote: "we accept the order as is",
        reason: "not_found",
      },
    ]);
  });

  it("C2: delivery split quantity and date quotes are checked", () => {
    const result = verifyQuotes(
      extraction({
        deliverySplits: [
          { quantity: "100 pcs", date: "2027-01-10" },
          { quantity: "200 pcs", date: "2027-02-10" },
        ],
      }),
      source("100 pcs on 2027-01-10"),
    );
    expect(result.failures).toEqual([
      {
        path: "deliverySplits[1].quantity",
        quote: "200 pcs",
        reason: "not_found",
      },
      {
        path: "deliverySplits[1].date",
        quote: "2027-02-10",
        reason: "not_found",
      },
    ]);
  });

  it("C2: a null quote in a delivery split is skipped", () => {
    const result = verifyQuotes(
      extraction({
        deliverySplits: [
          { quantity: "100 pcs", date: null },
          { quantity: null, date: "2027-01-10" },
        ],
      }),
      source("100 pcs then 2027-01-10"),
    );
    expect(result).toEqual({ ok: true, failures: [] });
  });

  it("C2: an extraction with no quotes is ok, even with empty texts", () => {
    expect(verifyQuotes(extraction(), source(""))).toEqual({
      ok: true,
      failures: [],
    });
  });
});

describe("C3: the three texts are searched one at a time", () => {
  const src: Source = {
    subject: "RE: PO 1001 subject-only",
    newMessage: "body-only text",
    attachmentsText: "attachment-only text",
  };

  it.each([
    ["subject", "subject-only"],
    ["new message", "body-only text"],
    ["attachment text", "attachment-only text"],
  ])("C3: finds a quote in the %s", (_label, quote) => {
    expect(verifyOne(quote, src)).toEqual({ ok: true, failures: [] });
  });

  it.each([
    [
      "subject into new message",
      { subject: "PO 1001", newMessage: "confirmed", attachmentsText: "" },
      "PO 1001 confirmed",
    ],
    [
      "subject into new message with line break",
      { subject: "PO 1001", newMessage: "confirmed", attachmentsText: "" },
      "PO 1001\nconfirmed",
    ],
    [
      "new message into attachment",
      { subject: null, newMessage: "ship on", attachmentsText: "2027-01-01" },
      "ship on 2027-01-01",
    ],
    [
      "new message into attachment without a gap",
      { subject: null, newMessage: "ship on ", attachmentsText: "2027-01-01" },
      "ship on 2027-01-01",
    ],
    [
      "attachment into subject (reverse order)",
      { subject: "confirmed", newMessage: "", attachmentsText: "PO 1001" },
      "PO 1001 confirmed",
    ],
    [
      "subject through to attachment",
      { subject: "alpha", newMessage: "beta", attachmentsText: "gamma" },
      "alpha beta gamma",
    ],
  ] as [string, Source, string][])(
    "C3: not found when a quote spans %s",
    (_label, src2, quote) => {
      const result = verifyOne(quote, src2);
      expect(result.ok).toBe(false);
      expect(result.failures).toEqual([
        { path: "quantity.quotes[0]", quote, reason: "not_found" },
      ]);
    },
  );
});

describe("C4: text only in a removed quoted message", () => {
  it("C4: a quote of text that is absent from newMessage is not found", () => {
    // The earlier message said "price 12.50"; ingest removed it from newMessage.
    const result = verifyQuotes(
      extraction({ unitPrice: stated("price 12.50") }),
      source("Thanks, will ship soon.", { subject: "RE: PO 1001" }),
    );
    expect(result.failures).toEqual([
      {
        path: "unitPrice.quotes[0]",
        quote: "price 12.50",
        reason: "not_found",
      },
    ]);
  });

  it("C4: a quote half in newMessage and half in the removed text is not found", () => {
    const result = verifyOne(
      "will ship soon on 2027-03-03",
      source("Thanks, will ship soon."),
    );
    expect(result.failures.map((f) => f.reason)).toEqual(["not_found"]);
  });
});

describe("C5: whitespace and NFC are normalized, nothing else", () => {
  it.each([
    ["double space in text", "500 pcs", "500  pcs"],
    ["tab in text", "500 pcs", "500\tpcs"],
    ["line break in text", "500 pcs", "500\r\npcs"],
    ["no-break space in text", "500 pcs", "500 pcs"],
    ["mixed run in text", "500 pcs", "500 \t\n  pcs"],
    ["line break in quote", "500\npcs", "500 pcs"],
    ["no-break space in quote", "500 pcs", "500 pcs"],
    ["run in quote", "500 \t\r\n  pcs", "500 pcs"],
    ["leading and trailing whitespace in quote", " \n\t500 pcs  ", "500 pcs"],
  ])("C5: matches with %s", (_label, quote, text) => {
    expect(verifyOne(quote, source("ok " + text + " ok"))).toEqual({
      ok: true,
      failures: [],
    });
  });

  it("C5: a quote's leading and trailing whitespace is ignored at the text edges", () => {
    expect(verifyOne("  500 pcs  ", source("500 pcs"))).toEqual({
      ok: true,
      failures: [],
    });
  });

  it("C5: a decomposed quote matches composed text (NFC)", () => {
    const composed = "café order";
    const decomposed = "café order";
    expect(verifyOne(decomposed, source(composed)).ok).toBe(true);
  });

  it("C5: a composed quote matches decomposed text (NFC)", () => {
    const composed = "café order";
    const decomposed = "café order";
    expect(verifyOne(composed, source(decomposed)).ok).toBe(true);
  });

  it.each([
    ["case change", "Confirmed", "we confirmed it"],
    ["case change upper", "CONFIRMED", "we confirmed it"],
    ["fullwidth digits in quote", "１２.５０", "price 12.50 ok"],
    ["fullwidth digits in text", "12.50", "price １２.５０ ok"],
    ["fullwidth letters", "ＣＯＮ", "CON"],
    ["Cyrillic look-alike", "СON", "CON"],
    ["different dash", "2027‐01‐01", "2027-01-01"],
    ["added zero-width space inside", "con​firmed", "confirmed"],
    ["missing space", "500pcs", "500 pcs"],
    ["extra word", "we confirmed it today", "we confirmed it"],
    ["base letter vs decomposed accent", "cafe", "café au lait"],
  ])("C5: does not match after %s", (_label, quote, text) => {
    const result = verifyOne(quote, source(text));
    expect(result.ok).toBe(false);
    expect(result.failures).toEqual([
      { path: "quantity.quotes[0]", quote, reason: "not_found" },
    ]);
  });

  it("C5: failure quote is reported as submitted, not normalized", () => {
    const quote = "  missing  text\n";
    const result = verifyOne(quote, source("something else"));
    expect(result.failures[0]?.quote).toBe(quote);
  });
});

describe("C6: a quote with no visible character", () => {
  it.each([
    ["empty", ""],
    ["spaces", "   "],
    ["tabs and line breaks", "\t\r\n"],
    ["no-break space", " "],
    ["zero-width space", "​"],
    ["BOM", "﻿"],
    ["zero-width joiner and non-joiner", "‍‌"],
    ["soft hyphen", "­"],
    ["word joiner", "⁠"],
    ["whitespace mixed with zero-width", " ​ ﻿\n"],
  ])("C6: %s fails with no_visible_text", (_label, quote) => {
    const result = verifyOne(
      quote,
      source("text with ​ and ﻿ and ­ and   spaces\n\t", {
        subject: "​",
        attachmentsText: "​​",
      }),
    );
    expect(result).toEqual({
      ok: false,
      failures: [
        { path: "quantity.quotes[0]", quote, reason: "no_visible_text" },
      ],
    });
  });

  it("C6: a blank replyTypeQuote and acceptanceQuote fail too", () => {
    const result = verifyQuotes(
      extraction({ replyTypeQuote: "​", acceptanceQuote: " " }),
      source("a ​ b"),
    );
    expect(result.failures).toEqual([
      { path: "replyTypeQuote", quote: "​", reason: "no_visible_text" },
      { path: "acceptanceQuote", quote: " ", reason: "no_visible_text" },
    ]);
  });

  it("C6: a blank delivery split quote fails", () => {
    const result = verifyQuotes(
      extraction({ deliverySplits: [{ quantity: "﻿", date: null }] }),
      source("x"),
    );
    expect(result.failures).toEqual([
      {
        path: "deliverySplits[0].quantity",
        quote: "﻿",
        reason: "no_visible_text",
      },
    ]);
  });
});

describe("C7: a quote inside a longer word or number", () => {
  it.each([
    ["12.50 inside 112.50", "12.50", "price 112.50 each"],
    ["12.50 inside 12.505", "12.50", "price 12.505 each"],
    ["12.50 inside 12.50.5", "12.50", "price 12.50.5 each"],
    ["12.50 inside 12.50,5", "12.50", "price 12.50,5 each"],
    ["12.50 inside 1,12.50", "12.50", "price 1,12.50 each"],
    ["12.50 inside 12.50 with letter before", "12.50", "price x12.50 each"],
    ["12.50 inside 12.50 with letter after", "12.50", "price 12.50x each"],
    ["12,50 inside 112,50", "12,50", "price 112,50 each"],
    ["12,50 inside 12,505", "12,50", "price 12,505 each"],
    ["EA inside EACH", "EA", "qty 5 EACH"],
    ["EA inside PEA", "EA", "qty 5 PEA"],
    ["EA inside BEAR", "EA", "BEAR"],
    ["100 inside 100pcs", "100", "send 100pcs"],
    ["100 inside 1000", "100", "send 1000 pcs"],
    ["100 inside 2100", "100", "send 2100 pcs"],
    ["100 inside PO100", "100", "see PO100 now"],
    ["100 inside 100.5", "100", "send 100.5 pcs"],
    ["100 inside 100,000", "100", "send 100,000 pcs"],
    ["100 inside 0.100", "100", "send 0.100 pcs"],
    ["PO 1001 inside PO 10015", "PO 1001", "re PO 10015"],
    ["a quote ending in a letter inside a longer word", "confirm", "confirmed"],
    [
      "a quote starting with a letter inside a longer word",
      "firmed",
      "confirmed",
    ],
    ["an underscore-free alphanumeric id", "A12", "id XA12"],
    ["accented letter after", "caf", "caf\u00e9 au lait"],
    ["accented letter before", "e", "ée"],
    ["B1: .50 inside 12.50", ".50", "price 12.50 each"],
    ["B1: 12. inside 12.50", "12.", "price 12.50 each"],
    ["B1: ,500 inside 1,500", ",500", "send 1,500 pcs"],
    ["B1: 1, inside 1,500", "1,", "send 1,500 pcs"],
    [
      "B2: 12.50 after a ZWSP inside 1\u200b12.50",
      "12.50",
      "price 1\u200b12.50 each",
    ],
    [
      "B2: 500 after a soft hyphen inside 1\u00ad500",
      "500",
      "send 1\u00ad500 pcs",
    ],
    ["B2: 1 before a ZWSP inside 1\u200b000", "1", "send 1\u200b000 pcs"],
    ["B2: 12.50 before a ZWSP and a digit", "12.50", "price 12.50\u200b5 each"],
    [
      "B2: quote ending in a ZWSP before a digit",
      "12.50\u200b",
      "price 12.50\u200b5 each",
    ],
    ["B2: 100 before a word joiner and a digit", "100", "send 100\u20605 pcs"],
    ["B2: 100 after a word joiner and a digit", "100", "send 5\u2060100 pcs"],
  ])("C7: %s fails with mid_token", (_label, quote, text) => {
    const result = verifyOne(quote, source(text));
    expect(result).toEqual({
      ok: false,
      failures: [{ path: "quantity.quotes[0]", quote, reason: "mid_token" }],
    });
  });

  it.each([
    [
      "inside subject",
      { subject: "re 112.50", newMessage: "", attachmentsText: "" },
    ],
    [
      "inside attachment",
      { subject: null, newMessage: "", attachmentsText: "112.50" },
    ],
  ] as [string, Source][])("C7: mid_token also applies %s", (_label, src) => {
    expect(verifyOne("12.50", src).failures.map((f) => f.reason)).toEqual([
      "mid_token",
    ]);
  });

  it("C7: the whole word quoted passes (100pcs)", () => {
    expect(verifyOne("100pcs", source("send 100pcs now")).ok).toBe(true);
  });

  it.each([
    ["12.50 at line start", "12.50", "12.50 each"],
    ["12.50 at line end", "12.50", "price 12.50"],
    ["12.50 followed by period", "12.50", "price is 12.50."],
    ["12.50 followed by comma and space", "12.50", "12.50, then 13"],
    ["12.50 followed by comma and letter", "12.50", "12.50,thanks"],
    ["12.50 in parentheses", "12.50", "(12.50)"],
    ["12.50 after a currency symbol", "12.50", "$12.50"],
    ["12.50 after a minus", "12.50", "-12.50"],
    ["EA as a separate word", "EA", "5 EA each"],
    ["EA in a slash list", "EA", "pcs/EA/box"],
    ["EA after a digit-space", "EA", "5 EA"],
    ["100 as a separate number", "100", "send 100 pcs"],
    ["100 in parentheses", "100", "qty (100)"],
    ["100 followed by sentence period", "100", "we send 100."],
    ["quote that starts and ends in punctuation", "(100)", "x(100)y"],
    ["quote ending with a period before a letter", "approx.", "approx.5"],
    ["multi-word quote at word boundaries", "100 pcs", "send 100 pcs."],
    ["B1: .50 preceded by a space", ".50", "price .50 each"],
    ["B1: .50 at text start", ".50", ".50 each"],
    ["B1: 12. followed by a space", "12.", "price 12. each"],
    ["B1: ,500 preceded by a space", ",500", "send ,500 pcs"],
    [
      "B2: format char between quote and a space",
      "12.50",
      "price 12.50\u200b each",
    ],
    [
      "B2: format char between a space and quote",
      "12.50",
      "price \u200b12.50 each",
    ],
    [
      "B2: format char between quote and a paren",
      "12.50",
      "(\u200b12.50\u2060)",
    ],
    [
      "B2: format chars on both sides next to punctuation",
      "100",
      "x:\u00ad100\u200b.",
    ],
  ])("C7: %s passes", (_label, quote, text) => {
    expect(verifyOne(quote, source(text))).toEqual({ ok: true, failures: [] });
  });

  it.each([
    ["proper occurrence first", "12.50", "price 12.50 not 112.50"],
    ["proper occurrence last", "12.50", "was 112.50 now 12.50"],
    ["proper occurrence between", "EA", "EACH then EA then PEA"],
    ["100 proper and mid-token", "100", "100pcs or 1000 or 100 total"],
    ["mid-token in subject, proper in body", "12.50", "12.50"],
  ])("C7: %s passes when one occurrence is proper", (label, quote, text) => {
    const src =
      label === "mid-token in subject, proper in body"
        ? source(text, { subject: "112.50" })
        : source(text);
    expect(verifyOne(quote, src)).toEqual({ ok: true, failures: [] });
  });

  it("C7: a mid-token hit does not hide a not_found (quote absent entirely)", () => {
    expect(verifyOne("13.50", source("price 112.50")).failures[0]?.reason).toBe(
      "not_found",
    );
  });

  it("C7: a quote with whitespace normalised still obeys token edges", () => {
    expect(verifyOne("12.50", source("a 112.50")).failures[0]?.reason).toBe(
      "mid_token",
    );
  });
});

describe("C8: not found", () => {
  it.each([
    [
      "B3: lone low surrogate before a real char",
      "\udfcf\ud835\udfd0",
      "\ud835\udfcf\ud835\udfd0",
    ],
    ["B3: lone low surrogate alone", "\udfcf", "x \ud835\udfcf\ud835\udfd0 y"],
    ["B3: lone high surrogate alone", "\ud835", "x \ud835\udfcf\ud835\udfd0 y"],
    [
      "B3: lone high surrogate after a real char",
      "\ud835\udfcf\ud835",
      "\ud835\udfcf\ud835\udfd0",
    ],
    ["B3: lone surrogate inside ascii", "a\udfcfb", "a\udfcfb"],
    ["absent text", "never said this", "completely different"],
    ["text only in a different case", "Shipped", "shipped"],
    ["empty source", "anything", ""],
    ["longer than source", "a quote that is far longer than the text", "short"],
    ["words in another order", "pcs 500", "500 pcs"],
  ])("C8: %s fails with not_found", (_label, quote, text) => {
    expect(verifyOne(quote, source(text))).toEqual({
      ok: false,
      failures: [{ path: "quantity.quotes[0]", quote, reason: "not_found" }],
    });
  });
});

describe("C9: failures are all listed, in order, with paths", () => {
  it("C9: lists every bad quote in extraction order with its reason", () => {
    const result = verifyQuotes(
      extraction({
        lineRef: stated("line 1"),
        quantity: ambiguous("500 pcs", "600 pcs", "​"),
        unitPrice: stated("112.50"),
        shipDate: stated("2027-05-05"),
        deliverySplits: [
          { quantity: "100 pcs", date: "2027-01-10" },
          { quantity: "200 pcs", date: "2027-02-10" },
        ],
      }),
      source("line 1; 500 pcs; price 1112.505; 100 pcs on 2027-01-10"),
    );
    expect(result.ok).toBe(false);
    expect(result.failures).toEqual([
      { path: "quantity.quotes[1]", quote: "600 pcs", reason: "not_found" },
      { path: "quantity.quotes[2]", quote: "​", reason: "no_visible_text" },
      { path: "unitPrice.quotes[0]", quote: "112.50", reason: "mid_token" },
      { path: "shipDate.quotes[0]", quote: "2027-05-05", reason: "not_found" },
      {
        path: "deliverySplits[1].quantity",
        quote: "200 pcs",
        reason: "not_found",
      },
      {
        path: "deliverySplits[1].date",
        quote: "2027-02-10",
        reason: "not_found",
      },
    ]);
  });

  it("C9: fields are reported in the order lineRef, quantity, uom, unitPrice, currency, priceBasis, promisedDate, shipDate", () => {
    const result = verifyQuotes(
      extraction({
        shipDate: stated("q8"),
        promisedDate: stated("q7"),
        priceBasis: stated("q6"),
        currency: stated("q5"),
        unitPrice: stated("q4"),
        uom: stated("q3"),
        quantity: stated("q2"),
        lineRef: stated("q1"),
      }),
      source("nothing"),
    );
    expect(result.failures.map((f) => f.path)).toEqual([
      "lineRef.quotes[0]",
      "quantity.quotes[0]",
      "uom.quotes[0]",
      "unitPrice.quotes[0]",
      "currency.quotes[0]",
      "priceBasis.quotes[0]",
      "promisedDate.quotes[0]",
      "shipDate.quotes[0]",
    ]);
  });

  it("C9: every kind of quote can fail in one result", () => {
    const result = verifyQuotes(
      extraction({
        replyType: "confirmation",
        replyTypeQuote: "bad reply type",
        quantity: stated("bad quantity"),
        deliverySplits: [{ quantity: "bad split q", date: "bad split d" }],
        acceptanceQuote: "bad acceptance",
      }),
      source("nothing"),
    );
    expect(result.failures.map((f) => f.path)).toEqual([
      "replyTypeQuote",
      "quantity.quotes[0]",
      "deliverySplits[0].quantity",
      "deliverySplits[0].date",
      "acceptanceQuote",
    ]);
    expect(result.failures.every((f) => f.reason === "not_found")).toBe(true);
  });

  it("C9: a repeated quote at two paths is reported at both", () => {
    const result = verifyQuotes(
      extraction({ quantity: stated("same"), uom: stated("same") }),
      source("other"),
    );
    expect(result.failures.map((f) => f.path)).toEqual([
      "quantity.quotes[0]",
      "uom.quotes[0]",
    ]);
  });
});

describe("C10: deterministic and pure", () => {
  const ex = extraction({
    quantity: ambiguous("500 pcs", "nope"),
    deliverySplits: [{ quantity: "112.50", date: null }],
    acceptanceQuote: "​",
  });
  const src = source("500 pcs 112.50", { subject: "s" });

  it("C10: gives identical results for the same input", () => {
    expect(verifyQuotes(ex, src)).toEqual(verifyQuotes(ex, src));
  });

  it("C10: does not mutate its inputs", () => {
    const exBefore = structuredClone(ex);
    const srcBefore = structuredClone(src);
    verifyQuotes(ex, src);
    expect(ex).toEqual(exBefore);
    expect(src).toEqual(srcBefore);
  });

  it("C10: gives the same result for an equal copy of the input", () => {
    expect(verifyQuotes(structuredClone(ex), structuredClone(src))).toEqual(
      verifyQuotes(ex, src),
    );
  });
});

describe("C2: caveatQuote is verified like acceptanceQuote", () => {
  const caveat = (q: string | null, src: Source) =>
    verifyQuotes(extraction({ caveatQuote: q }), src);

  it.each<[string, string, Source]>([
    [
      "the new message",
      "currently on backorder",
      source("We accept. Item is currently on backorder."),
    ],
    [
      "the subject",
      "delayed a few days",
      source("hello", { subject: "PO 1001 delayed a few days" }),
    ],
    [
      "the attachment text",
      "subject to credit approval",
      source("see attached", {
        attachmentsText: "Terms: subject to credit approval.",
      }),
    ],
  ])("C2: a caveatQuote found in %s passes", (_label, quote, src) => {
    expect(caveat(quote, src)).toEqual({ ok: true, failures: [] });
  });

  it("C2: a null caveatQuote is skipped", () => {
    expect(caveat(null, source("anything"))).toEqual({
      ok: true,
      failures: [],
    });
  });

  it("C2: a fabricated caveatQuote is reported at its path", () => {
    expect(caveat("on backorder", source("we accept the order"))).toEqual({
      ok: false,
      failures: [
        { path: "caveatQuote", quote: "on backorder", reason: "not_found" },
      ],
    });
  });

  it("C2: a caveatQuote found only in the middle of a token fails with mid_token", () => {
    expect(caveat("order", source("reorder soon"))).toEqual({
      ok: false,
      failures: [{ path: "caveatQuote", quote: "order", reason: "mid_token" }],
    });
  });

  it.each(["​", " ", "​ ​"])(
    "C2: a caveatQuote with no visible characters (%j) fails with no_visible_text",
    (quote) => {
      expect(caveat(quote, source("a ​ b"))).toEqual({
        ok: false,
        failures: [{ path: "caveatQuote", quote, reason: "no_visible_text" }],
      });
    },
  );

  it("C2: acceptanceQuote and caveatQuote failures are both reported", () => {
    const result = verifyQuotes(
      extraction({ acceptanceQuote: "we accept", caveatQuote: "backorder" }),
      source("nothing"),
    );
    expect(result.ok).toBe(false);
    expect(result.failures.map((f) => f.path).sort()).toEqual([
      "acceptanceQuote",
      "caveatQuote",
    ]);
  });

  it("C2: a good caveatQuote does not hide a bad acceptanceQuote", () => {
    const result = verifyQuotes(
      extraction({ acceptanceQuote: "we accept", caveatQuote: "backorder" }),
      source("item on backorder"),
    );
    expect(result.failures).toEqual([
      { path: "acceptanceQuote", quote: "we accept", reason: "not_found" },
    ]);
  });
});

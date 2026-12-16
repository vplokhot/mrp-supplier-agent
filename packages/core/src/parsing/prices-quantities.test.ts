import { afterEach, describe, expect, it, vi } from "vitest";
import type { UomAliases } from "./normalize-uom.js";
import {
  parseCurrency,
  parsePrice,
  parsePriceBasis,
  parseQuantity,
} from "./prices-quantities.js";

// Alias table from docs/tasks/normalize-uom.md (core has no built-in table).
const mvpAliases: UomAliases = {
  pcs: "EA",
  ea: "EA",
  each: "EA",
  m: "M",
  meter: "M",
  meters: "M",
  metre: "M",
  metres: "M",
  kg: "KG",
  kgs: "KG",
  kilogram: "KG",
  kilograms: "KG",
};

// Used only to prove the parser consults the table it is given and nothing
// else. The approved MVP table does not list `piece` or `pc` (C12, C13).
const extendedAliases: UomAliases = { ...mvpAliases, piece: "EA", pc: "EA" };

const resolvedPrice = (cents: number) => ({ status: "resolved", cents });
const ambPrice = (reason: string) => ({ status: "ambiguous", reason });
type QtyUnit =
  | { kind: "none" }
  | { kind: "known"; uom: string }
  | { kind: "unknown"; text: string };
const resolvedQty = (value: number, unit: QtyUnit = { kind: "none" }) => ({
  status: "resolved",
  value,
  unit,
});
const ambQty = (reason: string) => ({ status: "ambiguous", reason });
const none = { kind: "none" } as const;
const ea = { kind: "known", uom: "EA" } as const;

afterEach(() => {
  vi.useRealTimers();
});

// ---------------------------------------------------------------------------
// Numbers (shared): C1 to C4 run through both parsePrice and parseQuantity.
// ---------------------------------------------------------------------------

const sharedAmbiguous: [string, string, string][] = [
  // C1: grouping and decimal mark
  ["C1", "1.000,50", "bad_number_format"],
  ["C1", "1,00", "bad_number_format"],
  ["C1", "1,0000", "bad_number_format"],
  ["C1", "12,34.5", "bad_number_format"],
  ["C1", "1.2.3", "bad_number_format"],
  ["C1", "1,000,00", "bad_number_format"],
  ["C1", "1,23", "bad_number_format"],
  ["C1", "1234,567", "bad_number_format"],
  ["C1", "1 500", "bad_number_format"],
  ["C1", "1'500", "bad_number_format"],
  ["C1", "1\u2019500", "bad_number_format"],
  ["C1", "1\u00A0500", "bad_number_format"],
  ["C1", "1\u2009500", "bad_number_format"],
  // C2: non-ASCII digits and exponent notation
  ["C2", "\uFF11\uFF12", "unrecognized_text"],
  ["C2", "\u0661\u0662", "unrecognized_text"],
  ["C2", "\u00B2", "unrecognized_text"],
  ["C2", "\u00BD", "unrecognized_text"],
  ["C2", "12.5\uFF10", "unrecognized_text"],
  ["C2", "1e3", "unrecognized_text"],
  // C3: more than one number, or none
  ["C3", "12.50 or 13.00", "multiple_numbers"],
  ["C3", "500-600", "multiple_numbers"],
  ["C3", "1/2", "multiple_numbers"],
  ["C3", "12.50 and 500", "multiple_numbers"],
  ["C3", "five hundred", "no_number"],
  ["C3", "a dozen", "no_number"],
  ["C3", "", "no_number"],
  ["C3", "   ", "no_number"],
  ["C3", "soon", "no_number"],
  // C4: negatives
  ["C4", "-12.50", "negative"],
  ["C4", "-500", "negative"],
  ["C4", "\u2212 5", "negative"],
  ["C4", "\u22125", "negative"],
  ["C4", "(12.50)", "negative"],
  ["C4", "(500)", "negative"],
];

describe("shared number rules (parsePrice)", () => {
  it.each(sharedAmbiguous)("%s: price %j is %s", (_id, input, reason) => {
    expect(parsePrice(input)).toEqual(ambPrice(reason));
  });
});

describe("shared number rules (parseQuantity)", () => {
  it.each(sharedAmbiguous)("%s: quantity %j is %s", (_id, input, reason) => {
    expect(parseQuantity(input, mvpAliases)).toEqual(ambQty(reason));
  });
});

describe("C1: accepted grouping and plain digits", () => {
  it.each([
    ["1,000", 1000],
    ["12,345.67", 12345.67],
    ["1,000,000", 1000000],
    ["123,456", 123456],
    ["12,345", 12345],
    ["1000", 1000],
    ["12.5", 12.5],
    ["12", 12],
    [".5", 0.5],
  ])("C1: quantity %j is %d", (input, value) => {
    expect(parseQuantity(input, mvpAliases)).toEqual(resolvedQty(value));
  });

  it.each([
    ["1,000", 100000],
    ["12,345.67", 1234567],
    ["1,000,000", 100000000],
    ["999,999.99", 99999999],
    ["1000", 100000],
    ["12.5", 1250],
    ["12", 1200],
    [".50", 50],
  ])("C1: price %j is %d cents", (input, cents) => {
    expect(parsePrice(input)).toEqual(resolvedPrice(cents));
  });
});

// ---------------------------------------------------------------------------
// C5: determinism
// ---------------------------------------------------------------------------

describe("C5: determinism", () => {
  const prices = ["$12.50", "0.29", "12.505", "approx 12", "", "1.000,50"];
  const currencies = ["CAD 12.50", "$12.50", "12.50", "CAD / USD", "\u00A5"];
  const bases = ["per kg", "per 100", "per box", "12.50", "per piece, net 30"];
  const quantities = ["500 pcs", "0", "500 pallets", "about 500", "1e12"];

  it("C5: parsePrice returns equal results for the same input", () => {
    for (const q of prices) expect(parsePrice(q)).toEqual(parsePrice(q));
  });

  it("C5: parseCurrency returns equal results for the same input", () => {
    for (const q of currencies)
      expect(parseCurrency(q)).toEqual(parseCurrency(q));
  });

  it("C5: parsePriceBasis returns equal results for the same input", () => {
    for (const q of bases)
      expect(parsePriceBasis(q, mvpAliases)).toEqual(
        parsePriceBasis(q, mvpAliases),
      );
  });

  it("C5: parseQuantity returns equal results for the same input", () => {
    for (const q of quantities)
      expect(parseQuantity(q, mvpAliases)).toEqual(
        parseQuantity(q, mvpAliases),
      );
  });

  it("C5: results do not depend on the clock", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2020-01-01T00:00:00Z"));
    const early = {
      p: prices.map((q) => parsePrice(q)),
      c: currencies.map((q) => parseCurrency(q)),
      b: bases.map((q) => parsePriceBasis(q, mvpAliases)),
      n: quantities.map((q) => parseQuantity(q, mvpAliases)),
    };
    vi.setSystemTime(new Date("2031-12-31T23:59:59Z"));
    const late = {
      p: prices.map((q) => parsePrice(q)),
      c: currencies.map((q) => parseCurrency(q)),
      b: bases.map((q) => parsePriceBasis(q, mvpAliases)),
      n: quantities.map((q) => parseQuantity(q, mvpAliases)),
    };
    expect(late).toEqual(early);
  });

  it("C5: the alias table is not mutated", () => {
    const aliases: UomAliases = { ...mvpAliases };
    parsePriceBasis("per kg", aliases);
    parseQuantity("500 pallets", aliases);
    expect(aliases).toEqual(mvpAliases);
  });

  it("C5: a frozen alias table works", () => {
    const frozen = Object.freeze({ ...mvpAliases });
    expect(parsePriceBasis("per kg", frozen)).toEqual({
      status: "resolved",
      uom: "KG",
    });
    expect(parseQuantity("500 pcs", frozen)).toEqual(resolvedQty(500, ea));
  });
});

// ---------------------------------------------------------------------------
// Prices: C6 to C8
// ---------------------------------------------------------------------------

describe("parsePrice", () => {
  it.each([
    // C6 examples
    ["12.50", 1250],
    ["$12.50", 1250],
    ["12.5", 1250],
    ["12", 1200],
    [".50", 50],
    ["1,250.00", 125000],
    ["CAD 12.50", 1250],
    ["$12.50 CAD", 1250],
    ["US$12.50", 1250],
    ["12.50 each", 1250],
    ["12.50/ea", 1250],
    ["12.50 per pcs", 1250],
    ["12.50 per box", 1250],
    ["unit price 12.50", 1250],
    ["Price is now $12.50.", 1250],
    // C6 floating-point-prone values
    ["0.29", 29],
    ["1.15", 115],
    ["4.35", 435],
    ["19.99", 1999],
    ["0.07", 7],
    ["0.57", 57],
    ["1.10", 110],
    ["8.20", 820],
    ["0.01", 1],
    ["0.010", 1],
    ["$0.29", 29],
    // C8 trailing zeros that round-trip
    ["12.500", 1250],
    ["12.5000", 1250],
  ])("C6: price %j is %d cents", (input, cents) => {
    expect(parsePrice(input)).toEqual(resolvedPrice(cents));
  });

  it.each([
    ["C7", "price 12.50", 1250],
    ["C7", "unit price 12.50", 1250],
    ["C7", "is 12.50", 1250],
    ["C7", "now 12.50", 1250],
    ["C7", "at 12.50", 1250],
    ["C7", "of 12.50", 1250],
    ["C7", "new 12.50", 1250],
    ["C7", "new price is now at $12.50", 1250],
    ["C7", "UNIT PRICE 12.50", 1250],
    ["C7", "Price Is Now $12.50", 1250],
    ["C7", "AT 12.50", 1250],
    ["C7", "12.50 EACH", 1250],
    ["C7", "12.50 Each", 1250],
    ["C7", "12.50 EA", 1250],
    ["C7", "12.50 ea", 1250],
    ["C7", "12.50/EA", 1250],
    ["C7", "12.50 PER PIECE", 1250],
    ["C7", "12.50 Per Piece", 1250],
    ["C7", "12.50 per kg", 1250],
    ["C7", "12.50 per box", 1250],
    ["C7", "12.50 per 100", 1250],
    ["C7", "12.50/1000", 1250],
    ["C7", "12.50.", 1250],
    ["C7", "12.50,", 1250],
    ["C7", "12.50;", 1250],
    ["C7", "12.50:", 1250],
    ["C7", "12.", 1200],
    ["C7", "  12.50  ", 1250],
    ["C7", "CAD $12.50", 1250],
    ["C7", "$12.50 USD", 1250],
    ["C7", "CA$12.50", 1250],
    ["C7", "C$12.50", 1250],
    ["C7", "\u20AC12.50", 1250],
    ["C7", "\u00A312.50", 1250],
    ["C7", "12.50 EUR", 1250],
    ["C7", "12.50 GBP", 1250],
  ])("%s: price %j resolves to %d cents", (_id, input, cents) => {
    expect(parsePrice(input)).toEqual(resolvedPrice(cents));
  });

  it.each([
    ["approximately $12.50"],
    ["$12.50 + GST"],
    ["$12.50 plus freight"],
    ["at least $12.50"],
    ["from $12.50"],
    ["net $12.50"],
    ["not $12.50"],
    ["$12.50 tbc"],
    ["~$12.50"],
    ["about 12.50"],
    ["approx. 12.50"],
    ["approx 12.50"],
    ["min 12.50"],
    ["minimum 12.50"],
    ["up to 12.50"],
    ["12.50 GST"],
    ["12.50 + tax"],
    ["12.50 plus freight"],
    ["12.50 or less"],
    ["12.50 max"],
    ["12.50 firm"],
    ["quoted 12.50"],
    ["ABOUT 12.50"],
    ["Approximately $12.50"],
    ["NOT $12.50"],
    ["12.50*"],
    ["12.50 (tbc)"],
  ])("C7: price %j is unrecognized_text", (input) => {
    expect(parsePrice(input)).toEqual(ambPrice("unrecognized_text"));
  });

  it.each([
    ["0", "below_one_cent"],
    ["0.00", "below_one_cent"],
    ["0.0", "below_one_cent"],
    ["$0", "below_one_cent"],
    ["0.005", "below_one_cent"],
    ["0.001", "below_one_cent"],
    [".005", "below_one_cent"],
    ["12.505", "fractional_cents"],
    ["12.5050", "fractional_cents"],
    ["1.005", "fractional_cents"],
    ["2.675", "fractional_cents"],
    ["0.015", "fractional_cents"],
    ["12.501", "fractional_cents"],
  ])("C8: price %j is %s", (input, reason) => {
    expect(parsePrice(input)).toEqual(ambPrice(reason));
  });

  it("C8: the largest safe integer of cents resolves", () => {
    expect(parsePrice("90071992547409.91")).toEqual(
      resolvedPrice(9007199254740991),
    );
  });

  it.each([
    ["90071992547409.92"],
    ["90071992547410"],
    ["99999999999999999999"],
    ["99999999999999999999.99"],
    ["1,000,000,000,000,000,000"],
  ])("C8: price %j is too_large", (input) => {
    expect(parsePrice(input)).toEqual(ambPrice("too_large"));
  });
});

// ---------------------------------------------------------------------------
// Currency: C9 to C11
// ---------------------------------------------------------------------------

describe("parseCurrency", () => {
  it.each([
    ["C9", "CAD", "CAD"],
    ["C9", "cad", "CAD"],
    ["C9", "Cad", "CAD"],
    ["C9", "CA$", "CAD"],
    ["C9", "ca$", "CAD"],
    ["C9", "Ca$", "CAD"],
    ["C9", "C$", "CAD"],
    ["C9", "c$", "CAD"],
    ["C9", "CA$12.50", "CAD"],
    ["C9", "C$12.50", "CAD"],
    ["C9", "CAD 12.50", "CAD"],
    ["C9", "12.50 CAD", "CAD"],
    ["C9", "CAD $12.50", "CAD"],
    ["C9", "$12.50 CAD", "CAD"],
    ["C9", "CAD CA$12.50", "CAD"],
    ["C9", "USD", "USD"],
    ["C9", "usd", "USD"],
    ["C9", "US$", "USD"],
    ["C9", "us$", "USD"],
    ["C9", "US$12.50", "USD"],
    ["C9", "12.50 USD", "USD"],
    ["C9", "$12.50 USD", "USD"],
    ["C9", "USD $12.50", "USD"],
    ["C9", "EUR", "EUR"],
    ["C9", "eur", "EUR"],
    ["C9", "\u20AC", "EUR"],
    ["C9", "\u20AC12.50", "EUR"],
    ["C9", "12.50 EUR", "EUR"],
    ["C9", "GBP", "GBP"],
    ["C9", "gbp", "GBP"],
    ["C9", "\u00A3", "GBP"],
    ["C9", "\u00A312.50", "GBP"],
    ["C9", "12.50 GBP", "GBP"],
    ["C9", "MXN", "MXN"],
    ["C9", "JPY", "JPY"],
    ["C9", "12.50 MXN", "MXN"],
    ["C9", "JPY 1250", "JPY"],
    ["C9", "CHF 12.50", "CHF"],
  ])("%s: %j resolves to %s", (_id, input, currency) => {
    expect(parseCurrency(input)).toEqual({ status: "resolved", currency });
  });

  it.each([
    ["$12.50"],
    ["$"],
    ["$ 12.50"],
    ["12.50 $"],
    ["$12.50 each"],
    ["$1,000.00"],
  ])("C10: %j is bare_symbol", (input) => {
    expect(parseCurrency(input)).toEqual({
      status: "ambiguous",
      reason: "bare_symbol",
    });
  });

  it.each([
    ["CAD 12.50 / USD 9.00"],
    ["C$12.50 USD"],
    ["CAD USD"],
    ["CAD EUR"],
    ["USD GBP"],
    ["US$12.50 CAD"],
    ["\u20AC12.50 GBP"],
    ["CA$12.50 US$9.00"],
    ["CAD MXN"],
  ])("C10: %j is conflict", (input) => {
    expect(parseCurrency(input)).toEqual({
      status: "ambiguous",
      reason: "conflict",
    });
  });

  it.each([
    ["\u00A5"],
    ["\u00A512.50"],
    ["\u20B9"],
    ["\u20B912.50"],
    ["\u20A9"],
    ["\u20A9 12.50"],
    ["R$"],
    ["R$12.50"],
  ])("C10: %j is unknown_symbol", (input) => {
    expect(parseCurrency(input)).toEqual({
      status: "ambiguous",
      reason: "unknown_symbol",
    });
  });

  it.each([
    ["C11", "12.50"],
    ["C11", ""],
    ["C11", "   "],
    ["C11", "12.50 each"],
    ["C11", "12.50 per kg"],
  ])("%s: %j names no currency", (_id, input) => {
    expect(parseCurrency(input)).toEqual({ status: "none" });
  });

  it.each([
    ["C11", "Scadenza"],
    ["C11", "Scadenza 12.50"],
    ["C11", "ACADIA"],
    ["C11", "ACADIA 12.50"],
    ["C11", "USDA"],
    ["C11", "12.50 USDA"],
    ["C11", "cadence 12.50"],
    ["C11", "decade 12.50"],
  ])("%s: %j is unrecognized_text, not a currency", (_id, input) => {
    expect(parseCurrency(input)).toEqual({
      status: "ambiguous",
      reason: "unrecognized_text",
    });
  });
});

// ---------------------------------------------------------------------------
// Price basis: C12 and C13
// ---------------------------------------------------------------------------

describe("parsePriceBasis", () => {
  it.each([
    ["per pcs", "EA"],
    ["/ea", "EA"],
    ["each", "EA"],
    ["ea", "EA"],
    ["per ea", "EA"],
    ["per each", "EA"],
    ["per 1 pcs", "EA"],
    ["per m", "M"],
    ["per M", "M"],
    ["/M", "M"],
    ["/metre", "M"],
    ["per metres", "M"],
    ["per meter", "M"],
    ["per kg", "KG"],
    ["per 1 kg", "KG"],
    ["per kgs", "KG"],
    ["per kilogram", "KG"],
    ["/kg", "KG"],
    ["PER KG", "KG"],
    ["Per Each", "EA"],
    ["EACH", "EA"],
    ["/EA", "EA"],
    ["12.50 each", "EA"],
    ["12.50/ea", "EA"],
    ["$12.50 per kg", "KG"],
    ["unit price 12.50 per kg", "KG"],
    ["12.50 per 1 kg", "KG"],
    ["CAD 12.50/m", "M"],
    ["Price is now $12.50 per kg.", "KG"],
  ])("C12: %j resolves to %s", (input, uom) => {
    expect(parsePriceBasis(input, mvpAliases)).toEqual({
      status: "resolved",
      uom,
    });
  });

  it.each([
    ["per piece", "EA"],
    ["per pc", "EA"],
    ["12.50 per piece", "EA"],
    ["/pc", "EA"],
  ])(
    "C12: %j resolves to %s only when the passed-in table lists piece and pc",
    (input, uom) => {
      expect(parsePriceBasis(input, extendedAliases)).toEqual({
        status: "resolved",
        uom,
      });
    },
  );

  it.each([
    ["per unit"],
    ["/unit"],
    ["per 1 unit"],
    ["PER UNIT"],
    ["Per Unit"],
    ["12.50 per unit"],
    ["12.50/unit"],
  ])("C12: %j resolves to the line's own unit (null)", (input) => {
    expect(parsePriceBasis(input, mvpAliases)).toEqual({
      status: "resolved",
      uom: null,
    });
  });

  it("C12: matching uses the table passed in", () => {
    expect(parsePriceBasis("per kg", { kg: "M" })).toEqual({
      status: "resolved",
      uom: "M",
    });
    expect(parsePriceBasis("per kg", {})).toEqual({
      status: "ambiguous",
      reason: "unknown_unit",
    });
  });

  it.each([
    ["per 100"],
    ["/100"],
    ["per 1000"],
    ["/1000"],
    ["per hundred"],
    ["per thousand"],
    ["per dozen"],
    ["per pair"],
    ["per gross"],
    ["per 10 pcs"],
    ["per 100 pcs"],
    ["per 100 kg"],
    ["per 2 kg"],
    ["PER HUNDRED"],
    ["Per Dozen"],
    ["12.50 per 100"],
    ["12.50/1000"],
  ])("C13: %j is not_per_unit", (input) => {
    expect(parsePriceBasis(input, mvpAliases)).toEqual({
      status: "ambiguous",
      reason: "not_per_unit",
    });
  });

  it.each([
    ["per piece"],
    ["per pc"],
    ["/pc"],
    ["PER PIECE"],
    ["12.50 per piece"],
    ["per box"],
    ["/pallet"],
    ["per ft"],
    ["per lb"],
    ["PER BOX"],
    ["12.50 per box"],
    ["12.50/pallet"],
  ])("C13: %j is unknown_unit", (input) => {
    expect(parsePriceBasis(input, mvpAliases)).toEqual({
      status: "ambiguous",
      reason: "unknown_unit",
    });
  });

  it.each([
    ["12.50"],
    ["$12.50"],
    ["$12.50 CAD"],
    ["unit price 12.50"],
    [""],
    ["   "],
  ])("C13: %j is no_basis", (input) => {
    expect(parsePriceBasis(input, mvpAliases)).toEqual({
      status: "ambiguous",
      reason: "no_basis",
    });
  });

  it.each([
    ["per piece, net 30"],
    ["per kg + GST"],
    ["per kg plus freight"],
    ["approximately 12.50 per kg"],
    ["not per kg"],
  ])("C13: %j is unrecognized_text", (input) => {
    expect(parsePriceBasis(input, mvpAliases)).toEqual({
      status: "ambiguous",
      reason: "unrecognized_text",
    });
  });
});

// ---------------------------------------------------------------------------
// Quantities: C14 to C16
// ---------------------------------------------------------------------------

describe("parseQuantity", () => {
  it.each<[string, number, QtyUnit]>([
    ["500", 500, none],
    ["1,000", 1000, none],
    ["12.5", 12.5, none],
    ["0.5", 0.5, none],
    ["500 pcs", 500, ea],
    ["500pcs", 500, ea],
    ["500 EA", 500, ea],
    ["2.5 m", 2.5, { kind: "known", uom: "M" }],
    ["qty 500", 500, none],
    ["quantity: 500", 500, none],
    ["500.", 500, none],
    ["500 pcs.", 500, ea],
    // neighbours
    ["Qty 500", 500, none],
    ["QTY: 500", 500, none],
    ["QUANTITY 500", 500, none],
    ["Quantity: 500", 500, none],
    ["500 PCS", 500, ea],
    ["500 Pcs", 500, ea],
    ["500 each", 500, ea],
    ["500 Kg", 500, { kind: "known", uom: "KG" }],
    ["500 kgs", 500, { kind: "known", uom: "KG" }],
    ["500 metres", 500, { kind: "known", uom: "M" }],
    ["qty: 500 pcs", 500, ea],
    ["12,345.67", 12345.67, none],
    ["1,000,000", 1000000, none],
    ["12.50", 12.5, none],
    ["12.0", 12, none],
    ["999999999999", 999999999999, none],
    ["  500  ", 500, none],
  ])("C14: %j resolves to %d", (input, value, unit) => {
    expect(parseQuantity(input, mvpAliases)).toEqual(resolvedQty(value, unit));
  });

  it.each<[string, QtyUnit]>([
    ["500 pallets", { kind: "unknown", text: "pallets" }],
    ["500 pcs/box", { kind: "unknown", text: "pcs/box" }],
    ["500 Pallets", { kind: "unknown", text: "Pallets" }],
    ["500 PCS/BOX", { kind: "unknown", text: "PCS/BOX" }],
    ["500 lb", { kind: "unknown", text: "lb" }],
    ["500 ft", { kind: "unknown", text: "ft" }],
    ["500pallets", { kind: "unknown", text: "pallets" }],
    ["500 approx", { kind: "unknown", text: "approx" }],
    ["500 min", { kind: "unknown", text: "min" }],
    ["500 pcs", ea],
    ["500", none],
  ])("C15: %j has unit %j", (input, unit) => {
    expect(parseQuantity(input, mvpAliases)).toEqual(resolvedQty(500, unit));
  });

  it.each([
    ["pcs 500"],
    ["box 500"],
    ["500 pieces total"],
    ["500 pcs of 12345"],
    ["500 pcs box"],
    ["500 pcs each"],
  ])("C15: %j is unrecognized_text", (input) => {
    expect(parseQuantity(input, mvpAliases)).toEqual(
      ambQty("unrecognized_text"),
    );
  });

  it.each([["0"], ["0.0"], ["0.00"], ["qty 0"], ["0 pcs"]])(
    "C16: %j is zero",
    (input) => {
      expect(parseQuantity(input, mvpAliases)).toEqual(ambQty("zero"));
    },
  );

  it.each([
    ["1000000000000"],
    ["1,000,000,000,000"],
    ["1000000000000.5"],
    ["99999999999999999999"],
  ])("C16: %j is too_large", (input) => {
    expect(parseQuantity(input, mvpAliases)).toEqual(ambQty("too_large"));
  });

  it.each([
    ["about 500"],
    ["approx. 500"],
    ["approx 500"],
    ["at least 500"],
    ["up to 500"],
    ["min 500"],
    ["minimum 500"],
    ["max 500"],
    ["not 500"],
    ["~500"],
    ["500+"],
    ["500 or more"],
    ["ABOUT 500"],
    ["Approx. 500"],
    ["NOT 500"],
  ])("C16: %j is unrecognized_text", (input) => {
    expect(parseQuantity(input, mvpAliases)).toEqual(
      ambQty("unrecognized_text"),
    );
  });
});

// ---------------------------------------------------------------------------
// Review round 1 clarifications (docs/tasks/prices-quantities.md, R1-1 to R1-7)
// ---------------------------------------------------------------------------

const basisAmb = (reason: string) => ({ status: "ambiguous", reason });
const currencyAmb = (reason: string) => ({ status: "ambiguous", reason });

describe("R1-1: parsePriceBasis allows only the count directly after per or /", () => {
  it.each([
    ["per unit of 100"],
    ["12.50 per unit at 100"],
    ["per unit 100"],
    ["each of 12"],
    ["per kg 1.000"],
    ["per kg 2"],
    ["per kg 100"],
    ["/kg 100"],
    ["/ea 12"],
    ["per 1 kg 100"],
    ["per m 2"],
    ["each 12"],
    ["PER UNIT 100"],
    ["per unit of 1,000"],
    ["per ea at 500"],
  ])("R1-1: %j is not_per_unit", (input) => {
    expect(parsePriceBasis(input, mvpAliases)).toEqual(
      basisAmb("not_per_unit"),
    );
  });

  it.each([
    ["per unit 1"],
    ["each of 1"],
    ["per kg 1"],
    ["/kg 1"],
    ["per 1 kg 1"],
    ["per unit of 1"],
    ["12.50 per unit at 1"],
    ["each 1"],
  ])(
    "R1-1: %j (offending number is a bare 1) is unrecognized_text",
    (input) => {
      expect(parsePriceBasis(input, mvpAliases)).toEqual(
        basisAmb("unrecognized_text"),
      );
    },
  );
});

describe("R1-2: a digit directly after the unit word", () => {
  it.each([
    ["per m2"],
    ["/m2"],
    ["per kg2"],
    ["per pcs2"],
    ["per unit2"],
    ["per 1 m2"],
    ["12.50 per kg2"],
    ["12.50/m2"],
    ["PER M2"],
    ["/ea2"],
  ])("R1-2: %j is unrecognized_text", (input) => {
    expect(parsePriceBasis(input, mvpAliases)).toEqual(
      basisAmb("unrecognized_text"),
    );
  });
});

describe("R1-3: parsePrice recognises a basis phrase only after the number", () => {
  it.each([
    ["per approx $12.50"],
    ["/about 12.50"],
    ["is/was 12.50"],
    ["per box 12.50"],
    ["/pallet 12.50"],
    ["per kg $12.50"],
    ["per 100 12.50"],
    ["/ea 12.50"],
    ["each 12.50"],
    ["ea 12.50"],
    ["PER KG 12.50"],
  ])("R1-3: price %j is unrecognized_text", (input) => {
    expect(parsePrice(input)).toEqual(ambPrice("unrecognized_text"));
  });

  it.each([
    ["12.50 per box", 1250],
    ["12.50/ea", 1250],
    ["$12.50 per kg", 1250],
    ["12.50 each", 1250],
  ])("R1-3: control price %j still resolves to %d cents", (input, cents) => {
    expect(parsePrice(input)).toEqual(resolvedPrice(cents));
  });
});

describe("R1-4: unknown currency symbols are unknown_symbol", () => {
  it.each([
    ["₽"],
    ["₽12.50"],
    ["12.50 ₽"],
    ["¢"],
    ["12¢"],
    ["12.50¢"],
    ["₪12.50"],
    ["₺12.50"],
    ["₱12.50"],
    ["฿12.50"],
    ["₫12.50"],
    ["¤12.50"],
    ["₦12.50"],
    ["¥ 12.50"],
  ])("R1-4: %j is unknown_symbol", (input) => {
    expect(parseCurrency(input)).toEqual(currencyAmb("unknown_symbol"));
  });
});

describe("R1-5: more than 15 significant digits is bad_number_format", () => {
  it.each([
    ["12.50000000000000001"],
    ["123456789012.3456"],
    ["0.1234567890123456"],
    ["1.00000000000000001"],
    ["qty 12.50000000000000001"],
    ["12.50000000000000001 pcs"],
  ])("R1-5: quantity %j is bad_number_format", (input) => {
    expect(parseQuantity(input, mvpAliases)).toEqual(
      ambQty("bad_number_format"),
    );
  });

  it.each([
    ["123456789012.345", 123456789012.345],
    ["0.123456789012345", 0.123456789012345],
  ])(
    "R1-5: quantity %j with 15 significant digits resolves",
    (input, value) => {
      expect(parseQuantity(input, mvpAliases)).toEqual(resolvedQty(value));
    },
  );
});

describe("R1-6: parseCurrency is an allowlist", () => {
  it.each([
    ["not CAD"],
    ["12.50 + GST"],
    ["NET 30"],
    ["CAD plus freight"],
    ["CAD tbc"],
    ["USD net 30"],
    ["approx CAD 12.50"],
    ["CAD 12.50 GST"],
    ["about $12.50"],
    ["$12.50 + GST"],
    ["not USD"],
    ["NOT CAD"],
    ["net 30"],
    ["CAD (tbc)"],
    ["CAD*"],
  ])("R1-6: %j is unrecognized_text", (input) => {
    expect(parseCurrency(input)).toEqual(currencyAmb("unrecognized_text"));
  });

  it.each([
    ["CAD", "CAD"],
    ["CA$", "CAD"],
    ["C$", "CAD"],
    ["USD", "USD"],
    ["US$", "USD"],
    ["CAD $12.50", "CAD"],
    ["$12.50 USD", "USD"],
    ["price is CAD", "CAD"],
    ["unit price CAD 12.50", "CAD"],
    ["PRICE IS usd", "USD"],
    ["CAD 12.50.", "CAD"],
    ["CAD, 12.50", "CAD"],
    ["CAD;", "CAD"],
    ["CAD:", "CAD"],
    ["new price is now at CAD 12.50", "CAD"],
    ["CAD 1,250.00", "CAD"],
    ["price of EUR 12.50", "EUR"],
  ])("R1-6: control %j still resolves to %s", (input, currency) => {
    expect(parseCurrency(input)).toEqual({ status: "resolved", currency });
  });

  it.each([["12.50"], ["price 12.50"], ["is now at 12.50"], [""]])(
    "R1-6: control %j still names no currency",
    (input) => {
      expect(parseCurrency(input)).toEqual({ status: "none" });
    },
  );

  it.each([
    ["CAD USD tbc"],
    ["not CAD USD"],
    ["CAD 12.50 / USD 9.00"],
    ["CAD 12.50 + GST USD"],
  ])("R1-6: %j is conflict (conflict wins over unrecognized_text)", (input) => {
    expect(parseCurrency(input)).toEqual(currencyAmb("conflict"));
  });

  it.each([["$12.50 + GST"], ["about $12.50"], ["$ net 30"]])(
    "R1-6: %j is unrecognized_text (wins over bare_symbol)",
    (input) => {
      expect(parseCurrency(input)).toEqual(currencyAmb("unrecognized_text"));
    },
  );

  it.each([["12.50 each"], ["12.50 per kg"]])(
    "R1-6: basis phrase %j after the number is allowed and names no currency",
    (input) => {
      expect(parseCurrency(input)).toEqual({ status: "none" });
    },
  );

  it.each([["$"], ["$12.50"], ["price is $12.50"], ["$12.50 each"]])(
    "R1-6: control %j is still bare_symbol",
    (input) => {
      expect(parseCurrency(input)).toEqual(currencyAmb("bare_symbol"));
    },
  );
});

describe("R1-7: quantity with exactly three decimals may be European grouping", () => {
  it.each([
    ["1.000"],
    ["12.500"],
    ["0.500"],
    ["1.000 pcs"],
    ["123.000"],
    ["999.999"],
    ["qty 1.000"],
    ["Quantity: 12.500"],
    ["12.500 kg"],
    ["1.000 pcs."],
    ["0.250"],
    ["0.001"],
  ])("R1-7: quantity %j is bad_number_format", (input) => {
    expect(parseQuantity(input, mvpAliases)).toEqual(
      ambQty("bad_number_format"),
    );
  });

  it.each<[string, number, QtyUnit]>([
    ["1.50", 1.5, none],
    ["0.5", 0.5, none],
    ["1.5000", 1.5, none],
    ["1.00", 1, none],
    ["12.50 pcs", 12.5, ea],
    ["1234.000", 1234, none],
    ["1,000", 1000, none],
    ["12.5000", 12.5, none],
    ["0.5000", 0.5, none],
  ])("R1-7: quantity %j still resolves to %d", (input, value, unit) => {
    expect(parseQuantity(input, mvpAliases)).toEqual(resolvedQty(value, unit));
  });

  it.each([
    ["12.500", 1250],
    ["1.000", 100],
    ["0.500", 50],
    ["123.000", 12300],
  ])("R1-7: price %j still resolves to %d cents", (input, cents) => {
    expect(parsePrice(input)).toEqual(resolvedPrice(cents));
  });
});

describe("R2-1: parseCurrency never hides a second currency in a basis phrase", () => {
  it.each([
    ["CAD 12.50/US$9.00"],
    ["C$12.50 per US$9"],
    ["CAD 12.50/MXN"],
    ["CAD 12.50 per 100 JPY"],
    ["USD 9/CA$12"],
    ["CAD 12.50 each JPY"],
    ["CAD 12.50 per USD"],
    ["USD 9 per CAD"],
    ["CAD 12.50 per 100 US$"],
    ["CAD 12.50 / EUR"],
  ])("R2-1: %j is conflict", (input) => {
    expect(parseCurrency(input)).toEqual(currencyAmb("conflict"));
  });

  it.each([
    ["12.50 per AUD", "AUD"],
    ["12.50/AUD", "AUD"],
    ["12.50 per 100 EUR", "EUR"],
  ])("R2-1: %j resolves to %s", (input, currency) => {
    expect(parseCurrency(input)).toEqual({ status: "resolved", currency });
  });

  it.each([
    ["12.50 per pcs"],
    ["12.50/ea"],
    ["12.50 each"],
    ["12.50 per 100 pcs"],
  ])("R2-1: control %j still names no currency", (input) => {
    expect(parseCurrency(input)).toEqual({ status: "none" });
  });

  it.each([
    ["CAD 12.50 per kg", "CAD"],
    ["CAD 12.50 each", "CAD"],
    ["CAD 12.50/ea", "CAD"],
    ["USD 9 per pcs", "USD"],
  ])("R2-1: control %j still resolves to %s", (input, currency) => {
    expect(parseCurrency(input)).toEqual({ status: "resolved", currency });
  });

  it.each([["$12.50 per kg"], ["$12.50 each"]])(
    "R2-1: control %j is still bare_symbol",
    (input) => {
      expect(parseCurrency(input)).toEqual(currencyAmb("bare_symbol"));
    },
  );
});

describe("R3-1: a basis phrase keeps its content when $, a digit or . follows", () => {
  it.each([
    ["CAD 12.50 per US $9"],
    ["CAD 12.50 per HK $9"],
    ["C$12.50 per A $9"],
    ["CAD 12.50 per 9 US $"],
    ["CAD 12.50 per US 9"],
    ["USD 9 per C $12"],
  ])("R4-2: %j is unrecognized_text (was conflict; one code only)", (input) => {
    expect(parseCurrency(input)).toEqual(currencyAmb("unrecognized_text"));
  });

  // Was bare_symbol under R3-1; R4-2 leaves "US" in the text, so the
  // allowlist precedence (unrecognized_text over bare_symbol) applies.
  it("R4-2: '12.50 per US $9' is unrecognized_text (was bare_symbol; never none or CAD)", () => {
    expect(parseCurrency("12.50 per US $9")).toEqual(
      currencyAmb("unrecognized_text"),
    );
  });

  it.each([["12.50 per pcs"], ["12.50/ea"], ["12.50 per 100 pcs"]])(
    "R3-1: control %j is still none",
    (input) => {
      expect(parseCurrency(input)).toEqual({ status: "none" });
    },
  );

  it.each([
    ["CAD 12.50 per kg", "CAD"],
    ["CAD 12.50 each", "CAD"],
  ])("R3-1: control %j still resolves to %s", (input, currency) => {
    expect(parseCurrency(input)).toEqual({ status: "resolved", currency });
  });

  it("R3-1: control '$12.50 per kg' is still bare_symbol", () => {
    expect(parseCurrency("$12.50 per kg")).toEqual(currencyAmb("bare_symbol"));
  });
});

describe("R2-2: a currency marker needs a word boundary before it", () => {
  it.each([["12c$"], ["12US$"], ["12CA$"], ["9C$"]])(
    "R2-2: %j glued to digits is unrecognized_text",
    (input) => {
      expect(parseCurrency(input)).toEqual(currencyAmb("unrecognized_text"));
    },
  );

  it.each([
    ["12 US$", "USD"],
    ["12 c$", "CAD"],
    ["US$12", "USD"],
    ["C$12.50", "CAD"],
  ])("R2-2: control %j still resolves to %s", (input, currency) => {
    expect(parseCurrency(input)).toEqual({ status: "resolved", currency });
  });
});

describe("R4-2: a non-unit word after per or / is never hidden", () => {
  // Only one currency code or symbol is parseable in each, so not conflict;
  // the leftover word makes the quote unrecognized_text. Never none or CAD.
  it.each([
    ["CAD 12.50 per US: $9"],
    ["CAD 12.50 per US ,9"],
    ["CAD 12.50 per US $9"],
    ["CAD 12.50 per US 9"],
    ["12.50 per US 9"],
    ["12.50 per US9"],
    ["12.50 per yen 9"],
  ])("R4-2: %j is unrecognized_text", (input) => {
    expect(parseCurrency(input)).toEqual(currencyAmb("unrecognized_text"));
  });

  it.each([
    ["CAD 12.50 per US: $9"],
    ["CAD 12.50 per US ,9"],
    ["CAD 12.50 per US $9"],
    ["CAD 12.50 per US 9"],
    ["12.50 per US 9"],
    ["12.50 per US9"],
    ["12.50 per yen 9"],
    ["12.50 per US $9"],
    ["CAD 12.50 / yen 9"],
  ])("R4-2: %j is ambiguous, never none or CAD", (input) => {
    const result = parseCurrency(input);
    expect(result.status).toBe("ambiguous");
    expect(["unrecognized_text", "unknown_symbol", "bare_symbol"]).toContain(
      (result as { reason: string }).reason,
    );
  });
});

describe("R4-1: unit words in a basis phrase are dropped", () => {
  const unitWords = [
    "ea",
    "each",
    "pc",
    "pcs",
    "piece",
    "pieces",
    "unit",
    "units",
    "kg",
    "kgs",
    "kilogram",
    "kilograms",
    "m",
    "meter",
    "meters",
    "metre",
    "metres",
    "box",
    "pallet",
    "pair",
    "dozen",
    "hundred",
    "thousand",
    "gross",
  ];
  const forms = [
    ...unitWords,
    ...unitWords.map((w) => w.toUpperCase()),
    ...unitWords.map((w) => w.charAt(0).toUpperCase() + w.slice(1)),
  ];

  it.each(forms.flatMap((w) => [[`12.50 per ${w}`], [`12.50/${w}`]]))(
    "R4-1: %j names no currency",
    (input) => {
      expect(parseCurrency(input)).toEqual({ status: "none" });
    },
  );

  it.each(forms.flatMap((w) => [[`CAD 12.50 per ${w}`], [`CAD 12.50/${w}`]]))(
    "R4-1: %j resolves to CAD",
    (input) => {
      expect(parseCurrency(input)).toEqual({
        status: "resolved",
        currency: "CAD",
      });
    },
  );

  it.each(
    unitWords.flatMap((w) => [[`12.50 per 100 ${w}`], [`12.50 per 1 ${w}`]]),
  )("R4-1: %j (with count) names no currency", (input) => {
    expect(parseCurrency(input)).toEqual({ status: "none" });
  });

  it.each(unitWords.map((w) => [`CAD 12.50 per 100 ${w}`]))(
    "R4-1: %j (with count) resolves to CAD",
    (input) => {
      expect(parseCurrency(input)).toEqual({
        status: "resolved",
        currency: "CAD",
      });
    },
  );

  it.each([["12.50 per 100"], ["12.50/1000"]])(
    "R4-1: bare count %j names no currency",
    (input) => {
      expect(parseCurrency(input)).toEqual({ status: "none" });
    },
  );

  it.each([
    ["USD 9 per box", "USD"],
    ["12.50 per pallet EUR", "EUR"],
  ])("R4-1: %j keeps the real code %s", (input, currency) => {
    expect(parseCurrency(input)).toEqual({ status: "resolved", currency });
  });

  it.each([["$12.50 per box"], ["$12.50/pallet"]])(
    "R4-1: %j is bare_symbol",
    (input) => {
      expect(parseCurrency(input)).toEqual(currencyAmb("bare_symbol"));
    },
  );
});

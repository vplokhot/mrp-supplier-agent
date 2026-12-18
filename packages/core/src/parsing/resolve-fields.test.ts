import type { ReplyExtraction } from "@mrp/schemas";
import { describe, expect, it } from "vitest";
import type { UomAliases } from "./normalize-uom.js";
import {
  parseLineRef,
  resolveFields,
  type ResolveContext,
} from "./resolve-fields.js";

// Sent 2027-03-10 09:00 in Vancouver (UTC-8 in March): plant date 2027-03-10.
const context: ResolveContext = {
  sentAt: "2027-03-10T17:00:00Z",
  timeZone: "America/Vancouver",
  uomAliases: {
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
  } satisfies UomAliases,
};

type Field = ReplyExtraction["lineRef"];
type Split = ReplyExtraction["deliverySplits"][number];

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

const NS = { state: "not_stated" } as const;
const ok = <T>(value: T) => ({ state: "resolved", value }) as const;
const amb = (reason: string) => ({ state: "ambiguous", reason }) as const;

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

describe("resolveFields", () => {
  it("C1: every field not_stated resolves to not_stated, no splits, no ambiguities", () => {
    expect(resolveFields(extraction(), context)).toEqual({
      lineRef: NS,
      quantity: NS,
      uom: NS,
      unitPrice: NS,
      currency: NS,
      priceBasis: NS,
      promisedDate: NS,
      shipDate: NS,
      deliverySplits: [],
      ambiguities: [],
    });
  });

  it("C1: an absent split quantity or date is null", () => {
    const result = resolveFields(
      extraction({
        deliverySplits: [
          { quantity: "100", date: null },
          { quantity: null, date: "March 15, 2027" },
        ],
      }),
      context,
    );
    expect(result.deliverySplits).toEqual([
      { quantity: ok(100), date: null },
      { quantity: null, date: ok("2027-03-15") },
    ]);
  });

  describe("C2: agent_ambiguous is never parsed", () => {
    it.each([
      ["lineRef", ["line 1", "line 2"]],
      ["quantity", ["500", "600"]],
      ["uom", ["pcs", "pcs"]],
      ["unitPrice", ["12.50", "13.00"]],
      ["currency", ["USD", "USD"]],
      ["priceBasis", ["per kg", "per kg"]],
      ["promisedDate", ["March 15, 2027", "March 16, 2027"]],
      ["shipDate", ["March 15, 2027", "March 16, 2027"]],
      ["promisedDate", ["March 1, 2027", "March 2, 2027"]],
    ] as const)("C2: %s with quotes %j", (field, quotes) => {
      const result = resolveFields(
        extraction({
          [field]: said(...quotes),
          // keeps C7 out of the way
          ...(field === "shipDate"
            ? { promisedDate: said("March 20, 2027") }
            : {}),
        }),
        context,
      );
      expect(result[field]).toEqual(amb("agent_ambiguous"));
      expect(result.ambiguities).toEqual([
        { field, reason: "agent_ambiguous" },
      ]);
    });
  });

  describe("C3: a stated quote goes to its parser", () => {
    it.each([
      ["lineRef", "line 2", ok(2)],
      ["lineRef", "item two", amb("unrecognized_text")],
      ["lineRef", "the second line", amb("no_number")],
      ["quantity", "500", ok(500)],
      ["quantity", "500 pcs", ok(500)],
      ["quantity", "0", amb("zero")],
      ["quantity", "500 or 600", amb("multiple_numbers")],
      ["uom", "pcs", ok({ kind: "known", uom: "EA" })],
      ["uom", "Kilograms", ok({ kind: "known", uom: "KG" })],
      ["uom", "Boxes", ok({ kind: "unknown", text: "Boxes" })],
      ["unitPrice", "12.50", ok(1250)],
      ["unitPrice", "12.50 or 13.00", amb("multiple_numbers")],
      ["unitPrice", "0.001", amb("below_one_cent")],
      ["currency", "CAD", ok("CAD")],
      ["currency", "USD", ok("USD")],
      ["currency", "$", amb("bare_symbol")],
      ["currency", "USD CAD", amb("conflict")],
      ["currency", "\u00a5", amb("unknown_symbol")],
      ["currency", "hello world", amb("unrecognized_text")],
      ["priceBasis", "per kg", ok({ uom: "KG" })],
      ["priceBasis", "per unit", ok({ uom: null })],
      ["priceBasis", "per 100", amb("not_per_unit")],
      ["priceBasis", "per box", amb("unknown_unit")],
      ["priceBasis", "hello", amb("no_basis")],
      ["promisedDate", "March 15, 2027", ok("2027-03-15")],
      ["promisedDate", "2027-03-15", ok("2027-03-15")],
      ["promisedDate", "March 15", amb("no_year")],
      ["shipDate", "March 15, 2027", ok("2027-03-15")],
      ["shipDate", "March 15", amb("no_year")],
    ] as const)("C3: %s %j", (field, quote, expected) => {
      const result = resolveFields(
        extraction({
          [field]: said(quote),
          ...(field === "shipDate"
            ? { promisedDate: said("March 20, 2027") }
            : {}),
        }),
        context,
      );
      expect(result[field]).toEqual(expected);
      expect(result.ambiguities).toEqual(
        expected.state === "ambiguous"
          ? [{ field, reason: expected.reason }]
          : [],
      );
    });

    it("C3: split quantity and date are parsed, value only for quantity", () => {
      const result = resolveFields(
        extraction({
          deliverySplits: [{ quantity: "50 pcs", date: "March 15, 2027" }],
        }),
        context,
      );
      expect(result.deliverySplits).toEqual([
        { quantity: ok(50), date: ok("2027-03-15") },
      ]);
      expect(result.uom).toEqual(NS);
      expect(result.ambiguities).toEqual([]);
    });

    it.each([
      [
        { quantity: "0", date: null },
        "deliverySplits.0.quantity",
        "zero",
        { quantity: amb("zero"), date: null },
      ],
      [
        { quantity: "500 or 600", date: null },
        "deliverySplits.0.quantity",
        "multiple_numbers",
        { quantity: amb("multiple_numbers"), date: null },
      ],
      [
        { quantity: null, date: "March 15" },
        "deliverySplits.0.date",
        "no_year",
        { quantity: null, date: amb("no_year") },
      ],
    ] as const)("C3: split %j is ambiguous", (split, field, reason, entry) => {
      const result = resolveFields(
        extraction({ deliverySplits: [split] }),
        context,
      );
      expect(result.deliverySplits).toEqual([entry]);
      expect(result.ambiguities).toEqual([{ field, reason }]);
    });
  });

  describe("C4: a currency quote that names no currency", () => {
    it.each([["12.50"], ["500"]])("C4: %j", (quote) => {
      const result = resolveFields(
        extraction({ currency: said(quote) }),
        context,
      );
      expect(result.currency).toEqual(amb("no_currency"));
      expect(result.ambiguities).toEqual([
        { field: "currency", reason: "no_currency" },
      ]);
    });
  });

  describe("C7: promised date means delivery at our site", () => {
    it("C7: ship date alone makes promisedDate ambiguous", () => {
      const result = resolveFields(
        extraction({ shipDate: said("March 15, 2027") }),
        context,
      );
      expect(result.promisedDate).toEqual(amb("only_ship_date"));
      expect(result.shipDate).toEqual(ok("2027-03-15"));
      expect(result.ambiguities).toEqual([
        { field: "promisedDate", reason: "only_ship_date" },
      ]);
    });

    it("C7: a stated promised date alongside raises nothing", () => {
      const result = resolveFields(
        extraction({
          shipDate: said("March 15, 2027"),
          promisedDate: said("March 20, 2027"),
        }),
        context,
      );
      expect(result.promisedDate).toEqual(ok("2027-03-20"));
      expect(result.ambiguities).toEqual([]);
    });

    it("C7: a promisedDate that is agent_ambiguous stays agent_ambiguous", () => {
      const result = resolveFields(
        extraction({
          shipDate: said("March 15, 2027"),
          promisedDate: said("March 20, 2027", "March 21, 2027"),
        }),
        context,
      );
      expect(result.promisedDate).toEqual(amb("agent_ambiguous"));
    });

    it("C7: an agent_ambiguous shipDate is not a stated shipDate", () => {
      const result = resolveFields(
        extraction({ shipDate: said("March 15, 2027", "March 16, 2027") }),
        context,
      );
      expect(result.promisedDate).toEqual(NS);
      expect(result.ambiguities).toEqual([
        { field: "shipDate", reason: "agent_ambiguous" },
      ]);
    });

    it("C7: no ship date and no promised date raises nothing", () => {
      expect(resolveFields(extraction(), context).ambiguities).toEqual([]);
    });

    it("C7 + C8 + C12: ship date alone and in the past lists promisedDate before shipDate", () => {
      const result = resolveFields(
        extraction({ shipDate: said("March 9, 2027") }),
        context,
      );
      expect(result.ambiguities).toEqual([
        { field: "promisedDate", reason: "only_ship_date" },
        { field: "shipDate", reason: "before_sent_date" },
      ]);
    });
  });

  describe("C8: dates before the sent date in the plant time zone", () => {
    it.each([
      ["March 9, 2027", amb("before_sent_date")],
      ["2027-03-09", amb("before_sent_date")],
      ["January 1, 2020", amb("before_sent_date")],
      ["March 10, 2027", ok("2027-03-10")],
      ["2027-03-10", ok("2027-03-10")],
      ["March 11, 2027", ok("2027-03-11")],
    ] as const)("C8: promisedDate %j", (quote, expected) => {
      const result = resolveFields(
        extraction({ promisedDate: said(quote) }),
        context,
      );
      expect(result.promisedDate).toEqual(expected);
      expect(result.ambiguities).toEqual(
        expected.state === "ambiguous"
          ? [{ field: "promisedDate", reason: "before_sent_date" }]
          : [],
      );
    });

    it.each([
      ["March 9, 2027", amb("before_sent_date")],
      ["March 10, 2027", ok("2027-03-10")],
    ] as const)("C8: shipDate %j", (quote, expected) => {
      const result = resolveFields(
        extraction({
          shipDate: said(quote),
          promisedDate: said("March 20, 2027"),
        }),
        context,
      );
      expect(result.shipDate).toEqual(expected);
      expect(result.promisedDate).toEqual(ok("2027-03-20"));
      expect(result.ambiguities).toEqual(
        expected.state === "ambiguous"
          ? [{ field: "shipDate", reason: "before_sent_date" }]
          : [],
      );
    });

    it.each([
      ["March 9, 2027", amb("before_sent_date")],
      ["March 10, 2027", ok("2027-03-10")],
    ] as const)("C8: split date %j", (quote, expected) => {
      const result = resolveFields(
        extraction({ deliverySplits: [{ quantity: null, date: quote }] }),
        context,
      );
      expect(result.deliverySplits).toEqual([
        { quantity: null, date: expected },
      ]);
      expect(result.ambiguities).toEqual(
        expected.state === "ambiguous"
          ? [{ field: "deliverySplits.0.date", reason: "before_sent_date" }]
          : [],
      );
    });

    it("C8: the sent date is the plant date, not the UTC date", () => {
      // 2027-03-11T03:00Z is 2027-03-10 19:00 in Vancouver.
      const result = resolveFields(
        extraction({ promisedDate: said("March 10, 2027") }),
        { ...context, sentAt: "2027-03-11T03:00:00Z" },
      );
      expect(result.promisedDate).toEqual(ok("2027-03-10"));
    });

    it("C8: an ambiguous date parse stays with the parser's reason", () => {
      const result = resolveFields(
        extraction({ promisedDate: said("March 15") }),
        context,
      );
      expect(result.promisedDate).toEqual(amb("no_year"));
    });
  });

  describe("C9: currency from the price quote", () => {
    it.each([
      ["USD 12.50", 1250, "USD"],
      ["C$12.50", 1250, "CAD"],
      ["CAD 12.50", 1250, "CAD"],
    ] as const)(
      "C9: %j gives currency %s when currency is not_stated",
      (quote, cents, currency) => {
        const result = resolveFields(
          extraction({ unitPrice: said(quote) }),
          context,
        );
        expect(result.unitPrice).toEqual(ok(cents));
        expect(result.currency).toEqual(ok(currency));
        expect(result.ambiguities).toEqual([]);
      },
    );

    it.each([
      ["CAD", "CAD 12.50", ok("CAD")],
      ["CAD", "12.50", ok("CAD")],
      ["CAD", "$12.50", ok("CAD")],
      ["USD", "USD 12.50", ok("USD")],
      ["CAD", "USD 12.50", amb("currency_conflict")],
      ["USD", "C$12.50", amb("currency_conflict")],
    ] as const)(
      "C9: currency field %j with price %j",
      (currencyQuote, priceQuote, expected) => {
        const result = resolveFields(
          extraction({
            currency: said(currencyQuote),
            unitPrice: said(priceQuote),
          }),
          context,
        );
        expect(result.currency).toEqual(expected);
        expect(result.ambiguities).toEqual(
          expected.state === "ambiguous"
            ? [{ field: "currency", reason: "currency_conflict" }]
            : [],
        );
      },
    );

    it.each([
      ["12.50", ok(1250), []],
      ["$12.50", ok(1250), []],
      [
        "12.50 plus tax",
        amb("unrecognized_text"),
        [{ field: "unitPrice", reason: "unrecognized_text" }],
      ],
      [
        "12.50 or 13.00",
        amb("multiple_numbers"),
        [{ field: "unitPrice", reason: "multiple_numbers" }],
      ],
    ] as const)("C9: price %j adds no currency", (priceQuote, price, list) => {
      const result = resolveFields(
        extraction({ unitPrice: said(priceQuote) }),
        context,
      );
      expect(result.currency).toEqual(NS);
      expect(result.unitPrice).toEqual(price);
      expect(result.ambiguities).toEqual(list);
    });

    it.each([
      ["12.50 USD CAD", null],
      ["$12.50 USD CAD", null],
      ["C$12.50 USD", null],
      ["USD 12.50 EUR", "USD"],
      ["12.50 USD CAD", "CAD"],
      ["12.50 USD CAD", "USD"],
    ] as const)(
      "C9: price %j naming two currencies (currency field %j) is a currency_conflict",
      (priceQuote, currencyQuote) => {
        const result = resolveFields(
          extraction({
            ...(currencyQuote ? { currency: said(currencyQuote) } : {}),
            unitPrice: said(priceQuote),
          }),
          context,
        );
        expect(result.unitPrice).toEqual(ok(1250));
        expect(result.currency).toEqual(amb("currency_conflict"));
        expect(result.ambiguities).toEqual([
          { field: "currency", reason: "currency_conflict" },
        ]);
      },
    );

    it("C9: a price quote conflict with currency not_stated is exactly one currency_conflict", () => {
      const result = resolveFields(
        extraction({ unitPrice: said("12.50 USD CAD") }),
        context,
      );
      expect(result.unitPrice).toEqual(ok(1250));
      expect(result.currency).toEqual(amb("currency_conflict"));
      expect(result.ambiguities).toEqual([
        { field: "currency", reason: "currency_conflict" },
      ]);
    });

    it.each([
      ["12.50US$", null],
      ["12.50US$", "CAD"],
      ["12.50US$", "USD"],
      ["12.50C$", null],
      ["12.50CA$", null],
      ["C$12.50US$", "CAD"],
      ["12.50USD$", null],
    ] as const)(
      "C9: glued marker in price %j (currency field %j) is ambiguous unrecognized_text",
      (priceQuote, currencyQuote) => {
        const result = resolveFields(
          extraction({
            ...(currencyQuote ? { currency: said(currencyQuote) } : {}),
            unitPrice: said(priceQuote),
          }),
          context,
        );
        expect(result.unitPrice).toEqual(ok(1250));
        expect(result.currency).toEqual(amb("unrecognized_text"));
        expect(result.ambiguities).toEqual([
          { field: "currency", reason: "unrecognized_text" },
        ]);
      },
    );

    it("C9: price quote '12.50 per kg$' keeps the KG basis and flags the trailing $ as unknown_symbol", () => {
      const result = resolveFields(
        extraction({ unitPrice: said("12.50 per kg$") }),
        context,
      );
      expect(result.unitPrice).toEqual(ok(1250));
      expect(result.priceBasis).toEqual(ok({ uom: "KG" }));
      expect(result.currency).toEqual(amb("unknown_symbol"));
      expect(result.ambiguities).toEqual([
        { field: "currency", reason: "unknown_symbol" },
      ]);
    });

    it.each([
      ["12.50 each", null, NS],
      ["unit price 12.50", null, NS],
      ["12.50 per kg", null, NS],
      ["$12.50", null, NS],
      ["$12.50", "USD", ok("USD")],
      ["USD 12.50", null, ok("USD")],
    ] as const)(
      "C9: control price %j (currency field %j) still resolves normally",
      (priceQuote, currencyQuote, currency) => {
        const result = resolveFields(
          extraction({
            ...(currencyQuote ? { currency: said(currencyQuote) } : {}),
            unitPrice: said(priceQuote),
          }),
          context,
        );
        expect(result.unitPrice).toEqual(ok(1250));
        expect(result.currency).toEqual(currency);
        expect(result.ambiguities).toEqual([]);
      },
    );

    it("C9: a price that is ambiguous for its own reason keeps that reason and adds no currency conflict", () => {
      const result = resolveFields(
        extraction({
          currency: said("CAD"),
          unitPrice: said("12.50 or 13.00"),
        }),
        context,
      );
      expect(result.currency).toEqual(ok("CAD"));
      expect(result.ambiguities).toEqual([
        { field: "unitPrice", reason: "multiple_numbers" },
      ]);
    });

    it("C9: a bare dollar sign in the price with a stated currency field is fine", () => {
      const result = resolveFields(
        extraction({ currency: said("USD"), unitPrice: said("$12.50") }),
        context,
      );
      expect(result.currency).toEqual(ok("USD"));
      expect(result.ambiguities).toEqual([]);
    });
  });

  describe("C10: price basis from the price quote and the field", () => {
    it.each([
      ["12.50/kg", null, ok({ uom: "KG" }), []],
      ["12.50/kg", "per kg", ok({ uom: "KG" }), []],
      ["12.50", "per kg", ok({ uom: "KG" }), []],
      ["12.50", null, NS, []],
      ["12.50", "per unit", ok({ uom: null }), []],
      [
        "12.50/kg",
        "per m",
        amb("basis_conflict"),
        [{ field: "priceBasis", reason: "basis_conflict" }],
      ],
      [
        "12.50/kg",
        "per unit",
        amb("basis_conflict"),
        [{ field: "priceBasis", reason: "basis_conflict" }],
      ],
      [
        "12.50 per 100",
        null,
        amb("not_per_unit"),
        [{ field: "priceBasis", reason: "not_per_unit" }],
      ],
      [
        "12.50 per 100",
        "per kg",
        amb("not_per_unit"),
        [{ field: "priceBasis", reason: "not_per_unit" }],
      ],
      [
        "12.50 per 100",
        "per 100",
        amb("not_per_unit"),
        [{ field: "priceBasis", reason: "not_per_unit" }],
      ],
      [
        "12.50 per box",
        null,
        amb("unknown_unit"),
        [{ field: "priceBasis", reason: "unknown_unit" }],
      ],
      [
        "12.50/kg",
        "per 100",
        amb("not_per_unit"),
        [{ field: "priceBasis", reason: "not_per_unit" }],
      ],
    ] as const)(
      "C10: price %j, basis field %j",
      (priceQuote, basisQuote, expected, ambiguities) => {
        const result = resolveFields(
          extraction({
            unitPrice: said(priceQuote),
            priceBasis: basisQuote === null ? none : said(basisQuote),
          }),
          context,
        );
        expect(result.priceBasis).toEqual(expected);
        expect(result.ambiguities).toEqual(ambiguities);
      },
    );

    it("C10: no_basis from the price quote is ignored", () => {
      const result = resolveFields(
        extraction({ unitPrice: said("12.50") }),
        context,
      );
      expect(result.priceBasis).toEqual(NS);
      expect(result.ambiguities).toEqual([]);
    });

    it("C10: a basis in the price quote is not read when unitPrice is not_stated", () => {
      const result = resolveFields(extraction(), context);
      expect(result.priceBasis).toEqual(NS);
    });
  });

  describe("C11: quantity unit against the uom field", () => {
    it.each([
      ["500 pcs", "pcs", ok({ kind: "known", uom: "EA" }), []],
      ["500 pcs", "each", ok({ kind: "known", uom: "EA" }), []],
      ["500 boxes", "boxes", ok({ kind: "unknown", text: "boxes" }), []],
      ["500", "kg", ok({ kind: "known", uom: "KG" }), []],
      [
        "500 pcs",
        "kg",
        amb("unit_conflict"),
        [{ field: "uom", reason: "unit_conflict" }],
      ],
      [
        "500 kg",
        "pcs",
        amb("unit_conflict"),
        [{ field: "uom", reason: "unit_conflict" }],
      ],
      [
        "500 pcs",
        "boxes",
        amb("unit_conflict"),
        [{ field: "uom", reason: "unit_conflict" }],
      ],
      [
        "500 boxes",
        "pcs",
        amb("unit_conflict"),
        [{ field: "uom", reason: "unit_conflict" }],
      ],
      [
        "500 boxes",
        "crates",
        amb("unit_conflict"),
        [{ field: "uom", reason: "unit_conflict" }],
      ],
    ] as const)(
      "C11: quantity %j, uom field %j",
      (quantityQuote, uomQuote, expected, ambiguities) => {
        const result = resolveFields(
          extraction({ quantity: said(quantityQuote), uom: said(uomQuote) }),
          context,
        );
        expect(result.quantity).toEqual(ok(500));
        expect(result.uom).toEqual(expected);
        expect(result.ambiguities).toEqual(ambiguities);
      },
    );

    it.each([
      ["500 pcs", ok({ kind: "known", uom: "EA" })],
      ["500 kg", ok({ kind: "known", uom: "KG" })],
      ["500 boxes", ok({ kind: "unknown", text: "boxes" })],
      ["500", NS],
    ] as const)(
      "C11: quantity %j with uom not_stated gives uom %j",
      (quantityQuote, expected) => {
        const result = resolveFields(
          extraction({ quantity: said(quantityQuote) }),
          context,
        );
        expect(result.uom).toEqual(expected);
        expect(result.ambiguities).toEqual([]);
      },
    );

    it("C11: an agent_ambiguous uom field stays agent_ambiguous", () => {
      const result = resolveFields(
        extraction({
          quantity: said("500 pcs"),
          uom: said("pcs", "kg"),
        }),
        context,
      );
      expect(result.uom).toEqual(amb("agent_ambiguous"));
    });

    it("C11: a quantity that does not parse contributes no unit", () => {
      const result = resolveFields(
        extraction({ quantity: said("0 pcs"), uom: said("kg") }),
        context,
      );
      expect(result.uom).toEqual(ok({ kind: "known", uom: "KG" }));
      expect(result.ambiguities).toEqual([
        { field: "quantity", reason: "zero" },
      ]);
    });
  });

  describe("C17: split quantity unit against the resolved uom", () => {
    const conflict = (index: number) => ({
      field: `deliverySplits.${String(index)}.quantity`,
      reason: "unit_conflict",
    });

    it.each([
      ["pcs", "200 kg"],
      ["kg", "200 pcs"],
      ["pcs", "5 boxes"],
      ["boxes", "5 pcs"],
      ["boxes", "5 crates"],
      ["boxes", "5 Boxes"],
    ] as const)(
      "C17: uom field %j, split %j is unit_conflict",
      (uomQuote, splitQuote) => {
        const result = resolveFields(
          extraction({
            uom: said(uomQuote),
            deliverySplits: [{ quantity: splitQuote, date: null }],
          }),
          context,
        );
        expect(result.deliverySplits).toEqual([
          { quantity: amb("unit_conflict"), date: null },
        ]);
        expect(result.uom.state).toBe("resolved");
        expect(result.ambiguities).toEqual([conflict(0)]);
      },
    );

    it("C17: the main quantity quote's unit is the uom when the uom field is not_stated", () => {
      const result = resolveFields(
        extraction({
          quantity: said("500 pcs"),
          deliverySplits: [{ quantity: "500 kg", date: null }],
        }),
        context,
      );
      expect(result.uom).toEqual(ok({ kind: "known", uom: "EA" }));
      expect(result.deliverySplits).toEqual([
        { quantity: amb("unit_conflict"), date: null },
      ]);
      expect(result.ambiguities).toEqual([conflict(0)]);
    });

    it("C17: an unknown main quantity unit is compared by its text", () => {
      const result = resolveFields(
        extraction({
          quantity: said("500 boxes"),
          deliverySplits: [
            { quantity: "200 boxes", date: null },
            { quantity: "300 crates", date: null },
          ],
        }),
        context,
      );
      expect(result.deliverySplits).toEqual([
        { quantity: ok(200), date: null },
        { quantity: amb("unit_conflict"), date: null },
      ]);
      expect(result.ambiguities).toEqual([conflict(1)]);
    });

    it.each([
      ["pcs", "5 pcs"],
      ["pcs", "5 each"],
      ["pcs", "5 ea"],
      ["kg", "5 kilograms"],
      ["boxes", "5 boxes"],
    ] as const)(
      "C17: uom field %j, split %j is the same unit and fine",
      (uomQuote, splitQuote) => {
        const result = resolveFields(
          extraction({
            uom: said(uomQuote),
            deliverySplits: [{ quantity: splitQuote, date: null }],
          }),
          context,
        );
        expect(result.deliverySplits).toEqual([
          { quantity: ok(5), date: null },
        ]);
        expect(result.ambiguities).toEqual([]);
      },
    );

    it("C17: a split quantity with no unit is not checked", () => {
      const result = resolveFields(
        extraction({
          uom: said("pcs"),
          deliverySplits: [{ quantity: "5", date: null }],
        }),
        context,
      );
      expect(result.deliverySplits).toEqual([{ quantity: ok(5), date: null }]);
      expect(result.ambiguities).toEqual([]);
    });

    it("C17: with no resolved uom nothing is checked and the split unit is not adopted", () => {
      const result = resolveFields(
        extraction({
          deliverySplits: [
            { quantity: "5 kg", date: null },
            { quantity: "6 pcs", date: null },
          ],
        }),
        context,
      );
      expect(result.uom).toEqual(NS);
      expect(result.deliverySplits).toEqual([
        { quantity: ok(5), date: null },
        { quantity: ok(6), date: null },
      ]);
      expect(result.ambiguities).toEqual([]);
    });

    it("C17: an agent_ambiguous uom is not a resolved uom, so nothing is checked", () => {
      const result = resolveFields(
        extraction({
          uom: said("pcs", "kg"),
          deliverySplits: [{ quantity: "5 kg", date: null }],
        }),
        context,
      );
      expect(result.deliverySplits).toEqual([{ quantity: ok(5), date: null }]);
      expect(result.ambiguities).toEqual([
        { field: "uom", reason: "agent_ambiguous" },
      ]);
    });

    it("C17: a unit_conflict uom is not a resolved uom, so nothing is checked", () => {
      const result = resolveFields(
        extraction({
          quantity: said("500 kg"),
          uom: said("pcs"),
          deliverySplits: [{ quantity: "5 boxes", date: null }],
        }),
        context,
      );
      expect(result.uom).toEqual(amb("unit_conflict"));
      expect(result.deliverySplits).toEqual([{ quantity: ok(5), date: null }]);
      expect(result.ambiguities).toEqual([
        { field: "uom", reason: "unit_conflict" },
      ]);
    });

    it("C17: a main quantity that does not parse gives no unit, so nothing is checked", () => {
      const result = resolveFields(
        extraction({
          quantity: said("0 pcs"),
          deliverySplits: [{ quantity: "5 kg", date: null }],
        }),
        context,
      );
      expect(result.uom).toEqual(NS);
      expect(result.deliverySplits).toEqual([{ quantity: ok(5), date: null }]);
      expect(result.ambiguities).toEqual([
        { field: "quantity", reason: "zero" },
      ]);
    });

    it("C17: a split already ambiguous for another reason keeps that reason", () => {
      const result = resolveFields(
        extraction({
          uom: said("pcs"),
          deliverySplits: [{ quantity: "0 kg", date: null }],
        }),
        context,
      );
      expect(result.deliverySplits).toEqual([
        { quantity: amb("zero"), date: null },
      ]);
      expect(result.ambiguities).toEqual([
        { field: "deliverySplits.0.quantity", reason: "zero" },
      ]);
    });

    it("C17: the split date is unaffected by a unit conflict", () => {
      const result = resolveFields(
        extraction({
          uom: said("pcs"),
          deliverySplits: [{ quantity: "5 kg", date: "March 15, 2027" }],
        }),
        context,
      );
      expect(result.deliverySplits).toEqual([
        { quantity: amb("unit_conflict"), date: ok("2027-03-15") },
      ]);
      expect(result.ambiguities).toEqual([conflict(0)]);
    });

    it("C17 + C12: split unit conflicts are listed once, in split order, after the main fields and before the same split's date", () => {
      const result = resolveFields(
        extraction({
          quantity: said("0"),
          uom: said("pcs"),
          deliverySplits: [
            { quantity: "5 kg", date: "March 15" },
            { quantity: "6 pcs", date: "March 9, 2027" },
            { quantity: "7 boxes", date: null },
          ],
        }),
        context,
      );
      expect(result.ambiguities).toEqual([
        { field: "quantity", reason: "zero" },
        conflict(0),
        { field: "deliverySplits.0.date", reason: "no_year" },
        { field: "deliverySplits.1.date", reason: "before_sent_date" },
        conflict(2),
      ]);
    });
  });

  describe("C12: the ambiguities list", () => {
    it("C12: lists every ambiguous field once, in schema order", () => {
      const result = resolveFields(
        extraction({
          // constructed out of order on purpose
          shipDate: said("March 16"),
          promisedDate: said("March 15"),
          priceBasis: said("per box"),
          currency: said("$"),
          unitPrice: said("12.50 or 13.00"),
          uom: said("pcs", "kg"),
          quantity: said("0"),
          lineRef: said("item two"),
          deliverySplits: [
            { quantity: "0", date: "March 1, 2027" },
            { quantity: "5", date: "March 15" },
          ],
        }),
        context,
      );
      expect(result.ambiguities).toEqual([
        { field: "lineRef", reason: "unrecognized_text" },
        { field: "quantity", reason: "zero" },
        { field: "uom", reason: "agent_ambiguous" },
        { field: "unitPrice", reason: "multiple_numbers" },
        { field: "currency", reason: "bare_symbol" },
        { field: "priceBasis", reason: "unknown_unit" },
        { field: "promisedDate", reason: "no_year" },
        { field: "shipDate", reason: "no_year" },
        { field: "deliverySplits.0.quantity", reason: "zero" },
        { field: "deliverySplits.0.date", reason: "before_sent_date" },
        { field: "deliverySplits.1.date", reason: "no_year" },
      ]);
    });

    it("C12: split quantity comes before split date, splits in order", () => {
      const result = resolveFields(
        extraction({
          deliverySplits: [
            { quantity: null, date: "March 15" },
            { quantity: "0", date: "March 16" },
            { quantity: "0", date: null },
          ],
        }),
        context,
      );
      expect(result.ambiguities).toEqual([
        { field: "deliverySplits.0.date", reason: "no_year" },
        { field: "deliverySplits.1.quantity", reason: "zero" },
        { field: "deliverySplits.1.date", reason: "no_year" },
        { field: "deliverySplits.2.quantity", reason: "zero" },
      ]);
    });

    it("C12: a field ambiguous by two routes appears once", () => {
      const result = resolveFields(
        extraction({
          unitPrice: said("12.50 per 100"),
          priceBasis: said("per 100"),
        }),
        context,
      );
      expect(result.ambiguities).toEqual([
        { field: "priceBasis", reason: "not_per_unit" },
      ]);
    });

    it("C12: a currency conflict appears once", () => {
      const result = resolveFields(
        extraction({ currency: said("CAD"), unitPrice: said("USD 12.50") }),
        context,
      );
      expect(result.ambiguities).toEqual([
        { field: "currency", reason: "currency_conflict" },
      ]);
    });

    it("C12: resolved and not_stated fields leave the list empty", () => {
      const result = resolveFields(
        extraction({
          lineRef: said("line 2"),
          quantity: said("500 pcs"),
          unitPrice: said("USD 12.50/ea"),
          promisedDate: said("March 15, 2027"),
        }),
        context,
      );
      expect(result.ambiguities).toEqual([]);
    });
  });

  describe("C13: delivery splits", () => {
    it("C13: one entry per split, in order, and the count is not judged", () => {
      const splits: Split[] = [
        { quantity: "100", date: "March 15, 2027" },
        { quantity: "200", date: "March 22, 2027" },
        { quantity: "300", date: null },
        { quantity: null, date: "March 29, 2027" },
      ];
      const result = resolveFields(
        extraction({ deliverySplits: splits }),
        context,
      );
      expect(result.deliverySplits).toEqual([
        { quantity: ok(100), date: ok("2027-03-15") },
        { quantity: ok(200), date: ok("2027-03-22") },
        { quantity: ok(300), date: null },
        { quantity: null, date: ok("2027-03-29") },
      ]);
      expect(result.ambiguities).toEqual([]);
    });

    it("C13: a single split is kept as one entry", () => {
      const result = resolveFields(
        extraction({
          deliverySplits: [{ quantity: "100", date: "March 15, 2027" }],
        }),
        context,
      );
      expect(result.deliverySplits).toEqual([
        { quantity: ok(100), date: ok("2027-03-15") },
      ]);
    });
  });

  describe("C14: invalid context throws RangeError", () => {
    it.each([
      ["sentAt not a date", { sentAt: "not-a-date" }],
      ["sentAt empty", { sentAt: "" }],
      ["sentAt without offset", { sentAt: "2027-03-10T17:00:00" }],
      ["sentAt a bare date", { sentAt: "2027-03-10" }],
      ["timeZone unknown region", { timeZone: "Nowhere/Land" }],
      ["timeZone empty", { timeZone: "" }],
      ["timeZone an offset", { timeZone: "+08:00" }],
    ] as const)("C14: %s, no date field stated", (_name, patch) => {
      expect(() =>
        resolveFields(extraction(), { ...context, ...patch }),
      ).toThrow(RangeError);
    });

    it("C14: also throws when a date field is stated", () => {
      expect(() =>
        resolveFields(extraction({ promisedDate: said("March 15, 2027") }), {
          ...context,
          timeZone: "Nowhere/Land",
        }),
      ).toThrow(RangeError);
    });
  });

  describe("C15: pure", () => {
    const full = (): ReplyExtraction =>
      extraction({
        lineRef: said("line 2"),
        quantity: said("500 pcs"),
        uom: said("pcs"),
        unitPrice: said("USD 12.50/kg"),
        currency: said("USD"),
        priceBasis: said("per kg"),
        promisedDate: said("March 15, 2027"),
        shipDate: said("March 9, 2027"),
        deliverySplits: [{ quantity: "5", date: "March 15" }],
      });

    it("C15: the same input twice gives equal results", () => {
      expect(resolveFields(full(), context)).toEqual(
        resolveFields(full(), context),
      );
    });

    it("C15: the input extraction is not mutated", () => {
      const frozen = deepFreeze(full());
      const copy = structuredClone(frozen);
      expect(() => resolveFields(frozen, context)).not.toThrow();
      expect(frozen).toEqual(copy);
    });

    it("C15: the context is not mutated", () => {
      const frozenContext = deepFreeze(structuredClone(context));
      expect(() => resolveFields(full(), frozenContext)).not.toThrow();
    });

    it("C15: mutating a result, including nested objects, changes neither the input nor a later result", () => {
      const input = full();
      const copy = structuredClone(input);
      const baseline = resolveFields(full(), context);
      const result = resolveFields(input, context);
      (result.uom as { value: { uom: string } }).value.uom = "XX";
      (result.priceBasis as { value: { uom: string | null } }).value.uom = "XX";
      result.deliverySplits.push({ quantity: null, date: null });
      result.deliverySplits[0] = { quantity: null, date: null };
      result.ambiguities.length = 0;
      expect(input).toEqual(copy);
      expect(resolveFields(input, context)).toEqual(baseline);
    });
  });

  describe("C16: quotes never verified", () => {
    it("C16: quotes that appear in no reply still resolve", () => {
      const result = resolveFields(
        extraction({
          quantity: said("this quote is not in any reply 500"),
        }),
        context,
      );
      expect(result.quantity).toEqual(amb("unrecognized_text"));
    });

    it("C16: takes only the extraction and the context", () => {
      expect(resolveFields.length).toBe(2);
    });
  });
});

describe("parseLineRef", () => {
  it.each([
    ["Line 2", 2],
    ["line 2", 2],
    ["LINE 2", 2],
    ["line #2", 2],
    ["line # 2", 2],
    ["line no. 2", 2],
    ["line no 2", 2],
    ["line item 5", 5],
    ["Line Item #5", 5],
    ["item 3", 3],
    ["Item 3", 3],
    ["ln. 4", 4],
    ["ln 4", 4],
    ["Ln. 4", 4],
    ["pos 10", 10],
    ["pos. 10", 10],
    ["position 7", 7],
    ["Position #7", 7],
    ["#2", 2],
    ["2", 2],
    ["No. 2", 2],
    ["no 2", 2],
    ["NO. 2", 2],
    ["  2  ", 2],
    ["line 2.", 2],
    ["line 2,", 2],
    ["line 2;", 2],
    ["line 2:", 2],
    ["2.", 2],
    ["1", 1],
    ["9999", 9999],
    ["line 9999", 9999],
  ])("C5: %j resolves to %d", (quote, line) => {
    expect(parseLineRef(quote)).toEqual({ status: "resolved", line });
  });

  it.each([
    ["line 1 of 3"],
    ["lines 2 and 3"],
    ["1, 2"],
    ["line 1 and line 2"],
    ["items 1 2"],
  ])("C6: %j is multiple_numbers", (quote) => {
    expect(parseLineRef(quote)).toEqual({
      status: "ambiguous",
      reason: "multiple_numbers",
    });
  });

  it.each([["the second line"], [""], ["line"], ["item"], ["#"]])(
    "C6: %j is no_number",
    (quote) => {
      expect(parseLineRef(quote)).toEqual({
        status: "ambiguous",
        reason: "no_number",
      });
    },
  );

  it.each([
    ["line 2.5"],
    ["line 0"],
    ["0"],
    ["line -1"],
    ["-1"],
    ["line 1e3"],
    ["line 2 parts"],
    ["line 2 please"],
    ["10000"],
    ["line 10000"],
    ["line 99999"],
    ["line \u0663"],
    ["line \uff12"],
    ["\u0662"],
    ["item two"],
    ["line two"],
    ["lines 2"],
    ["first item 2"],
  ])("C6: %j is unrecognized_text", (quote) => {
    expect(parseLineRef(quote)).toEqual({
      status: "ambiguous",
      reason: "unrecognized_text",
    });
  });
});

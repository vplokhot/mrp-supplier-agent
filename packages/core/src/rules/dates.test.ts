import {
  DecisionSchema,
  type Decision,
  type DemandItem,
  type PoLine,
} from "@mrp/schemas";
import { describe, expect, it } from "vitest";
import type { ResolvedExtraction } from "../parsing/resolve-fields.js";
import { dateRules } from "./dates.js";
import { decide, type RulesInput } from "./engine.js";
import { dateRules as exportedDateRules } from "./index.js";
import { routingRules } from "./routing.js";
import { valueRules } from "./values.js";

const NS = { state: "not_stated" } as const;

const line = (over: Partial<PoLine> = {}): PoLine => ({
  id: "line-id-secret",
  poNumber: "PO-12345",
  lineNumber: 1,
  supplierId: "supplier-id-secret",
  partId: "part-id-1",
  quantity: 500,
  uom: "EA",
  unitPrice: 1250,
  currency: "CAD",
  requestedDate: "2027-03-01",
  promisedDate: "2027-03-10",
  status: "open",
  lastAppliedReplyAt: null,
  version: 1,
  ...over,
});

const wo = (over: Partial<DemandItem> = {}): DemandItem => ({
  workOrderId: "wo-secret-1",
  status: "open",
  partId: "part-id-1",
  quantityNeeded: 100,
  uom: "EA",
  needDate: "2027-03-12",
  salesOrderId: "so-secret-1",
  ...over,
});

const resolvedOf = (
  over: Partial<ResolvedExtraction> = {},
): ResolvedExtraction => ({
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
  ...over,
});

const rv = <T>(value: T) => ({ state: "resolved", value }) as const;

const input = (
  over: Partial<Omit<RulesInput, "resolved">> & {
    resolved?: Partial<ResolvedExtraction>;
    line?: Partial<PoLine>;
  } = {},
): RulesInput => {
  const { resolved, line: lineOver, ...rest } = over;
  return {
    reply: {
      sentAt: "2027-02-01T10:00:00Z",
      foundPoNumbers: [{ number: "PO-12345", kind: "labelled" }],
      forwarded: false,
      quoteRemoval: "clean",
    },
    extraction: {
      replyType: "date_change",
      replyTypeQuote: "quote",
      acceptanceQuote: null,
      caveatQuote: null,
    },
    senderMatch: {
      status: "matched",
      supplierId: "supplier-id-secret",
      via: "address",
    },
    poMatch: { status: "matched", line: line(lineOver) },
    hasPendingItem: false,
    resolved: resolvedOf(resolved),
    uncovered: [],
    demand: [],
    thresholdDays: 3,
    ...rest,
  };
};

/** An input that states `date`, against a line promised on `current`. */
const dated = (
  date: string,
  current: string | null = "2027-03-10",
  over: Parameters<typeof input>[0] = {},
): RulesInput =>
  input({
    ...over,
    resolved: { promisedDate: rv(date), ...over.resolved },
    line: { promisedDate: current, ...over.line },
  });

const run = (i: RulesInput): Decision | null => {
  for (const rule of dateRules) {
    const d = rule(i);
    if (d !== null) return d;
  }
  return null;
};

const esc = (
  ruleId: Decision["ruleId"],
  reason: string,
  proposedChange: Decision["proposedChange"] = null,
): Decision => ({ outcome: "escalate", ruleId, reason, proposedChange });

const R15 = esc("R15", "R15: no rule applies.");

describe("dateRules", () => {
  it("C11: is the list [r10, r11, r12] and is exported from the index", () => {
    expect(dateRules).toHaveLength(3);
    expect(exportedDateRules).toBe(dateRules);
  });

  it("C7: a clean input with no stated date fires no date rule", () => {
    expect(run(input())).toBeNull();
  });
});

describe("R10", () => {
  it("C1: escalates a date earlier than the promised date, with a change", () => {
    expect(run(dated("2027-03-01"))).toEqual(
      esc(
        "R10",
        "R10: promised date is earlier: stated 2027-03-01, current 2027-03-10.",
        { promisedDate: "2027-03-01" },
      ),
    );
  });

  it.each([
    ["one day earlier", "2027-03-09", "2027-03-10"],
    ["across a month end", "2027-02-28", "2027-03-01"],
    ["across a leap day", "2028-02-29", "2028-03-01"],
    ["across a year end", "2026-12-31", "2027-01-01"],
    ["a year earlier", "2026-03-10", "2027-03-10"],
  ])("C1: sneak-through, %s still escalates", (_n, stated, current) => {
    const d = run(dated(stated, current));
    expect(d?.outcome).toBe("escalate");
    expect(d?.ruleId).toBe("R10");
    expect(d?.reason).toBe(
      `R10: promised date is earlier: stated ${stated}, current ${current}.`,
    );
  });

  it("C1: compares with the promised date, not the requested date", () => {
    // requested 2027-03-01, promised 2027-03-10: 03-05 is earlier than promised
    const d = run(dated("2027-03-05"));
    expect(d?.ruleId).toBe("R10");
  });

  it("C2: with no promised date, the requested date is current", () => {
    expect(run(dated("2027-02-28", null))).toEqual(
      esc(
        "R10",
        "R10: promised date is earlier: stated 2027-02-28, current 2027-03-01.",
        { promisedDate: "2027-02-28" },
      ),
    );
  });

  it("C2: with no promised date, an equal-to-requested date does not fire", () => {
    expect(run(dated("2027-03-01", null))).toBeNull();
  });

  it("C2: a promised date takes precedence over the requested date", () => {
    // 03-05 is after requested (03-01) but before promised (03-10)
    expect(run(dated("2027-03-05", "2027-03-10"))?.ruleId).toBe("R10");
  });

  it("C1: carries every other differing stated value in the change", () => {
    const d = run(
      dated("2027-03-01", "2027-03-10", {
        resolved: {
          quantity: rv(600),
          unitPrice: rv(1300),
          uom: rv({ kind: "known", uom: "KG" }),
        },
      }),
    );
    expect(d?.ruleId).toBe("R10");
    expect(d?.proposedChange).toEqual({
      promisedDate: "2027-03-01",
      quantity: 600,
      unitPrice: 1300,
      uom: "KG",
    });
  });
});

describe("R11", () => {
  it("C3: escalates when two open or released work orders need the part", () => {
    const d = run(
      dated("2027-03-14", "2027-03-10", {
        demand: [
          wo({ workOrderId: "a", status: "open", needDate: "2027-03-12" }),
          wo({ workOrderId: "b", status: "released", needDate: "2027-03-14" }),
        ],
      }),
    );
    expect(d).toEqual(
      esc(
        "R11",
        "R11: 2 work orders need the part on or before the new date 2027-03-14 (current 2027-03-10).",
        { promisedDate: "2027-03-14" },
      ),
    );
  });

  it("C3: singular wording for one work order", () => {
    const d = run(dated("2027-03-14", "2027-03-10", { demand: [wo()] }));
    expect(d?.reason).toBe(
      "R11: 1 work order needs the part on or before the new date 2027-03-14 (current 2027-03-10).",
    );
  });

  it("C3: N counts only the items at risk", () => {
    const d = run(
      dated("2027-03-14", "2027-03-10", {
        demand: [
          wo({ workOrderId: "a" }),
          wo({ workOrderId: "b", status: "completed" }),
          wo({ workOrderId: "c", needDate: "2027-03-15" }),
          wo({ workOrderId: "d", partId: "other-part" }),
          wo({ workOrderId: "e", status: "released" }),
          wo({ workOrderId: "f", status: "cancelled" }),
        ],
      }),
    );
    expect(d?.reason).toBe(
      "R11: 2 work orders need the part on or before the new date 2027-03-14 (current 2027-03-10).",
    );
  });

  it("C3: uses the requested date as current when no promised date", () => {
    const d = run(
      dated("2027-03-03", null, { demand: [wo({ needDate: "2027-03-03" })] }),
    );
    expect(d?.reason).toBe(
      "R11: 1 work order needs the part on or before the new date 2027-03-03 (current 2027-03-01).",
    );
  });

  it.each([
    ["needDate equal to the stated date", wo({ needDate: "2027-03-14" })],
    ["needDate a day before the stated date", wo({ needDate: "2027-03-13" })],
    ["needDate before the current date", wo({ needDate: "2027-03-05" })],
    ["needDate long past", wo({ needDate: "2020-01-01" })],
    ["status released", wo({ status: "released" })],
    [
      "different quantity",
      wo({ quantityNeeded: 1, uom: "EA", needDate: "2027-03-14" }),
    ],
    ["different unit", wo({ uom: "KG", needDate: "2027-03-14" })],
    ["no sales order", wo({ salesOrderId: null })],
  ])("C4: counts %s", (_n, item) => {
    const d = run(dated("2027-03-14", "2027-03-10", { demand: [item] }));
    expect(d?.ruleId).toBe("R11");
    expect(d?.reason).toContain("R11: 1 work order needs");
  });

  it.each([
    ["needDate one day after", wo({ needDate: "2027-03-15" })],
    ["needDate far after", wo({ needDate: "2028-01-01" })],
    ["completed", wo({ status: "completed" })],
    ["cancelled", wo({ status: "cancelled" })],
    ["a different part", wo({ partId: "part-id-2" })],
  ])("C4: does not count %s", (_n, item) => {
    // 4 days later with threshold 10, so only R11 could fire
    const i = dated("2027-03-14", "2027-03-10", {
      demand: [item],
      thresholdDays: 10,
    });
    expect(run(i)).toBeNull();
  });

  it("C4: month end and leap day need dates", () => {
    const base = { thresholdDays: 10 };
    expect(
      run(
        dated("2028-03-01", "2028-02-27", {
          ...base,
          demand: [wo({ needDate: "2028-02-29" })],
        }),
      )?.ruleId,
    ).toBe("R11");
    expect(
      run(
        dated("2027-03-01", "2027-02-27", {
          ...base,
          demand: [wo({ needDate: "2027-03-02" })],
        }),
      ),
    ).toBeNull();
  });

  it("C4: one date later but still in the threshold is R11 when a work order is at risk", () => {
    const d = run(
      dated("2027-03-11", "2027-03-10", {
        demand: [wo({ needDate: "2027-03-11" })],
      }),
    );
    expect(d?.ruleId).toBe("R11");
  });

  it("C9: carries a change for the date and other differing values", () => {
    const d = run(
      dated("2027-03-14", "2027-03-10", {
        demand: [wo()],
        resolved: { quantity: rv(600) },
      }),
    );
    expect(d?.proposedChange).toEqual({
      promisedDate: "2027-03-14",
      quantity: 600,
    });
  });
});

describe("R12", () => {
  it("C5: escalates a date more than the threshold later", () => {
    expect(run(dated("2027-03-15"))).toEqual(
      esc(
        "R12",
        "R12: promised date is 5 days later, more than the 3-day threshold: stated 2027-03-15, current 2027-03-10.",
        { promisedDate: "2027-03-15" },
      ),
    );
  });

  it("C5: singular day", () => {
    const d = run(dated("2027-03-11", "2027-03-10", { thresholdDays: 0 }));
    expect(d?.reason).toBe(
      "R12: promised date is 1 day later, more than the 0-day threshold: stated 2027-03-11, current 2027-03-10.",
    );
  });

  it("C5: the threshold in the reason is the configured one", () => {
    const d = run(dated("2027-03-20", "2027-03-10", { thresholdDays: 7 }));
    expect(d?.reason).toBe(
      "R12: promised date is 10 days later, more than the 7-day threshold: stated 2027-03-20, current 2027-03-10.",
    );
  });

  it("C5: exactly the threshold later does not fire", () => {
    expect(run(dated("2027-03-13"))).toBeNull();
  });

  it("C5: one day past the threshold fires", () => {
    const d = run(dated("2027-03-14"));
    expect(d?.ruleId).toBe("R12");
    expect(d?.reason).toContain("4 days later");
  });

  it.each([
    ["month end, 3 days", "2027-02-27", "2027-03-02", null],
    ["month end, 4 days", "2027-02-27", "2027-03-03", 4],
    ["leap year Feb 27 to Mar 2 is 4 days", "2028-02-27", "2028-03-02", 4],
    ["leap year Feb 28 to Mar 2 is 3 days", "2028-02-28", "2028-03-02", null],
    ["leap day itself", "2028-02-29", "2028-03-04", 4],
    ["non-leap Feb 28 to Mar 3 is 3 days", "2027-02-28", "2027-03-03", null],
    ["year end, 3 days", "2027-12-30", "2028-01-02", null],
    ["year end, 4 days", "2027-12-30", "2028-01-03", 4],
    ["a long way later", "2027-01-01", "2028-01-01", 365],
    ["across the leap year", "2028-01-01", "2029-01-01", 366],
  ])("C5: calendar days, %s", (_n, current, stated, days) => {
    const d = run(dated(stated, current));
    if (days === null) {
      expect(d).toBeNull();
    } else {
      expect(d?.ruleId).toBe("R12");
      expect(d?.reason).toBe(
        `R12: promised date is ${String(days)} days later, more than the 3-day threshold: stated ${stated}, current ${current}.`,
      );
    }
  });

  it("C5: counts from the requested date when no promised date", () => {
    expect(run(dated("2027-03-05", null))?.reason).toBe(
      "R12: promised date is 4 days later, more than the 3-day threshold: stated 2027-03-05, current 2027-03-01.",
    );
  });

  it("C5: is relative to the promised date, not the requested date", () => {
    // 11 days after requested, 2 after promised
    expect(run(dated("2027-03-12"))).toBeNull();
  });

  it("C8: threshold 0 makes any later date an R12 case", () => {
    const d = run(dated("2027-03-11", "2027-03-10", { thresholdDays: 0 }));
    expect(d?.ruleId).toBe("R12");
  });

  it("C8: threshold 0 and an equal date does not fire", () => {
    expect(run(dated("2027-03-10", "2027-03-10", { thresholdDays: 0 }))).toBe(
      null,
    );
  });

  it("C8: a larger configured threshold widens the quiet band", () => {
    expect(run(dated("2027-03-17", "2027-03-10", { thresholdDays: 7 }))).toBe(
      null,
    );
    expect(
      run(dated("2027-03-18", "2027-03-10", { thresholdDays: 7 }))?.ruleId,
    ).toBe("R12");
  });

  it("C9: carries a change with the date and other differing values", () => {
    const d = run(
      dated("2027-03-15", "2027-03-10", {
        resolved: { unitPrice: rv(1300) },
      }),
    );
    expect(d?.proposedChange).toEqual({
      promisedDate: "2027-03-15",
      unitPrice: 1300,
    });
  });
});

describe("R11 before R12", () => {
  it("C6: a date past the threshold with a work order at risk gives R11", () => {
    const d = run(dated("2027-03-20", "2027-03-10", { demand: [wo()] }));
    expect(d?.ruleId).toBe("R11");
  });

  it("C6: past the threshold with no work order at risk gives R12", () => {
    const d = run(
      dated("2027-03-20", "2027-03-10", {
        demand: [wo({ needDate: "2027-03-21" }), wo({ status: "completed" })],
      }),
    );
    expect(d?.ruleId).toBe("R12");
  });
});

describe("no fire", () => {
  it.each([
    ["an equal date", dated("2027-03-10")],
    ["no stated date", input()],
    ["a stated date, other fields stated", input({ resolved: {} })],
    ["1 day later, no work order", dated("2027-03-11")],
    ["3 days later, no work order", dated("2027-03-13")],
    [
      "1 day later, work order too late",
      dated("2027-03-11", "2027-03-10", {
        demand: [wo({ needDate: "2027-03-12" })],
      }),
    ],
    [
      "an ambiguous promised date",
      input({
        resolved: { promisedDate: { state: "ambiguous", reason: "x" } },
        demand: [wo()],
      }),
    ],
    [
      "an equal date with a work order at risk",
      dated("2027-03-10", "2027-03-10", { demand: [wo()] }),
    ],
    [
      "an earlier date with no match",
      input({
        resolved: { promisedDate: rv("2027-01-01") },
        poMatch: {
          status: "unmatched",
          reason: "unknown_po",
          candidates: [],
        },
      }),
    ],
    [
      "an earlier date with no poMatch",
      input({
        resolved: { promisedDate: rv("2027-01-01") },
        poMatch: null,
      }),
    ],
  ])("C7: %s fires no date rule", (_n, i) => {
    expect(run(i)).toBeNull();
  });

  it("C7: the engine gives R15 for 1 to threshold days later with no work order", () => {
    const all = [...routingRules, ...valueRules, ...dateRules];
    for (const stated of ["2027-03-11", "2027-03-12", "2027-03-13"]) {
      expect(decide(dated(stated), all)).toEqual(R15);
    }
  });
});

describe("C8: programming errors throw RangeError", () => {
  it.each([
    ["negative", -1],
    ["fractional", 1.5],
    ["NaN", Number.NaN],
    ["Infinity", Number.POSITIVE_INFINITY],
    ["negative infinity", Number.NEGATIVE_INFINITY],
    ["tiny fraction", 0.0001],
  ])("a %s threshold throws", (_n, thresholdDays) => {
    expect(() =>
      run(dated("2027-03-11", "2027-03-10", { thresholdDays })),
    ).toThrow(RangeError);
  });

  it.each([
    "2027-02-30",
    "not a date",
    "",
    "2027-3-1",
    "2027-13-01",
    "2027-03-01T00:00:00Z",
  ])("a demand needDate of %j throws", (needDate) => {
    expect(() =>
      run(
        dated("2027-03-14", "2027-03-10", {
          demand: [wo({ needDate })],
        }),
      ),
    ).toThrow(RangeError);
  });

  it.each([
    ["promisedDate", { promisedDate: "2027-02-30" }],
    ["promisedDate text", { promisedDate: "soon" }],
    [
      "requestedDate with no promised date",
      {
        promisedDate: null,
        requestedDate: "2027-13-01",
      },
    ],
    [
      "requestedDate text with no promised date",
      {
        promisedDate: null,
        requestedDate: "",
      },
    ],
  ])("a line with a bad %s throws", (_n, lineOver) => {
    expect(() =>
      run(
        input({ resolved: { promisedDate: rv("2027-03-14") }, line: lineOver }),
      ),
    ).toThrow(RangeError);
  });
});

describe("proposedChange", () => {
  it.each([
    [
      "partial_shipment",
      dated("2027-03-01", "2027-03-10", {
        extraction: {
          replyType: "partial_shipment",
          replyTypeQuote: "quote",
          acceptanceQuote: null,
          caveatQuote: null,
        },
        resolved: { unitPrice: rv(1300) },
      }),
    ],
    [
      "more than one split",
      dated("2027-03-01", "2027-03-10", {
        resolved: {
          deliverySplits: [
            { quantity: rv(100), date: rv("2027-03-01") },
            { quantity: rv(400), date: rv("2027-03-15") },
          ],
        },
      }),
    ],
    [
      "unknown unit",
      dated("2027-03-01", "2027-03-10", {
        resolved: { uom: rv({ kind: "unknown", text: "box" }) },
      }),
    ],
    [
      "non-CAD currency",
      dated("2027-03-01", "2027-03-10", {
        resolved: { currency: rv("USD") },
      }),
    ],
    [
      "R11 and a non-CAD currency",
      dated("2027-03-14", "2027-03-10", {
        demand: [wo()],
        resolved: { currency: rv("EUR") },
      }),
    ],
    [
      "R12 and a partial shipment",
      dated("2027-03-20", "2027-03-10", {
        extraction: {
          replyType: "partial_shipment",
          replyTypeQuote: "quote",
          acceptanceQuote: null,
          caveatQuote: null,
        },
      }),
    ],
    [
      "R12 and an unknown unit",
      dated("2027-03-20", "2027-03-10", {
        resolved: { uom: rv({ kind: "unknown", text: "box" }) },
      }),
    ],
  ])("C9: no change when %s", (_n, i) => {
    const d = run(i);
    expect(d).not.toBeNull();
    expect(d?.outcome).toBe("escalate");
    expect(d?.proposedChange).toBeNull();
  });

  it("C9: a single delivery split does not block the change", () => {
    const d = run(
      dated("2027-03-01", "2027-03-10", {
        resolved: {
          deliverySplits: [{ quantity: rv(500), date: rv("2027-03-01") }],
        },
      }),
    );
    expect(d?.proposedChange).toEqual({ promisedDate: "2027-03-01" });
  });

  it("C9: equal and unstated values are left out", () => {
    const d = run(
      dated("2027-03-01", "2027-03-10", {
        resolved: {
          quantity: rv(500),
          unitPrice: rv(1250),
          uom: rv({ kind: "known", uom: "EA" }),
          currency: rv("CAD"),
        },
      }),
    );
    expect(d?.proposedChange).toEqual({ promisedDate: "2027-03-01" });
  });

  it("C9: the date is included even when the line has none", () => {
    const d = run(dated("2027-02-28", null));
    expect(d?.proposedChange).toEqual({ promisedDate: "2027-02-28" });
  });
});

describe("order across rules (C11)", () => {
  const all = [...routingRules, ...valueRules, ...dateRules];

  it("C11: R9 beats R10", () => {
    const i = dated("2027-03-01", "2027-03-10", {
      resolved: { uom: rv({ kind: "known", uom: "KG" }) },
    });
    expect(decide(i, all).ruleId).toBe("R9");
  });

  it("C11: R8 beats R11", () => {
    const i = dated("2027-03-14", "2027-03-10", {
      demand: [wo()],
      resolved: { quantity: rv(600) },
    });
    expect(decide(i, all).ruleId).toBe("R8");
  });

  it("C11: R7 beats R12", () => {
    const i = dated("2027-03-20", "2027-03-10", {
      resolved: { unitPrice: rv(1300) },
    });
    expect(decide(i, all).ruleId).toBe("R7");
  });

  it("C11: R6 beats R10", () => {
    const i = dated("2027-03-01", "2027-03-10", {
      resolved: { ambiguities: [{ field: "quantity", reason: "x" }] },
    });
    expect(decide(i, all).ruleId).toBe("R6");
  });

  it("C11: R5 beats R10", () => {
    const i = dated("2027-03-01", "2027-03-10", {
      line: { lastAppliedReplyAt: "2027-03-01T00:00:00Z" },
    });
    expect(decide(i, all).ruleId).toBe("R5");
  });

  it("C11: R4 beats R12", () => {
    const i = dated("2027-03-20", "2027-03-10", { hasPendingItem: true });
    expect(decide(i, all).ruleId).toBe("R4");
  });

  it.each([
    ["R10", dated("2027-03-01")],
    ["R11", dated("2027-03-14", "2027-03-10", { demand: [wo()] })],
    ["R12", dated("2027-03-20")],
    ["R15", dated("2027-03-12")],
    ["R15", input()],
  ])("C11: the full list gives %s", (ruleId, i) => {
    expect(decide(i, all).ruleId).toBe(ruleId);
  });

  it.each(["confirmation", "date_change", "price_change", "other"] as const)(
    "C11/C15: sneak-through, a %s reply with an earlier or much later date escalates",
    (replyType) => {
      for (const i of [
        dated("2027-03-09", "2027-03-10", {
          extraction: {
            replyType,
            replyTypeQuote: "quote",
            acceptanceQuote: null,
            caveatQuote: null,
          },
        }),
        dated("2027-04-30", "2027-03-10", {
          extraction: {
            replyType,
            replyTypeQuote: "quote",
            acceptanceQuote: null,
            caveatQuote: null,
          },
        }),
        dated("2027-03-11", "2027-03-10", {
          extraction: {
            replyType,
            replyTypeQuote: "quote",
            acceptanceQuote: null,
            caveatQuote: null,
          },
          demand: [wo({ needDate: "2020-01-01" })],
        }),
      ]) {
        const d = decide(i, all);
        expect(d.outcome).toBe("escalate");
        expect(["R10", "R11", "R12"]).toContain(d.ruleId);
      }
    },
  );
});

const deepFreeze = <T>(o: T): T => {
  if (typeof o === "object" && o !== null) {
    for (const v of Object.values(o)) deepFreeze(v);
    Object.freeze(o);
  }
  return o;
};

function grid(): RulesInput[] {
  const out: RulesInput[] = [];
  const stated = [
    NS,
    { state: "ambiguous", reason: "r" } as const,
    rv("2027-03-01"),
    rv("2027-03-10"),
    rv("2027-03-11"),
    rv("2027-03-13"),
    rv("2027-03-14"),
    rv("2027-04-30"),
  ];
  const demands: DemandItem[][] = [
    [],
    [wo()],
    [wo(), wo({ workOrderId: "b", status: "released" })],
    [wo({ status: "completed" }), wo({ partId: "x" })],
    [wo({ needDate: "2027-03-15" })],
  ];
  for (const promisedDate of [null, "2027-03-10"])
    for (const promised of stated)
      for (const demand of demands)
        for (const thresholdDays of [0, 3, 7])
          for (const currency of [NS, rv("CAD"), rv("USD")])
            for (const replyType of [
              "date_change",
              "partial_shipment",
            ] as const)
              for (const splits of [0, 2]) {
                out.push(
                  input({
                    extraction: {
                      replyType,
                      replyTypeQuote: "quote",
                      acceptanceQuote: null,
                      caveatQuote: null,
                    },
                    line: { promisedDate },
                    demand,
                    thresholdDays,
                    resolved: {
                      promisedDate: promised,
                      currency,
                      quantity: rv(600),
                      deliverySplits: Array.from({ length: splits }, () => ({
                        quantity: rv(1),
                        date: rv("2027-03-01"),
                      })),
                    },
                  }),
                );
              }
  return out;
}

describe("whole-grid properties", () => {
  it("C10: every decision parses with DecisionSchema and escalates", () => {
    let fired = 0;
    const seen = new Set<string>();
    for (const i of grid()) {
      const d = run(i);
      if (d === null) continue;
      fired++;
      seen.add(d.ruleId);
      expect(DecisionSchema.safeParse(d).success).toBe(true);
      expect(d.outcome).toBe("escalate");
    }
    expect(fired).toBeGreaterThan(100);
    expect([...seen].sort()).toEqual(["R10", "R11", "R12"]);
  });

  it("C11: the full list never gives auto_apply or acknowledge", () => {
    const all = [...routingRules, ...valueRules, ...dateRules];
    for (const i of grid().filter((_, n) => n % 7 === 0)) {
      const d = decide(i, all);
      expect(["escalate", "set_aside"]).toContain(d.outcome);
      expect(DecisionSchema.safeParse(d).success).toBe(true);
    }
  });

  it("C14: reasons hold only rule ids, dates, counts and the threshold", () => {
    const reasons: string[] = [];
    for (const i of grid()) {
      const d = run(i);
      if (d) reasons.push(d.reason);
    }
    expect(reasons.length).toBeGreaterThan(0);
    for (const r of reasons) {
      expect(r).not.toMatch(
        /secret|PO-12345|line-id|supplier-id|part-id|wo-|so-/,
      );
      expect(r).toMatch(/^R1[012]: /);
    }
  });

  it("C13: a deeply frozen input works and is not modified", () => {
    for (const i of grid().filter((_, n) => n % 53 === 0)) {
      const snapshot = structuredClone(i);
      deepFreeze(i);
      const first = run(i);
      const second = run(i);
      expect(second).toEqual(first);
      expect(i).toEqual(snapshot);
    }
  });

  it("C13: the same input gives equal, independent decisions", () => {
    const i = dated("2027-03-01");
    const a = run(i);
    const b = run(i);
    expect(a).toEqual(b);
    expect(a).not.toBe(b);
    expect(a?.proposedChange).not.toBe(b?.proposedChange);
  });

  it("C13: results do not depend on earlier calls (no module state)", () => {
    const i = dated("2027-03-14", "2027-03-10", { demand: [wo()] });
    const before = run(i);
    run(dated("2027-03-01"));
    run(dated("2027-03-20", "2027-03-10", { thresholdDays: 0 }));
    expect(run(i)).toEqual(before);
  });
});

type Over = NonNullable<Parameters<typeof input>[0]>;

describe("up-front validation (pre-T13 C7 to C9)", () => {
  // Stated dates that would otherwise reach no comparison, or a non-firing one.
  const statements: [string, Partial<ResolvedExtraction>][] = [
    ["no stated date", {}],
    ["an earlier date", { promisedDate: rv("2027-03-01") }],
    ["an equal date", { promisedDate: rv("2027-03-10") }],
    ["a later date", { promisedDate: rv("2027-03-11") }],
  ];
  const withStatement = (
    resolved: Partial<ResolvedExtraction>,
    over: Over,
  ): RulesInput => input({ ...over, resolved });

  const ruleList = dateRules.map(
    (rule, n) => [`R${String(10 + n)}`, rule] as const,
  );

  const bad: [string, Over][] = [
    ["thresholdDays 31", { thresholdDays: 31 }],
    ["thresholdDays 300", { thresholdDays: 300 }],
    ["thresholdDays -1", { thresholdDays: -1 }],
    ["thresholdDays 1.5", { thresholdDays: 1.5 }],
    ["thresholdDays NaN", { thresholdDays: Number.NaN }],
    ["a bad requestedDate", { line: { requestedDate: "2027-02-30" } }],
    ["an empty requestedDate", { line: { requestedDate: "" } }],
    ["a bad promisedDate", { line: { promisedDate: "2027-13-01" } }],
    ["a text promisedDate", { line: { promisedDate: "soon" } }],
    ["a bad needDate", { demand: [wo({ needDate: "2027-02-30" })] }],
    [
      "a bad needDate of another part",
      { demand: [wo({ partId: "other-part", needDate: "nope" })] },
    ],
    [
      "a bad needDate of a closed item",
      { demand: [wo({ status: "completed", needDate: "2027-3-1" })] },
    ],
    [
      "a bad needDate after good items",
      { demand: [wo(), wo(), wo({ needDate: "" })] },
    ],
  ];

  describe.each(ruleList)("%s", (_id, rule) => {
    it.each(
      bad.flatMap(([b, over]) =>
        statements.map(([s, resolved]) => [b, s, over, resolved] as const),
      ),
    )("C7: throws RangeError for %s with %s", (_b, _s, over, resolved) => {
      expect(() => rule(withStatement(resolved, over))).toThrow(RangeError);
    });
  });

  it.each([0, 1, 3, 30])(
    "C8: thresholdDays %i is accepted",
    (thresholdDays) => {
      expect(() =>
        run(dated("2027-03-11", "2027-03-10", { thresholdDays })),
      ).not.toThrow();
      expect(() => run(input({ thresholdDays }))).not.toThrow();
    },
  );

  it("C8: 30 days is the largest threshold", () => {
    const at = dated("2027-04-09", "2027-03-10", { thresholdDays: 30 });
    expect(run(at)).toBeNull();
    const over = dated("2027-04-10", "2027-03-10", { thresholdDays: 30 });
    expect(run(over)?.ruleId).toBe("R12");
  });

  it("C7: a bad needDate with an earlier stated date throws, not R10", () => {
    const i = dated("2027-03-01", "2027-03-10", {
      demand: [wo({ needDate: "2027-02-30" })],
    });
    expect(() => run(i)).toThrow(RangeError);
  });

  it("C7: a bad thresholdDays with an equal date throws, not null", () => {
    expect(() =>
      run(dated("2027-03-10", "2027-03-10", { thresholdDays: 31 })),
    ).toThrow(RangeError);
  });

  it("C7: good values still give the decisions as before", () => {
    expect(run(dated("2027-03-01"))?.ruleId).toBe("R10");
    expect(run(dated("2027-03-10"))).toBeNull();
    expect(run(dated("2027-03-20"))?.ruleId).toBe("R12");
  });

  it.each([
    ["null poMatch", null],
    [
      "an unmatched poMatch",
      {
        status: "unmatched",
        reason: "unknown_po",
        candidates: [],
      } satisfies RulesInput["poMatch"],
    ],
  ])("C7: %s returns null without validating", (_n, poMatch) => {
    const i: RulesInput = {
      ...dated("2027-03-11", "2027-03-10", {
        thresholdDays: 31,
        demand: [wo({ needDate: "bad" })],
      }),
      poMatch,
    };
    for (const rule of dateRules) expect(rule(i)).toBeNull();
  });
});

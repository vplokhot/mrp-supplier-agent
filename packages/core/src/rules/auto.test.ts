import {
  DecisionSchema,
  type Decision,
  type PoLine,
  type ReplyExtraction,
} from "@mrp/schemas";
import { describe, expect, it } from "vitest";
import type { ResolvedExtraction } from "../parsing/resolve-fields.js";
import { autoRules } from "./auto.js";
import { type RulesInput } from "./engine.js";
import { autoRules as exportedAutoRules } from "./index.js";

const NS = { state: "not_stated" } as const;
type ReplyType = ReplyExtraction["replyType"];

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
const amb = { state: "ambiguous", reason: "parser detail SECRET" } as const;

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
      replyType: "confirmation",
      replyTypeQuote: "SECRET-QUOTE we confirm",
      acceptanceQuote: "SECRET-QUOTE accepted",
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

const ext = (
  replyType: ReplyType,
  over: Partial<RulesInput["extraction"]> = {},
): RulesInput["extraction"] => ({
  replyType,
  replyTypeQuote: "SECRET-QUOTE type",
  acceptanceQuote: null,
  caveatQuote: null,
  ...over,
});

/** An input that states `date`, against a line promised on `current`. */
const dated = (
  date: string,
  replyType: ReplyType = "date_change",
  over: Parameters<typeof input>[0] = {},
  current: string | null = "2027-03-10",
): RulesInput =>
  input({
    extraction: ext(replyType),
    ...over,
    resolved: { promisedDate: rv(date), ...over.resolved },
    line: { promisedDate: current, ...over.line },
  });

/** A confirmation that states no date and carries an acceptance quote. */
const accepted = (over: Parameters<typeof input>[0] = {}): RulesInput =>
  input({
    extraction: ext("confirmation", { acceptanceQuote: "SECRET-QUOTE ok" }),
    ...over,
  });

const run = (i: RulesInput): Decision | null => {
  for (const rule of autoRules) {
    const d = rule(i);
    if (d !== null) return d;
  }
  return null;
};

const auto = (
  ruleId: "R13" | "R14",
  reason: string,
  promisedDate: string,
): Decision => ({
  outcome: "auto_apply",
  ruleId,
  reason,
  proposedChange: { promisedDate },
});

const r13Reason = (days: number, t: number, stated: string, current: string) =>
  `R13: promised date moves ${String(days)} ${days === 1 ? "day" : "days"} later, within the ${String(t)}-day threshold: stated ${stated}, current ${current}.`;

const R14_OPEN = (date: string) =>
  `R14: confirmation matches the line; promised date confirmed as ${date}.`;
const R14_DONE =
  "R14: confirmation matches the line and the line is already confirmed.";

describe("autoRules", () => {
  it("C12: is the list [r13, r14] and is exported from the index", () => {
    expect(autoRules).toHaveLength(2);
    expect(exportedAutoRules).toBe(autoRules);
  });

  it("C1: a clean input with nothing stated fires neither rule", () => {
    expect(run(input({ extraction: ext("date_change") }))).toBeNull();
  });
});

describe("R13", () => {
  it("C1: auto-applies a 2-day slip with the exact reason and change", () => {
    expect(run(dated("2027-03-12"))).toEqual(
      auto(
        "R13",
        "R13: promised date moves 2 days later, within the 3-day threshold: stated 2027-03-12, current 2027-03-10.",
        "2027-03-12",
      ),
    );
  });

  it("C1: says 1 day in the singular", () => {
    expect(run(dated("2027-03-11"))).toEqual(
      auto(
        "R13",
        "R13: promised date moves 1 day later, within the 3-day threshold: stated 2027-03-11, current 2027-03-10.",
        "2027-03-11",
      ),
    );
  });

  it.each(["confirmation", "date_change"] as const)(
    "C1: fires for a %s reply",
    (replyType) => {
      expect(run(dated("2027-03-13", replyType))).toEqual(
        auto("R13", r13Reason(3, 3, "2027-03-13", "2027-03-10"), "2027-03-13"),
      );
    },
  );

  it.each([
    ["1 day, threshold 1", "2027-03-11", 1, 1],
    ["exactly the threshold 3", "2027-03-13", 3, 3],
    ["exactly the threshold 30", "2027-04-09", 30, 30],
  ] as const)("C1: slip of %s fires", (_name, stated, threshold, days) => {
    const current = "2027-03-10";
    expect(
      run(dated(stated, "date_change", { thresholdDays: threshold })),
    ).toEqual(auto("R13", r13Reason(days, threshold, stated, current), stated));
  });

  it.each([
    ["across a month end", "2027-03-01", "2027-02-27", 2],
    ["across a leap day", "2028-03-01", "2028-02-28", 2],
    ["across a year end", "2027-01-02", "2026-12-31", 2],
  ])("C1: counts calendar days %s", (_n, stated, current, days) => {
    expect(run(dated(stated, "date_change", {}, current))).toEqual(
      auto("R13", r13Reason(days, 3, stated, current), stated),
    );
  });

  it("C1: with no promised date, the requested date is current", () => {
    expect(run(dated("2027-03-03", "date_change", {}, null))).toEqual(
      auto("R13", r13Reason(2, 3, "2027-03-03", "2027-03-01"), "2027-03-03"),
    );
  });

  it("C1: proposes the promised date and nothing else, even if other fields are stated equal", () => {
    const d = run(
      dated("2027-03-12", "confirmation", {
        resolved: {
          quantity: rv(500),
          unitPrice: rv(1250),
          uom: rv({ kind: "known", uom: "EA" }),
          currency: rv("CAD"),
        },
      }),
    );
    expect(d?.ruleId).toBe("R13");
    expect(d?.proposedChange).toEqual({ promisedDate: "2027-03-12" });
  });

  it.each(["open", "confirmed"] as const)(
    "C4: works the same on a %s line",
    (status) => {
      expect(
        run(dated("2027-03-12", "date_change", { line: { status } })),
      ).toEqual(
        auto("R13", r13Reason(2, 3, "2027-03-12", "2027-03-10"), "2027-03-12"),
      );
    },
  );

  it.each([
    "quantity_change",
    "price_change",
    "partial_shipment",
    "irrelevant",
    "other",
  ] as const)(
    "C2: sneak-through, does not fire for a %s reply",
    (replyType) => {
      for (const date of ["2027-03-11", "2027-03-12", "2027-03-13"]) {
        expect(run(dated(date, replyType))).toBeNull();
      }
    },
  );

  it("C2: sneak-through, does not fire with a null replyTypeQuote", () => {
    for (const replyType of ["confirmation", "date_change"] as const) {
      const i = dated("2027-03-12", replyType);
      i.extraction = { ...i.extraction, replyTypeQuote: null };
      expect(run(i)).toBeNull();
    }
  });

  it.each([
    ["an equal date", "2027-03-10"],
    ["an earlier date", "2027-03-09"],
    ["a much earlier date", "2026-03-10"],
    ["more than the threshold", "2027-03-14"],
    ["far past the threshold", "2027-06-10"],
  ])("C2: sneak-through, does not fire for %s", (_n, stated) => {
    for (const replyType of ["confirmation", "date_change"] as const) {
      const d = run(dated(stated, replyType));
      expect(d?.ruleId).not.toBe("R13");
    }
  });

  it("C2: does not fire with no stated date", () => {
    expect(run(input({ extraction: ext("date_change") }))).toBeNull();
  });

  it.each([
    ["ambiguous", amb],
    ["not stated", NS],
  ])("C2: does not fire when the date is %s", (_n, promisedDate) => {
    expect(
      run(
        input({
          extraction: ext("date_change"),
          resolved: { promisedDate },
        }),
      ),
    ).toBeNull();
  });

  it("C2: does not fire with thresholdDays 0", () => {
    expect(
      run(dated("2027-03-11", "date_change", { thresholdDays: 0 })),
    ).toBeNull();
    expect(
      run(dated("2027-03-11", "confirmation", { thresholdDays: 0 })),
    ).toBeNull();
  });

  it("C2: does not fire when the sender or line did not match", () => {
    const i = dated("2027-03-12");
    expect(
      run({
        ...i,
        poMatch: {
          status: "unmatched",
          reason: "unknown_po",
          candidates: [],
        },
      }),
    ).toBeNull();
    expect(run({ ...i, poMatch: null })).toBeNull();
  });

  it.each([
    ["resolved", rv("2027-03-12")],
    ["ambiguous", amb],
  ])("C3: a %s ship date blocks R13", (_n, shipDate) => {
    for (const replyType of ["confirmation", "date_change"] as const) {
      expect(
        run(dated("2027-03-12", replyType, { resolved: { shipDate } })),
      ).toBeNull();
    }
  });
});

describe("R13 closed line", () => {
  it.each(["date_change", "confirmation"] as const)(
    "C8: R13 does not fire on a closed line for a %s with a 2-day slip",
    (type) => {
      expect(
        run(dated("2027-03-12", type, { line: { status: "closed" } })),
      ).toBeNull();
    },
  );

  it("C8: R13 does not fire on a closed line, even 1 day later", () => {
    expect(
      run(dated("2027-03-11", "date_change", { line: { status: "closed" } })),
    ).toBeNull();
  });
});

describe("R14", () => {
  it("C5: auto-applies a clean confirmation on an open line, date stated", () => {
    expect(run(dated("2027-03-10", "confirmation"))).toEqual(
      auto("R14", R14_OPEN("2027-03-10"), "2027-03-10"),
    );
  });

  it("C5: acknowledges a clean confirmation on a confirmed line", () => {
    expect(
      run(
        dated("2027-03-10", "confirmation", { line: { status: "confirmed" } }),
      ),
    ).toEqual({
      outcome: "acknowledge",
      ruleId: "R14",
      reason: R14_DONE,
      proposedChange: null,
    });
  });

  it("C5: needs no acceptance quote when the date is stated", () => {
    const i = dated("2027-03-10", "confirmation");
    expect(i.extraction.acceptanceQuote).toBeNull();
    expect(run(i)?.ruleId).toBe("R14");
  });

  it("C5: stated fields equal to the line do not block", () => {
    const d = run(
      dated("2027-03-10", "confirmation", {
        resolved: {
          lineRef: rv(1),
          quantity: rv(500),
          unitPrice: rv(1250),
          uom: rv({ kind: "known", uom: "EA" }),
          currency: rv("CAD"),
          priceBasis: rv({ uom: "EA" }),
        },
      }),
    );
    expect(d).toEqual(auto("R14", R14_OPEN("2027-03-10"), "2027-03-10"));
  });

  it("C5: a price basis with no unit does not block", () => {
    const d = run(
      dated("2027-03-10", "confirmation", {
        resolved: { priceBasis: rv({ uom: null }) },
      }),
    );
    expect(d?.ruleId).toBe("R14");
  });

  it("C6: open line, no date, acceptance quoted: applies the current promised date", () => {
    expect(run(accepted())).toEqual(
      auto("R14", R14_OPEN("2027-03-10"), "2027-03-10"),
    );
  });

  it("C6: confirmed line, no date, acceptance quoted: acknowledges", () => {
    expect(run(accepted({ line: { status: "confirmed" } }))).toEqual({
      outcome: "acknowledge",
      ruleId: "R14",
      reason: R14_DONE,
      proposedChange: null,
    });
  });

  it("C6: sneak-through, no date and no acceptance quote does not fire", () => {
    for (const status of ["open", "confirmed"] as const) {
      expect(
        run(
          input({
            extraction: ext("confirmation", { acceptanceQuote: null }),
            line: { status },
          }),
        ),
      ).toBeNull();
    }
  });

  it("C6/Q5: open line with no promised date and no date stated uses the requested date", () => {
    expect(run(accepted({ line: { promisedDate: null } }))).toEqual(
      auto("R14", R14_OPEN("2027-03-01"), "2027-03-01"),
    );
  });

  it("C5/Q5: a date equal to the requested date fires when there is no promised date", () => {
    expect(run(dated("2027-03-01", "confirmation", {}, null))).toEqual(
      auto("R14", R14_OPEN("2027-03-01"), "2027-03-01"),
    );
  });

  describe("C7: every stated field must equal the line", () => {
    const base = (resolved: Partial<ResolvedExtraction>) =>
      dated("2027-03-10", "confirmation", { resolved });
    const baseNoDate = (resolved: Partial<ResolvedExtraction>) =>
      accepted({ resolved });

    const cases: [string, Partial<ResolvedExtraction>][] = [
      ["a different quantity", { quantity: rv(501) }],
      ["a lower quantity", { quantity: rv(1) }],
      ["a different unit price", { unitPrice: rv(1251) }],
      ["a lower unit price", { unitPrice: rv(1) }],
      ["a different known unit", { uom: rv({ kind: "known", uom: "KG" }) }],
      ["an unknown unit", { uom: rv({ kind: "unknown", text: "sleeve" }) }],
      [
        "a unit of the same text as the line",
        { uom: rv({ kind: "unknown", text: "EA" }) },
      ],
      ["USD", { currency: rv("USD") }],
      ["a lower-case currency", { currency: rv("cad") }],
      ["an empty currency", { currency: rv("") }],
      ["a price basis per another unit", { priceBasis: rv({ uom: "KG" }) }],
      [
        "one delivery split",
        { deliverySplits: [{ quantity: rv(250), date: rv("2027-03-10") }] },
      ],
      [
        "two delivery splits",
        {
          deliverySplits: [
            { quantity: rv(250), date: rv("2027-03-10") },
            { quantity: rv(250), date: rv("2027-03-10") },
          ],
        },
      ],
      [
        "an empty split entry",
        { deliverySplits: [{ quantity: null, date: null }] },
      ],
      ["a stated ship date", { shipDate: rv("2027-03-08") }],
      [
        "a ship date equal to the promised date",
        { shipDate: rv("2027-03-10") },
      ],
      ["an ambiguous ship date", { shipDate: amb }],
      ["an ambiguous line reference", { lineRef: amb }],
      ["an ambiguous quantity", { quantity: amb }],
      ["an ambiguous unit", { uom: amb }],
      ["an ambiguous unit price", { unitPrice: amb }],
      ["an ambiguous currency", { currency: amb }],
      ["an ambiguous price basis", { priceBasis: amb }],
      [
        "an ambiguous split date",
        { deliverySplits: [{ quantity: null, date: amb }] },
      ],
    ];

    it.each(cases)(
      "sneak-through, %s: does not fire (date stated)",
      (_n, r) => {
        for (const status of ["open", "confirmed"] as const) {
          const i = base(r);
          const withStatus = {
            ...i,
            poMatch: { status: "matched", line: line({ status }) },
          } as const;
          expect(run(withStatus)).toBeNull();
        }
      },
    );

    it.each(cases)(
      "sneak-through, %s: does not fire (acceptance only)",
      (_n, r) => {
        expect(run(baseNoDate(r))).toBeNull();
        expect(run(baseNoDate({ ...r }))).toBeNull();
      },
    );

    it("C7: sneak-through, a differing value among equal ones does not fire", () => {
      expect(
        run(
          base({
            quantity: rv(500),
            unitPrice: rv(1250),
            uom: rv({ kind: "known", uom: "EA" }),
            currency: rv("CAD"),
            priceBasis: rv({ uom: "EA" }),
            shipDate: rv("2027-03-10"),
          }),
        ),
      ).toBeNull();
    });
  });

  it("C8: does not fire for another reply type", () => {
    for (const replyType of [
      "date_change",
      "quantity_change",
      "price_change",
      "partial_shipment",
      "irrelevant",
      "other",
    ] as const) {
      expect(run(dated("2027-03-10", replyType))).toBeNull();
      expect(
        run(
          input({
            extraction: ext(replyType, { acceptanceQuote: "SECRET-QUOTE ok" }),
          }),
        ),
      ).toBeNull();
    }
  });

  it("C8: does not fire with a null replyTypeQuote", () => {
    const withDate = dated("2027-03-10", "confirmation");
    withDate.extraction = { ...withDate.extraction, replyTypeQuote: null };
    expect(run(withDate)).toBeNull();
    const noDate = accepted();
    noDate.extraction = { ...noDate.extraction, replyTypeQuote: null };
    expect(run(noDate)).toBeNull();
  });

  it.each([
    ["an earlier date", "2027-03-09"],
    ["a later date", "2027-03-11"],
    ["a much later date", "2027-09-10"],
    ["a different year", "2028-03-10"],
  ])("C8: sneak-through, %s is not a clean confirmation", (_n, stated) => {
    const d = run(dated(stated, "confirmation"));
    expect(d?.ruleId).not.toBe("R14");
  });

  it("C8: does not fire for a closed line", () => {
    const status = "closed";
    expect(
      run(dated("2027-03-10", "confirmation", { line: { status } })),
    ).toBeNull();
    expect(run(accepted({ line: { status } }))).toBeNull();
  });

  it("C8: does not fire when the line did not match", () => {
    const i = accepted();
    expect(run({ ...i, poMatch: null })).toBeNull();
  });
});

describe("autoRules: shared date setup", () => {
  it.each([-1, 31, 1.5, Number.NaN, Number.POSITIVE_INFINITY])(
    "C2: thresholdDays %s on a matched line throws, as for R10 to R12",
    (thresholdDays) => {
      expect(() =>
        run(dated("2027-03-12", "date_change", { thresholdDays })),
      ).toThrow(RangeError);
      expect(() => run(accepted({ thresholdDays }))).toThrow(RangeError);
    },
  );

  it.each([0, 30])("C2: thresholdDays %s is accepted", (thresholdDays) => {
    expect(() => run(accepted({ thresholdDays }))).not.toThrow();
  });

  it.each([["the stated date is not a business date", "2027-02-30"]])(
    "C2: %s",
    (_n, stated) => {
      expect(() => run(dated(stated, "date_change"))).toThrow(RangeError);
    },
  );

  it.each([
    ["requestedDate", { requestedDate: "2027-13-01" }],
    ["promisedDate", { promisedDate: "tomorrow" }],
  ])("C2: an invalid line %s throws", (_n, over) => {
    expect(() => run(accepted({ line: over }))).toThrow(RangeError);
  });

  it("C2: an invalid work-order need date throws", () => {
    expect(() =>
      run(
        accepted({
          demand: [
            {
              workOrderId: "wo",
              status: "open",
              partId: "part-id-1",
              quantityNeeded: 1,
              uom: "EA",
              needDate: "soon",
              salesOrderId: "so",
            },
          ],
        }),
      ),
    ).toThrow(RangeError);
  });
});

describe("autoRules: decisions and purity", () => {
  const sample = (): RulesInput[] => [
    dated("2027-03-11"),
    dated("2027-03-13", "confirmation"),
    dated("2027-03-10", "confirmation"),
    dated("2027-03-10", "confirmation", { line: { status: "confirmed" } }),
    accepted(),
    accepted({ line: { status: "confirmed" } }),
    accepted({ line: { promisedDate: null } }),
  ];

  it("C9: every decision parses with DecisionSchema", () => {
    for (const i of sample()) {
      const d = run(i);
      expect(d).not.toBeNull();
      expect(DecisionSchema.safeParse(d).success).toBe(true);
    }
  });

  it("C9: auto_apply carries only promisedDate; acknowledge carries no change", () => {
    for (const i of sample()) {
      const d = run(i);
      if (d?.outcome === "auto_apply") {
        expect(Object.keys(d.proposedChange ?? {})).toEqual(["promisedDate"]);
      } else {
        expect(d?.outcome).toBe("acknowledge");
        expect(d?.proposedChange).toBeNull();
      }
    }
  });

  it("C14: reasons hold no quote text, ids or parser detail", () => {
    for (const i of sample()) {
      const reason = run(i)?.reason ?? "";
      expect(reason).not.toMatch(/SECRET|secret|PO-12345|part-id/);
    }
  });

  it("C14: a frozen input works and is not modified", () => {
    for (const i of sample()) {
      const copy = structuredClone(i);
      const deepFreeze = (o: unknown): void => {
        if (typeof o === "object" && o !== null) {
          Object.values(o).forEach(deepFreeze);
          Object.freeze(o);
        }
      };
      deepFreeze(i);
      expect(() => run(i)).not.toThrow();
      expect(i).toEqual(copy);
    }
  });

  it("C14: the same input gives the same decision, repeatedly", () => {
    for (const i of sample()) {
      expect(run(i)).toEqual(run(i));
    }
  });
});

describe("autoRules: a caveat blocks R13 and R14 (C5)", () => {
  const withCaveat = (i: RulesInput): RulesInput => ({
    ...i,
    extraction: { ...i.extraction, caveatQuote: "SECRET-CAVEAT" },
  });

  const rows: [string, () => RulesInput][] = [
    ["R13: date_change 1 day later", () => dated("2027-03-11")],
    ["R13: date_change exactly the threshold later", () => dated("2027-03-13")],
    [
      "R13: confirmation 1 day later",
      () => dated("2027-03-11", "confirmation"),
    ],
    [
      "R13: confirmation exactly the threshold later",
      () => dated("2027-03-13", "confirmation"),
    ],
    [
      "R13: threshold 1, date_change exactly 1 day later",
      () => dated("2027-03-11", "date_change", { thresholdDays: 1 }),
    ],
    ["R14: open line, equal date", () => dated("2027-03-10", "confirmation")],
    [
      "R14: confirmed line, equal date",
      () =>
        dated("2027-03-10", "confirmation", { line: { status: "confirmed" } }),
    ],
    ["R14: open line, acceptance only", () => accepted()],
    [
      "R14: confirmed line, acceptance only",
      () => accepted({ line: { status: "confirmed" } }),
    ],
    [
      "R14: no promised date, acceptance only",
      () => accepted({ line: { promisedDate: null } }),
    ],
  ];

  it.each(rows)("C5: %s fires without a caveat (control)", (_n, make) => {
    expect(run(make())).not.toBeNull();
  });

  it.each(rows)("C5: %s returns null with a caveat", (_n, make) => {
    expect(run(withCaveat(make()))).toBeNull();
  });

  it.each(rows)(
    "C5: %s, each rule alone, returns null with a caveat",
    (_n, make) => {
      for (const rule of autoRules) {
        expect(rule(withCaveat(make()))).toBeNull();
      }
    },
  );

  it("C5: a frozen input with a caveat works and is not modified", () => {
    const i = withCaveat(accepted());
    const copy = structuredClone(i);
    const deepFreeze = (o: unknown): void => {
      if (typeof o === "object" && o !== null) {
        Object.values(o).forEach(deepFreeze);
        Object.freeze(o);
      }
    };
    deepFreeze(i);
    expect(run(i)).toBeNull();
    expect(i).toEqual(copy);
  });
});

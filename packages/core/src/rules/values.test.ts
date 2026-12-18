import { DecisionSchema, type Decision, type PoLine } from "@mrp/schemas";
import { describe, expect, it } from "vitest";
import type { ResolvedExtraction } from "../parsing/resolve-fields.js";
import type { UncoveredValue } from "../parsing/uncovered-values.js";
import { decide, type RulesInput } from "./engine.js";
import { routingRules } from "./routing.js";
import { valueRules } from "./values.js";
import { valueRules as exportedValueRules } from "./index.js";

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
  promisedDate: null,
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

const rv = <T>(value: T) => ({ state: "resolved", value }) as const;
const uncovered = (text = "99.99"): UncoveredValue => ({
  kind: "number",
  source: "newMessage",
  text,
});

const run = (i: RulesInput): Decision | null => {
  for (const rule of valueRules) {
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

describe("valueRules", () => {
  it("C20: is the list [r6, r7, r8, r9] and is exported from the index", () => {
    expect(valueRules).toHaveLength(4);
    expect(exportedValueRules).toBe(valueRules);
  });

  it("a clean input fires no value rule", () => {
    expect(run(input())).toBeNull();
  });
});

describe("R6", () => {
  it("C1: escalates a forwarded email", () => {
    const i = input();
    i.reply.forwarded = true;
    expect(run(i)).toEqual(esc("R6", "R6: the reply is a forwarded email."));
  });

  it("C2: escalates uncertain quote removal", () => {
    const i = input();
    i.reply.quoteRemoval = "uncertain";
    expect(run(i)).toEqual(
      esc("R6", "R6: quoted text could not be removed with certainty."),
    );
  });

  it.each([
    [1, "R6: the reply holds 1 value(s) that no quote covers."],
    [2, "R6: the reply holds 2 value(s) that no quote covers."],
    [5, "R6: the reply holds 5 value(s) that no quote covers."],
  ])("C3: escalates %i uncovered value(s)", (n, reason) => {
    const i = input({
      uncovered: Array.from({ length: n }, () => uncovered()),
    });
    expect(run(i)).toEqual(esc("R6", reason));
  });

  it("C4: names the ambiguous fields in order, without parser reasons", () => {
    const i = input({
      resolved: {
        ambiguities: [
          { field: "unitPrice", reason: "free text from parser one" },
          { field: "deliverySplits.1.date", reason: "free text two" },
          { field: "quantity", reason: "free text three" },
        ],
      },
    });
    expect(run(i)).toEqual(
      esc(
        "R6",
        "R6: ambiguous fields: unitPrice, deliverySplits.1.date, quantity.",
      ),
    );
  });

  it("C4: a single ambiguous field", () => {
    const i = input({
      resolved: { ambiguities: [{ field: "promisedDate", reason: "x" }] },
    });
    expect(run(i)?.reason).toBe("R6: ambiguous fields: promisedDate.");
  });

  it("C5: escalates a price basis in another unit", () => {
    const i = input({ resolved: { priceBasis: rv({ uom: "KG" }) } });
    expect(run(i)).toEqual(
      esc("R6", "R6: the price is not per the line's unit of measure."),
    );
  });

  it.each([
    [
      "per unit (uom null)",
      rv({ uom: null }) as ResolvedExtraction["priceBasis"],
    ],
    ["the line's unit", rv({ uom: "EA" }) as ResolvedExtraction["priceBasis"]],
    ["not stated", NS as ResolvedExtraction["priceBasis"]],
  ])("C5: a price basis of %s does not fire", (_n, priceBasis) => {
    expect(run(input({ resolved: { priceBasis } }))).toBeNull();
  });

  it("C6: forwarded beats every other R6 check", () => {
    const i = input({
      resolved: {
        priceBasis: rv({ uom: "KG" }),
        ambiguities: [{ field: "quantity", reason: "x" }],
      },
      uncovered: [uncovered()],
    });
    i.reply.forwarded = true;
    i.reply.quoteRemoval = "uncertain";
    expect(run(i)?.reason).toBe("R6: the reply is a forwarded email.");
  });

  it("C6: quote removal beats ambiguities, price basis and uncovered", () => {
    const i = input({
      resolved: {
        priceBasis: rv({ uom: "KG" }),
        ambiguities: [{ field: "quantity", reason: "x" }],
      },
      uncovered: [uncovered()],
    });
    i.reply.quoteRemoval = "uncertain";
    expect(run(i)?.reason).toBe(
      "R6: quoted text could not be removed with certainty.",
    );
  });

  it("C6: ambiguous fields beat price basis and uncovered", () => {
    const i = input({
      resolved: {
        priceBasis: rv({ uom: "KG" }),
        ambiguities: [{ field: "quantity", reason: "x" }],
      },
      uncovered: [uncovered()],
    });
    expect(run(i)?.reason).toBe("R6: ambiguous fields: quantity.");
  });

  it("C6: price basis beats uncovered", () => {
    const i = input({
      resolved: { priceBasis: rv({ uom: "KG" }) },
      uncovered: [uncovered()],
    });
    expect(run(i)?.reason).toBe(
      "R6: the price is not per the line's unit of measure.",
    );
  });

  it("C7: R6 carries no proposed change even when a price differs", () => {
    const i = input({
      resolved: {
        unitPrice: rv(1300),
        ambiguities: [{ field: "quantity", reason: "x" }],
      },
    });
    const d = run(i);
    expect(d?.ruleId).toBe("R6");
    expect(d?.proposedChange).toBeNull();
  });
});

describe("R7", () => {
  it.each(["USD", "EUR", "MXN"])("C8: escalates currency %s", (code) => {
    const i = input({ resolved: { currency: rv(code) } });
    expect(run(i)).toEqual(
      esc("R7", `R7: currency is not CAD: stated ${code}.`),
    );
  });

  it("C8: a non-CAD currency blocks the change even with a price difference", () => {
    const i = input({
      resolved: { currency: rv("USD"), unitPrice: rv(1300) },
    });
    expect(run(i)).toEqual(esc("R7", "R7: currency is not CAD: stated USD."));
  });

  it("C9: escalates a different unit price with a proposed change", () => {
    const i = input({
      resolved: { currency: rv("CAD"), unitPrice: rv(1300) },
    });
    expect(run(i)).toEqual(
      esc("R7", "R7: unit price differs: stated 13.00 CAD, line 12.50 CAD.", {
        unitPrice: 1300,
      }),
    );
  });

  it("C9/C10: a bare $ (currency not stated) is treated as CAD", () => {
    const i = input({ resolved: { unitPrice: rv(1305) } });
    expect(run(i)).toEqual(
      esc("R7", "R7: unit price differs: stated 13.05 CAD, line 12.50 CAD.", {
        unitPrice: 1305,
      }),
    );
  });

  it("C9: cents are shown with two decimals", () => {
    const i = input({
      resolved: { unitPrice: rv(5) },
      line: { unitPrice: 100 },
    });
    expect(run(i)?.reason).toBe(
      "R7: unit price differs: stated 0.05 CAD, line 1.00 CAD.",
    );
  });

  it("C10: an equal price does not fire", () => {
    expect(
      run(input({ resolved: { currency: rv("CAD"), unitPrice: rv(1250) } })),
    ).toBeNull();
  });

  it("C10: no price stated does not fire", () => {
    expect(run(input({ resolved: { currency: rv("CAD") } }))).toBeNull();
  });
});

describe("R8", () => {
  it("C11: escalates a partial shipment", () => {
    const i = input({
      extraction: {
        replyType: "partial_shipment",
        replyTypeQuote: "quote",
        acceptanceQuote: null,
        caveatQuote: null,
      },
    });
    expect(run(i)).toEqual(esc("R8", "R8: the reply is a partial shipment."));
  });

  it("C11: a partial shipment with a quantity has no proposed change", () => {
    const i = input({
      extraction: {
        replyType: "partial_shipment",
        replyTypeQuote: "quote",
        acceptanceQuote: null,
        caveatQuote: null,
      },
      resolved: { quantity: rv(300) },
    });
    expect(run(i)).toEqual(esc("R8", "R8: the reply is a partial shipment."));
  });

  it.each([1, 2, 3])("C12: escalates %i delivery split(s)", (n) => {
    const i = input({
      resolved: {
        deliverySplits: Array.from({ length: n }, () => ({
          quantity: rv(100),
          date: rv("2027-03-01"),
        })),
      },
    });
    expect(run(i)).toEqual(esc("R8", "R8: the reply splits the delivery."));
  });

  it("C13: escalates a different quantity with a proposed change", () => {
    const i = input({ resolved: { quantity: rv(600) } });
    expect(run(i)).toEqual(
      esc("R8", "R8: quantity differs: stated 600, line 500.", {
        quantity: 600,
      }),
    );
  });

  it("C13: large numbers have no grouping", () => {
    const i = input({
      resolved: { quantity: rv(1200000) },
      line: { quantity: 1000000 },
    });
    expect(run(i)?.reason).toBe(
      "R8: quantity differs: stated 1200000, line 1000000.",
    );
  });

  it("C13: decimal quantities are plain decimals", () => {
    const i = input({ resolved: { quantity: rv(2.5) }, line: { quantity: 2 } });
    expect(run(i)?.reason).toBe("R8: quantity differs: stated 2.5, line 2.");
  });

  it("C14: an equal quantity does not fire", () => {
    expect(run(input({ resolved: { quantity: rv(500) } }))).toBeNull();
  });

  it("C14: no quantity stated does not fire", () => {
    expect(run(input())).toBeNull();
  });
});

describe("R9", () => {
  it("C15: escalates a known unit that differs", () => {
    const i = input({ resolved: { uom: rv({ kind: "known", uom: "KG" }) } });
    expect(run(i)).toEqual(
      esc("R9", "R9: unit of measure differs: stated KG, line EA.", {
        uom: "KG",
      }),
    );
  });

  it("C16: escalates an unknown unit without reply text", () => {
    const i = input({
      resolved: { uom: rv({ kind: "unknown", text: "bananas" }) },
    });
    const d = run(i);
    expect(d).toEqual(esc("R9", "R9: unit of measure is not recognised."));
    expect(JSON.stringify(d)).not.toContain("bananas");
  });

  it("C16: a known unit equal to the line's does not fire", () => {
    expect(
      run(input({ resolved: { uom: rv({ kind: "known", uom: "EA" }) } })),
    ).toBeNull();
  });

  it("C16: no unit stated does not fire", () => {
    expect(run(input())).toBeNull();
  });
});

describe("proposedChange", () => {
  it("C17: holds every stated differing value", () => {
    const i = input({
      resolved: {
        unitPrice: rv(1300),
        quantity: rv(600),
        uom: rv({ kind: "known", uom: "KG" }),
        promisedDate: rv("2027-04-01"),
      },
    });
    const d = run(i);
    expect(d?.ruleId).toBe("R7");
    expect(d?.proposedChange).toEqual({
      unitPrice: 1300,
      quantity: 600,
      uom: "KG",
      promisedDate: "2027-04-01",
    });
  });

  it("C17: a quantity-only rule still carries a differing promised date", () => {
    const i = input({
      resolved: { quantity: rv(600), promisedDate: rv("2027-04-01") },
    });
    expect(run(i)?.proposedChange).toEqual({
      quantity: 600,
      promisedDate: "2027-04-01",
    });
  });

  it("C17: a unit rule carries a differing quantity", () => {
    const i = input({
      resolved: {
        uom: rv({ kind: "known", uom: "M" }),
        quantity: rv(7),
      },
    });
    const d = run(i);
    expect(d?.ruleId).toBe("R8");
    expect(d?.proposedChange).toEqual({ quantity: 7, uom: "M" });
  });

  it("C17: R9 alone carries the unit and a date that differs", () => {
    const i = input({
      resolved: {
        uom: rv({ kind: "known", uom: "M" }),
        promisedDate: rv("2027-04-01"),
      },
    });
    expect(run(i)?.proposedChange).toEqual({
      uom: "M",
      promisedDate: "2027-04-01",
    });
  });

  it("C17: equal and unstated values are left out", () => {
    const i = input({
      resolved: {
        unitPrice: rv(1300),
        quantity: rv(500),
        uom: rv({ kind: "known", uom: "EA" }),
        promisedDate: rv("2027-04-01"),
      },
      line: { promisedDate: "2027-04-01" },
    });
    expect(run(i)?.proposedChange).toEqual({ unitPrice: 1300 });
  });

  it("C17: a null line promised date counts as different", () => {
    const i = input({
      resolved: { unitPrice: rv(1300), promisedDate: rv("2027-04-01") },
      line: { promisedDate: null },
    });
    expect(run(i)?.proposedChange).toEqual({
      unitPrice: 1300,
      promisedDate: "2027-04-01",
    });
  });

  it("C17: a promised date alone fires nothing here", () => {
    expect(
      run(input({ resolved: { promisedDate: rv("2027-04-01") } })),
    ).toBeNull();
  });

  it.each([
    [
      "partial_shipment",
      input({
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
      input({
        resolved: {
          unitPrice: rv(1300),
          deliverySplits: [
            { quantity: rv(100), date: rv("2027-03-01") },
            { quantity: rv(400), date: rv("2027-03-15") },
          ],
        },
      }),
    ],
    [
      "unknown unit",
      input({
        resolved: {
          unitPrice: rv(1300),
          uom: rv({ kind: "unknown", text: "box" }),
        },
      }),
    ],
    [
      "non-CAD currency",
      input({ resolved: { unitPrice: rv(1300), currency: rv("USD") } }),
    ],
    [
      "non-CAD currency with quantity",
      input({ resolved: { quantity: rv(600), currency: rv("EUR") } }),
    ],
  ])("C18: no change when %s", (_n, i) => {
    const d = run(i);
    expect(d).not.toBeNull();
    expect(d?.proposedChange).toBeNull();
  });
});

describe("order across rules", () => {
  it("C20: R7 beats R8 and R9", () => {
    const i = input({
      resolved: {
        unitPrice: rv(1300),
        quantity: rv(600),
        uom: rv({ kind: "known", uom: "KG" }),
      },
    });
    expect(run(i)?.ruleId).toBe("R7");
  });

  it("C20: R8 beats R9", () => {
    const i = input({
      resolved: {
        quantity: rv(600),
        uom: rv({ kind: "unknown", text: "x" }),
      },
    });
    expect(run(i)?.ruleId).toBe("R8");
  });

  it("C20: R6 beats R7, R8 and R9", () => {
    const i = input({
      extraction: {
        replyType: "partial_shipment",
        replyTypeQuote: "quote",
        acceptanceQuote: null,
        caveatQuote: null,
      },
      resolved: {
        currency: rv("USD"),
        unitPrice: rv(1300),
        uom: rv({ kind: "known", uom: "KG" }),
      },
      uncovered: [uncovered()],
    });
    expect(run(i)?.ruleId).toBe("R6");
  });

  const all = [...routingRules, ...valueRules];

  it.each([
    [
      "R1",
      {
        extraction: {
          replyType: "irrelevant" as const,
          replyTypeQuote: "quote",
          acceptanceQuote: null,
          caveatQuote: null,
        },
        reply: {
          sentAt: "2027-02-01T10:00:00Z",
          foundPoNumbers: [],
          forwarded: true,
          quoteRemoval: "uncertain" as const,
        },
      },
    ],
    [
      "R2",
      {
        senderMatch: {
          status: "unmatched" as const,
          reason: "no_supplier" as const,
        },
        poMatch: null,
        uncovered: [uncovered()],
      },
    ],
    [
      "R3",
      {
        poMatch: {
          status: "unmatched" as const,
          reason: "unknown_po" as const,
          candidates: [],
        },
        uncovered: [uncovered()],
      },
    ],
    ["R4", { hasPendingItem: true, uncovered: [uncovered()] }],
  ])("C20: %s comes before R6", (ruleId, over) => {
    const i = { ...input(), ...over } as RulesInput;
    i.reply = { ...i.reply, forwarded: true };
    expect(decide(i, all).ruleId).toBe(ruleId);
  });

  it("C20: R5 comes before R6", () => {
    const i = input({
      uncovered: [uncovered()],
      line: { lastAppliedReplyAt: "2027-03-01T00:00:00Z" },
    });
    expect(decide(i, all).ruleId).toBe("R5");
  });

  it.each([
    [
      "R6",
      input({ uncovered: [uncovered()], resolved: { unitPrice: rv(1300) } }),
    ],
    ["R7", input({ resolved: { unitPrice: rv(1300), quantity: rv(1) } })],
    ["R8", input({ resolved: { quantity: rv(1) } })],
    ["R9", input({ resolved: { uom: rv({ kind: "known", uom: "KG" }) } })],
  ])("C20: the full list gives %s", (ruleId, i) => {
    expect(decide(i, all).ruleId).toBe(ruleId);
  });

  it("C20: an input that fires nothing falls to R15, never auto_apply", () => {
    expect(decide(input(), all)).toEqual({
      outcome: "escalate",
      ruleId: "R15",
      reason: "R15: no rule applies.",
      proposedChange: null,
    });
  });
});

function grid(): RulesInput[] {
  const out: RulesInput[] = [];
  for (const forwarded of [false, true])
    for (const quoteRemoval of ["clean", "uncertain"] as const)
      for (const unc of [[], [uncovered()]])
        for (const amb of [[], [{ field: "quantity" as const, reason: "r" }]])
          for (const currency of [NS, rv("CAD"), rv("USD")])
            for (const unitPrice of [NS, rv(1250), rv(1300)])
              for (const quantity of [NS, rv(500), rv(600)])
                for (const uom of [
                  NS,
                  rv({ kind: "known" as const, uom: "EA" as const }),
                  rv({ kind: "known" as const, uom: "KG" as const }),
                  rv({ kind: "unknown" as const, text: "zz" }),
                ])
                  for (const priceBasis of [
                    NS,
                    rv({ uom: null }),
                    rv({ uom: "M" as const }),
                  ])
                    for (const replyType of [
                      "confirmation",
                      "partial_shipment",
                    ] as const)
                      for (const splits of [0, 1, 2]) {
                        const i = input({
                          extraction: {
                            replyType,
                            replyTypeQuote: "quote",
                            acceptanceQuote: null,
                            caveatQuote: null,
                          },
                          uncovered: unc,
                          resolved: {
                            currency,
                            unitPrice,
                            quantity,
                            uom,
                            priceBasis,
                            promisedDate: rv("2027-04-01"),
                            ambiguities: amb,
                            deliverySplits: Array.from(
                              { length: splits },
                              () => ({
                                quantity: rv(1),
                                date: rv("2027-03-01"),
                              }),
                            ),
                          },
                        });
                        i.reply.forwarded = forwarded;
                        i.reply.quoteRemoval = quoteRemoval;
                        out.push(i);
                      }
  return out;
}

describe("whole-grid properties", () => {
  it("C19: every decision parses with DecisionSchema", () => {
    let fired = 0;
    for (const i of grid()) {
      const d = run(i);
      if (d === null) continue;
      fired++;
      expect(DecisionSchema.safeParse(d).success).toBe(true);
      expect(d.outcome).toBe("escalate");
    }
    expect(fired).toBeGreaterThan(100);
  });

  it("C22: reasons hold only rule ids, field names, codes, numbers and counts", () => {
    const i = input({
      uncovered: [uncovered("secret-text $99.99")],
      resolved: {
        ambiguities: [{ field: "quantity", reason: "secret-parser-reason" }],
        uom: rv({ kind: "unknown", text: "secret-unit" }),
      },
    });
    const reasons: string[] = [];
    for (const over of [
      {},
      { uncovered: [] },
      { uncovered: [], resolved: { ...i.resolved, ambiguities: [] } },
    ]) {
      const d = run({ ...i, ...over });
      if (d) reasons.push(d.reason);
    }
    for (const r of reasons) {
      expect(r).not.toMatch(/secret|PO-12345|line-id|supplier-id|2027/);
    }
    expect(reasons.length).toBeGreaterThan(0);
  });

  it("C21: a deeply frozen input works and is not modified", () => {
    const deepFreeze = <T>(o: T): T => {
      if (typeof o === "object" && o !== null) {
        for (const v of Object.values(o)) deepFreeze(v);
        Object.freeze(o);
      }
      return o;
    };
    for (const i of grid().filter((_, n) => n % 97 === 0)) {
      const snapshot = structuredClone(i);
      deepFreeze(i);
      const first = run(i);
      const second = run(i);
      expect(second).toEqual(first);
      expect(i).toEqual(snapshot);
    }
  });

  it("C21: the same input gives equal, independent decisions", () => {
    const i = input({ resolved: { unitPrice: rv(1300) } });
    const a = run(i);
    const b = run(i);
    expect(a).toEqual(b);
    expect(a).not.toBe(b);
    expect(a?.proposedChange).not.toBe(b?.proposedChange);
  });
});

const amb = { state: "ambiguous", reason: "free text" } as const;

describe("R7 line currency (pre-T13 C1 to C3)", () => {
  const nonCad = ["USD", "EUR", "MXN", "cad", "CAD ", ""];
  const replies: [string, Partial<ResolvedExtraction>][] = [
    ["nothing stated", {}],
    ["a price", { unitPrice: rv(1300) }],
    ["an equal price", { unitPrice: rv(1250) }],
    ["a CAD currency", { currency: rv("CAD") }],
    [
      "a CAD currency and an equal price",
      {
        currency: rv("CAD"),
        unitPrice: rv(1250),
      },
    ],
  ];
  const reason = "R7: the line's currency is not CAD.";

  it.each(nonCad.flatMap((c) => replies.map(([n, r]) => [c, n, r] as const)))(
    "C1: a line in %j escalates when the reply states %s",
    (currency, _n, resolved) => {
      expect(run(input({ line: { currency }, resolved }))).toEqual(
        esc("R7", reason, null),
      );
    },
  );

  it("C1: a USD line, a CAD reply and equal cents must not slip through", () => {
    const i = input({
      line: { currency: "USD", unitPrice: 1250 },
      resolved: { currency: rv("CAD"), unitPrice: rv(1250) },
    });
    const d = run(i);
    expect(d?.ruleId).toBe("R7");
    expect(d?.proposedChange).toBeNull();
  });

  it("C1: a non-CAD line with a differing price carries no proposed change", () => {
    const i = input({
      line: { currency: "USD" },
      resolved: { unitPrice: rv(1300) },
    });
    expect(run(i)).toEqual(esc("R7", reason, null));
  });

  it("C1: is checked before the stated currency", () => {
    const i = input({
      line: { currency: "USD" },
      resolved: { currency: rv("EUR") },
    });
    expect(run(i)?.reason).toBe(reason);
  });

  it("C1: a CAD line behaves as before", () => {
    expect(run(input({ resolved: { unitPrice: rv(1250) } }))).toBeNull();
    expect(run(input())).toBeNull();
  });

  it("C2: a CAD line with a stated USD still gives the stated-currency reason", () => {
    const i = input({ resolved: { currency: rv("USD") } });
    expect(run(i)).toEqual(esc("R7", "R7: currency is not CAD: stated USD."));
  });

  it("C2: R6 wins over the line currency", () => {
    const i = input({
      line: { currency: "USD" },
      resolved: { ambiguities: [{ field: "quantity", reason: "x" }] },
    });
    expect(run(i)?.ruleId).toBe("R6");
  });

  it("C2: R4 wins over the line currency", () => {
    const i = input({ line: { currency: "USD" }, hasPendingItem: true });
    expect(decide(i, [...routingRules, ...valueRules]).ruleId).toBe("R4");
  });

  it("C2: the line currency wins over R8 and R9", () => {
    const i = input({
      line: { currency: "USD" },
      extraction: {
        replyType: "partial_shipment",
        replyTypeQuote: "quote",
        acceptanceQuote: null,
        caveatQuote: null,
      },
      resolved: {
        quantity: rv(7),
        uom: rv({ kind: "known", uom: "KG" }),
      },
    });
    expect(run(i)?.ruleId).toBe("R7");
  });

  it("C1: an unmatched or null poMatch still returns null", () => {
    const i = input({ line: { currency: "USD" } });
    expect(run({ ...i, poMatch: null })).toBeNull();
    expect(
      run({
        ...i,
        poMatch: { status: "unmatched", reason: "unknown_po", candidates: [] },
      }),
    ).toBeNull();
  });

  it("C3: the decision parses with DecisionSchema and carries no ids", () => {
    const d = run(input({ line: { currency: "USD" } }));
    expect(DecisionSchema.safeParse(d).success).toBe(true);
    const text = JSON.stringify(d);
    expect(text).not.toContain("secret");
    expect(text).not.toContain("PO-12345");
  });
});

describe("R6 ambiguous-state backstop (pre-T13 C4 to C6)", () => {
  it.each([
    ["lineRef", { lineRef: amb }],
    ["quantity", { quantity: amb }],
    ["uom", { uom: amb }],
    ["unitPrice", { unitPrice: amb }],
    ["currency", { currency: amb }],
    ["priceBasis", { priceBasis: amb }],
    ["promisedDate", { promisedDate: amb }],
    ["shipDate", { shipDate: amb }],
    [
      "deliverySplits.0.quantity",
      { deliverySplits: [{ quantity: amb, date: null }] },
    ],
    [
      "deliverySplits.0.date",
      { deliverySplits: [{ quantity: null, date: amb }] },
    ],
  ] satisfies [string, Partial<ResolvedExtraction>][])(
    "C4: %s ambiguous but missing from the list escalates",
    (name, resolved) => {
      expect(run(input({ resolved }))).toEqual(
        esc("R6", `R6: ambiguous fields: ${name}.`),
      );
    },
  );

  it("C4: an ambiguous price that differs from the line cannot reach R7", () => {
    const d = run(input({ resolved: { unitPrice: amb } }));
    expect(d).toEqual(esc("R6", "R6: ambiguous fields: unitPrice."));
  });

  it("C5: names are the union, once each, in the fixed order", () => {
    const i = input({
      resolved: {
        shipDate: amb,
        uom: amb,
        lineRef: amb,
        deliverySplits: [
          { quantity: null, date: amb },
          { quantity: rv(1), date: rv("2027-03-01") },
          { quantity: amb, date: amb },
        ],
        ambiguities: [
          { field: "unitPrice", reason: "listed only" },
          { field: "uom", reason: "listed and ambiguous" },
          { field: "deliverySplits.2.date", reason: "listed" },
        ],
      },
    });
    expect(run(i)?.reason).toBe(
      "R6: ambiguous fields: lineRef, uom, unitPrice, shipDate, deliverySplits.0.date, deliverySplits.2.quantity, deliverySplits.2.date.",
    );
  });

  it("C5: a complete list gives the same reason as before, in list order", () => {
    const i = input({
      resolved: {
        unitPrice: amb,
        quantity: amb,
        ambiguities: [
          { field: "unitPrice", reason: "a" },
          { field: "quantity", reason: "b" },
        ],
      },
    });
    expect(run(i)?.reason).toBe("R6: ambiguous fields: unitPrice, quantity.");
  });

  it("C5: a name listed but not ambiguous in its state is still reported", () => {
    const i = input({
      resolved: { ambiguities: [{ field: "currency", reason: "x" }] },
    });
    expect(run(i)?.reason).toBe("R6: ambiguous fields: currency.");
  });

  it("C6: forwarded and quote removal still beat the backstop", () => {
    const fwd = input({ resolved: { quantity: amb } });
    fwd.reply.forwarded = true;
    expect(run(fwd)?.reason).toBe("R6: the reply is a forwarded email.");
    const q = input({ resolved: { quantity: amb } });
    q.reply.quoteRemoval = "uncertain";
    expect(run(q)?.reason).toBe(
      "R6: quoted text could not be removed with certainty.",
    );
  });

  it("C6: the backstop beats price basis and uncovered", () => {
    const i = input({
      resolved: { quantity: amb, priceBasis: rv({ uom: "KG" }) },
      uncovered: [uncovered()],
    });
    expect(run(i)?.reason).toBe("R6: ambiguous fields: quantity.");
  });

  it("C6: the backstop decision parses and has no proposed change", () => {
    const d = run(input({ resolved: { unitPrice: amb, quantity: rv(7) } }));
    expect(DecisionSchema.safeParse(d).success).toBe(true);
    expect(d?.proposedChange).toBeNull();
  });
});

const CAVEAT = "SECRET-CAVEAT";
const CAVEAT_REASON = "R6: the reply carries a caveat to the confirmation.";
type ReplyTypeName = RulesInput["extraction"]["replyType"];

const withCaveat = (i: RulesInput): RulesInput => ({
  ...i,
  extraction: { ...i.extraction, caveatQuote: CAVEAT },
});
const typed = (
  replyType: ReplyTypeName,
  over: Parameters<typeof input>[0] = {},
): RulesInput => {
  const i = input(over);
  return { ...i, extraction: { ...i.extraction, replyType } };
};

describe("R6 caveat (C3)", () => {
  it.each<ReplyTypeName>(["confirmation", "date_change"])(
    "C3: escalates a %s that carries a caveat, with no proposed change",
    (replyType) => {
      expect(run(withCaveat(typed(replyType)))).toEqual(
        esc("R6", CAVEAT_REASON, null),
      );
    },
  );

  it.each<ReplyTypeName>(["confirmation", "date_change"])(
    "C3: a %s without a caveat does not fire R6",
    (replyType) => {
      expect(run(typed(replyType))).toBeNull();
    },
  );

  it("C3: the reason holds no caveat text", () => {
    const d = run(withCaveat(typed("confirmation")));
    expect(d?.reason).not.toContain(CAVEAT);
    expect(JSON.stringify(d)).not.toContain("CAVEAT");
  });

  it("C3: the decision parses with DecisionSchema", () => {
    expect(
      DecisionSchema.safeParse(run(withCaveat(typed("confirmation")))).success,
    ).toBe(true);
  });

  it.each<[string, (i: RulesInput) => RulesInput, Decision]>([
    [
      "forwarded",
      (i) => ({ ...i, reply: { ...i.reply, forwarded: true } }),
      esc("R6", "R6: the reply is a forwarded email."),
    ],
    [
      "uncertain quote removal",
      (i) => ({ ...i, reply: { ...i.reply, quoteRemoval: "uncertain" } }),
      esc("R6", "R6: quoted text could not be removed with certainty."),
    ],
    [
      "ambiguous fields",
      (i) => ({
        ...i,
        resolved: {
          ...i.resolved,
          quantity: { state: "ambiguous", reason: "x" },
          ambiguities: [{ field: "quantity", reason: "x" }],
        },
      }),
      esc("R6", "R6: ambiguous fields: quantity."),
    ],
    [
      "a price basis in another unit",
      (i) => ({
        ...i,
        resolved: { ...i.resolved, priceBasis: rv({ uom: "KG" }) },
      }),
      esc("R6", "R6: the price is not per the line's unit of measure."),
    ],
    [
      "uncovered values",
      (i) => ({ ...i, uncovered: [uncovered()] }),
      esc("R6", "R6: the reply holds 1 value(s) that no quote covers."),
    ],
  ])(
    "C3: an earlier R6 check keeps its own reason (%s)",
    (_n, mutate, want) => {
      for (const replyType of ["confirmation", "date_change"] as const) {
        expect(run(withCaveat(mutate(typed(replyType))))).toEqual(want);
      }
    },
  );

  it("C3: R1 to R5 still come before the caveat check", () => {
    const all = [...routingRules, ...valueRules];
    const cases: [Decision["ruleId"], RulesInput][] = [
      [
        "R2",
        {
          ...withCaveat(typed("confirmation")),
          senderMatch: { status: "unmatched", reason: "no_supplier" },
          poMatch: null,
        },
      ],
      [
        "R3",
        {
          ...withCaveat(typed("confirmation")),
          poMatch: {
            status: "unmatched",
            reason: "unknown_po",
            candidates: [],
          },
        },
      ],
      ["R4", { ...withCaveat(typed("confirmation")), hasPendingItem: true }],
    ];
    for (const [ruleId, i] of cases) {
      expect(decide(i, all).ruleId).toBe(ruleId);
    }
  });
});

describe("R6 caveat scope (C4)", () => {
  const others: ReplyTypeName[] = [
    "quantity_change",
    "price_change",
    "partial_shipment",
    "irrelevant",
    "other",
  ];
  const states: [string, Parameters<typeof input>[0]][] = [
    ["a clean reply", {}],
    ["a changed price", { resolved: { unitPrice: rv(1300) } }],
    ["a changed quantity", { resolved: { quantity: rv(600) } }],
    ["a changed unit", { resolved: { uom: rv({ kind: "known", uom: "KG" }) } }],
  ];

  it.each(others.flatMap((t) => states.map(([n, o]) => [t, n, o] as const)))(
    "C4: %s with %s and a caveat keeps its outcome and proposedChange",
    (replyType, _n, over) => {
      const base = typed(replyType, over);
      expect(run(withCaveat(base))).toEqual(run(base));
    },
  );

  it("C4: a price_change with a caveat still gives R7 and its proposed change", () => {
    const d = run(
      withCaveat(typed("price_change", { resolved: { unitPrice: rv(1300) } })),
    );
    expect(d?.ruleId).toBe("R7");
    expect(d?.proposedChange).toEqual({ unitPrice: 1300 });
  });

  it("C4: a partial_shipment with a caveat still gives R8", () => {
    expect(run(withCaveat(typed("partial_shipment")))?.ruleId).toBe("R8");
  });

  it("C4: a clean quantity_change, irrelevant or other with a caveat fires nothing here", () => {
    for (const t of ["quantity_change", "irrelevant", "other"] as const) {
      expect(run(withCaveat(typed(t)))).toBeNull();
    }
  });
});

describe("R6 caveat comes before R7 to R9 (C7)", () => {
  it.each<[string, Parameters<typeof input>[0]]>([
    ["a changed price", { resolved: { unitPrice: rv(1300) } }],
    ["a changed quantity", { resolved: { quantity: rv(600) } }],
    ["a changed unit", { resolved: { uom: rv({ kind: "known", uom: "KG" }) } }],
    ["a USD currency", { resolved: { currency: rv("USD") } }],
    ["a USD line", { line: { currency: "USD" } }],
    [
      "a delivery split",
      {
        resolved: {
          deliverySplits: [{ quantity: rv(250), date: rv("2027-03-10") }],
        },
      },
    ],
  ])(
    "C7: a confirmation or date_change with %s and a caveat gives R6",
    (_n, over) => {
      for (const replyType of ["confirmation", "date_change"] as const) {
        expect(run(withCaveat(typed(replyType, over)))).toEqual(
          esc("R6", CAVEAT_REASON, null),
        );
      }
    },
  );

  it("C7: a partial_shipment with a caveat is still R8", () => {
    expect(run(withCaveat(typed("partial_shipment")))?.ruleId).toBe("R8");
  });
});

describe("R6 caveat purity (C11)", () => {
  it("C11: a frozen input works and is not modified", () => {
    const i = withCaveat(typed("confirmation"));
    const copy = structuredClone(i);
    const deepFreeze = (o: unknown): void => {
      if (typeof o === "object" && o !== null) {
        Object.values(o).forEach(deepFreeze);
        Object.freeze(o);
      }
    };
    deepFreeze(i);
    expect(run(i)).toEqual(esc("R6", CAVEAT_REASON));
    expect(i).toEqual(copy);
  });

  it("C10: every caveat decision parses with DecisionSchema", () => {
    for (const t of ["confirmation", "date_change"] as const) {
      expect(DecisionSchema.safeParse(run(withCaveat(typed(t)))).success).toBe(
        true,
      );
    }
  });
});

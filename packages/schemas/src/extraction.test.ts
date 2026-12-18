import { describe, expect, it } from "vitest";
import * as schemas from "./index.js";
import {
  DecisionSchema,
  ExtractedFieldSchema,
  OutcomeSchema,
  ReplyExtractionSchema,
  ReplyTypeSchema,
  type Decision,
  type ExtractedField,
  type Outcome,
  type ReplyExtraction,
  type ReplyType,
} from "./index.js";

const omit = (
  obj: Record<string, unknown>,
  key: string,
): Record<string, unknown> =>
  Object.fromEntries(Object.entries(obj).filter(([k]) => k !== key));

const notStated = { state: "not_stated", quotes: [] };
const stated = (q = "ship on 5 May") => ({ state: "stated", quotes: [q] });

const validExtraction = () => ({
  replyType: "date_change",
  replyTypeQuote: "we can ship on 5 May",
  lineRef: notStated,
  quantity: notStated,
  uom: notStated,
  unitPrice: notStated,
  currency: notStated,
  priceBasis: notStated,
  promisedDate: stated(),
  shipDate: notStated,
  deliverySplits: [],
  acceptanceQuote: null,
  caveatQuote: null,
});

const validDecision = () => ({
  outcome: "auto_apply",
  ruleId: "R13",
  reason: "Supplier moved the date earlier.",
  proposedChange: { promisedDate: "2026-05-05" },
});

const rules = Array.from({ length: 15 }, (_, i) => `R${String(i + 1)}`);
const outcomes = ["auto_apply", "acknowledge", "escalate", "set_aside"];
const allowedPairs = new Set([
  "set_aside:R1",
  "auto_apply:R13",
  "auto_apply:R14",
  "acknowledge:R14",
  ...[2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 15].map(
    (n) => `escalate:R${String(n)}`,
  ),
]);

describe("C1: exports", () => {
  it("C1: exports the five schemas", () => {
    for (const name of [
      "ExtractedFieldSchema",
      "ReplyExtractionSchema",
      "DecisionSchema",
      "ReplyTypeSchema",
      "OutcomeSchema",
    ]) {
      expect(schemas).toHaveProperty(name);
      expect((schemas as Record<string, unknown>)[name]).toBeDefined();
    }
  });

  it("C1: inferred types exist and are usable", () => {
    const f: ExtractedField = { state: "not_stated", quotes: [] };
    const r: ReplyType = "other";
    const o: Outcome = "escalate";
    const e: ReplyExtraction = validExtraction() as ReplyExtraction;
    const d: Decision = validDecision() as Decision;
    expect([f, r, o, e, d]).toHaveLength(5);
  });
});

describe("C2: strict objects, all keys required", () => {
  it("accepts the valid baseline", () => {
    expect(ReplyExtractionSchema.safeParse(validExtraction()).success).toBe(
      true,
    );
    expect(DecisionSchema.safeParse(validDecision()).success).toBe(true);
    expect(ExtractedFieldSchema.safeParse(stated()).success).toBe(true);
  });

  it("C2: rejects an unknown key on every object schema", () => {
    expect(
      ReplyExtractionSchema.safeParse({ ...validExtraction(), extra: 1 })
        .success,
    ).toBe(false);
    expect(
      DecisionSchema.safeParse({ ...validDecision(), extra: 1 }).success,
    ).toBe(false);
    expect(
      ExtractedFieldSchema.safeParse({ ...stated(), extra: 1 }).success,
    ).toBe(false);
    expect(
      ReplyExtractionSchema.safeParse({
        ...validExtraction(),
        deliverySplits: [{ quantity: "5", date: null, extra: 1 }],
      }).success,
    ).toBe(false);
  });

  const extractionKeys = Object.keys(validExtraction());
  it.each(extractionKeys)("C2: rejects a ReplyExtraction missing %s", (key) => {
    const input = omit(validExtraction(), key);
    expect(ReplyExtractionSchema.safeParse(input).success).toBe(false);
  });

  it.each(extractionKeys)(
    "C2: rejects a ReplyExtraction with %s undefined or null where not nullable",
    (key) => {
      const withUndefined = { ...validExtraction(), [key]: undefined };
      expect(ReplyExtractionSchema.safeParse(withUndefined).success).toBe(
        false,
      );
      const withNull = { ...validExtraction(), [key]: null };
      // replyTypeQuote null is also rejected for date_change (C6); acceptanceQuote and caveatQuote are nullable
      expect(ReplyExtractionSchema.safeParse(withNull).success).toBe(
        key === "acceptanceQuote" || key === "caveatQuote",
      );
    },
  );

  it("C2: acceptanceQuote null is accepted but undefined is not", () => {
    expect(
      ReplyExtractionSchema.safeParse({
        ...validExtraction(),
        acceptanceQuote: null,
        caveatQuote: null,
      }).success,
    ).toBe(true);
    expect(
      ReplyExtractionSchema.safeParse({
        ...validExtraction(),
        acceptanceQuote: undefined,
      }).success,
    ).toBe(false);
  });

  const decisionKeys = ["outcome", "ruleId", "reason", "proposedChange"];
  it.each(decisionKeys)("C2: rejects a Decision missing %s", (key) => {
    const input = omit(validDecision(), key);
    expect(DecisionSchema.safeParse(input).success).toBe(false);
  });

  it.each(["state", "quotes"])(
    "C2: rejects an ExtractedField missing %s",
    (key) => {
      const input = omit(stated(), key);
      expect(ExtractedFieldSchema.safeParse(input).success).toBe(false);
    },
  );

  it.each(["quantity", "date"])("C2: rejects a split missing %s", (key) => {
    const split = omit({ quantity: "5", date: "Monday" }, key);
    expect(
      ReplyExtractionSchema.safeParse({
        ...validExtraction(),
        deliverySplits: [split],
      }).success,
    ).toBe(false);
  });

  it.each([null, undefined, "x", 1, []])(
    "C2: rejects non-object input %j",
    (input) => {
      expect(ReplyExtractionSchema.safeParse(input).success).toBe(false);
      expect(DecisionSchema.safeParse(input).success).toBe(false);
      expect(ExtractedFieldSchema.safeParse(input).success).toBe(false);
    },
  );
});

describe("C3: ExtractedField state and quote count", () => {
  const cases: [string, unknown, boolean][] = [
    ["not_stated with no quotes", { state: "not_stated", quotes: [] }, true],
    [
      "not_stated with one quote",
      { state: "not_stated", quotes: ["a"] },
      false,
    ],
    [
      "not_stated with two quotes",
      { state: "not_stated", quotes: ["a", "b"] },
      false,
    ],
    ["stated with no quotes", { state: "stated", quotes: [] }, false],
    ["stated with one quote", { state: "stated", quotes: ["a"] }, true],
    ["stated with two quotes", { state: "stated", quotes: ["a", "b"] }, false],
    ["ambiguous with no quotes", { state: "ambiguous", quotes: [] }, false],
    ["ambiguous with one quote", { state: "ambiguous", quotes: ["a"] }, false],
    [
      "ambiguous with two quotes",
      { state: "ambiguous", quotes: ["a", "b"] },
      true,
    ],
    [
      "ambiguous with three quotes",
      { state: "ambiguous", quotes: ["a", "b", "c"] },
      true,
    ],
    ["unknown state", { state: "maybe", quotes: ["a"] }, false],
    ["state null", { state: null, quotes: [] }, false],
    ["quotes null", { state: "not_stated", quotes: null }, false],
    ["quotes a string", { state: "stated", quotes: "a" }, false],
    ["quote not a string", { state: "stated", quotes: [1] }, false],
  ];
  it.each(cases)("C3: %s", (_n, input, ok) => {
    expect(ExtractedFieldSchema.safeParse(input).success).toBe(ok);
  });

  it("C3: the same rule applies to each extraction field", () => {
    for (const key of [
      "lineRef",
      "quantity",
      "uom",
      "unitPrice",
      "currency",
      "priceBasis",
      "promisedDate",
      "shipDate",
    ]) {
      const bad = {
        ...validExtraction(),
        [key]: { state: "stated", quotes: [] },
      };
      expect(ReplyExtractionSchema.safeParse(bad).success).toBe(false);
    }
  });
});

describe("C4: quotes must not be blank", () => {
  const blanks = ["", " ", "   ", "\t", "\n", " \r\n\t "];
  it.each(blanks)("C4: rejects blank field quote %j", (q) => {
    expect(
      ExtractedFieldSchema.safeParse({ state: "stated", quotes: [q] }).success,
    ).toBe(false);
    expect(
      ExtractedFieldSchema.safeParse({ state: "ambiguous", quotes: ["a", q] })
        .success,
    ).toBe(false);
  });
  it.each(blanks)("C4: rejects blank replyTypeQuote %j", (q) => {
    expect(
      ReplyExtractionSchema.safeParse({
        ...validExtraction(),
        replyTypeQuote: q,
      }).success,
    ).toBe(false);
  });
  it.each(blanks)("C4: rejects blank acceptanceQuote %j", (q) => {
    expect(
      ReplyExtractionSchema.safeParse({
        ...validExtraction(),
        acceptanceQuote: q,
      }).success,
    ).toBe(false);
  });
  it.each(blanks)("C4: rejects blank split quotes %j", (q) => {
    for (const split of [
      { quantity: q, date: "Monday" },
      { quantity: "5", date: q },
      { quantity: q, date: null },
      { quantity: null, date: q },
    ]) {
      expect(
        ReplyExtractionSchema.safeParse({
          ...validExtraction(),
          deliverySplits: [split],
        }).success,
      ).toBe(false);
    }
  });
  it("C4: accepts a quote that is not in any reply (checked in T3)", () => {
    expect(
      ExtractedFieldSchema.safeParse({ state: "stated", quotes: ["anything"] })
        .success,
    ).toBe(true);
  });
});

describe("C5: replyType values", () => {
  const valid = [
    "confirmation",
    "date_change",
    "quantity_change",
    "price_change",
    "partial_shipment",
    "irrelevant",
    "other",
  ];
  it.each(valid)("C5: accepts %s", (v) => {
    expect(ReplyTypeSchema.safeParse(v).success).toBe(true);
  });
  it("C5: accepts exactly the listed values", () => {
    expect([...ReplyTypeSchema.options].sort()).toEqual([...valid].sort());
  });
  it.each([
    "Confirmation",
    "cancel",
    "",
    " ",
    "date-change",
    null,
    undefined,
    1,
  ])("C5: rejects %j", (v) => {
    expect(ReplyTypeSchema.safeParse(v).success).toBe(false);
    expect(
      ReplyExtractionSchema.safeParse({ ...validExtraction(), replyType: v })
        .success,
    ).toBe(false);
  });
});

describe("C6: replyTypeQuote", () => {
  const types = [
    "confirmation",
    "date_change",
    "quantity_change",
    "price_change",
    "partial_shipment",
    "irrelevant",
    "other",
  ];
  const needsQuote = new Set(["confirmation", "date_change"]);
  it.each(types)("C6: %s with a quote", (t) => {
    expect(
      ReplyExtractionSchema.safeParse({
        ...validExtraction(),
        replyType: t,
        replyTypeQuote: "yes",
      }).success,
    ).toBe(true);
  });
  it.each(types)("C6: %s with null quote", (t) => {
    expect(
      ReplyExtractionSchema.safeParse({
        ...validExtraction(),
        replyType: t,
        replyTypeQuote: null,
      }).success,
    ).toBe(!needsQuote.has(t));
  });
  it("C6: rejects a missing replyTypeQuote", () => {
    const input: Record<string, unknown> = {
      ...validExtraction(),
      replyType: "other",
    };
    delete input.replyTypeQuote;
    expect(ReplyExtractionSchema.safeParse(input).success).toBe(false);
  });
});

describe("C7: field-typed keys", () => {
  const keys = [
    "lineRef",
    "quantity",
    "uom",
    "unitPrice",
    "currency",
    "priceBasis",
    "promisedDate",
    "shipDate",
  ];
  it.each(keys)("C7: %s accepts a stated field", (k) => {
    expect(
      ReplyExtractionSchema.safeParse({
        ...validExtraction(),
        [k]: stated("x"),
      }).success,
    ).toBe(true);
  });
  it.each(keys)("C7: %s accepts an ambiguous field", (k) => {
    expect(
      ReplyExtractionSchema.safeParse({
        ...validExtraction(),
        [k]: { state: "ambiguous", quotes: ["a", "b"] },
      }).success,
    ).toBe(true);
  });
  it.each(keys)("C7: %s rejects a bare string or number", (k) => {
    for (const v of ["2026-05-05", 5, true, {}, { value: "x" }]) {
      expect(
        ReplyExtractionSchema.safeParse({ ...validExtraction(), [k]: v })
          .success,
      ).toBe(false);
    }
  });
});

describe("C8: deliverySplits", () => {
  const parse = (splits: unknown) =>
    ReplyExtractionSchema.safeParse({
      ...validExtraction(),
      deliverySplits: splits,
    }).success;
  const cases: [string, unknown, boolean][] = [
    ["empty list", [], true],
    ["quantity and date", [{ quantity: "50", date: "May 5" }], true],
    ["quantity only", [{ quantity: "the rest", date: null }], true],
    ["date only", [{ quantity: null, date: "next week" }], true],
    ["neither", [{ quantity: null, date: null }], false],
    [
      "two valid entries",
      [
        { quantity: "50", date: "May 5" },
        { quantity: "50", date: null },
      ],
      true,
    ],
    [
      "one valid and one empty",
      [
        { quantity: "50", date: "May 5" },
        { quantity: null, date: null },
      ],
      false,
    ],
    ["not an array", { quantity: "5", date: null }, false],
    ["null", null, false],
    ["undefined", undefined, false],
    ["entry a string", ["50"], false],
    ["entry quantity a number", [{ quantity: 50, date: null }], false],
  ];
  it.each(cases)("C8: %s", (_n, splits, ok) => {
    expect(parse(splits)).toBe(ok);
  });
});

describe("C9: acceptanceQuote", () => {
  it("C9: accepts a quote or null", () => {
    for (const v of ["we accept", null]) {
      expect(
        ReplyExtractionSchema.safeParse({
          ...validExtraction(),
          acceptanceQuote: v,
        }).success,
      ).toBe(true);
    }
  });
  it.each([1, true, {}, ["a"], undefined])("C9: rejects %j", (v) => {
    expect(
      ReplyExtractionSchema.safeParse({
        ...validExtraction(),
        acceptanceQuote: v,
      }).success,
    ).toBe(false);
  });
});

describe("C10: keys owned by ingest", () => {
  const owned: [string, unknown][] = [
    ["replyId", "r1"],
    ["sender", "a@b.com"],
    ["sentAt", "2026-05-01T10:00:00+00:00"],
    ["subject", "Re: PO"],
    ["foundPoNumbers", [{ number: "PO-1", kind: "labelled" }]],
  ];
  it.each(owned)("C10: rejects an extraction carrying %s", (k, v) => {
    expect(
      ReplyExtractionSchema.safeParse({ ...validExtraction(), [k]: v }).success,
    ).toBe(false);
  });
  it.each(owned)("C10: rejects %s even when null or undefined", (k) => {
    for (const v of [null, undefined]) {
      expect(
        ReplyExtractionSchema.safeParse({ ...validExtraction(), [k]: v })
          .success,
      ).toBe(false);
    }
  });
});

describe("C11: Decision shape", () => {
  it.each(outcomes)("C11: OutcomeSchema accepts %s", (o) => {
    expect(OutcomeSchema.safeParse(o).success).toBe(true);
  });
  it("C11: OutcomeSchema has exactly four values", () => {
    expect([...OutcomeSchema.options].sort()).toEqual([...outcomes].sort());
  });
  it.each(["apply", "reject", "", null, undefined, "AUTO_APPLY"])(
    "C11: rejects outcome %j",
    (o) => {
      expect(OutcomeSchema.safeParse(o).success).toBe(false);
      expect(
        DecisionSchema.safeParse({ ...validDecision(), outcome: o }).success,
      ).toBe(false);
    },
  );
  it.each([null, undefined, "R0", "R16", "r13", "", 13])(
    "C11: rejects ruleId %j",
    (r) => {
      expect(
        DecisionSchema.safeParse({ ...validDecision(), ruleId: r }).success,
      ).toBe(false);
    },
  );
  it.each(["", null, undefined, 5])("C11: rejects reason %j", (r) => {
    expect(
      DecisionSchema.safeParse({ ...validDecision(), reason: r }).success,
    ).toBe(false);
  });
  it("C11: accepts a non-empty reason", () => {
    expect(
      DecisionSchema.safeParse({ ...validDecision(), reason: "x" }).success,
    ).toBe(true);
  });
  it.each([undefined, "x", {}, 1, []])(
    "C11: rejects proposedChange %j",
    (p) => {
      expect(
        DecisionSchema.safeParse({ ...validDecision(), proposedChange: p })
          .success,
      ).toBe(false);
    },
  );
  it("C11: rejects an invalid ProposedChange (empty, unknown key, bad date)", () => {
    for (const p of [
      {},
      { promisedDate: "05/05/2026" },
      { promisedDate: "2026-05-05", extra: 1 },
    ]) {
      expect(
        DecisionSchema.safeParse({ ...validDecision(), proposedChange: p })
          .success,
      ).toBe(false);
    }
  });
});

describe("C12: outcome and rule pairs", () => {
  // Use a proposedChange valid for each outcome so only the pairing varies.
  const changeFor = (outcome: string, rule: string) => {
    if (outcome === "auto_apply") return { promisedDate: "2026-05-05" };
    if (
      outcome === "escalate" &&
      ["R7", "R8", "R9", "R10", "R11", "R12"].includes(rule)
    )
      return { promisedDate: "2026-05-05" };
    return null;
  };
  const table = outcomes.flatMap((o) =>
    rules.map((r) => [o, r, allowedPairs.has(`${o}:${r}`)] as const),
  );
  it("C12: table covers 60 pairs, 16 accepted", () => {
    expect(table).toHaveLength(60);
    expect(table.filter((t) => t[2])).toHaveLength(16);
  });
  it.each(table)("C12: %s with %s accepted=%s", (outcome, ruleId, ok) => {
    const result = DecisionSchema.safeParse({
      outcome,
      ruleId,
      reason: "because",
      proposedChange: changeFor(outcome, ruleId),
    });
    expect(result.success).toBe(ok);
  });
  it("C12: auto_apply only from R13 or R14", () => {
    const accepted = rules.filter(
      (r) =>
        DecisionSchema.safeParse({
          ...validDecision(),
          outcome: "auto_apply",
          ruleId: r,
        }).success,
    );
    expect(accepted).toEqual(["R13", "R14"]);
  });
});

describe("C13: proposedChange per outcome and rule", () => {
  const dateChange = { promisedDate: "2026-05-05" };
  const parse = (outcome: string, ruleId: string, proposedChange: unknown) =>
    DecisionSchema.safeParse({ outcome, ruleId, reason: "r", proposedChange })
      .success;

  const escalateRules = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 15].map(
    (n) => `R${String(n)}`,
  );
  const mayCarry = new Set(["R7", "R8", "R9", "R10", "R11", "R12"]);

  it.each(escalateRules)("C13: escalate %s with a change", (r) => {
    expect(parse("escalate", r, dateChange)).toBe(mayCarry.has(r));
  });
  it.each(escalateRules)("C13: escalate %s with null", (r) => {
    expect(parse("escalate", r, null)).toBe(true);
  });

  it.each([
    ["quantity", { quantity: 5 }],
    ["uom", { uom: "EA" }],
    ["unitPrice", { unitPrice: 1250 }],
    [
      "all four",
      { quantity: 5, uom: "KG", unitPrice: 100, promisedDate: "2026-05-05" },
    ],
  ])("C13: escalate R7 to R12 may carry %s", (_n, change) => {
    for (const r of ["R7", "R8", "R9", "R10", "R11", "R12"]) {
      expect(parse("escalate", r, change)).toBe(true);
    }
  });

  it.each(["R13", "R14"])("C13: auto_apply %s must carry promisedDate", (r) => {
    expect(parse("auto_apply", r, dateChange)).toBe(true);
    expect(parse("auto_apply", r, null)).toBe(false);
  });

  const notOnlyDate: [string, unknown][] = [
    ["quantity only", { quantity: 5 }],
    ["uom only", { uom: "EA" }],
    ["unitPrice only", { unitPrice: 100 }],
    ["date and quantity", { promisedDate: "2026-05-05", quantity: 5 }],
    ["date and uom", { promisedDate: "2026-05-05", uom: "M" }],
    ["date and unitPrice", { promisedDate: "2026-05-05", unitPrice: 100 }],
    ["empty object", {}],
  ];
  it.each(notOnlyDate)("C13: auto_apply rejects %s", (_n, change) => {
    for (const r of ["R13", "R14"]) {
      expect(parse("auto_apply", r, change)).toBe(false);
    }
  });

  it("C13: acknowledge (R14) must carry null", () => {
    expect(parse("acknowledge", "R14", null)).toBe(true);
    expect(parse("acknowledge", "R14", dateChange)).toBe(false);
    expect(parse("acknowledge", "R14", { quantity: 5 })).toBe(false);
  });

  it("C13: set_aside (R1) must carry null", () => {
    expect(parse("set_aside", "R1", null)).toBe(true);
    expect(parse("set_aside", "R1", dateChange)).toBe(false);
    expect(parse("set_aside", "R1", { unitPrice: 100 })).toBe(false);
  });
});

describe("C1: caveatQuote", () => {
  const replyTypes = [
    "confirmation",
    "date_change",
    "quantity_change",
    "price_change",
    "partial_shipment",
    "irrelevant",
    "other",
  ];
  const parse = (over: Record<string, unknown>) =>
    ReplyExtractionSchema.safeParse({ ...validExtraction(), ...over }).success;

  it.each(replyTypes)(
    "C1: accepts null and a non-blank string for replyType %s",
    (replyType) => {
      expect(parse({ replyType, caveatQuote: null })).toBe(true);
      expect(parse({ replyType, caveatQuote: "currently on backorder" })).toBe(
        true,
      );
    },
  );

  it("C1: the result carries the caveatQuote through", () => {
    const parsed = ReplyExtractionSchema.parse({
      ...validExtraction(),
      caveatQuote: "delayed a few days",
    });
    expect(parsed.caveatQuote).toBe("delayed a few days");
  });

  it.each(replyTypes)(
    "C1: rejects a missing caveatQuote key for replyType %s",
    (replyType) => {
      const input = omit({ ...validExtraction(), replyType }, "caveatQuote");
      expect(ReplyExtractionSchema.safeParse(input).success).toBe(false);
    },
  );

  it("C1: rejects an undefined caveatQuote", () => {
    expect(parse({ caveatQuote: undefined })).toBe(false);
  });

  it.each(["", " ", "   ", "\t", "\n", " \r\n\t "])(
    "C1: rejects blank caveatQuote %j",
    (q) => {
      expect(parse({ caveatQuote: q })).toBe(false);
    },
  );

  it.each([1, 0, true, false, {}, ["a"], [], Number.NaN])(
    "C1: rejects non-string caveatQuote %j",
    (v) => {
      expect(parse({ caveatQuote: v })).toBe(false);
    },
  );

  it("C1: still rejects unknown keys next to caveatQuote", () => {
    expect(parse({ caveatQuote: null, caveat: "x" })).toBe(false);
  });
});

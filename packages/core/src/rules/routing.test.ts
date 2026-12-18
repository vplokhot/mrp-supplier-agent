import type { PoLine } from "@mrp/schemas";
import { DecisionSchema, type ReplyExtraction } from "@mrp/schemas";
import { describe, expect, it } from "vitest";
import type {
  PoLineMatch,
  PoUnmatchedReason,
  SenderMatch,
} from "../matching/index.js";
import { decide, type RulesInput } from "./engine.js";
import { routingRules } from "./routing.js";

type ReplyType = ReplyExtraction["replyType"];

const line = (over: Partial<PoLine> = {}): PoLine => ({
  id: "line-id-1",
  poNumber: "PO-12345",
  lineNumber: 1,
  supplierId: "supplier-id-1",
  partId: "part-id-1",
  quantity: 10,
  uom: "EA",
  unitPrice: 1000,
  currency: "USD",
  requestedDate: "2027-03-01",
  promisedDate: null,
  status: "open",
  lastAppliedReplyAt: null,
  version: 1,
  ...over,
});

// A clean matched input. Later tasks add fields here only.
const NS = { state: "not_stated" } as const;

const BASE_REPLY = { forwarded: false, quoteRemoval: "clean" } as const;

const cleanInput = (over: Partial<RulesInput> = {}): RulesInput => ({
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
    supplierId: "supplier-id-1",
    via: "address",
  },
  poMatch: { status: "matched", line: line() },
  resolved: {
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
  },
  uncovered: [],
  demand: [],
  thresholdDays: 3,
  hasPendingItem: false,
  ...over,
});

const withType = (
  replyType: ReplyType,
): Pick<
  ReplyExtraction,
  "replyType" | "replyTypeQuote" | "acceptanceQuote" | "caveatQuote"
> => ({
  replyType,
  replyTypeQuote: "quote",
  acceptanceQuote: null,
  caveatQuote: null,
});
const withLine = (over: Partial<PoLine>): PoLineMatch => ({
  status: "matched",
  line: line(over),
});
const unmatchedPo = (
  reason: PoUnmatchedReason,
  candidates: string[] = [],
): PoLineMatch => ({ status: "unmatched", reason, candidates });

const R15 = {
  outcome: "escalate",
  ruleId: "R15",
  reason: "R15: no rule applies.",
  proposedChange: null,
};

const replyTypes: ReplyType[] = [
  "confirmation",
  "date_change",
  "quantity_change",
  "price_change",
  "partial_shipment",
  "irrelevant",
  "other",
];

const R1_REASON =
  "R1: no PO number found and the reply is classified irrelevant.";

describe("routingRules", () => {
  it("C10: lists five rules", () => {
    expect(routingRules).toHaveLength(5);
  });

  describe("R1: set aside", () => {
    it("C5: sets aside an irrelevant reply with no PO number", () => {
      const input = cleanInput({
        extraction: withType("irrelevant"),
        reply: {
          ...BASE_REPLY,
          sentAt: "2027-02-01T10:00:00Z",
          foundPoNumbers: [],
        },
      });
      expect(decide(input, routingRules)).toEqual({
        outcome: "set_aside",
        ruleId: "R1",
        reason: R1_REASON,
        proposedChange: null,
      });
    });

    it("C5: R1 comes before the sender check", () => {
      const input = cleanInput({
        extraction: withType("irrelevant"),
        reply: {
          ...BASE_REPLY,
          sentAt: "2027-02-01T10:00:00Z",
          foundPoNumbers: [],
        },
        senderMatch: { status: "unmatched", reason: "no_supplier" },
        poMatch: null,
      });
      expect(decide(input, routingRules).ruleId).toBe("R1");
    });

    it.each([
      ["labelled", { number: "PO-12345", kind: "labelled" as const }],
      ["bare", { number: "12345", kind: "bare" as const }],
    ])("C5: a %s PO number stops R1", (_n, found) => {
      const input = cleanInput({
        extraction: withType("irrelevant"),
        reply: {
          ...BASE_REPLY,
          sentAt: "2027-02-01T10:00:00Z",
          foundPoNumbers: [found],
        },
      });
      expect(decide(input, routingRules).ruleId).not.toBe("R1");
    });

    it.each(replyTypes.filter((t) => t !== "irrelevant"))(
      "C5: reply type %s with no PO number does not fire R1",
      (replyType) => {
        const input = cleanInput({
          extraction: withType(replyType),
          reply: {
            ...BASE_REPLY,
            sentAt: "2027-02-01T10:00:00Z",
            foundPoNumbers: [],
          },
          poMatch: unmatchedPo("no_po_number"),
        });
        const d = decide(input, routingRules);
        expect(d.ruleId).not.toBe("R1");
        expect(d.outcome).not.toBe("set_aside");
      },
    );
  });

  describe("R2: sender", () => {
    it.each<[string, SenderMatch, string]>([
      [
        "no_sender",
        { status: "unmatched", reason: "no_sender" },
        "R2: sender does not resolve to one supplier: no sender.",
      ],
      [
        "invalid_sender",
        { status: "unmatched", reason: "invalid_sender" },
        "R2: sender does not resolve to one supplier: invalid sender address.",
      ],
      [
        "no_supplier",
        { status: "unmatched", reason: "no_supplier" },
        "R2: sender does not resolve to one supplier: no supplier lists the address or its domain.",
      ],
      [
        "ambiguous 2",
        { status: "ambiguous", supplierIds: ["a", "b"] },
        "R2: sender does not resolve to one supplier: 2 suppliers list the address or domain.",
      ],
      [
        "ambiguous 3",
        { status: "ambiguous", supplierIds: ["a", "b", "c"] },
        "R2: sender does not resolve to one supplier: 3 suppliers list the address or domain.",
      ],
    ])("C6: escalates (%s)", (_n, senderMatch, reason) => {
      expect(
        decide(cleanInput({ senderMatch, poMatch: null }), routingRules),
      ).toEqual({
        outcome: "escalate",
        ruleId: "R2",
        reason,
        proposedChange: null,
      });
    });
  });

  describe("R3: PO line", () => {
    it.each<[PoUnmatchedReason, string[], string]>([
      ["no_po_number", [], "no PO number identifies a line"],
      ["several_pos", [], "the reply names more than one PO"],
      ["unknown_po", [], "the PO is not one of this supplier's"],
      ["no_active_line", [], "the PO has no active line"],
      [
        "several_lines",
        ["x", "y"],
        "the reply does not say which of 2 active lines",
      ],
      [
        "several_lines",
        ["x", "y", "z", "w"],
        "the reply does not say which of 4 active lines",
      ],
      ["line_ref_ambiguous", ["x", "y"], "the line reference cannot be read"],
      [
        "line_not_found",
        ["x"],
        "the named line is not an active line of the PO",
      ],
    ])("C7: escalates %s", (reason, candidates, detail) => {
      const input = cleanInput({ poMatch: unmatchedPo(reason, candidates) });
      expect(decide(input, routingRules)).toEqual({
        outcome: "escalate",
        ruleId: "R3",
        reason: `R3: reply does not match one active PO line: ${detail}.`,
        proposedChange: null,
      });
    });
  });

  describe("R4: pending item", () => {
    it("C8: escalates when the line has a pending item", () => {
      expect(
        decide(cleanInput({ hasPendingItem: true }), routingRules),
      ).toEqual({
        outcome: "escalate",
        ruleId: "R4",
        reason: "R4: the line has a pending review item.",
        proposedChange: null,
      });
    });

    it("C8: ignores hasPendingItem when R2 fires first", () => {
      const input = cleanInput({
        hasPendingItem: true,
        senderMatch: { status: "unmatched", reason: "no_sender" },
        poMatch: null,
      });
      expect(decide(input, routingRules).ruleId).toBe("R2");
    });

    it("C8: ignores hasPendingItem when R3 fires first", () => {
      const input = cleanInput({
        hasPendingItem: true,
        poMatch: unmatchedPo("unknown_po"),
      });
      expect(decide(input, routingRules).ruleId).toBe("R3");
    });
  });

  describe("R5: age", () => {
    it.each<[string, string, string]>([
      ["same offset", "2027-02-01T10:00:00Z", "2027-02-01T10:00:01Z"],
      [
        "later in a different offset",
        "2027-02-01T10:00:00+00:00",
        "2027-02-01T10:00:00-01:00",
      ],
      [
        "earlier clock time but later instant",
        "2027-02-01T12:00:00+05:00",
        "2027-02-01T08:00:00+00:00",
      ],
      ["date rolls over", "2027-02-01T23:30:00-05:00", "2027-02-02T04:31:00Z"],
    ])(
      "C9: escalates when sent before last applied (%s)",
      (_n, sentAt, last) => {
        const input = cleanInput({
          reply: {
            ...BASE_REPLY,
            sentAt,
            foundPoNumbers: [{ number: "PO-12345", kind: "labelled" }],
          },
          poMatch: withLine({ lastAppliedReplyAt: last }),
        });
        expect(decide(input, routingRules)).toEqual({
          outcome: "escalate",
          ruleId: "R5",
          reason: `R5: reply sent ${sentAt} is before the last applied reply ${last}.`,
          proposedChange: null,
        });
      },
    );

    it.each<[string, string, string]>([
      ["same string", "2027-02-01T10:00:00Z", "2027-02-01T10:00:00Z"],
      [
        "equal instant, different offsets",
        "2027-02-01T10:00:00Z",
        "2027-02-01T05:00:00-05:00",
      ],
      [
        "sent after, different offsets",
        "2027-02-01T10:00:00Z",
        "2027-02-01T10:00:00+02:00",
      ],
      [
        "later clock time but earlier instant",
        "2027-02-01T08:00:00+00:00",
        "2027-02-01T12:00:00+05:00",
      ],
    ])("C9: does not fire when not before (%s)", (_n, sentAt, last) => {
      const input = cleanInput({
        reply: {
          ...BASE_REPLY,
          sentAt,
          foundPoNumbers: [{ number: "PO-12345", kind: "labelled" }],
        },
        poMatch: withLine({ lastAppliedReplyAt: last }),
      });
      expect(decide(input, routingRules)).toEqual(R15);
    });

    it.each([
      "not a time",
      "2027-02-01",
      "2027-02-01T10:00:00",
      "2027-02-30T10:00:00Z",
      "",
    ])(
      "C12: malformed sentAt %j throws RangeError even with no last applied reply",
      (sentAt) => {
        const input = cleanInput({
          reply: {
            ...BASE_REPLY,
            sentAt,
            foundPoNumbers: [{ number: "PO-12345", kind: "labelled" }],
          },
          poMatch: withLine({ lastAppliedReplyAt: null }),
        });
        expect(() => decide(input, routingRules)).toThrow(RangeError);
      },
    );

    it("C12: a valid sentAt with no last applied reply still does not fire R5", () => {
      expect(
        decide(
          cleanInput({ poMatch: withLine({ lastAppliedReplyAt: null }) }),
          routingRules,
        ),
      ).toEqual(R15);
    });

    it("C9: a null lastAppliedReplyAt does not fire R5", () => {
      expect(decide(cleanInput(), routingRules)).toEqual(R15);
    });
  });

  describe("order", () => {
    it("C10: a clean input gives R15", () => {
      expect(decide(cleanInput(), routingRules)).toEqual(R15);
    });

    it("C10: R1 beats R2, R3, R4 and R5", () => {
      const input = cleanInput({
        extraction: withType("irrelevant"),
        reply: {
          ...BASE_REPLY,
          sentAt: "2027-02-01T10:00:00Z",
          foundPoNumbers: [],
        },
        senderMatch: { status: "ambiguous", supplierIds: ["a", "b"] },
        poMatch: null,
        hasPendingItem: true,
      });
      expect(decide(input, routingRules).ruleId).toBe("R1");
    });

    it("C10: R2 beats R3, R4 and R5", () => {
      const input = cleanInput({
        senderMatch: { status: "unmatched", reason: "no_supplier" },
        poMatch: unmatchedPo("unknown_po"),
        hasPendingItem: true,
      });
      expect(decide(input, routingRules).ruleId).toBe("R2");
    });

    it("C10: R3 beats R4", () => {
      const input = cleanInput({
        poMatch: unmatchedPo("no_active_line"),
        hasPendingItem: true,
      });
      expect(decide(input, routingRules).ruleId).toBe("R3");
    });

    it("C10: R4 beats R5", () => {
      const input = cleanInput({
        hasPendingItem: true,
        poMatch: withLine({ lastAppliedReplyAt: "2027-03-01T00:00:00Z" }),
      });
      expect(decide(input, routingRules).ruleId).toBe("R4");
    });
  });

  describe("errors", () => {
    it("C11: matched sender with null poMatch throws RangeError", () => {
      expect(() => decide(cleanInput({ poMatch: null }), routingRules)).toThrow(
        RangeError,
      );
    });

    it.each([
      ["sentAt", "not a time", "2027-02-01T10:00:00Z"],
      ["sentAt", "2027-02-01", "2027-02-01T10:00:00Z"],
      ["sentAt", "2027-02-01T10:00:00", "2027-02-01T10:00:00Z"],
      ["sentAt", "2027-02-30T10:00:00Z", "2027-02-01T10:00:00Z"],
      ["sentAt", "", "2027-02-01T10:00:00Z"],
      ["lastAppliedReplyAt", "2027-02-01T10:00:00Z", "garbage"],
      ["lastAppliedReplyAt", "2027-02-01T10:00:00Z", "2027-02-01"],
      ["lastAppliedReplyAt", "2027-02-01T10:00:00Z", "2027-13-01T10:00:00Z"],
      ["lastAppliedReplyAt", "2027-02-01T10:00:00Z", "2027-02-01T25:00:00Z"],
      ["lastAppliedReplyAt", "2027-02-01T10:00:00Z", "2027-02-01T10:00:00"],
    ])("C11: invalid %s throws RangeError (%s / %s)", (_f, sentAt, last) => {
      const input = cleanInput({
        reply: {
          ...BASE_REPLY,
          sentAt,
          foundPoNumbers: [{ number: "PO-12345", kind: "labelled" }],
        },
        poMatch: withLine({ lastAppliedReplyAt: last }),
      });
      expect(() => decide(input, routingRules)).toThrow(RangeError);
    });
  });

  describe("schema and purity", () => {
    const senders: SenderMatch[] = [
      { status: "matched", supplierId: "supplier-id-1", via: "address" },
      { status: "matched", supplierId: "supplier-id-1", via: "domain" },
      { status: "unmatched", reason: "no_sender" },
      { status: "unmatched", reason: "invalid_sender" },
      { status: "unmatched", reason: "no_supplier" },
      { status: "ambiguous", supplierIds: ["a", "b"] },
    ];
    const pos: PoLineMatch[] = [
      withLine({}),
      withLine({ lastAppliedReplyAt: "2027-03-01T00:00:00Z" }),
      unmatchedPo("no_po_number"),
      unmatchedPo("several_pos"),
      unmatchedPo("unknown_po"),
      unmatchedPo("no_active_line"),
      unmatchedPo("several_lines", ["a", "b"]),
      unmatchedPo("line_ref_ambiguous", ["a"]),
      unmatchedPo("line_not_found", ["a"]),
    ];
    const founds: RulesInput["reply"]["foundPoNumbers"][] = [
      [],
      [{ number: "PO-12345", kind: "labelled" }],
      [{ number: "12345", kind: "bare" }],
    ];

    const grid: RulesInput[] = [];
    for (const replyType of replyTypes)
      for (const senderMatch of senders)
        for (const poMatch of pos)
          for (const foundPoNumbers of founds)
            for (const hasPendingItem of [false, true])
              grid.push(
                cleanInput({
                  extraction: withType(replyType),
                  senderMatch,
                  poMatch: senderMatch.status === "matched" ? poMatch : null,
                  reply: {
                    ...BASE_REPLY,
                    sentAt: "2027-02-01T10:00:00Z",
                    foundPoNumbers,
                  },
                  hasPendingItem,
                }),
              );

    it("C3: every decision parses and is never auto_apply or acknowledge", () => {
      for (const input of grid) {
        const d = decide(input, routingRules);
        expect(DecisionSchema.safeParse(d).success).toBe(true);
        expect(["auto_apply", "acknowledge"]).not.toContain(d.outcome);
      }
    });

    it("C3: every non-null rule output parses with DecisionSchema", () => {
      for (const input of grid) {
        for (const rule of routingRules) {
          const d = rule(input);
          if (d !== null) {
            expect(DecisionSchema.safeParse(d).success).toBe(true);
            expect(d.proposedChange).toBeNull();
          }
        }
      }
    });

    it("C4: deterministic and does not modify a deep-frozen input", () => {
      const deepFreeze = <T>(v: T): T => {
        if (typeof v === "object" && v !== null) {
          Object.values(v).forEach(deepFreeze);
          Object.freeze(v);
        }
        return v;
      };
      for (const input of grid) {
        const copy = structuredClone(input);
        const frozen = deepFreeze(structuredClone(input));
        const first = decide(frozen, routingRules);
        expect(decide(frozen, routingRules)).toEqual(first);
        expect(frozen).toEqual(copy);
      }
    });

    it("C4: rules return fresh decisions, so callers cannot corrupt later calls", () => {
      const input = cleanInput({ hasPendingItem: true });
      const first = decide(input, routingRules);
      (first as { reason: string }).reason = "changed";
      expect(decide(input, routingRules).reason).toBe(
        "R4: the line has a pending review item.",
      );
    });
  });

  describe("reasons carry no reply text or ids", () => {
    it("C12: reasons contain no ids, PO numbers or reply text", () => {
      const secret = "SECRET-REPLY-TEXT";
      const ids = ["line-id-1", "supplier-id-1", "part-id-1", "cand-id-9"];
      const inputs: RulesInput[] = [
        cleanInput({
          extraction: withType("irrelevant"),
          reply: {
            ...BASE_REPLY,
            sentAt: "2027-02-01T10:00:00Z",
            foundPoNumbers: [],
          },
        }),
        cleanInput({
          senderMatch: {
            status: "ambiguous",
            supplierIds: ["supplier-id-1", "supplier-id-2"],
          },
          poMatch: null,
        }),
        cleanInput({
          poMatch: unmatchedPo("several_lines", ["cand-id-9", "line-id-1"]),
        }),
        cleanInput({ poMatch: unmatchedPo("line_not_found", ["cand-id-9"]) }),
        cleanInput({ hasPendingItem: true }),
        cleanInput({
          reply: {
            ...BASE_REPLY,
            sentAt: "2027-02-01T10:00:00Z",
            foundPoNumbers: [{ number: secret, kind: "labelled" }],
          },
          poMatch: withLine({ lastAppliedReplyAt: "2027-03-01T00:00:00Z" }),
        }),
      ];
      for (const input of inputs) {
        const { reason } = decide(input, routingRules);
        for (const id of ids) expect(reason).not.toContain(id);
        expect(reason).not.toContain(secret);
        expect(reason).not.toContain("PO-12345");
        expect(reason).not.toContain(String.fromCharCode(34));
      }
    });
  });
});

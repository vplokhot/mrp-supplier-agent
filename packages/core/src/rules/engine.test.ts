import type { PoLine } from "@mrp/schemas";
import {
  DecisionSchema,
  type Decision,
  type ReplyExtraction,
} from "@mrp/schemas";
import { describe, expect, it, vi } from "vitest";
import type { PoLineMatch, SenderMatch } from "../matching/index.js";
import { decide, type Rule, type RulesInput } from "./engine.js";

const R15: Decision = {
  outcome: "escalate",
  ruleId: "R15",
  reason: "R15: no rule applies.",
  proposedChange: null,
};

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

const NS = { state: "not_stated" } as const;

// A clean matched input. Later tasks add fields here only.
export const cleanInput = (over: Partial<RulesInput> = {}): RulesInput => ({
  reply: {
    sentAt: "2027-02-01T10:00:00Z",
    foundPoNumbers: [{ number: "PO-12345", kind: "labelled" }],
    forwarded: false,
    quoteRemoval: "clean",
  } satisfies RulesInput["reply"],
  extraction: {
    replyType: "confirmation",
    replyTypeQuote: "quote",
    acceptanceQuote: null,
    caveatQuote: null,
  } satisfies Pick<
    ReplyExtraction,
    "replyType" | "replyTypeQuote" | "acceptanceQuote" | "caveatQuote"
  >,
  senderMatch: {
    status: "matched",
    supplierId: "supplier-id-1",
    via: "address",
  } satisfies SenderMatch,
  poMatch: { status: "matched", line: line() } satisfies PoLineMatch,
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

const decision = (ruleId: "R2" | "R3"): Decision => ({
  outcome: "escalate",
  ruleId,
  reason: `${ruleId}: test`,
  proposedChange: null,
});

describe("decide", () => {
  it("C1: returns the first non-null decision in list order", () => {
    const first = decision("R2");
    const second = decision("R3");
    const rules: Rule[] = [() => null, () => first, () => second];
    expect(decide(cleanInput(), rules)).toBe(first);
  });

  it("C1: does not call rules after the first match", () => {
    const before = vi.fn(() => null);
    const hit = vi.fn(() => decision("R2"));
    const later = vi.fn(() => decision("R3"));
    const laterNull = vi.fn(() => null);
    decide(cleanInput(), [before, hit, later, laterNull]);
    expect(before).toHaveBeenCalledTimes(1);
    expect(hit).toHaveBeenCalledTimes(1);
    expect(later).not.toHaveBeenCalled();
    expect(laterNull).not.toHaveBeenCalled();
  });

  it("C1: passes the input to each rule", () => {
    const input = cleanInput();
    const a = vi.fn(() => null);
    const b = vi.fn(() => decision("R2"));
    decide(input, [a, b]);
    expect(a).toHaveBeenCalledWith(input);
    expect(b).toHaveBeenCalledWith(input);
  });

  it.each([
    ["empty list", [] as Rule[]],
    ["one null rule", [() => null]],
    ["several null rules", [() => null, () => null, () => null]],
  ])("C2: falls back to R15 (%s)", (_name, rules) => {
    expect(decide(cleanInput(), rules)).toEqual(R15);
  });

  it("C2: calls every rule when all return null", () => {
    const a = vi.fn(() => null);
    const b = vi.fn(() => null);
    decide(cleanInput(), [a, b]);
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);
  });

  it("C2: the R15 fallback parses with DecisionSchema", () => {
    expect(DecisionSchema.safeParse(decide(cleanInput(), [])).success).toBe(
      true,
    );
  });

  it("C4: returns the same result for repeated calls", () => {
    const input = cleanInput();
    const rules: Rule[] = [() => null];
    expect(decide(input, rules)).toEqual(decide(input, rules));
  });

  it("C4: a frozen input works", () => {
    const frozen = cleanInput();
    Object.freeze(frozen);
    Object.freeze(frozen.reply);
    Object.freeze(frozen.reply.foundPoNumbers);
    Object.freeze(frozen.extraction);
    expect(decide(frozen, [])).toEqual(R15);
  });

  it("C4: does not modify the input", () => {
    const input = cleanInput();
    const copy = structuredClone(input);
    decide(input, [() => null]);
    expect(input).toEqual(copy);
  });
});

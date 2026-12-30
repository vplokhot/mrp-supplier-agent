import {
  DecisionSchema,
  type Decision,
  type DemandItem,
  type PoLine,
  type ReplyExtraction,
} from "@mrp/schemas";
import { describe, expect, it } from "vitest";
import type { PoLineMatch, SenderMatch } from "../matching/index.js";
import {
  resolveFields,
  type ResolveContext,
  type ResolvedExtraction,
} from "../parsing/resolve-fields.js";
import type { UomAliases } from "../parsing/normalize-uom.js";
import { findUncoveredValues } from "../parsing/uncovered-values.js";
import { autoRules } from "./auto.js";
import { decide, type RulesInput } from "./engine.js";
import {
  allRules,
  dateRules,
  routingRules,
  valueRules,
  autoRules as exportedAutoRules,
} from "./index.js";

const NS = { state: "not_stated" } as const;
const NS_FIELD: ReplyExtraction["lineRef"] = {
  state: "not_stated",
  quotes: [],
};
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
const amb = { state: "ambiguous", reason: "parser detail SECRET" } as const;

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

/** A matched, clean, date_change input that states nothing. */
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
    extraction: ext("date_change"),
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

/** States `date` as the promised date, against a line promised 2027-03-10. */
const dated = (
  date: string,
  replyType: ReplyType = "date_change",
  over: Parameters<typeof input>[0] = {},
): RulesInput =>
  input({
    extraction: ext(replyType),
    ...over,
    resolved: { promisedDate: rv(date), ...over.resolved },
  });

const accepted = (over: Parameters<typeof input>[0] = {}): RulesInput =>
  input({
    extraction: ext("confirmation", {
      acceptanceQuote: "SECRET-QUOTE accepted",
      caveatQuote: null,
    }),
    ...over,
  });

const esc = (
  ruleId: Decision["ruleId"],
  reason: string,
  proposedChange: Decision["proposedChange"] = null,
): Decision => ({ outcome: "escalate", ruleId, reason, proposedChange });

const R15 = esc("R15", "R15: no rule applies.");
const r13 = (days: string, stated: string): Decision => ({
  outcome: "auto_apply",
  ruleId: "R13",
  reason: `R13: promised date moves ${days} later, within the 3-day threshold: stated ${stated}, current 2027-03-10.`,
  proposedChange: { promisedDate: stated },
});
const r14Open = (date: string): Decision => ({
  outcome: "auto_apply",
  ruleId: "R14",
  reason: `R14: confirmation matches the line; promised date confirmed as ${date}.`,
  proposedChange: { promisedDate: date },
});
const R14_ACK: Decision = {
  outcome: "acknowledge",
  ruleId: "R14",
  reason:
    "R14: confirmation matches the line and the line is already confirmed.",
  proposedChange: null,
};

const unmatchedPo = (reason: "unknown_po" | "no_po_number"): PoLineMatch => ({
  status: "unmatched",
  reason,
  candidates: [],
});

const R7_USD_LINE = esc("R7", "R7: the line's currency is not CAD.");

describe("allRules", () => {
  it("C12: lists R1 to R5, R6 to R9, R10 to R12, R13, R14 in that order", () => {
    expect(allRules).toEqual([
      ...routingRules,
      ...valueRules,
      ...dateRules,
      ...exportedAutoRules,
    ]);
    expect(allRules).toHaveLength(14);
    expect(exportedAutoRules).toBe(autoRules);
  });

  it("C12: falls to R15 when none applies", () => {
    expect(decide(input(), allRules)).toEqual(R15);
  });
});

type Row = [name: string, input: RulesInput, expected: Decision];

const table: Row[] = [
  // R1
  [
    "R1: irrelevant with no PO number is set aside",
    input({
      extraction: ext("irrelevant", { replyTypeQuote: null }),
      reply: {
        sentAt: "2027-02-01T10:00:00Z",
        foundPoNumbers: [],
        forwarded: false,
        quoteRemoval: "clean",
      },
      poMatch: unmatchedPo("no_po_number"),
    }),
    {
      outcome: "set_aside",
      ruleId: "R1",
      reason: "R1: no PO number found and the reply is classified irrelevant.",
      proposedChange: null,
    },
  ],
  // R2
  [
    "R2: unknown sender",
    input({
      senderMatch: { status: "unmatched", reason: "no_supplier" },
      poMatch: null,
      ...{ resolved: { promisedDate: rv("2027-03-12") } },
    }),
    esc(
      "R2",
      "R2: sender does not resolve to one supplier: no supplier lists the address or its domain.",
    ),
  ],
  // R3
  [
    "R3: no matching line",
    dated("2027-03-12", "date_change", { poMatch: unmatchedPo("unknown_po") }),
    esc(
      "R3",
      "R3: reply does not match one active PO line: the PO is not one of this supplier's.",
    ),
  ],
  // R4
  [
    "R4: pending item",
    dated("2027-03-11", "date_change", { hasPendingItem: true }),
    esc("R4", "R4: the line has a pending review item."),
  ],
  // R5
  [
    "R5: older reply",
    dated("2027-03-11", "date_change", {
      line: { lastAppliedReplyAt: "2027-02-02T10:00:00Z" },
    }),
    esc(
      "R5",
      "R5: reply sent 2027-02-01T10:00:00Z is before the last applied reply 2027-02-02T10:00:00Z.",
    ),
  ],
  // R6
  [
    "R6: forwarded reply",
    dated("2027-03-11", "date_change", {
      reply: {
        sentAt: "2027-02-01T10:00:00Z",
        foundPoNumbers: [{ number: "PO-12345", kind: "labelled" }],
        forwarded: true,
        quoteRemoval: "clean",
      },
    }),
    esc("R6", "R6: the reply is a forwarded email."),
  ],
  [
    "R6: uncertain quote removal",
    dated("2027-03-11", "date_change", {
      reply: {
        sentAt: "2027-02-01T10:00:00Z",
        foundPoNumbers: [{ number: "PO-12345", kind: "labelled" }],
        forwarded: false,
        quoteRemoval: "uncertain",
      },
    }),
    esc("R6", "R6: quoted text could not be removed with certainty."),
  ],
  [
    "R6: an ambiguous field",
    input({
      extraction: ext("date_change"),
      resolved: {
        promisedDate: amb,
        ambiguities: [
          { field: "promisedDate", reason: "parser detail SECRET" },
        ],
      },
    }),
    esc("R6", "R6: ambiguous fields: promisedDate."),
  ],
  [
    "R6: an uncovered value",
    dated("2027-03-11", "date_change", {
      uncovered: [{ kind: "number", source: "newMessage", text: "99" }],
    }),
    esc("R6", "R6: the reply holds 1 value(s) that no quote covers."),
  ],
  // R7
  [
    "R7: line currency is not CAD",
    dated("2027-03-11", "date_change", { line: { currency: "USD" } }),
    R7_USD_LINE,
  ],
  [
    "R7: stated currency is not CAD",
    accepted({ resolved: { currency: rv("USD") } }),
    esc("R7", "R7: currency is not CAD: stated USD."),
  ],
  [
    "R7: unit price differs",
    accepted({ resolved: { unitPrice: rv(1300) } }),
    esc("R7", "R7: unit price differs: stated 13.00 CAD, line 12.50 CAD.", {
      unitPrice: 1300,
    }),
  ],
  // R8
  [
    "R8: quantity differs",
    accepted({ resolved: { quantity: rv(600) } }),
    esc("R8", "R8: quantity differs: stated 600, line 500.", { quantity: 600 }),
  ],
  [
    "R8: partial shipment",
    input({ extraction: ext("partial_shipment") }),
    esc("R8", "R8: the reply is a partial shipment."),
  ],
  [
    "R8: split delivery",
    accepted({
      resolved: {
        deliverySplits: [{ quantity: rv(250), date: rv("2027-03-10") }],
      },
    }),
    esc("R8", "R8: the reply splits the delivery."),
  ],
  // R9
  [
    "R9: unit differs",
    accepted({ resolved: { uom: rv({ kind: "known", uom: "KG" }) } }),
    esc("R9", "R9: unit of measure differs: stated KG, line EA.", {
      uom: "KG",
    }),
  ],
  [
    "R9: unknown unit",
    accepted({ resolved: { uom: rv({ kind: "unknown", text: "sleeve" }) } }),
    esc("R9", "R9: unit of measure is not recognised."),
  ],
  // R10
  [
    "R10: earlier date",
    dated("2027-03-09"),
    esc(
      "R10",
      "R10: promised date is earlier: stated 2027-03-09, current 2027-03-10.",
      { promisedDate: "2027-03-09" },
    ),
  ],
  // R11
  [
    "R11: a work order needs the part by the new date",
    dated("2027-03-11", "date_change", {
      demand: [wo({ needDate: "2027-03-11" })],
    }),
    esc(
      "R11",
      "R11: 1 work order needs the part on or before the new date 2027-03-11 (current 2027-03-10).",
      { promisedDate: "2027-03-11" },
    ),
  ],
  // R12
  [
    "R12: slip beyond the threshold",
    dated("2027-03-14"),
    esc(
      "R12",
      "R12: promised date is 4 days later, more than the 3-day threshold: stated 2027-03-14, current 2027-03-10.",
      { promisedDate: "2027-03-14" },
    ),
  ],
  // R13
  [
    "R13: slip of 1 day (date_change)",
    dated("2027-03-11"),
    r13("1 day", "2027-03-11"),
  ],
  [
    "R13: slip of exactly the threshold (confirmation)",
    dated("2027-03-13", "confirmation"),
    r13("3 days", "2027-03-13"),
  ],
  [
    "R13: slip of 2 days on a confirmed line",
    dated("2027-03-12", "date_change", { line: { status: "confirmed" } }),
    r13("2 days", "2027-03-12"),
  ],
  [
    "R13: a work order after the new date does not block",
    dated("2027-03-12", "date_change", {
      demand: [wo({ needDate: "2027-03-13" })],
    }),
    r13("2 days", "2027-03-12"),
  ],
  [
    "R13: a closed work order or one for another part does not block",
    dated("2027-03-12", "date_change", {
      demand: [
        wo({
          status: "completed",
          needDate: "2027-03-01",
        }),
        wo({ partId: "part-id-2", needDate: "2027-03-01" }),
      ],
    }),
    r13("2 days", "2027-03-12"),
  ],
  // R14
  [
    "R14: open line, date stated equal",
    dated("2027-03-10", "confirmation"),
    r14Open("2027-03-10"),
  ],
  ["R14: open line, acceptance only", accepted(), r14Open("2027-03-10")],
  [
    "R14: open line without a promised date, acceptance only",
    accepted({ line: { promisedDate: null } }),
    r14Open("2027-03-01"),
  ],
  [
    "R14: confirmed line, date stated equal",
    dated("2027-03-10", "confirmation", { line: { status: "confirmed" } }),
    R14_ACK,
  ],
  [
    "R14: confirmed line, acceptance only",
    accepted({ line: { status: "confirmed" } }),
    R14_ACK,
  ],
  // R15
  ["R15: a bare other reply", input({ extraction: ext("other") }), R15],
  [
    "R15: a date_change that repeats the promised date",
    dated("2027-03-10", "date_change"),
    R15,
  ],
  [
    "R15: a confirmation with neither a date nor an acceptance quote",
    input({ extraction: ext("confirmation") }),
    R15,
  ],
  [
    "R15: a quantity_change reply that states nothing",
    input({ extraction: ext("quantity_change") }),
    R15,
  ],
  [
    "R13: a closed line with a 2-day date_change is not auto-applied",
    dated("2027-03-12", "date_change", { line: { status: "closed" } }),
    R15,
  ],
  [
    "R15: a closed line confirmed with acceptance",
    accepted({ line: { status: "closed" } }),
    R15,
  ],
];

describe("end to end", () => {
  it.each(table)("C11: %s", (_name, i, expected) => {
    const d = decide(i, allRules);
    expect(d).toEqual(expected);
    expect(DecisionSchema.safeParse(d).success).toBe(true);
  });

  it("C11: the table covers every rule R1 to R15", () => {
    const ids = new Set(table.map(([, , d]) => d.ruleId));
    for (let n = 1; n <= 15; n++) expect(ids).toContain(`R${String(n)}`);
  });
});

const orderTable: Row[] = [
  [
    "R1 beats R2 and R3",
    input({
      extraction: ext("irrelevant", { replyTypeQuote: null }),
      reply: {
        sentAt: "2027-02-01T10:00:00Z",
        foundPoNumbers: [],
        forwarded: true,
        quoteRemoval: "uncertain",
      },
      senderMatch: { status: "unmatched", reason: "no_sender" },
      poMatch: null,
    }),
    {
      outcome: "set_aside",
      ruleId: "R1",
      reason: "R1: no PO number found and the reply is classified irrelevant.",
      proposedChange: null,
    },
  ],
  [
    "R2 beats R3 and R6",
    dated("2027-03-11", "date_change", {
      senderMatch: { status: "ambiguous", supplierIds: ["a", "b"] },
      poMatch: null,
      reply: {
        sentAt: "2027-02-01T10:00:00Z",
        foundPoNumbers: [{ number: "PO-12345", kind: "labelled" }],
        forwarded: true,
        quoteRemoval: "clean",
      },
    }),
    esc(
      "R2",
      "R2: sender does not resolve to one supplier: 2 suppliers list the address or domain.",
    ),
  ],
  [
    "R3 beats R4",
    dated("2027-03-11", "date_change", {
      poMatch: unmatchedPo("unknown_po"),
      hasPendingItem: true,
    }),
    esc(
      "R3",
      "R3: reply does not match one active PO line: the PO is not one of this supplier's.",
    ),
  ],
  [
    "R4 beats R5 and R6",
    dated("2027-03-11", "date_change", {
      hasPendingItem: true,
      line: { lastAppliedReplyAt: "2027-02-02T10:00:00Z" },
      reply: {
        sentAt: "2027-02-01T10:00:00Z",
        foundPoNumbers: [{ number: "PO-12345", kind: "labelled" }],
        forwarded: true,
        quoteRemoval: "clean",
      },
    }),
    esc("R4", "R4: the line has a pending review item."),
  ],
  [
    "R5 beats R6 and R7",
    dated("2027-03-11", "date_change", {
      line: { lastAppliedReplyAt: "2027-02-02T10:00:00Z", currency: "USD" },
      reply: {
        sentAt: "2027-02-01T10:00:00Z",
        foundPoNumbers: [{ number: "PO-12345", kind: "labelled" }],
        forwarded: true,
        quoteRemoval: "clean",
      },
    }),
    esc(
      "R5",
      "R5: reply sent 2027-02-01T10:00:00Z is before the last applied reply 2027-02-02T10:00:00Z.",
    ),
  ],
  [
    "R6 beats R7 (forwarded, USD line, +1 day)",
    dated("2027-03-11", "date_change", {
      line: { currency: "USD" },
      reply: {
        sentAt: "2027-02-01T10:00:00Z",
        foundPoNumbers: [{ number: "PO-12345", kind: "labelled" }],
        forwarded: true,
        quoteRemoval: "clean",
      },
    }),
    esc("R6", "R6: the reply is a forwarded email."),
  ],
  [
    "R7 beats R8, R9, R12 (price and quantity changed, +4 days)",
    dated("2027-03-14", "date_change", {
      resolved: { unitPrice: rv(1300), quantity: rv(600) },
    }),
    esc("R7", "R7: unit price differs: stated 13.00 CAD, line 12.50 CAD.", {
      unitPrice: 1300,
      quantity: 600,
      promisedDate: "2027-03-14",
    }),
  ],
  [
    "R7 beats R13 (USD line, +1 day, date only)",
    dated("2027-03-11", "date_change", { line: { currency: "USD" } }),
    R7_USD_LINE,
  ],
  [
    "R8 beats R9 and R10",
    dated("2027-03-09", "date_change", {
      resolved: {
        quantity: rv(600),
        uom: rv({ kind: "known", uom: "KG" }),
      },
    }),
    esc("R8", "R8: quantity differs: stated 600, line 500.", {
      quantity: 600,
      uom: "KG",
      promisedDate: "2027-03-09",
    }),
  ],
  [
    "R9 beats R10",
    dated("2027-03-09", "date_change", {
      resolved: { uom: rv({ kind: "known", uom: "KG" }) },
    }),
    esc("R9", "R9: unit of measure differs: stated KG, line EA.", {
      uom: "KG",
      promisedDate: "2027-03-09",
    }),
  ],
  [
    "R11 beats R12 (+4 days with a work order)",
    dated("2027-03-14", "date_change", {
      demand: [wo({ needDate: "2027-03-14" })],
    }),
    esc(
      "R11",
      "R11: 1 work order needs the part on or before the new date 2027-03-14 (current 2027-03-10).",
      { promisedDate: "2027-03-14" },
    ),
  ],
  [
    "R11 beats R13 (+1 day with a work order)",
    dated("2027-03-11", "date_change", {
      demand: [wo({ needDate: "2027-03-11" })],
    }),
    esc(
      "R11",
      "R11: 1 work order needs the part on or before the new date 2027-03-11 (current 2027-03-10).",
      { promisedDate: "2027-03-11" },
    ),
  ],
  [
    "R12 beats R13 (threshold 0, +1 day)",
    dated("2027-03-11", "date_change", { thresholdDays: 0 }),
    esc(
      "R12",
      "R12: promised date is 1 day later, more than the 0-day threshold: stated 2027-03-11, current 2027-03-10.",
      { promisedDate: "2027-03-11" },
    ),
  ],
  [
    "R13 beats R14 (a confirmation with a later date)",
    dated("2027-03-12", "confirmation"),
    r13("2 days", "2027-03-12"),
  ],
];

const CAVEAT = "SECRET-CAVEAT";
const CAVEAT_REASON = "R6: the reply carries a caveat to the confirmation.";
const R6_CAVEAT = esc("R6", CAVEAT_REASON);
const withCaveat = (i: RulesInput): RulesInput => ({
  ...i,
  extraction: { ...i.extraction, caveatQuote: CAVEAT },
});

/** Clean confirmations and date changes, with the decision they get today. */
const caveatInputs: [name: string, make: () => RulesInput, today: Decision][] =
  [
    [
      "open line, equal date",
      () => dated("2027-03-10", "confirmation"),
      r14Open("2027-03-10"),
    ],
    [
      "confirmed line, equal date",
      () =>
        dated("2027-03-10", "confirmation", { line: { status: "confirmed" } }),
      R14_ACK,
    ],
    ["acceptance only", () => accepted(), r14Open("2027-03-10")],
    [
      "acceptance only on a confirmed line",
      () => accepted({ line: { status: "confirmed" } }),
      R14_ACK,
    ],
    [
      "date_change +1 day",
      () => dated("2027-03-11", "date_change"),
      r13("1 day", "2027-03-11"),
    ],
    [
      "date_change exactly thresholdDays later",
      () => dated("2027-03-13", "date_change"),
      r13("3 days", "2027-03-13"),
    ],
  ];

describe("C6: a caveat gives R6, never R13 or R14", () => {
  it.each(caveatInputs)(
    "C6: %s without a caveat is unchanged",
    (_n, make, today) => {
      expect(decide(make(), allRules)).toEqual(today);
    },
  );

  it.each(caveatInputs)("C6: %s with a caveat gives R6", (_n, make) => {
    const d = decide(withCaveat(make()), allRules);
    expect(d).toEqual(R6_CAVEAT);
    expect(d.outcome).toBe("escalate");
    expect(d.ruleId).not.toBe("R13");
    expect(d.ruleId).not.toBe("R14");
  });
});

const caveatOrder: Row[] = [
  // Earlier R6 checks keep their own reasons.
  [
    "C7: forwarded with a caveat keeps the forwarded reason",
    withCaveat(
      accepted({
        reply: {
          sentAt: "2027-02-01T10:00:00Z",
          foundPoNumbers: [{ number: "PO-12345", kind: "labelled" }],
          forwarded: true,
          quoteRemoval: "clean",
        },
      }),
    ),
    esc("R6", "R6: the reply is a forwarded email."),
  ],
  [
    "C7: uncertain quote removal with a caveat keeps its reason",
    withCaveat(
      accepted({
        reply: {
          sentAt: "2027-02-01T10:00:00Z",
          foundPoNumbers: [{ number: "PO-12345", kind: "labelled" }],
          forwarded: false,
          quoteRemoval: "uncertain",
        },
      }),
    ),
    esc("R6", "R6: quoted text could not be removed with certainty."),
  ],
  [
    "C7: an ambiguous field with a caveat keeps the ambiguity reason",
    withCaveat(
      dated("2027-03-10", "confirmation", {
        resolved: {
          quantity: amb,
          ambiguities: [{ field: "quantity", reason: "parser detail SECRET" }],
        },
      }),
    ),
    esc("R6", "R6: ambiguous fields: quantity."),
  ],
  [
    "C7: an uncovered value with a caveat keeps the uncovered reason",
    withCaveat(
      accepted({
        uncovered: [{ kind: "number", source: "newMessage", text: "7" }],
      }),
    ),
    esc("R6", "R6: the reply holds 1 value(s) that no quote covers."),
  ],
  // The caveat check comes before R7 to R12.
  [
    "C7: a later date past the threshold with a caveat gives R6, not R12",
    withCaveat(dated("2027-03-14", "date_change")),
    R6_CAVEAT,
  ],
  [
    "C7: an earlier date with a caveat gives R6, not R10",
    withCaveat(dated("2027-03-09", "date_change")),
    R6_CAVEAT,
  ],
  [
    "C7: a work-order conflict with a caveat gives R6, not R11",
    withCaveat(
      dated("2027-03-11", "date_change", {
        demand: [wo({ needDate: "2027-03-11" })],
      }),
    ),
    R6_CAVEAT,
  ],
  [
    "C7: a changed price with a caveat gives R6, not R7, and no proposed change",
    withCaveat(
      dated("2027-03-10", "confirmation", {
        resolved: { unitPrice: rv(1300) },
      }),
    ),
    R6_CAVEAT,
  ],
  [
    "C7: a changed quantity on a date_change with a caveat gives R6, not R8",
    withCaveat(
      dated("2027-03-10", "date_change", { resolved: { quantity: rv(600) } }),
    ),
    R6_CAVEAT,
  ],
  [
    "C7: a delivery split with a caveat gives R6, not R8",
    withCaveat(
      dated("2027-03-10", "confirmation", {
        resolved: {
          deliverySplits: [{ quantity: rv(250), date: rv("2027-03-10") }],
        },
      }),
    ),
    R6_CAVEAT,
  ],
  [
    "C7: a USD line with a caveat gives R6, not R7",
    withCaveat(
      dated("2027-03-11", "date_change", { line: { currency: "USD" } }),
    ),
    R6_CAVEAT,
  ],
];

describe("C7: order with a caveat", () => {
  it.each(caveatOrder)("%s", (_n, i, expected) => {
    const d = decide(i, allRules);
    expect(d).toEqual(expected);
    expect(DecisionSchema.safeParse(d).success).toBe(true);
  });

  it("C7: R1 to R5 still win over the caveat (every R1 to R5 row of the table)", () => {
    const rows = table.filter(([, , d]) =>
      ["R1", "R2", "R3", "R4", "R5"].includes(d.ruleId),
    );
    expect(rows.length).toBeGreaterThanOrEqual(5);
    for (const [, i, expected] of rows) {
      expect(decide(withCaveat(i), allRules)).toEqual(expected);
    }
  });

  it("C7: a caveat on a confirmation or date_change gives R6 unless R1 to R6 already decide", () => {
    for (const [, i, expected] of [...table, ...orderTable]) {
      const d = decide(withCaveat(i), allRules);
      const early = ["R1", "R2", "R3", "R4", "R5", "R6"].includes(
        expected.ruleId,
      );
      const type = i.extraction.replyType;
      if (early) {
        expect(d).toEqual(expected);
      } else if (type === "confirmation" || type === "date_change") {
        expect(d).toEqual(R6_CAVEAT);
      }
    }
  });

  it("C7/R6 scope: other reply types keep today's decision with a caveat", () => {
    const others = [
      "quantity_change",
      "price_change",
      "partial_shipment",
      "irrelevant",
      "other",
    ] as const;
    for (const [, i] of [...table, ...orderTable]) {
      if (!others.some((t) => t === i.extraction.replyType)) continue;
      expect(decide(withCaveat(i), allRules)).toEqual(decide(i, allRules));
    }
  });

  it("C7: a price_change with a caveat keeps R7 and its proposed change", () => {
    const i = withCaveat(
      input({
        extraction: ext("price_change"),
        resolved: { unitPrice: rv(1300) },
      }),
    );
    const d = decide(i, allRules);
    expect(d.ruleId).toBe("R7");
    expect(d.proposedChange).toEqual({ unitPrice: 1300 });
  });
});

describe("order", () => {
  it.each(orderTable)("C11: %s", (_n, i, expected) => {
    expect(decide(i, allRules)).toEqual(expected);
  });
});

describe("C10: safety, the engine can now act", () => {
  const cases: [string, RulesInput, Decision["ruleId"]][] = [
    [
      "a USD line with a date-only +1 day reply",
      dated("2027-03-11", "date_change", { line: { currency: "USD" } }),
      "R7",
    ],
    [
      "a USD line with a confirmation that states the same date",
      dated("2027-03-10", "confirmation", { line: { currency: "USD" } }),
      "R7",
    ],
    [
      "a USD line with an acceptance only",
      accepted({ line: { currency: "USD" } }),
      "R7",
    ],
    [
      "a +1 day reply with a work order needing the part on the new date",
      dated("2027-03-11", "date_change", {
        demand: [wo({ needDate: "2027-03-11" })],
      }),
      "R11",
    ],
    [
      "a +1 day reply with a work order needing the part earlier",
      dated("2027-03-11", "confirmation", {
        demand: [wo({ needDate: "2027-01-01" })],
      }),
      "R11",
    ],
    [
      "a +1 day reply with a released work order",
      dated("2027-03-11", "date_change", {
        demand: [wo({ status: "released", needDate: "2027-03-11" })],
      }),
      "R11",
    ],
    ["a +4 day reply", dated("2027-03-14"), "R12"],
    ["a +4 day confirmation", dated("2027-03-14", "confirmation"), "R12"],
    ["an earlier date", dated("2027-03-09"), "R10"],
    [
      "an earlier date in a confirmation",
      dated("2027-03-09", "confirmation"),
      "R10",
    ],
    [
      "a pending item (slip)",
      dated("2027-03-11", "date_change", { hasPendingItem: true }),
      "R4",
    ],
    [
      "a pending item (clean confirmation)",
      accepted({ hasPendingItem: true }),
      "R4",
    ],
    [
      "an older reply (clean confirmation)",
      accepted({ line: { lastAppliedReplyAt: "2027-02-01T10:00:01Z" } }),
      "R5",
    ],
    [
      "an older reply across an offset",
      accepted({
        reply: {
          sentAt: "2027-02-01T10:00:00+05:00",
          foundPoNumbers: [{ number: "PO-12345", kind: "labelled" }],
          forwarded: false,
          quoteRemoval: "clean",
        },
        line: { lastAppliedReplyAt: "2027-02-01T06:00:00Z" },
      }),
      "R5",
    ],
    [
      "a forwarded reply",
      accepted({
        reply: {
          sentAt: "2027-02-01T10:00:00Z",
          foundPoNumbers: [{ number: "PO-12345", kind: "labelled" }],
          forwarded: true,
          quoteRemoval: "clean",
        },
      }),
      "R6",
    ],
    [
      "uncertain quote removal",
      dated("2027-03-11", "date_change", {
        reply: {
          sentAt: "2027-02-01T10:00:00Z",
          foundPoNumbers: [{ number: "PO-12345", kind: "labelled" }],
          forwarded: false,
          quoteRemoval: "uncertain",
        },
      }),
      "R6",
    ],
    [
      "an uncovered value",
      accepted({
        uncovered: [{ kind: "number", source: "attachmentsText", text: "5" }],
      }),
      "R6",
    ],
    [
      "an uncovered value beside a slip",
      dated("2027-03-11", "date_change", {
        uncovered: [{ kind: "date", source: "newMessage", text: "May 5" }],
      }),
      "R6",
    ],
    [
      "a split",
      dated("2027-03-10", "confirmation", {
        resolved: {
          deliverySplits: [
            { quantity: rv(250), date: rv("2027-03-10") },
            { quantity: rv(250), date: rv("2027-03-11") },
          ],
        },
      }),
      "R8",
    ],
    [
      "a changed price",
      dated("2027-03-10", "confirmation", {
        resolved: { unitPrice: rv(1249) },
      }),
      "R7",
    ],
    [
      "a changed quantity",
      dated("2027-03-11", "date_change", { resolved: { quantity: rv(499) } }),
      "R8",
    ],
    [
      "a changed unit",
      dated("2027-03-10", "confirmation", {
        resolved: { uom: rv({ kind: "known", uom: "KG" }) },
      }),
      "R9",
    ],
    [
      "an unknown unit",
      accepted({ resolved: { uom: rv({ kind: "unknown", text: "box" }) } }),
      "R9",
    ],
    [
      "a non-CAD stated currency",
      dated("2027-03-11", "date_change", { resolved: { currency: rv("USD") } }),
      "R7",
    ],
    [
      "an ambiguous currency",
      accepted({
        resolved: {
          currency: amb,
          ambiguities: [{ field: "currency", reason: "parser detail SECRET" }],
        },
      }),
      "R6",
    ],
    [
      "an ambiguous date",
      input({
        extraction: ext("date_change"),
        resolved: {
          promisedDate: amb,
          ambiguities: [
            { field: "promisedDate", reason: "parser detail SECRET" },
          ],
        },
      }),
      "R6",
    ],
    [
      "an ambiguous ship date beside a slip",
      dated("2027-03-11", "date_change", {
        resolved: {
          shipDate: amb,
          ambiguities: [{ field: "shipDate", reason: "parser detail SECRET" }],
        },
      }),
      "R6",
    ],
    [
      "a partial shipment with a small slip",
      dated("2027-03-11", "partial_shipment"),
      "R8",
    ],
    [
      "a price price_change reply with a small slip",
      dated("2027-03-11", "price_change"),
      "R15",
    ],
    [
      "an unmatched sender with a clean confirmation",
      accepted({
        senderMatch: { status: "unmatched", reason: "no_supplier" },
        poMatch: null,
      }),
      "R2",
    ],
    [
      "an unmatched line with a clean confirmation",
      accepted({ poMatch: unmatchedPo("unknown_po") }),
      "R3",
    ],
  ];

  it.each(cases)("C10: %s gives its own rule", (_n, i, ruleId) => {
    const d = decide(i, allRules);
    expect(d.ruleId).toBe(ruleId);
    expect(d.outcome).toBe("escalate");
    expect(d.ruleId).not.toBe("R13");
    expect(d.ruleId).not.toBe("R14");
  });

  it("C10: a shipDate-only reply is never applied", () => {
    for (const replyType of ["confirmation", "date_change"] as const) {
      for (const shipDate of [
        rv("2027-03-08"),
        rv("2027-03-12"),
        rv("2027-03-10"),
      ]) {
        const d = decide(
          input({
            extraction: ext(replyType, { acceptanceQuote: "SECRET-QUOTE ok" }),
            resolved: { shipDate },
          }),
          allRules,
        );
        expect(d.outcome).toBe("escalate");
      }
    }
  });
});

describe("C13: grid over the whole engine", () => {
  const senders: SenderMatch[] = [
    { status: "matched", supplierId: "supplier-id-secret", via: "address" },
    { status: "unmatched", reason: "no_supplier" },
  ];
  const types: ReplyType[] = [
    "confirmation",
    "date_change",
    "quantity_change",
    "price_change",
    "partial_shipment",
    "irrelevant",
    "other",
  ];
  const dates: (string | null)[] = [
    null,
    "2027-03-09",
    "2027-03-10",
    "2027-03-11",
    "2027-03-13",
    "2027-03-14",
  ];
  const replyStates = [
    { forwarded: false, quoteRemoval: "clean" },
    { forwarded: true, quoteRemoval: "clean" },
    { forwarded: false, quoteRemoval: "uncertain" },
  ] as const;

  const grid = (): {
    i: RulesInput;
    clean: boolean;
    type: ReplyType;
  }[] => {
    const out: { i: RulesInput; clean: boolean; type: ReplyType }[] = [];
    for (const sender of senders)
      for (const poOk of [true, false])
        for (const pending of [false, true])
          for (const older of [false, true])
            for (const rs of replyStates)
              for (const uncovered of [false, true])
                for (const ambiguous of [false, true])
                  for (const currency of ["CAD", "USD"])
                    for (const type of types)
                      for (const quoted of [true, false])
                        for (const date of dates)
                          for (const status of ["open", "confirmed"] as const)
                            for (const accept of [false, true])
                              for (const caveat of [false, true]) {
                                const senderOk = sender.status === "matched";
                                const lineOk = senderOk && poOk;
                                const i = input({
                                  extraction: ext(type, {
                                    replyTypeQuote: quoted
                                      ? "SECRET-QUOTE type"
                                      : null,
                                    acceptanceQuote: accept
                                      ? "SECRET-QUOTE ok"
                                      : null,
                                    caveatQuote: caveat
                                      ? "SECRET-CAVEAT"
                                      : null,
                                  }),
                                  senderMatch: sender,
                                  poMatch: !senderOk
                                    ? null
                                    : poOk
                                      ? {
                                          status: "matched",
                                          line: line({
                                            currency,
                                            status,
                                            lastAppliedReplyAt: older
                                              ? "2027-02-02T10:00:00Z"
                                              : null,
                                          }),
                                        }
                                      : unmatchedPo("unknown_po"),
                                  hasPendingItem: pending,
                                  reply: {
                                    sentAt: "2027-02-01T10:00:00Z",
                                    foundPoNumbers: [
                                      { number: "PO-12345", kind: "labelled" },
                                    ],
                                    ...rs,
                                  },
                                  uncovered: uncovered
                                    ? [
                                        {
                                          kind: "number",
                                          source: "newMessage",
                                          text: "7",
                                        },
                                      ]
                                    : [],
                                  resolved: {
                                    promisedDate: date === null ? NS : rv(date),
                                    ambiguities: ambiguous
                                      ? [
                                          {
                                            field: "quantity",
                                            reason: "parser detail SECRET",
                                          },
                                        ]
                                      : [],
                                  },
                                });
                                out.push({
                                  i,
                                  type,
                                  clean:
                                    lineOk &&
                                    !pending &&
                                    !older &&
                                    !rs.forwarded &&
                                    rs.quoteRemoval === "clean" &&
                                    !uncovered &&
                                    !ambiguous &&
                                    currency === "CAD" &&
                                    quoted &&
                                    !caveat,
                                });
                              }
    return out;
  };

  it("C13: every decision parses; auto_apply and acknowledge need every safe condition", () => {
    let applied = 0;
    let acknowledged = 0;
    let slips = 0;
    const all = grid();
    expect(all.length).toBeGreaterThan(10000);
    for (const { i, clean, type } of all) {
      const d = decide(i, allRules);
      expect(DecisionSchema.safeParse(d).success).toBe(true);
      if (d.outcome === "auto_apply" || d.outcome === "acknowledge") {
        expect(clean).toBe(true);
        if (d.ruleId === "R13") {
          expect(["confirmation", "date_change"]).toContain(type);
          slips++;
        } else {
          expect(d.ruleId).toBe("R14");
          expect(type).toBe("confirmation");
        }
        if (d.outcome === "auto_apply") applied++;
        else acknowledged++;
      }
    }
    // The grid is not vacuous: the engine does act on safe inputs.
    expect(applied).toBeGreaterThan(0);
    expect(acknowledged).toBeGreaterThan(0);
    expect(slips).toBeGreaterThan(0);
  }, 30_000);
});

describe("C14: purity", () => {
  it("C14: a frozen input works, is not modified, and repeats", () => {
    const rows = [...table, ...orderTable];
    for (const [, i, expected] of rows) {
      const copy = structuredClone(i);
      const deepFreeze = (o: unknown): void => {
        if (typeof o === "object" && o !== null) {
          Object.values(o).forEach(deepFreeze);
          Object.freeze(o);
        }
      };
      deepFreeze(i);
      expect(decide(i, allRules)).toEqual(expected);
      expect(decide(i, allRules)).toEqual(expected);
      expect(i).toEqual(copy);
    }
  });

  it("C14: reasons hold no reply text, quotes or ids", () => {
    for (const [, i] of [...table, ...orderTable]) {
      const reason = decide(i, allRules).reason;
      expect(reason).not.toMatch(/secret|part-id|PO-12345|\baccepted\b/i);
    }
  });

  it("C9: a SECRET-CAVEAT sentinel appears in no reason or change", () => {
    let withReasons = 0;
    for (const [, i] of [...table, ...orderTable, ...caveatOrder]) {
      const d = decide(withCaveat(i), allRules);
      expect(d.reason).not.toContain("SECRET");
      expect(JSON.stringify(d)).not.toContain("SECRET-CAVEAT");
      withReasons++;
    }
    for (const [, make] of caveatInputs) {
      expect(
        JSON.stringify(decide(withCaveat(make()), allRules)),
      ).not.toContain("CAVEAT");
    }
    expect(withReasons).toBeGreaterThan(40);
  });

  it("C11: a frozen input with a caveat works, is not modified, and repeats", () => {
    for (const [, make] of caveatInputs) {
      const i = withCaveat(make());
      const copy = structuredClone(i);
      const deepFreeze = (o: unknown): void => {
        if (typeof o === "object" && o !== null) {
          Object.values(o).forEach(deepFreeze);
          Object.freeze(o);
        }
      };
      deepFreeze(i);
      expect(decide(i, allRules)).toEqual(R6_CAVEAT);
      expect(decide(i, allRules)).toEqual(R6_CAVEAT);
      expect(i).toEqual(copy);
    }
  });
});

// Ordinal day covered (task ordinal-day-covered), end to end: the scan feeds
// decide(allRules).
describe("C8: an ordinal day of the old date through scan and rules", () => {
  const sentAt = "2027-02-01T10:00:00Z";
  const ctx: ResolveContext = {
    sentAt,
    timeZone: "America/Vancouver",
    uomAliases: { ea: "EA" } satisfies UomAliases,
  };
  const replyText = "deliver on 2027-03-12 instead of the 10th";

  const run = (caveat: boolean, text = replyText): Decision => {
    const l = line({ requestedDate: "2027-03-10", promisedDate: "2027-03-10" });
    const extraction: ReplyExtraction = {
      replyType: "date_change",
      replyTypeQuote: "deliver on",
      lineRef: NS_FIELD,
      quantity: NS_FIELD,
      uom: NS_FIELD,
      unitPrice: NS_FIELD,
      currency: NS_FIELD,
      priceBasis: NS_FIELD,
      promisedDate: { state: "stated", quotes: ["2027-03-12"] },
      shipDate: NS_FIELD,
      deliverySplits: [],
      acceptanceQuote: null,
      caveatQuote: caveat ? "instead of the 10th" : null,
    };
    const resolved = resolveFields(extraction, ctx);
    const uncovered = findUncoveredValues({
      texts: { newMessage: text, attachmentsText: "" },
      extraction,
      resolved,
      line: l,
      ignoredTexts: [],
      context: ctx,
    });
    return decide(
      input({
        extraction: {
          replyType: extraction.replyType,
          replyTypeQuote: extraction.replyTypeQuote,
          acceptanceQuote: null,
          caveatQuote: extraction.caveatQuote,
        },
        resolved,
        uncovered,
        line: l,
      }),
      allRules,
    );
  };

  it("C8: is no longer escalated under R6 and auto-applies under R13", () => {
    expect(run(false)).toEqual(r13("2 days", "2027-03-12"));
  });

  it("C8: the same reply with a caveat still escalates under R6", () => {
    const d = run(true);
    expect(d.outcome).toBe("escalate");
    expect(d.ruleId).toBe("R6");
  });

  it("C8: a non-matching ordinal still escalates under R6", () => {
    const d = run(false, "deliver on 2027-03-12 instead of the 11th");
    expect(d.outcome).toBe("escalate");
    expect(d.ruleId).toBe("R6");
  });

  it("C8: an extra uncovered value beside the ordinal still escalates under R6", () => {
    const d = run(false, `${replyText}, freight $99`);
    expect(d.outcome).toBe("escalate");
    expect(d.ruleId).toBe("R6");
  });
});

describe("C12: risky ordinal texts through scan and rules escalate under R6", () => {
  const ctx: ResolveContext = {
    sentAt: "2027-02-01T10:00:00Z",
    timeZone: "America/Vancouver",
    uomAliases: { ea: "EA" } satisfies UomAliases,
  };

  // No caveat is quoted, so only the uncovered-value scan can block.
  const run = (
    replyType: "date_change" | "confirmation",
    text: string,
    current: string,
    stated: string,
  ): Decision => {
    const l = line({ requestedDate: current, promisedDate: current });
    const extraction: ReplyExtraction = {
      replyType,
      replyTypeQuote: "deliver on",
      lineRef: NS_FIELD,
      quantity: NS_FIELD,
      uom: NS_FIELD,
      unitPrice: NS_FIELD,
      currency: NS_FIELD,
      priceBasis: NS_FIELD,
      promisedDate: { state: "stated", quotes: [stated] },
      shipDate: NS_FIELD,
      deliverySplits: [],
      acceptanceQuote: null,
      caveatQuote: null,
    };
    const resolved = resolveFields(extraction, ctx);
    const uncovered = findUncoveredValues({
      texts: { newMessage: text, attachmentsText: "" },
      extraction,
      resolved,
      line: l,
      ignoredTexts: [],
      context: ctx,
    });
    return decide(
      input({
        extraction: {
          replyType,
          replyTypeQuote: extraction.replyTypeQuote,
          acceptanceQuote: null,
          caveatQuote: null,
        },
        resolved,
        uncovered,
        line: l,
      }),
      allRules,
    );
  };

  const risky = [
    "balance on May the 10th",
    "balance on the 10th in May",
    "balance on the 10th, May",
    "quantity cut by a 10th",
    "rest on the 10th business day",
    "price is $10th",
    "change -10th",
    "we cannot the 10th",
    "instead of the 10th please",
    "instead of the 10th, May",
    "not the 10th shipment",
    "was the 10th of May",
    "instead of the 10th, in May",
    "instead of the 10th. Of May",
    "not the 10th, thanks. June",
    "instead of the 10th shipment",
    "instead of the 10th of May",
    "instead of the 10th, thanks. June",
  ];

  it.each(risky)("R13: a slip with %j escalates under R6", (extra) => {
    const d = run(
      "date_change",
      `deliver on 2027-03-12 ${extra}`,
      "2027-03-10",
      "2027-03-12",
    );
    expect(d.outcome).toBe("escalate");
    expect(d.ruleId).toBe("R6");
  });

  it.each(risky)("R14: a confirmation with %j escalates under R6", (extra) => {
    const d = run(
      "confirmation",
      `deliver on 2027-03-10 ${extra}`,
      "2027-03-10",
      "2027-03-10",
    );
    expect(d.outcome).toBe("escalate");
    expect(d.ruleId).toBe("R6");
  });

  it.each(["date_change", "confirmation"] as const)(
    "R13: a %s announcing a 1st shipment with a remainder escalates under R6",
    (replyType) => {
      const d = run(
        replyType,
        "1st shipment on 2027-03-03, remainder to follow",
        "2027-03-01",
        "2027-03-03",
      );
      expect(d.outcome).toBe("escalate");
      expect(d.ruleId).toBe("R6");
    },
  );

  it.each([
    "deliver on 2027-03-12 instead of the 10th",
    "deliver on 2027-03-12\ninstead  of\tthe 10th.",
    "Deliver On 2027-03-12   INSTEAD OF THE 10TH, thanks",
  ])("R13: the slip %j still auto-applies", (text) => {
    expect(run("date_change", text, "2027-03-10", "2027-03-12")).toEqual(
      r13("2 days", "2027-03-12"),
    );
  });

  it.each(["not the 10th.", "was the 10th, thanks"])(
    "R13: a slip with the dropped lead-in %j escalates under R6",
    (extra) => {
      const d = run(
        "date_change",
        `deliver on 2027-03-12 ${extra}`,
        "2027-03-10",
        "2027-03-12",
      );
      expect(d.outcome).toBe("escalate");
      expect(d.ruleId).toBe("R6");
    },
  );

  it("R14: a confirmation naming the current day after a dropped lead-in escalates under R6", () => {
    const d = run(
      "confirmation",
      "deliver on 2027-03-10, as said it was the 10th.",
      "2027-03-10",
      "2027-03-10",
    );
    expect(d.outcome).toBe("escalate");
    expect(d.ruleId).toBe("R6");
  });

  // [text, current promised date, stated promised date]
  const audit: [string, string, string][] = [
    [
      "Confirmed for 2027-03-10. Correction: not the 10th. We will call with a new date.",
      "2027-03-10",
      "2027-03-10",
    ],
    [
      "PO for 2027-03-10 received. We will deliver later instead of the 10th.",
      "2027-03-10",
      "2027-03-10",
    ],
    ["for 2027-03-10 instead of the 10th", "2027-03-10", "2027-03-10"],
    [
      "Ignore 2027-03-12, that was a typo. The correct date was the 10th.",
      "2027-03-10",
      "2027-03-12",
    ],
    [
      "The shipment on 2027-03-03 was the 1st, remainder to follow.",
      "2027-03-01",
      "2027-03-03",
    ],
    [
      "Delivery on 2027-03-03 is the final lot, not the 2nd.",
      "2027-03-02",
      "2027-03-03",
    ],
    [
      "Deliver on 2027-03-12. The rest in May, not the 10th.",
      "2027-03-10",
      "2027-03-12",
    ],
    [
      "Deliver on 2027-03-12. Balance instead of the 10th.",
      "2027-03-10",
      "2027-03-12",
    ],
    ["2027-03-12, instead of the 10th", "2027-03-10", "2027-03-12"],
    [
      "Deliver on 2027-03-12, balance 2027-03-10 instead of the 10th",
      "2027-03-10",
      "2027-03-12",
    ],
  ];

  describe.each(["date_change", "confirmation"] as const)(
    "as a %s",
    (replyType) => {
      it.each(audit)(
        "C12: %j (current %s, stated %s) escalates under R6",
        (text, current, stated) => {
          const d = run(replyType, text, current, stated);
          expect(d.outcome).toBe("escalate");
          expect(d.ruleId).toBe("R6");
        },
      );
    },
  );
});

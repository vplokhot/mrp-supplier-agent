// Criteria C1-C12 of docs/tasks/domain-contracts.md.
import { describe, expect, expectTypeOf, it } from "vitest";
import {
  AuditActionSchema,
  AuditEntrySchema,
  DemandItemSchema,
  PoLineSchema,
  ProposedChangeSchema,
  ReasonCodeSchema,
  ReplySchema,
  ReviewItemSchema,
  RuleIdSchema,
  SupplierSchema,
  UomCodeSchema,
  type AuditAction,
  type AuditEntry,
  type DemandItem,
  type PoLine,
  type ProposedChange,
  type ReasonCode,
  type Reply,
  type ReviewItem,
  type RuleId,
  type Supplier,
  type UomCode,
} from "./index.js";

// ---------------------------------------------------------------------------
// Fixtures: every one of these is valid.
// ---------------------------------------------------------------------------

const supplier: Supplier = {
  id: "sup-1",
  name: "Acme Fasteners",
  emailAddresses: ["orders@acme.example"],
  emailDomains: ["acme.example"],
};

const poLine: PoLine = {
  id: "line-1",
  poNumber: "PO-12345",
  lineNumber: 1,
  supplierId: "sup-1",
  partId: "part-1",
  quantity: 100,
  uom: "EA",
  unitPrice: 1250,
  currency: "CAD",
  requestedDate: "2027-02-01",
  promisedDate: "2027-02-03",
  status: "confirmed",
  lastAppliedReplyAt: "2027-01-10T09:30:00-08:00",
  version: 3,
};

const poLineNulls: PoLine = {
  ...poLine,
  promisedDate: null,
  status: "open",
  lastAppliedReplyAt: null,
};

const reply: Reply = {
  id: "<msg-1@acme.example>",
  sender: "orders@acme.example",
  sentAt: "2027-01-12T10:15:00-08:00",
  subject: "Re: PO-12345",
  newMessage: "Confirmed, thanks.",
  attachmentsText: "Order acknowledgement",
  foundPoNumbers: [{ number: "PO-12345", kind: "labelled" }],
  forwarded: false,
  quoteRemoval: "clean",
  status: "pending",
};

// A file with missing headers is still stored, escalated.
const replyNulls: Reply = {
  ...reply,
  sender: null,
  sentAt: null,
  subject: null,
  foundPoNumbers: [],
  status: "escalated",
};

const demandItem: DemandItem = {
  workOrderId: "wo-1",
  status: "open",
  partId: "part-1",
  quantityNeeded: 25,
  uom: "EA",
  needDate: "2027-02-10",
  salesOrderId: "so-1",
};

const demandItemNulls: DemandItem = { ...demandItem, salesOrderId: null };

const proposedChange: ProposedChange = {
  quantity: 120,
  uom: "EA",
  unitPrice: 1300,
  promisedDate: "2027-02-08",
};

const reviewItem: ReviewItem = {
  id: "ri-1",
  replyId: "<msg-1@acme.example>",
  source: "rules",
  ruleId: "R7",
  reasonCode: "rule",
  poLineId: "line-1",
  poLineVersion: 3,
  matchCandidates: ["line-1"],
  proposedChange: { unitPrice: 1300 },
  agentSummary: "Supplier states a new price.",
  status: "pending",
  decidedBy: null,
  decidedAt: null,
};

const reviewItemNulls: ReviewItem = {
  ...reviewItem,
  source: "ingest",
  ruleId: null,
  reasonCode: "missing_headers",
  poLineId: null,
  poLineVersion: null,
  matchCandidates: [],
  proposedChange: null,
  agentSummary: null,
};

const reviewItemApproved: ReviewItem = {
  ...reviewItem,
  status: "approved",
  decidedBy: "Dana Buyer",
  decidedAt: "2027-01-13T08:00:00-08:00",
};

const auditEntry: AuditEntry = {
  id: "audit-1",
  timestamp: "2027-01-12T10:20:00-08:00",
  action: "auto_apply",
  actor: "system",
  replyId: "<msg-1@acme.example>",
  reviewItemId: "ri-1",
  poLineId: "line-1",
  ruleId: "R13",
  reasonCode: "rule",
  reason: "R13: promised date is 2 days later.",
  before: poLine,
  after: { ...poLine, promisedDate: "2027-02-05", version: 4 },
};

const auditEntryNulls: AuditEntry = {
  ...auditEntry,
  action: "set_aside",
  reviewItemId: null,
  poLineId: null,
  ruleId: null,
  reasonCode: "missing_headers",
  before: null,
  after: null,
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

interface Parser {
  safeParse: (input: unknown) => { success: boolean; data?: unknown };
}

type Check = (value: unknown) => boolean;

const accepts = (schema: Parser, input: unknown): boolean =>
  schema.safeParse(input).success;

const without = (input: object, key: string): Record<string, unknown> =>
  Object.fromEntries(Object.entries(input).filter(([name]) => name !== key));

// Sets one field of a valid fixture and reports whether it still parses.
const field =
  (schema: () => Parser, base: object, key: string): Check =>
  (value) =>
    accepts(schema(), { ...base, [key]: value });

const asReply = (overrides: object): boolean =>
  accepts(ReplySchema, { ...reply, ...overrides });

const asReviewItem = (overrides: object): boolean =>
  accepts(ReviewItemSchema, { ...reviewItem, ...overrides });

const asAuditEntry = (overrides: object): boolean =>
  accepts(AuditEntrySchema, { ...auditEntry, ...overrides });

const RULE_IDS = [
  "R1",
  "R2",
  "R3",
  "R4",
  "R5",
  "R6",
  "R7",
  "R8",
  "R9",
  "R10",
  "R11",
  "R12",
  "R13",
  "R14",
  "R15",
] as const;

const REASON_CODES = [
  "rule",
  "missing_headers",
  "no_content",
  "extraction_invalid",
  "agent_incomplete",
  "agent_cannot_extract",
  "agent_other",
  "buyer_sent_to_review",
] as const;

const AUDIT_ACTIONS = [
  "auto_apply",
  "acknowledge",
  "escalate",
  "set_aside",
  "send_to_review",
  "approve",
  "reject",
  "mark_stale",
  "reprocess",
] as const;

const UOM_CODES = ["EA", "M", "KG"] as const;

// ---------------------------------------------------------------------------
// C1
// ---------------------------------------------------------------------------

describe("C1: exports", () => {
  it.each<[string, () => Parser]>([
    ["SupplierSchema", () => SupplierSchema],
    ["PoLineSchema", () => PoLineSchema],
    ["ReplySchema", () => ReplySchema],
    ["DemandItemSchema", () => DemandItemSchema],
    ["ProposedChangeSchema", () => ProposedChangeSchema],
    ["ReviewItemSchema", () => ReviewItemSchema],
    ["AuditEntrySchema", () => AuditEntrySchema],
    ["RuleIdSchema", () => RuleIdSchema],
    ["ReasonCodeSchema", () => ReasonCodeSchema],
    ["AuditActionSchema", () => AuditActionSchema],
    ["UomCodeSchema", () => UomCodeSchema],
  ])("C1: exports %s as a zod schema", (_name, schema) => {
    expect(typeof schema().safeParse).toBe("function");
  });

  it.each<[string, () => Parser, unknown]>([
    ["Supplier", () => SupplierSchema, supplier],
    ["PoLine", () => PoLineSchema, poLine],
    ["PoLine with nulls", () => PoLineSchema, poLineNulls],
    ["Reply", () => ReplySchema, reply],
    ["Reply with nulls", () => ReplySchema, replyNulls],
    ["DemandItem", () => DemandItemSchema, demandItem],
    ["DemandItem with nulls", () => DemandItemSchema, demandItemNulls],
    ["ProposedChange", () => ProposedChangeSchema, proposedChange],
    ["ReviewItem", () => ReviewItemSchema, reviewItem],
    ["ReviewItem with nulls", () => ReviewItemSchema, reviewItemNulls],
    ["ReviewItem approved", () => ReviewItemSchema, reviewItemApproved],
    ["AuditEntry", () => AuditEntrySchema, auditEntry],
    ["AuditEntry with nulls", () => AuditEntrySchema, auditEntryNulls],
  ])(
    "C1: a valid %s parses to the same values",
    (_name, schema, input: unknown) => {
      const result = schema().safeParse(input);
      expect(result.success).toBe(true);
      expect(result.data).toEqual(input);
    },
  );

  it("C1: exports types inferred from the object schemas", () => {
    expectTypeOf<Supplier>().toEqualTypeOf<
      ReturnType<typeof SupplierSchema.parse>
    >();
    expectTypeOf<PoLine>().toEqualTypeOf<
      ReturnType<typeof PoLineSchema.parse>
    >();
    expectTypeOf<Reply>().toEqualTypeOf<ReturnType<typeof ReplySchema.parse>>();
    expectTypeOf<DemandItem>().toEqualTypeOf<
      ReturnType<typeof DemandItemSchema.parse>
    >();
    expectTypeOf<ProposedChange>().toEqualTypeOf<
      ReturnType<typeof ProposedChangeSchema.parse>
    >();
    expectTypeOf<ReviewItem>().toEqualTypeOf<
      ReturnType<typeof ReviewItemSchema.parse>
    >();
    expectTypeOf<AuditEntry>().toEqualTypeOf<
      ReturnType<typeof AuditEntrySchema.parse>
    >();
    expectTypeOf<PoLine["promisedDate"]>().toEqualTypeOf<string | null>();
    expectTypeOf<PoLine["quantity"]>().toEqualTypeOf<number>();
    expectTypeOf<Reply["sender"]>().toEqualTypeOf<string | null>();
    expect(PoLineSchema).toBeDefined();
  });

  it("C1: exports types for rule ids, reason codes, actions and UoM codes", () => {
    expectTypeOf<RuleId>().toEqualTypeOf<(typeof RULE_IDS)[number]>();
    expectTypeOf<ReasonCode>().toEqualTypeOf<(typeof REASON_CODES)[number]>();
    expectTypeOf<AuditAction>().toEqualTypeOf<(typeof AUDIT_ACTIONS)[number]>();
    expectTypeOf<UomCode>().toEqualTypeOf<(typeof UOM_CODES)[number]>();
    expect(UomCodeSchema).toBeDefined();
  });
});

// ---------------------------------------------------------------------------
// C2
// ---------------------------------------------------------------------------

type ObjectCase = [string, () => Parser, object];

const objectCases: ObjectCase[] = [
  ["Supplier", () => SupplierSchema, supplier],
  ["PoLine", () => PoLineSchema, poLine],
  ["PoLine (nulls)", () => PoLineSchema, poLineNulls],
  ["Reply", () => ReplySchema, reply],
  ["Reply (nulls)", () => ReplySchema, replyNulls],
  ["DemandItem", () => DemandItemSchema, demandItem],
  ["DemandItem (nulls)", () => DemandItemSchema, demandItemNulls],
  ["ReviewItem", () => ReviewItemSchema, reviewItem],
  ["ReviewItem (nulls)", () => ReviewItemSchema, reviewItemNulls],
  ["AuditEntry", () => AuditEntrySchema, auditEntry],
  ["AuditEntry (nulls)", () => AuditEntrySchema, auditEntryNulls],
];

describe.each(objectCases)("C2: %s keys", (_name, schema, fixture) => {
  it.each(Object.keys(fixture))("C2: rejects a missing %s", (key) => {
    expect(accepts(schema(), fixture)).toBe(true);
    expect(accepts(schema(), without(fixture, key))).toBe(false);
  });

  it.each(Object.keys(fixture))("C2: rejects %s set to undefined", (key) => {
    expect(accepts(schema(), { ...fixture, [key]: undefined })).toBe(false);
  });

  it.each(["extra", "notes", "ID"])("C2: rejects the unknown key %s", (key) => {
    expect(accepts(schema(), { ...fixture, [key]: "x" })).toBe(false);
  });
});

describe("C2: strictness", () => {
  it.each<[string, () => Parser, object, string[]]>([
    ["Supplier", () => SupplierSchema, supplier, []],
    [
      "PoLine",
      () => PoLineSchema,
      poLine,
      ["promisedDate", "lastAppliedReplyAt"],
    ],
    // replyNulls is escalated, so sender and sentAt may be null there.
    ["Reply", () => ReplySchema, replyNulls, ["sender", "sentAt", "subject"]],
    ["DemandItem", () => DemandItemSchema, demandItem, ["salesOrderId"]],
    [
      "ReviewItem",
      () => ReviewItemSchema,
      reviewItemNulls,
      [
        "ruleId",
        "poLineId",
        "poLineVersion",
        "proposedChange",
        "agentSummary",
        "decidedBy",
        "decidedAt",
      ],
    ],
    [
      "AuditEntry",
      () => AuditEntrySchema,
      auditEntryNulls,
      ["reviewItemId", "poLineId", "ruleId", "before", "after"],
    ],
  ])(
    "C2: %s rejects null in every non-nullable field",
    (_name, schema, fixture, nullable) => {
      expect(accepts(schema(), fixture)).toBe(true);
      const acceptedNull = Object.keys(fixture)
        .filter((key) => !nullable.includes(key))
        .filter((key) => accepts(schema(), { ...fixture, [key]: null }));
      expect(acceptedNull).toEqual([]);
    },
  );

  it.each(["currency", "status", "price", "unitprice", "requestedDate"])(
    "C2: ProposedChange rejects the unknown key %s beside a valid change",
    (key) => {
      expect(
        accepts(ProposedChangeSchema, { unitPrice: 1300, [key]: "USD" }),
      ).toBe(false);
    },
  );

  it("C2: rejects a currency smuggled into a ReviewItem proposed change", () => {
    expect(
      asReviewItem({
        proposedChange: { unitPrice: 1300, currency: "USD" },
      }),
    ).toBe(false);
  });

  it.each(["before", "after"] as const)(
    "C2: rejects an unknown or missing key inside AuditEntry %s",
    (side) => {
      expect(asAuditEntry({ [side]: { ...poLine, extra: 1 } })).toBe(false);
      expect(asAuditEntry({ [side]: without(poLine, "version") })).toBe(false);
      expect(asAuditEntry({ [side]: without(poLine, "promisedDate") })).toBe(
        false,
      );
    },
  );

  it.each<[string, () => Parser]>([
    ["Supplier", () => SupplierSchema],
    ["PoLine", () => PoLineSchema],
    ["Reply", () => ReplySchema],
    ["DemandItem", () => DemandItemSchema],
    ["ProposedChange", () => ProposedChangeSchema],
    ["ReviewItem", () => ReviewItemSchema],
    ["AuditEntry", () => AuditEntrySchema],
  ])("C2: %s rejects non-objects", (_name, schema) => {
    for (const input of [null, undefined, "x", 1, true, []]) {
      expect(accepts(schema(), input)).toBe(false);
    }
  });
});

// ---------------------------------------------------------------------------
// C3: business dates
// ---------------------------------------------------------------------------

const dateFields: [string, Check][] = [
  ["PoLine.requestedDate", field(() => PoLineSchema, poLine, "requestedDate")],
  ["PoLine.promisedDate", field(() => PoLineSchema, poLine, "promisedDate")],
  [
    "DemandItem.needDate",
    field(() => DemandItemSchema, demandItem, "needDate"),
  ],
  [
    "ProposedChange.promisedDate",
    field(() => ProposedChangeSchema, proposedChange, "promisedDate"),
  ],
];

describe.each(dateFields)("C3: %s", (_name, check) => {
  it.each([
    "2027-02-03",
    "2027-01-31",
    "2027-02-28",
    "2027-12-31",
    "2028-02-29",
    "2000-02-29",
  ])("C3: accepts %s", (value) => {
    expect(check(value)).toBe(true);
  });

  it.each<[string, unknown]>([
    ["30 February", "2027-02-30"],
    ["29 February in a common year", "2027-02-29"],
    ["29 February 2100", "2100-02-29"],
    ["31 April", "2027-04-31"],
    ["month 13", "2027-13-01"],
    ["month 00", "2027-00-10"],
    ["day 00", "2027-01-00"],
    ["day 32", "2027-01-32"],
    ["unpadded", "2027-2-3"],
    ["unpadded day", "2027-02-3"],
    ["two-digit year", "27-02-03"],
    ["expanded year", "+002027-02-03"],
    ["no separators", "20270203"],
    ["slashes", "2027/02/03"],
    ["day first", "03-02-2027"],
    ["month name", "Feb 3, 2027"],
    ["date-time with Z", "2027-02-03T00:00:00Z"],
    ["date-time with offset", "2027-02-03T00:00:00-08:00"],
    ["local date-time", "2027-02-03T00:00:00"],
    ["date with Z", "2027-02-03Z"],
    ["leading space", " 2027-02-03"],
    ["trailing space", "2027-02-03 "],
    ["trailing newline", "2027-02-03\n"],
    ["full-width digit", "2027-02-0３"],
    ["empty string", ""],
    ["number", 20270203],
    ["Date object", new Date("2027-02-03")],
  ])("C3: rejects %s", (_label, value) => {
    expect(check(value)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// C4: event times
// ---------------------------------------------------------------------------

const timeFields: [string, Check][] = [
  ["Reply.sentAt", field(() => ReplySchema, reply, "sentAt")],
  [
    "PoLine.lastAppliedReplyAt",
    field(() => PoLineSchema, poLine, "lastAppliedReplyAt"),
  ],
  [
    "ReviewItem.decidedAt",
    field(() => ReviewItemSchema, reviewItemApproved, "decidedAt"),
  ],
  [
    "AuditEntry.timestamp",
    field(() => AuditEntrySchema, auditEntry, "timestamp"),
  ],
];

describe.each(timeFields)("C4: %s", (_name, check) => {
  it.each([
    "2027-02-03T10:15:00Z",
    "2027-02-03T10:15:00-08:00",
    "2027-02-03T10:15:00+05:30",
    "2027-02-03T10:15:00+00:00",
    "2027-02-03T10:15:00.123Z",
    "2028-02-29T23:59:59-07:00",
  ])("C4: accepts %s", (value) => {
    expect(check(value)).toBe(true);
  });

  it.each<[string, unknown]>([
    ["no offset", "2027-02-03T10:15:00"],
    ["date only", "2027-02-03"],
    ["date with offset only", "2027-02-03-08:00"],
    ["space instead of T", "2027-02-03 10:15:00Z"],
    ["impossible date", "2027-02-30T10:15:00Z"],
    ["hour 25", "2027-02-03T25:00:00Z"],
    ["minute 60", "2027-02-03T10:60:00Z"],
    ["offset out of range", "2027-02-03T10:15:00+25:00"],
    ["zone name", "2027-02-03T10:15:00 PST"],
    ["email header form", "Wed, 3 Feb 2027 10:15:00 -0800"],
    ["trailing text", "2027-02-03T10:15:00Z "],
    ["empty string", ""],
    ["epoch number", 1801649700000],
    ["Date object", new Date("2027-02-03T10:15:00Z")],
  ])("C4: rejects %s", (_label, value) => {
    expect(check(value)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// C5: unit price and currency
// ---------------------------------------------------------------------------

const priceFields: [string, Check][] = [
  ["PoLine.unitPrice", field(() => PoLineSchema, poLine, "unitPrice")],
  [
    "ProposedChange.unitPrice",
    field(() => ProposedChangeSchema, proposedChange, "unitPrice"),
  ],
];

describe.each(priceFields)("C5: %s", (_name, check) => {
  it.each([0, 1, 1250, Number.MAX_SAFE_INTEGER])("C5: accepts %s", (value) => {
    expect(check(value)).toBe(true);
  });

  it.each<[string, unknown]>([
    ["-1", -1],
    ["dollars as a decimal", 12.5],
    ["half a cent", 0.5],
    ["a fraction of a cent", 1250.0001],
    ["2^53", 2 ** 53],
    ["Infinity", Infinity],
    ["NaN", NaN],
    ["a numeric string", "1250"],
    ["a bigint", 1250n],
  ])("C5: rejects %s", (_label, value) => {
    expect(check(value)).toBe(false);
  });
});

describe("C5: PoLine.currency", () => {
  const check = field(() => PoLineSchema, poLine, "currency");

  it.each(["CAD", "USD", "EUR"])("C5: accepts %s", (value) => {
    expect(check(value)).toBe(true);
  });

  it.each([
    "cad",
    "Cad",
    "CA",
    "CADD",
    "C$",
    "CA$",
    "$",
    "C4D",
    "123",
    " CAD",
    "CAD ",
    "CAD\n",
    "ÇAD",
    "",
  ])("C5: rejects %j", (value) => {
    expect(check(value)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// C6: quantities
// ---------------------------------------------------------------------------

const quantityFields: [string, Check][] = [
  ["PoLine.quantity", field(() => PoLineSchema, poLine, "quantity")],
  [
    "DemandItem.quantityNeeded",
    field(() => DemandItemSchema, demandItem, "quantityNeeded"),
  ],
  [
    "ProposedChange.quantity",
    field(() => ProposedChangeSchema, proposedChange, "quantity"),
  ],
];

describe.each(quantityFields)("C6: %s", (_name, check) => {
  it.each([1, 100, 0.5, 2.75, 0.000001])("C6: accepts %s", (value) => {
    expect(check(value)).toBe(true);
  });

  it.each<[string, unknown]>([
    ["0", 0],
    ["-0", -0],
    ["-1", -1],
    ["-0.5", -0.5],
    ["NaN", NaN],
    ["Infinity", Infinity],
    ["-Infinity", -Infinity],
    ["a numeric string", "10"],
    ["a boolean", true],
  ])("C6: rejects %s", (_label, value) => {
    expect(check(value)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// C7: ids and PO numbers
// ---------------------------------------------------------------------------

const idFields: [string, Check][] = [
  ["Supplier.id", field(() => SupplierSchema, supplier, "id")],
  ["PoLine.id", field(() => PoLineSchema, poLine, "id")],
  ["PoLine.poNumber", field(() => PoLineSchema, poLine, "poNumber")],
  ["PoLine.supplierId", field(() => PoLineSchema, poLine, "supplierId")],
  ["PoLine.partId", field(() => PoLineSchema, poLine, "partId")],
  ["Reply.id", field(() => ReplySchema, reply, "id")],
  [
    "Reply.foundPoNumbers[].number",
    (value) =>
      asReply({ foundPoNumbers: [{ number: value, kind: "labelled" }] }),
  ],
  [
    "DemandItem.workOrderId",
    field(() => DemandItemSchema, demandItem, "workOrderId"),
  ],
  ["DemandItem.partId", field(() => DemandItemSchema, demandItem, "partId")],
  [
    "DemandItem.salesOrderId",
    field(() => DemandItemSchema, demandItem, "salesOrderId"),
  ],
  ["ReviewItem.id", field(() => ReviewItemSchema, reviewItem, "id")],
  ["ReviewItem.replyId", field(() => ReviewItemSchema, reviewItem, "replyId")],
  [
    "ReviewItem.poLineId",
    field(() => ReviewItemSchema, reviewItem, "poLineId"),
  ],
  [
    "ReviewItem.matchCandidates[]",
    (value) => asReviewItem({ matchCandidates: ["line-1", value] }),
  ],
  ["AuditEntry.id", field(() => AuditEntrySchema, auditEntry, "id")],
  ["AuditEntry.replyId", field(() => AuditEntrySchema, auditEntry, "replyId")],
  [
    "AuditEntry.reviewItemId",
    field(() => AuditEntrySchema, auditEntry, "reviewItemId"),
  ],
  [
    "AuditEntry.poLineId",
    field(() => AuditEntrySchema, auditEntry, "poLineId"),
  ],
];

describe.each(idFields)("C7: %s", (_name, check) => {
  it("C7: accepts a non-empty string", () => {
    expect(check("abc-1")).toBe(true);
  });

  it("C7: rejects an empty string", () => {
    expect(check("")).toBe(false);
  });

  it("C7: rejects a number", () => {
    expect(check(12345)).toBe(false);
  });
});

describe("C7: PO number format is not checked", () => {
  it.each(["PO-12345", "12345", "12345-1", "4500/AB-7", "X"])(
    "C7: accepts %s on a line and on a reply",
    (number) => {
      expect(accepts(PoLineSchema, { ...poLine, poNumber: number })).toBe(true);
      expect(asReply({ foundPoNumbers: [{ number, kind: "bare" }] })).toBe(
        true,
      );
    },
  );
});

// ---------------------------------------------------------------------------
// C8: enumerated fields
// ---------------------------------------------------------------------------

// Spellings near a valid value. None of them may be accepted.
const nearMisses = (values: readonly string[]): string[] => [
  ...new Set(
    values.flatMap((value) =>
      [
        value.toLowerCase(),
        value.toUpperCase(),
        ` ${value}`,
        `${value} `,
        `${value}\n`,
        `${value}x`,
      ].filter((variant) => !values.includes(variant)),
    ),
  ),
];

const decided = (status: unknown): object =>
  status === "pending"
    ? { status, decidedBy: null, decidedAt: null }
    : {
        status,
        decidedBy: "Dana Buyer",
        decidedAt: "2027-01-13T08:00:00-08:00",
      };

const ruleFor = (reasonCode: unknown): object => ({
  reasonCode,
  ruleId: reasonCode === "rule" ? "R7" : null,
});

interface EnumCase {
  name: string;
  check: Check;
  values: readonly string[];
  others: string[];
}

const enumCases: EnumCase[] = [
  {
    name: "PoLine.status",
    check: field(() => PoLineSchema, poLine, "status"),
    values: ["open", "confirmed", "closed"],
    others: ["cancelled", "pending", "received"],
  },
  {
    name: "Reply.status",
    check: field(() => ReplySchema, reply, "status"),
    values: [
      "pending",
      "auto_applied",
      "acknowledged",
      "escalated",
      "set_aside",
    ],
    others: ["auto_apply", "acknowledge", "escalate", "approved"],
  },
  {
    name: "Reply.quoteRemoval",
    check: field(() => ReplySchema, reply, "quoteRemoval"),
    values: ["clean", "uncertain"],
    others: ["dirty", "unknown", "none"],
  },
  {
    name: "DemandItem.status",
    check: field(() => DemandItemSchema, demandItem, "status"),
    values: ["open", "released", "completed", "cancelled"],
    others: ["closed", "confirmed", "canceled"],
  },
  {
    name: "ReviewItem.source",
    check: field(() => ReviewItemSchema, reviewItem, "source"),
    values: ["rules", "agent", "ingest", "buyer"],
    others: ["rule", "system", "write"],
  },
  {
    name: "ReviewItem.status",
    check: (status) => asReviewItem(decided(status)),
    values: ["pending", "approved", "rejected", "stale", "superseded"],
    others: ["approve", "reject", "closed", "open"],
  },
  {
    name: "AuditActionSchema",
    check: (value) => accepts(AuditActionSchema, value),
    values: AUDIT_ACTIONS,
    others: ["auto_applied", "approved", "ingest", "delete"],
  },
  {
    name: "AuditEntry.action",
    check: field(() => AuditEntrySchema, auditEntry, "action"),
    values: AUDIT_ACTIONS,
    others: ["auto_applied", "approved", "ingest", "delete"],
  },
  {
    name: "ReasonCodeSchema",
    check: (value) => accepts(ReasonCodeSchema, value),
    values: REASON_CODES,
    others: ["R7", "other", "agent_error"],
  },
  {
    name: "ReviewItem.reasonCode",
    check: (reasonCode) => asReviewItem(ruleFor(reasonCode)),
    values: REASON_CODES,
    others: ["R7", "other", "agent_error"],
  },
  {
    name: "AuditEntry.reasonCode",
    check: field(() => AuditEntrySchema, auditEntry, "reasonCode"),
    values: REASON_CODES,
    others: ["R7", "other", "agent_error"],
  },
  {
    name: "RuleIdSchema",
    check: (value) => accepts(RuleIdSchema, value),
    values: RULE_IDS,
    others: ["R0", "R16", "R01", "R7a", "7", "rule"],
  },
  {
    name: "ReviewItem.ruleId",
    check: field(() => ReviewItemSchema, reviewItem, "ruleId"),
    values: RULE_IDS,
    others: ["R0", "R16", "R01", "R7a", "7", "rule"],
  },
  {
    name: "AuditEntry.ruleId",
    check: field(() => AuditEntrySchema, auditEntry, "ruleId"),
    values: RULE_IDS,
    others: ["R0", "R16", "R01", "R7a", "7", "rule"],
  },
  {
    name: "UomCodeSchema",
    check: (value) => accepts(UomCodeSchema, value),
    values: UOM_CODES,
    others: ["pcs", "PCS", "each", "LB", "FT", "BOX"],
  },
  {
    name: "PoLine.uom",
    check: field(() => PoLineSchema, poLine, "uom"),
    values: UOM_CODES,
    others: ["pcs", "PCS", "each", "LB", "FT", "BOX"],
  },
  {
    name: "DemandItem.uom",
    check: field(() => DemandItemSchema, demandItem, "uom"),
    values: UOM_CODES,
    others: ["pcs", "PCS", "each", "LB", "FT", "BOX"],
  },
  {
    name: "ProposedChange.uom",
    check: field(() => ProposedChangeSchema, proposedChange, "uom"),
    values: UOM_CODES,
    others: ["pcs", "PCS", "each", "LB", "FT", "BOX"],
  },
];

describe.each(enumCases)("C8: $name", ({ check, values, others }) => {
  it.each(values)("C8: accepts %s", (value) => {
    expect(check(value)).toBe(true);
  });

  it.each([...nearMisses(values), ...others, ""])("C8: rejects %j", (value) => {
    expect(check(value)).toBe(false);
  });

  it("C8: rejects non-strings", () => {
    expect(check(1)).toBe(false);
    expect(check(true)).toBe(false);
    expect(check([values[0]])).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Decisions: nullable reply headers
// ---------------------------------------------------------------------------

describe("C2: Reply headers by status (approved decision)", () => {
  it.each(["pending", "auto_applied", "acknowledged"])(
    "C2: a %s reply must have a sender and a sent time",
    (status) => {
      expect(asReply({ status })).toBe(true);
      expect(asReply({ status, sender: null })).toBe(false);
      expect(asReply({ status, sentAt: null })).toBe(false);
      expect(asReply({ status, sender: null, sentAt: null })).toBe(false);
    },
  );

  it.each(["pending", "auto_applied", "acknowledged"])(
    "C2: a %s reply may have a null subject",
    (status) => {
      expect(asReply({ status, subject: null })).toBe(true);
    },
  );

  it.each(["escalated", "set_aside"])(
    "C2: a %s reply may have null sender, sent time and subject",
    (status) => {
      expect(
        asReply({ status, sender: null, sentAt: null, subject: null }),
      ).toBe(true);
    },
  );
});

// ---------------------------------------------------------------------------
// C9
// ---------------------------------------------------------------------------

describe("C9: Reply.foundPoNumbers", () => {
  it.each<[string, unknown]>([
    ["no entries", []],
    ["a labelled number", [{ number: "PO-12345", kind: "labelled" }]],
    ["a bare number", [{ number: "PO-12345", kind: "bare" }]],
    [
      "two numbers",
      [
        { number: "PO-12345", kind: "labelled" },
        { number: "PO-67890", kind: "bare" },
      ],
    ],
  ])("C9: accepts %s", (_label, foundPoNumbers) => {
    expect(asReply({ foundPoNumbers })).toBe(true);
  });

  it.each<[string, unknown]>([
    ["a plain string entry", ["PO-12345"]],
    ["a missing kind", [{ number: "PO-12345" }]],
    ["a missing number", [{ kind: "bare" }]],
    ["a null kind", [{ number: "PO-12345", kind: null }]],
    ["another kind", [{ number: "PO-12345", kind: "quoted" }]],
    ["a capitalised kind", [{ number: "PO-12345", kind: "Labelled" }]],
    ["an unknown key", [{ number: "PO-12345", kind: "bare", line: 1 }]],
    ["a single object", { number: "PO-12345", kind: "bare" }],
    [
      "one bad entry after a good one",
      [
        { number: "PO-12345", kind: "labelled" },
        { number: "PO-67890", kind: "guess" },
      ],
    ],
  ])("C9: rejects %s", (_label, foundPoNumbers) => {
    expect(asReply({ foundPoNumbers })).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// C10
// ---------------------------------------------------------------------------

describe("C10: ProposedChange", () => {
  it.each<[string, ProposedChange]>([
    ["only quantity", { quantity: 5 }],
    ["only uom", { uom: "KG" }],
    ["only unitPrice", { unitPrice: 0 }],
    ["only promisedDate", { promisedDate: "2027-02-08" }],
    ["two values", { quantity: 5, promisedDate: "2027-02-08" }],
    ["all four values", proposedChange],
  ])("C10: accepts %s", (_label, change) => {
    expect(accepts(ProposedChangeSchema, change)).toBe(true);
    expect(asReviewItem({ proposedChange: change })).toBe(true);
  });

  it.each<[string, unknown]>([
    ["an empty object", {}],
    ["only an undefined quantity", { quantity: undefined }],
    [
      "all four undefined",
      {
        quantity: undefined,
        uom: undefined,
        unitPrice: undefined,
        promisedDate: undefined,
      },
    ],
    ["only a null quantity", { quantity: null }],
    ["only a null promisedDate", { promisedDate: null }],
    ["only a currency", { currency: "USD" }],
    ["only an unknown key", { status: "confirmed" }],
    ["one good and one bad value", { quantity: 5, unitPrice: -1 }],
  ])("C10: rejects %s", (_label, change) => {
    expect(accepts(ProposedChangeSchema, change)).toBe(false);
    expect(asReviewItem({ proposedChange: change })).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// C11
// ---------------------------------------------------------------------------

const AT = "2027-01-13T08:00:00-08:00";
const BY = "Dana Buyer";

describe("C11: ReviewItem consistency", () => {
  it.each(RULE_IDS)(
    "C11: rejects ruleId %s with any reason code but rule",
    (ruleId) => {
      expect(asReviewItem({ ruleId, reasonCode: "rule" })).toBe(true);
      for (const reasonCode of REASON_CODES.filter((c) => c !== "rule")) {
        expect(asReviewItem({ ruleId, reasonCode })).toBe(false);
      }
    },
  );

  it("C11: rejects reason code rule without a ruleId", () => {
    expect(asReviewItem({ ruleId: null, reasonCode: "rule" })).toBe(false);
  });

  it.each(REASON_CODES.filter((c) => c !== "rule"))(
    "C11: accepts reason code %s without a ruleId",
    (reasonCode) => {
      expect(asReviewItem({ ruleId: null, reasonCode })).toBe(true);
    },
  );

  it("C11: accepts a rule item with no matched line", () => {
    expect(
      asReviewItem({
        ruleId: "R2",
        poLineId: null,
        poLineVersion: null,
        matchCandidates: [],
        proposedChange: null,
      }),
    ).toBe(true);
  });

  it("C11: accepts a matched line with no proposed change", () => {
    expect(asReviewItem({ proposedChange: null })).toBe(true);
  });

  it("C11: rejects a poLineId without a poLineVersion", () => {
    expect(asReviewItem({ poLineVersion: null })).toBe(false);
    expect(asReviewItem({ poLineVersion: null, proposedChange: null })).toBe(
      false,
    );
  });

  it("C11: rejects a poLineVersion without a poLineId", () => {
    expect(asReviewItem({ poLineId: null, proposedChange: null })).toBe(false);
  });

  it("C11: rejects a proposed change without a poLineId", () => {
    expect(asReviewItem({ poLineId: null, poLineVersion: null })).toBe(false);
  });

  it("C11: match candidates do not stand in for a poLineId", () => {
    expect(
      asReviewItem({
        poLineId: null,
        poLineVersion: null,
        matchCandidates: ["line-1", "line-2"],
      }),
    ).toBe(false);
  });

  it.each<[string, string | null, string | null]>([
    ["decidedBy", BY, null],
    ["decidedAt", null, AT],
    ["decidedBy and decidedAt", BY, AT],
  ])("C11: rejects a pending item with %s", (_label, decidedBy, decidedAt) => {
    expect(asReviewItem({ status: "pending", decidedBy, decidedAt })).toBe(
      false,
    );
  });

  describe.each(["approved", "rejected"])("C11: %s items", (status) => {
    it("C11: accepts both decidedBy and decidedAt", () => {
      expect(asReviewItem({ status, decidedBy: BY, decidedAt: AT })).toBe(true);
    });

    it.each<[string, string | null, string | null]>([
      ["decidedBy", null, AT],
      ["decidedAt", BY, null],
      ["decidedBy or decidedAt", null, null],
    ])("C11: rejects an item without %s", (_label, decidedBy, decidedAt) => {
      expect(asReviewItem({ status, decidedBy, decidedAt })).toBe(false);
    });
  });

  it.each(["stale", "superseded"])(
    "C11: accepts a %s item with no decision recorded",
    (status) => {
      expect(asReviewItem({ status, decidedBy: null, decidedAt: null })).toBe(
        true,
      );
    },
  );
});

// ---------------------------------------------------------------------------
// C12
// ---------------------------------------------------------------------------

describe("C12: AuditEntry before and after", () => {
  it("C12: accepts a line with both before and after", () => {
    expect(asAuditEntry({})).toBe(true);
  });

  it("C12: accepts before equal to after (record-only action on a line)", () => {
    expect(asAuditEntry({ before: poLine, after: poLine })).toBe(true);
  });

  it("C12: accepts no line with null before and after", () => {
    expect(asAuditEntry({ poLineId: null, before: null, after: null })).toBe(
      true,
    );
  });

  it.each<[string, string | null, PoLine | null, PoLine | null]>([
    ["a line with no before", "line-1", null, poLine],
    ["a line with no after", "line-1", poLine, null],
    ["a line with neither", "line-1", null, null],
    ["no line but a before", null, poLine, null],
    ["no line but an after", null, null, poLine],
    ["no line but both", null, poLine, poLine],
  ])("C12: rejects %s", (_label, poLineId, before, after) => {
    expect(asAuditEntry({ poLineId, before, after })).toBe(false);
  });

  it.each<[string, unknown]>([
    ["an empty object", {}],
    ["a partial line", { promisedDate: "2027-02-05" }],
    ["a negative price", { ...poLine, unitPrice: -1 }],
    ["an impossible date", { ...poLine, promisedDate: "2027-02-30" }],
    ["an unknown unit", { ...poLine, uom: "LB" }],
    ["a line id string", "line-1"],
  ])("C12: rejects %s as before or after", (_label, value) => {
    expect(asAuditEntry({ before: value })).toBe(false);
    expect(asAuditEntry({ after: value })).toBe(false);
  });
});

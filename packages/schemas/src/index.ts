import { z } from "zod";

export const SCHEMAS_VERSION = "0.0.0";

// Shared contracts for the stored entities (architecture.md, section 5).

const id = z.string().min(1);
const poNumber = z.string().min(1); // the format is configuration
const businessDate = z.iso.date();
const eventTime = z.iso.datetime({ offset: true });
const cents = z.int().nonnegative();
const currency = z.string().regex(/^[A-Z]{3}$/);
const quantity = z.number().positive();

export const UomCodeSchema = z.enum(["EA", "M", "KG"]);
export type UomCode = z.infer<typeof UomCodeSchema>;

export const RuleIdSchema = z.enum([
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
]);
export type RuleId = z.infer<typeof RuleIdSchema>;

export const ReasonCodeSchema = z.enum([
  "rule",
  "missing_headers",
  "no_content",
  "extraction_invalid",
  "agent_incomplete",
  "agent_cannot_extract",
  "agent_other",
  "buyer_sent_to_review",
]);
export type ReasonCode = z.infer<typeof ReasonCodeSchema>;

export const AuditActionSchema = z.enum([
  "auto_apply",
  "acknowledge",
  "escalate",
  "set_aside",
  "send_to_review",
  "approve",
  "reject",
  "mark_stale",
  "reprocess",
]);
export type AuditAction = z.infer<typeof AuditActionSchema>;

export const SupplierSchema = z.strictObject({
  id,
  name: z.string(),
  emailAddresses: z.array(z.string()),
  emailDomains: z.array(z.string()),
});
export type Supplier = z.infer<typeof SupplierSchema>;

export const PoLineSchema = z.strictObject({
  id,
  poNumber,
  lineNumber: z.int(),
  supplierId: id,
  partId: id,
  quantity,
  uom: UomCodeSchema,
  unitPrice: cents,
  currency,
  requestedDate: businessDate,
  promisedDate: businessDate.nullable(),
  status: z.enum(["open", "confirmed", "closed"]),
  lastAppliedReplyAt: eventTime.nullable(),
  version: z.int(),
});
export type PoLine = z.infer<typeof PoLineSchema>;

export const ReplySchema = z
  .strictObject({
    id,
    sender: z.string().nullable(),
    sentAt: eventTime.nullable(),
    subject: z.string().nullable(),
    newMessage: z.string(),
    attachmentsText: z.string(),
    foundPoNumbers: z.array(
      z.strictObject({
        number: poNumber,
        kind: z.enum(["labelled", "bare"]),
      }),
    ),
    forwarded: z.boolean(),
    quoteRemoval: z.enum(["clean", "uncertain"]),
    status: z.enum([
      "pending",
      "auto_applied",
      "acknowledged",
      "escalated",
      "set_aside",
    ]),
  })
  // Only an escalated or set-aside reply may lack its sender or sent time.
  .refine(
    (reply) =>
      reply.status === "escalated" ||
      reply.status === "set_aside" ||
      (reply.sender !== null && reply.sentAt !== null),
    { error: "sender and sentAt are required for this status" },
  );
export type Reply = z.infer<typeof ReplySchema>;

export const DemandItemSchema = z.strictObject({
  workOrderId: id,
  status: z.enum(["open", "released", "completed", "cancelled"]),
  partId: id,
  quantityNeeded: quantity,
  uom: UomCodeSchema,
  needDate: businessDate,
  salesOrderId: id.nullable(),
});
export type DemandItem = z.infer<typeof DemandItemSchema>;

export const ProposedChangeSchema = z
  .strictObject({
    quantity: quantity.optional(),
    uom: UomCodeSchema.optional(),
    unitPrice: cents.optional(),
    promisedDate: businessDate.optional(),
  })
  .refine(
    (change) => Object.values(change).some((value) => value !== undefined),
    { error: "a proposed change needs at least one value" },
  );
export type ProposedChange = z.infer<typeof ProposedChangeSchema>;

export const ReviewItemSchema = z
  .strictObject({
    id,
    replyId: id,
    source: z.enum(["rules", "agent", "ingest", "buyer"]),
    ruleId: RuleIdSchema.nullable(),
    reasonCode: ReasonCodeSchema,
    poLineId: id.nullable(),
    poLineVersion: z.int().nullable(),
    matchCandidates: z.array(id),
    proposedChange: ProposedChangeSchema.nullable(),
    agentSummary: z.string().nullable(),
    status: z.enum(["pending", "approved", "rejected", "stale", "superseded"]),
    decidedBy: z.string().nullable(),
    decidedAt: eventTime.nullable(),
  })
  .refine((item) => (item.reasonCode === "rule") === (item.ruleId !== null), {
    error: "reasonCode is rule exactly when ruleId is set",
  })
  .refine(
    (item) => (item.poLineId === null) === (item.poLineVersion === null),
    { error: "poLineId and poLineVersion are set together" },
  )
  .refine((item) => item.proposedChange === null || item.poLineId !== null, {
    error: "a proposedChange needs a poLineId",
  })
  .refine(
    (item) =>
      item.status !== "pending" ||
      (item.decidedBy === null && item.decidedAt === null),
    { error: "a pending item has no decision" },
  )
  .refine(
    (item) =>
      (item.status !== "approved" && item.status !== "rejected") ||
      (item.decidedBy !== null && item.decidedAt !== null),
    { error: "a decided item needs decidedBy and decidedAt" },
  );
export type ReviewItem = z.infer<typeof ReviewItemSchema>;

export const AuditEntrySchema = z
  .strictObject({
    id,
    timestamp: eventTime,
    action: AuditActionSchema,
    actor: z.string(),
    replyId: id,
    reviewItemId: id.nullable(),
    poLineId: id.nullable(),
    ruleId: RuleIdSchema.nullable(),
    reasonCode: ReasonCodeSchema,
    reason: z.string(),
    before: PoLineSchema.nullable(),
    after: PoLineSchema.nullable(),
  })
  .refine(
    (entry) =>
      (entry.before !== null) === (entry.poLineId !== null) &&
      (entry.after !== null) === (entry.poLineId !== null),
    { error: "before and after are set exactly when poLineId is set" },
  );
export type AuditEntry = z.infer<typeof AuditEntrySchema>;

export * from "./extraction.js";

// What the rules engine returns (architecture.md, section 5).

export const OutcomeSchema = z.enum([
  "auto_apply",
  "acknowledge",
  "escalate",
  "set_aside",
]);
export type Outcome = z.infer<typeof OutcomeSchema>;

const allowedPairs = new Set<string>([
  "set_aside:R1",
  "auto_apply:R13",
  "auto_apply:R14",
  "acknowledge:R14",
  ...[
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
    "R15",
  ].map((rule) => `escalate:${rule}`),
]);
const escalationsWithChange = new Set<string>([
  "R7",
  "R8",
  "R9",
  "R10",
  "R11",
  "R12",
]);

export const DecisionSchema = z
  .strictObject({
    outcome: OutcomeSchema,
    ruleId: RuleIdSchema,
    reason: z.string().min(1),
    proposedChange: ProposedChangeSchema.nullable(),
  })
  .refine((d) => allowedPairs.has(`${d.outcome}:${d.ruleId}`), {
    error: "this outcome cannot come from this rule",
  })
  .refine(
    (d) => {
      const change = d.proposedChange;
      if (d.outcome === "auto_apply") {
        return (
          change !== null &&
          Object.entries(change).every(
            ([key, value]) => key === "promisedDate" || value === undefined,
          ) &&
          change.promisedDate !== undefined
        );
      }
      if (d.outcome === "escalate") {
        return change === null || escalationsWithChange.has(d.ruleId);
      }
      return change === null;
    },
    { error: "proposedChange does not fit this outcome and rule" },
  );
export type Decision = z.infer<typeof DecisionSchema>;

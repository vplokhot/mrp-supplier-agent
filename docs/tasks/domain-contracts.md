# Task: M1 T1, domain contracts

Branch: `feat/domain-contracts`
Related: task T1 in [the M1 spec](../specs/m1-decision-engine.md); architecture.md section 5 (key data) and invariants 1, 6 and 9

## Goal

Define the shared zod schemas, and the types inferred from them, for the stored entities in `packages/schemas`, so that every later task validates data against one contract.

## Acceptance criteria

- C1: Given `@mrp/schemas`, when imported, then it exports a zod schema and an inferred type for `Supplier`, `PoLine`, `Reply`, `DemandItem`, `ProposedChange`, `ReviewItem` and `AuditEntry`, and for rule ids, reason codes, audit actions and UoM codes.
- C2: Given any of these object schemas, when parsing an object with an unknown key or a missing required key, then it is rejected. A nullable field must be present, as `null`.
- C3: Given a business date (`requestedDate`, `promisedDate`, `needDate`), when parsed, then only a real calendar date as `YYYY-MM-DD` is accepted (`2027-02-30`, `2027-2-3` and date-times are rejected).
- C4: Given an event time (`sentAt`, `lastAppliedReplyAt`, `decidedAt`, audit `timestamp`), when parsed, then only an ISO 8601 date-time with an offset or `Z` is accepted.
- C5: Given a unit price, when parsed, then only a non-negative safe integer (cents) is accepted. A currency is three uppercase letters.
- C6: Given a quantity (`quantity`, `quantityNeeded`), when parsed, then only a finite number above zero is accepted.
- C7: Given an id or a PO number, when parsed, then an empty string is rejected. The PO number format is not checked, because it is configuration.
- C8: Given an enumerated field, when parsed, then exactly these values are accepted:
  - line status: `open`, `confirmed`, `closed`
  - reply status: `pending`, `auto_applied`, `acknowledged`, `escalated`, `set_aside`
  - quote removal: `clean`, `uncertain`
  - work order status: `open`, `released`, `completed`, `cancelled`
  - review source: `rules`, `agent`, `ingest`, `buyer`
  - review status: `pending`, `approved`, `rejected`, `stale`, `superseded`
  - audit actions and reason codes: as listed in architecture.md section 5
  - rule ids: `R1` to `R15`
  - UoM: `EA`, `M`, `KG`
- C9: Given `Reply.foundPoNumbers`, when parsed, then each entry is a PO number with a kind, `labelled` or `bare`.
- C10: Given a `ProposedChange`, when parsed, then it may hold `quantity`, `uom`, `unitPrice` (cents) and `promisedDate`, and needs at least one of them.
- C11: Given a `ReviewItem`, when parsed, then it is rejected if any of these is broken: `reasonCode` is `rule` exactly when `ruleId` is set; `poLineId` and `poLineVersion` are both set or both null; a `proposedChange` needs a `poLineId`; a `pending` item has no `decidedBy` or `decidedAt`; an `approved` or `rejected` item has both.
- C12: Given an `AuditEntry`, when parsed, then `before` and `after` (both `PoLine`) are set exactly when `poLineId` is set.
- C13: Given `normalizeUom` in core, then its `UomCode` type is the one from `@mrp/schemas`, and its existing tests pass unchanged.

## Out of scope

- `ExtractedField`, `ReplyExtraction` and `Decision` (T2).
- Parsing, matching, rules, storage.
- Changing the `SCHEMAS_VERSION` export or the tests that use it.

The only new dependency is `zod` in `packages/schemas`, added with `pnpm add`.

## Open questions

- A file with missing headers is still escalated, so what does its `Reply` hold? (working assumption: `sender`, `sentAt` and `subject` are nullable; a reply that is `pending`, `auto_applied` or `acknowledged` must have `sender` and `sentAt`. Its id is an M3 question.)
- architecture.md says quantities always carry a `uom`, but lists none for `DemandItem`. (working assumption: `DemandItem` has a `uom`)
- May a PO line use a unit other than `EA`, `M` or `KG`? (working assumption: no, such a line is rejected)
- R7 escalates a price in another currency, and approving an R7 item writes the stated values. That could write a USD amount onto a CAD line. (working assumption: `ProposedChange` has no currency, and a non-CAD price gives approval nothing to write. T11 builds this, and mvp.md section 6 would need to say so.)

## Decisions

The user approved the criteria and all four working assumptions:

- `sender`, `sentAt` and `subject` are nullable; a reply that is `pending`, `auto_applied` or `acknowledged` must have `sender` and `sentAt`.
- `DemandItem` has a `uom`.
- A PO line's unit must be `EA`, `M` or `KG`.
- `ProposedChange` has no currency, and a non-CAD price gives approval nothing to write. T11 builds that; mvp.md section 6 needs to say so first.

## Interface

`@mrp/schemas` exports each schema as `<Name>Schema` with an inferred type `<Name>`: `Supplier`, `PoLine`, `Reply`, `DemandItem`, `ProposedChange`, `ReviewItem`, `AuditEntry`, `RuleId`, `ReasonCode`, `AuditAction`, `UomCode`. Object fields are named as in architecture.md section 5. Each entry of `foundPoNumbers` is `{ number, kind }`. `matchCandidates` is an array of PO line ids.

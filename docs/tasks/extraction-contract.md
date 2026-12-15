# Task: M1 T2, extraction and decision contract

Branch: `feat/extraction-contract`
Related: task T2 in [the M1 spec](../specs/m1-decision-engine.md); R1 to R15 (which rule may produce which outcome); architecture.md section 5 (`ExtractedField`, `ReplyExtraction`, `Decision`) and invariants 1, 2 and 6; mvp.md section 6 (what approval writes)

## Goal

Add the zod schemas, and inferred types, for what the agent submits (`ExtractedField`, `ReplyExtraction`) and what the rules engine returns (`Decision`) to `packages/schemas`. The agent's input is untrusted, so the extraction schema is the first gate (invariant 6); the decision schema makes some unsafe outcomes impossible to construct.

## Acceptance criteria

- C1: Given `@mrp/schemas`, when imported, then it exports `ExtractedFieldSchema`, `ReplyExtractionSchema`, `DecisionSchema`, `ReplyTypeSchema` and `OutcomeSchema`, with inferred types `ExtractedField`, `ReplyExtraction`, `Decision`, `ReplyType` and `Outcome`.
- C2: Given any of the object schemas, when parsing an object with an unknown key or a missing key, then it is rejected. Nullable fields must be present as `null`; every field of a `ReplyExtraction` must be present, with `not_stated` where the reply says nothing.
- C3: Given an `ExtractedField`, when parsed, then `state` is `stated`, `not_stated` or `ambiguous`, and the quotes match: `not_stated` has no quotes, `stated` has exactly one, `ambiguous` has at least two.
- C4: Given any quote (field quotes, `replyTypeQuote`, `acceptanceQuote`, and the quotes in `deliverySplits`), when it is empty or only whitespace, then the schema rejects it. Whether the quote appears in the reply is checked in T3, not here.
- C5: Given `replyType`, when parsed, then exactly these values are accepted: `confirmation`, `date_change`, `quantity_change`, `price_change`, `partial_shipment`, `irrelevant`, `other`.
- C6: Given `replyTypeQuote`, when parsed, then it is a quote or `null`; and it must not be `null` when `replyType` is `confirmation` or `date_change`.
- C7: Given a `ReplyExtraction`, when parsed, then each of `lineRef`, `quantity`, `uom`, `unitPrice`, `currency`, `priceBasis`, `promisedDate` and `shipDate` is an `ExtractedField`.
- C8: Given `deliverySplits`, when parsed, then it is a list (empty allowed) of `{ quantity, date }` entries, each a quote or `null`, with at least one of the two set.
- C9: Given `acceptanceQuote`, when parsed, then it is a quote or `null`.
- C10: Given a `ReplyExtraction` that also carries `replyId`, `sender`, `sentAt`, `subject` or `foundPoNumbers`, when parsed, then it is rejected (invariant 1: the agent cannot set facts that ingest owns).
- C11: Given a `Decision`, when parsed, then `outcome` is `auto_apply`, `acknowledge`, `escalate` or `set_aside`; `ruleId` is always set (a `RuleId`); `reason` is non-empty; `proposedChange` is a `ProposedChange` or `null`.
- C12: Given a `Decision`, when `outcome` and `ruleId` are paired, then only these pairs are accepted: `set_aside` with `R1`; `auto_apply` with `R13` or `R14`; `acknowledge` with `R14`; `escalate` with `R2` to `R12` or `R15`. Everything else is rejected, so `auto_apply` can only come from R13 or R14.
- C13: Given a `Decision`'s `proposedChange`, when parsed, then: `escalate` may carry one only for `R7` to `R12` (mvp.md section 6); `auto_apply` must carry one holding only `promisedDate`; `acknowledge` and `set_aside` must carry `null`.

## Out of scope

- The `propose_po_update` and `escalate_reply` tool inputs, including the agent's summary (M4).
- Checking that quotes appear in the reply (T3), parsing quoted values, and deciding anything.
- Deciding when `proposedChange` is empty (partial or split delivery, unknown unit, non-CAD price): that is rule logic (T11).

## Open questions

- Should a confirmation or date change need a quote for its type (C6)? A date change could otherwise reach R13 on the model's say-so alone, while R14 already asks for quoted evidence. (working assumption: yes, a missing quote makes the extraction invalid, so the agent has to retry)
- `unitPrice` comes "with currency and priceBasis" in architecture.md. (working assumption: three separate top-level `ExtractedField`s, `unitPrice`, `currency` and `priceBasis`, each with its own quote)
- Should an auto-applied decision carry the change it applies? architecture.md says `proposedChange` is set for escalations that approval can apply, and is silent on auto-apply. Without it, the write core would have to work out the new date again. (working assumption: yes, `proposedChange` holds `promisedDate` for `auto_apply`; the Decision row in architecture.md section 5 needs a few words added)
- `ambiguous` means several candidates, so it needs two or more quotes (C3). (working assumption: a single unclear quote is `stated`, and code decides if its format is ambiguous)
- May a delivery split name only a quantity or only a date, as in "the rest next week" (C8)? (working assumption: yes)

## Decisions

The user approved the criteria and all five working assumptions:

- A confirmation or date change needs a `replyTypeQuote` (C6).
- `unitPrice`, `currency` and `priceBasis` are three separate top-level `ExtractedField`s.
- An `auto_apply` decision carries `proposedChange` with `promisedDate` only (C13). The Decision row in architecture.md section 5 needs a few words added; that edit is the user's.
- `ambiguous` needs two or more quotes; a single unclear quote is `stated`.
- A delivery split may name only a quantity or only a date.

## Interface

`@mrp/schemas` exports `<Name>Schema` with an inferred type `<Name>` for `ExtractedField`, `ReplyExtraction`, `Decision`, `ReplyType` and `Outcome`. A `ReplyExtraction` has the keys `replyType`, `replyTypeQuote`, `lineRef`, `quantity`, `uom`, `unitPrice`, `currency`, `priceBasis`, `promisedDate`, `shipDate`, `deliverySplits` and `acceptanceQuote`. An `ExtractedField` is `{ state, quotes }`. A delivery split is `{ quantity, date }`. A `Decision` is `{ outcome, ruleId, reason, proposedChange }`. `ProposedChange` and `RuleId` already exist.

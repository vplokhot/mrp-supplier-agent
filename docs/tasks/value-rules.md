# Task: Value rules R6 to R9

Branch: `feat/value-rules`
Related: R6, R7, R8, R9 (`docs/mvp.md` sections 5 and 6); invariants 2 (model judgments have code backstops), 5 (pure decision logic) and 6 in `docs/architecture.md`. Spec: T11 in `docs/specs/m1-decision-engine.md` ("Decided": nothing to write on approval; "Other mechanics": currency, reason wording).

## Goal

Add rules R6 (ambiguity), R7 (currency and price), R8 (quantity and splits) and R9 (unit) after R5, and the `proposedChange` they carry. Until T13 the engine still cannot return `auto_apply` or `acknowledge`.

## Shape

New file `packages/core/src/rules/values.ts` with its test, exported as `valueRules` (`[r6, r7, r8, r9]`) from `rules/index.ts`. Still not wired into the package `index.ts`. `routingRules` and `valueRules` are separate lists; T13 exports the full list.

`RulesInput` gains four fields. The rules read results that the caller has already computed; no rule parses text (invariant 5):

```ts
reply: { sentAt; foundPoNumbers; forwarded: boolean; quoteRemoval: "clean" | "uncertain" }
resolved: ResolvedExtraction            // from resolveFields (T6)
uncovered: readonly UncoveredValue[]    // from findUncoveredValues (T8); empty when none
```

The line is `poMatch.line` (a matched line is guaranteed here: R3 has already fired otherwise). `extraction.replyType` is already there. The test input helper in `engine.test.ts` and `routing.test.ts` gets the new fields; earlier tests do not change.

## Acceptance criteria

R6 (ambiguity):

- C1: Given `reply.forwarded` true, then `escalate`, `R6`, reason `R6: the reply is a forwarded email.`
- C2: Given `reply.quoteRemoval` `"uncertain"`, then `escalate`, `R6`, reason `R6: quoted text could not be removed with certainty.`
- C3: Given a non-empty `uncovered` list, then `escalate`, `R6`, reason `R6: the reply holds N value(s) that no quote covers.` (N = list length; `1 value`, `2 values`).
- C4: Given `resolved.ambiguities` non-empty, then `escalate`, `R6`, reason `R6: ambiguous fields: <field names>.` The names are the `FieldName`s in order, joined by `, `. Reasons from the parsers are not copied.
- C5: Given a resolved `priceBasis` whose `uom` is not null and differs from the line's `uom`, then `escalate`, `R6`, reason `R6: the price is not per the line's unit of measure.` A basis with `uom` null (`per unit`), or equal to the line's unit, or not stated, does not fire.
- C6 (order inside R6): forwarded, then quote removal, then ambiguous fields, then price basis, then uncovered values. The first one that applies gives the reason.
- C7: R6 carries `proposedChange: null`.

R7 (currency and price):

- C8: Given a resolved `currency` other than `CAD`, then `escalate`, `R7`, reason `R7: currency is not CAD: stated <code>.`, `proposedChange: null`. (The code is a three-letter currency code from the parser, not reply text.)
- C9: Given a resolved `unitPrice` that differs from the line's `unitPrice`, then `escalate`, `R7`, reason `R7: unit price differs: stated 13.00 CAD, line 12.50 CAD.` (cents shown with two decimals; currency is `CAD`, as the stated currency is `CAD` or not stated), and a `proposedChange` (see C17).
- C10: A price equal to the line's price, or no price stated, does not fire R7. A bare `$` (currency not stated) is treated as CAD.

R8 (quantity and splits):

- C11: Given `replyType` `partial_shipment`, then `escalate`, `R8`, reason `R8: the reply is a partial shipment.`, `proposedChange: null`.
- C12: Given one or more `deliverySplits`, then `escalate`, `R8`, reason `R8: the reply splits the delivery.`, `proposedChange: null` (open question 2).
- C13: Given a resolved `quantity` that differs from the line's `quantity`, then `escalate`, `R8`, reason `R8: quantity differs: stated 600, line 500.` (numbers as plain decimals, no grouping), with a `proposedChange` (C17).
- C14: A quantity equal to the line's, or none stated, does not fire R8.

R9 (unit):

- C15: Given a resolved `uom` of kind `known` that differs from the line's `uom`, then `escalate`, `R9`, reason `R9: unit of measure differs: stated KG, line EA.`, with a `proposedChange` (C17).
- C16: Given a resolved `uom` of kind `unknown`, then `escalate`, `R9`, reason `R9: unit of measure is not recognised.` (no reply text), `proposedChange: null`. A `known` unit equal to the line's, or none stated, does not fire R9.

`proposedChange` (R7, R8, R9):

- C17: When R7 (price), R8 (quantity) or R9 (known unit) fires and nothing blocks a write, `proposedChange` holds every stated, resolved value that differs from the line: `unitPrice` (cents), `quantity`, `uom`, and `promisedDate` when a resolved promised date differs from the line's `promisedDate` (a null line date counts as different). Unstated and equal values are left out.
- C18 (nothing to write, whatever rule fired): `proposedChange` is `null` when `replyType` is `partial_shipment`, when there is more than one delivery split, when the resolved unit is `unknown`, or when the resolved currency is not `CAD` (mvp.md section 6).
- C19: Every `Decision` from `valueRules` parses with `DecisionSchema`.

Whole list:

- C20 (order): With `[...routingRules, ...valueRules]`, the first match wins in the order R1 to R5, then R6, R7, R8, R9: an input that fires several rules gets the earliest. An input that fires nothing falls to R15, and the engine still never returns `auto_apply` or `acknowledge`.
- C21: Pure and deterministic, a frozen input works, nothing in the input is modified, no clock or environment, no module-level mutable state (invariant 5).
- C22: No reason holds reply text or ids. Only field names, rule ids, three-letter currency codes, unit codes, numbers and counts appear.
- C23: Tests are named after the rule id or criterion they check, add no ids beyond R1 to R15 and the C-ids of this file, and import only `@mrp/schemas` and files of `packages/core`.

## Out of scope

- R10 to R14 (T12, T13): dates, work orders, threshold. `promisedDate` appears only in `proposedChange` here.
- Running `resolveFields`, `findUncoveredValues` or `matchPoLine`, building `RulesInput`, saving review items (M2).
- The T10 follow-ups and the T2 schema cap.

## Open questions

1. **Inputs are precomputed.** The rules take `resolved` and `uncovered` as inputs instead of running the parsers. (Working assumption: yes, so the rules need no text, clock or time zone.)
2. **A single delivery split** (C12). mvp.md R8 says "split across more than one date or quantity"; the spec's "nothing to write" says "more than one split". (Working assumption: any split at all fires R8, since a split reply is not a plain confirmation; the change is always null by C12. More than one split also blocks a change under every other rule, by C18.)
3. **`partial_shipment` fires R8** even if no quantity was stated (C11). (Working assumption: yes. Otherwise it would fall to R15 with a less helpful reason.)
4. **`proposedChange` holds all differing stated values**, not only the one that fired the rule, and includes `promisedDate` (C17), because mvp.md section 6 says approve "writes the stated values to the line". (Working assumption: yes. T12 reuses it.)
5. **Price basis `per unit`** (`uom` null) counts as the line's unit (C5). (Working assumption: yes.)
6. **Currency compared with the literal `CAD`**, not the line's `currency` (C8). (Working assumption: yes, as in mvp.md R7; configuration can change this later.)
7. **R6 checks order** (C6) and the reason showing only the first applicable check. (Working assumption: as written.)
8. **`sentAt` validation.** R6 to R9 do not read `sentAt`, so T11 adds no validation. (Working assumption: T12 validates it, and the T10 follow-up "parse `sentAt` first in R5" waits for that.)

## Decisions

Criteria C1–C23 approved. All eight working assumptions approved as written.

# Task: The two automatic paths, R13 and R14, and the full rule list

Branch: `feat/auto-rules`
Related: R13, R14, R15 (`docs/mvp.md` section 5, "The model finds, code decides", "Current promised date", "The threshold"); invariants 2 (model judgments have code backstops), 5 (pure decision logic, configuration passed in) and 6 in `docs/architecture.md`. Spec: T13 in `docs/specs/m1-decision-engine.md`, "Decided" (R13 is limited by reply type) and the T12 and T12b notes under "Carried forward".

## Goal

Add the only two rules that can act without a buyer: R13 (a small date slip auto-applies) and R14 (a clean confirmation auto-applies or is acknowledged), then export the full ordered rule list and prove the whole engine with an end-to-end table over every rule R1 to R15. Everything else in the engine already escalates, so these two must be as strict as the rules before them.

## Shape

New file `packages/core/src/rules/auto.ts` with its test, exporting `autoRules` (`[r13, r14]`). `rules/index.ts` also exports `allRules = [...routingRules, ...valueRules, ...dateRules, ...autoRules]`, the list `decide` runs in production. A new `rules/all-rules.test.ts` holds the end-to-end table. Not wired into the package `index.ts` (M2 does that).

`RulesInput.extraction` widens from `Pick<ReplyExtraction, "replyType">` to `Pick<ReplyExtraction, "replyType" | "replyTypeQuote" | "acceptanceQuote">`. The test input helpers get the two new fields; earlier tests change only through that fixture data.

R13 and R14 reuse the shared date setup (`compare()` in `dates.ts`, exported for them), so they get the same up-front validation and the 0 to 30 threshold cap as R10 to R12. `compare()` stays the only place that parses dates and the threshold.

## Acceptance criteria

R13 (small slip):

- C1: Given `replyType` `confirmation` or `date_change`, a non-null `replyTypeQuote`, a resolved `promisedDate` later than the current promised date (the line's `promisedDate`, else its `requestedDate`) by at least 1 day and at most `thresholdDays` calendar days, then `auto_apply`, `R13`, reason `R13: promised date moves 2 days later, within the 3-day threshold: stated 2027-03-12, current 2027-03-10.` (`1 day` singular; both business dates), `proposedChange: { promisedDate: <stated> }` and nothing else.
- C2: R13 does not fire for any other reply type (`quantity_change`, `price_change`, `partial_shipment`, `irrelevant`, `other`), for a null `replyTypeQuote`, for an equal or earlier date, for no stated date, for a date later by more than the threshold, or with `thresholdDays` 0. It never fires on a line that R10, R11 or R12 would escalate, because those rules come first (order, C12).
- C3: Given a stated `shipDate` (state `resolved` or `ambiguous`), R13 does not fire (open question 1).
- C4: R13 works the same on a line with status `open` or `confirmed`; it only proposes `promisedDate`.

R14 (clean confirmation):

- C5: Given `replyType` `confirmation` with a non-null `replyTypeQuote`, a matched line, and every stated field equal to the line (C7), and a resolved `promisedDate` equal to the current promised date, then: a line with status `open` gives `auto_apply`, `R14`, reason `R14: confirmation matches the line; promised date confirmed as 2027-03-10.`, `proposedChange: { promisedDate: <current promised date> }`; a line with status `confirmed` gives `acknowledge`, `R14`, reason `R14: confirmation matches the line and the line is already confirmed.`, `proposedChange: null`.
- C6: Given the same, but no date stated (`promisedDate` `not_stated`) and a non-null `acceptanceQuote`, the outcome is the same as C5 (open: `auto_apply` with the current promised date; confirmed: `acknowledge`). With no date and a null `acceptanceQuote`, R14 does not fire.
- C7 ("every stated field equals the line", checked by R14 itself, as a second check behind R6 to R9): R14 does not fire when any of these holds: a resolved `quantity`, `unitPrice` or known `uom` differs from the line; a resolved `currency` other than `CAD`; a resolved `priceBasis` whose `uom` is not null and differs from the line's `uom`; an `unknown` unit; any delivery split; a stated `shipDate` (C3); any field in state `ambiguous`.
- C8: R14 does not fire for any other reply type, for a null `replyTypeQuote`, for a stated date that differs from the current promised date (R13 handles later dates; earlier ones are R10), or for a line whose status is `closed`.

Whole engine:

- C9: Every `Decision` from `autoRules` parses with `DecisionSchema`; `auto_apply` carries only `promisedDate`; `acknowledge` carries no change.
- C10 (the engine can now act, so these are the safety cases): with `allRules`, a USD line with a date-only +1 day reply gives R7, not R13; a +1 day reply with a work order needing the part on the new date gives R11; a +4 day reply gives R12; an earlier date gives R10; a pending item, an older reply, a forwarded reply, an uncovered value, a split, a changed price, a changed quantity or unit, a non-CAD stated currency, or an ambiguous field each give their own rule, never R13 or R14.
- C11 (end-to-end table, `all-rules.test.ts`): one table-driven test with at least one row per rule R1 to R15 (R13 and R14 each in their variants: slip of 1 day and of exactly the threshold; open and confirmed line; date stated and acceptance only), each row a whole `RulesInput` and the exact expected `outcome`, `ruleId`, `reason` and `proposedChange`. A second table pins the order: rows that fire several rules get the earliest one.
- C12 (order): `allRules` lists R1 to R5, R6 to R9, R10 to R12, R13, R14 in that order; `decide(input, allRules)` falls to R15 when none applies.
- C13: A grid test over the whole engine (many generated inputs) checks that every decision parses with `DecisionSchema`, and that `auto_apply` or `acknowledge` appears only when ALL of these hold: the sender matched, the line matched, no pending item, the reply is not older than the last applied reply, the reply is not forwarded and its quote removal is clean, `uncovered` and `resolved.ambiguities` are empty, the line's currency is CAD, and the reply type is `confirmation` or (for R13) `date_change`.
- C14: Pure and deterministic, a frozen input works, input not modified, no clock, environment or module-level mutable state (invariant 5). Reasons hold only rule ids, business dates, counts and the threshold: no reply text, quotes or ids.
- C15: Tests are named after rule ids or C-ids from this file and add no ids beyond R1 to R15; imports are only `@mrp/schemas` and files of `packages/core`. Every rule has at least one case that tries to sneak a risky change through and must escalate.

## Out of scope

- Wiring into the package `index.ts`, loading data, building `RulesInput`, performing the writes, `lastAppliedReplyAt`, audit entries (M2).
- Checking that `replyTypeQuote` and `acceptanceQuote` appear in the reply (T3 already does); R13 and R14 only check they are present.
- Evals, the extraction prompt and tuning the threshold.
- The small T10 to T12b tidy-ups listed in the spec.

## Open questions

1. **A stated ship date blocks both automatic paths** (C3, C7). Ship date has no counterpart on the line, so "every stated field equals the line" cannot be shown for it. (Working assumption: yes, it falls to R15; narrow it from eval results, for example to ship dates not after the promised date.)
2. **R13 requires the `replyTypeQuote`** (C1, C2) although mvp.md R13 only says "classified as a confirmation or a date change". The schema already refuses such a reply without a quote; this is a second check (invariant 2). (Working assumption: yes.)
3. **R14 re-checks the stated fields** (C7) even though R6 to R9 have already escalated every difference. (Working assumption: yes, so R14 stays safe if the earlier rules change.)
4. **A `date_change` reply with an equal date** has no automatic path: R14 needs a `confirmation`. (Working assumption: it falls to R15, as the spec's "R13 is limited by reply type" implies.)
5. **R14 on an open line with no promised date and no date stated** sets the promised date to the requested date (the "current promised date" of mvp.md section 5), as R14 says. (Working assumption: yes, as written in mvp.md.)
6. **`allRules` is the production list and `decide` takes it as a parameter** (Shape). (Working assumption: yes; M2 passes `allRules`.)
7. **`docs/mvp.md` R7 text** still has the old wording; you edit it to "Stated currency is not CAD, the line's currency is not CAD, or stated unit price differs from the line" (agreed in T12b). (Working assumption: you do this before or with this merge.)

## Decisions

Criteria C1–C15 approved. All seven working assumptions approved as written.

Review round 1 amendment (added by the orchestrator in the safe direction, for the user to confirm): C2 also lists a line whose status is `closed`. R13 returns null for it, after `compare()` has validated, as R14 already does (C8). `matchPoLine` never returns a closed line, so this is defence in depth. The three tests for it are named `C8:`; they belong to this amendment of C2.

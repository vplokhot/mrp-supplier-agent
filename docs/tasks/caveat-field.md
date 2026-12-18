# Task: A caveat field in the extraction contract, so R14 and R13 cannot confirm a warning

Branch: `feat/caveat-field`
Related: R6, R13, R14 (`docs/mvp.md` section 5, "The model finds, code decides", "Ambiguous (R6)"); invariants 2 (model judgments have code backstops), 5 and 6 in `docs/architecture.md`. Spec: `docs/specs/m1-decision-engine.md`, T13 note under "Carried forward" (the acceptance-only R14 path). Evidence: the throwaway extraction trial, sample 9 ("We accept PO 10001. Please note the item is currently on backorder.") was auto-applied under R14 in 5 of 5 runs, because the model filed it as a confirmation with an acceptance quote and the reply states no value for the code to compare.

## Goal

Give the model a way to report "this reply says something beyond a plain acceptance" (a delay, a backorder, a substitution, a condition), and make the code refuse to auto-apply or acknowledge such a reply. The model finds and quotes the caveat; the code decides (invariant 2). This closes the main gap on R14's acceptance-only path and also protects R13.

## Shape

- `packages/schemas/src/extraction.ts`: `ReplyExtractionSchema` gains `caveatQuote: quote.nullable()`, next to `acceptanceQuote`. Required key, null when there is no caveat. A caveat is a verbatim quote of anything in the reply, beyond a plain acceptance, that could change the delivery, quantity, price, part or terms (examples: "delayed a few days", "on backorder", "substitute part ABC", "subject to credit approval"). The wording the model sees belongs to the future agent prompt, not to this task.
- `packages/core/src/parsing/verify-quotes.ts`: `verifyQuotes` also verifies `caveatQuote` (path `caveatQuote`), like `acceptanceQuote`.
- `packages/core/src/rules/engine.ts`: `RulesInput.extraction` adds `"caveatQuote"` to its `Pick`.
- `packages/core/src/rules/values.ts` (R6): a new check, last among R6's checks.
- `packages/core/src/rules/auto.ts` (R13, R14): each returns null when `caveatQuote` is non-null (second check, behind R6).
- Every existing test fixture that builds a `ReplyExtraction` or the `extraction` part of `RulesInput` gets `caveatQuote: null`. No assertion changes.

## Acceptance criteria

Contract:

- C1: `ReplyExtractionSchema` accepts `caveatQuote: null` and a non-blank string, for every `replyType`. It rejects a missing `caveatQuote` key, a blank or whitespace-only string, and a non-string value, with the same rules as `acceptanceQuote`. Every existing valid extraction in the tests stays valid once `caveatQuote: null` is added.
- C2: `verifyQuotes` checks `caveatQuote` like `acceptanceQuote`: a quote found in the subject, new message or attachment text passes; a quote not found, found only in the middle of a token, or in text with no visible characters fails with path `caveatQuote` and the same failure reasons; null is skipped.

Rules:

- C3 (R6): given `replyType` `confirmation` or `date_change` and a non-null `caveatQuote`, and none of R1 to R5 and none of R6's earlier checks applying, then `escalate`, `R6`, reason `R6: the reply carries a caveat to the confirmation.`, `proposedChange: null`. When an earlier R6 check also applies (forwarded, uncertain quote removal, ambiguous fields, price basis, uncovered values), that check's own reason is kept: the caveat check is last.
- C4 (R6 scope): R6 does not fire on a non-null `caveatQuote` alone for the other reply types (`quantity_change`, `price_change`, `partial_shipment`, `irrelevant`, `other`). Such replies keep the outcome and `proposedChange` they have today (R1, R7 to R12, R15).
- C5 (second check): `autoRules` called alone (R13, R14 without R6) return null for every input that would otherwise fire, when `caveatQuote` is non-null: R13 slips of 1 day and of exactly the threshold, R14 on an open line and on a confirmed line, with a stated equal date and with acceptance only.
- C6 (sneak-through, with `allRules`): a clean confirmation with a non-null `caveatQuote` gives R6, never R13 or R14, for each of: open line with equal date, confirmed line with equal date, acceptance only (no date), acceptance only on a confirmed line, a `date_change` +1 day, and a `date_change` of exactly `thresholdDays` days. The same inputs with `caveatQuote: null` still give the R13 and R14 results of T13 (nothing else changed).
- C7 (order): R1 to R5 still win over the caveat; an ambiguous field, an uncovered value, a forwarded reply or uncertain quote removal gives its own R6 reason; a later date by more than the threshold, an earlier date, a work-order conflict, a changed value or a split with a caveat on a `confirmation` or `date_change` gives R6 (the caveat check comes in R6, before R7 to R12). Pin one row per case.
- C8: The grid test of T13 (C13 there) also varies `caveatQuote` between null and a string, and still checks that `auto_apply` or `acknowledge` appears only when everything is clean, now including a null `caveatQuote`.
- C9: Reasons hold no reply text (T13 C14): the leak check gets a sentinel `caveatQuote` (for example `SECRET-CAVEAT`) and finds it in no reason or change, over the whole end-to-end table.
- C10: `DecisionSchema` is unchanged, and every decision still parses with it.
- C11: Pure and deterministic, a frozen input works, input not modified (invariant 5); tests are named after rule ids or C-ids from this file; imports stay within `@mrp/schemas` and `packages/core`; no new ids beyond R1 to R15.

## Out of scope

- The agent prompt and any prompt wording for the field; the extraction trial script (a throwaway, updated outside the repo).
- A code scan for vague durations ("a few days", "a couple of weeks") and ordinal day mentions ("the 10th"); both are separate tasks.
- The `docs/mvp.md` and `docs/architecture.md` edits (the user makes them, see Open questions 3).
- Loading data, building `RulesInput`, writes, audit (M2).

## Open questions

1. **The meaning and the name.** `caveatQuote`, "anything beyond a plain acceptance that could change delivery, quantity, price, part or terms". (Working assumption: yes. The exact wording the model sees is decided with the prompt, and tested by re-running the trial.)
2. **Which reply types R6 applies to.** Only `confirmation` and `date_change` (C3, C4), so a price change or a split with a caveat keeps its R7 to R12 reason and proposed change for the buyer. (Working assumption: yes. The alternative, R6 for every reply type, would drop the proposed change on those escalations.)
3. **There is no code backstop for a caveat the model leaves out** (invariant 2 asks for one). R6 only reads what the model reports; the uncovered-value scan sees numbers and dates, not words such as "backorder". This is a residual risk, to be measured with evals. (Working assumption: accepted for the MVP; the evals must include caveat replies, with the model leaving the field empty counted as a failure.)
4. **Docs you edit** (I cannot): `docs/mvp.md` R6 row and the "Ambiguous (R6)" paragraph, to add "the reply is a confirmation or date change that carries a caveat"; the "Where the model's judgment still matters" bullet, to add its report of a caveat as a fifth judgment; `docs/architecture.md` line 49 (quotes that must be verified) and the `ReplyExtraction` row of the contract table, to add `caveatQuote`; and invariant 2's list of model judgments. I will list the proposed text in my report once the code is done. (Working assumption: you make these before or with the merge.)
5. **Required key, not optional.** Every existing fixture and the future agent must send `caveatQuote` (null when none), like `acceptanceQuote`. A missing key is an invalid extraction, which escalates (`extraction_invalid`). (Working assumption: required; an optional field would let a model that forgets the field look the same as a model that found no caveat.)
6. **The caveat check comes last in R6** (C3, C7), so earlier R6 reasons keep their wording and existing tests do not change. (Working assumption: yes.)

## Decisions

Approved by the user ("yes"): criteria C1 to C11 and the working assumptions of open questions 1 to 6, as written. The docs edits of question 4 stay with the user.

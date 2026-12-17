# Task: Line currency, ambiguous-state backstop and up-front validation (before R13)

Branch: `feat/pre-t13-hardening`
Related: R6, R7, R10, R11, R12 (`docs/mvp.md` section 5); invariants 2 (model judgments have code backstops), 5 and 6 in `docs/architecture.md`. Findings: T11 and T12 notes in `docs/specs/m1-decision-engine.md` ("Carried forward"). Amends T11 C8 and open question 6 (the currency check), which the user asked for.

## Goal

Close three holes before T13 adds the rules that can write without a buyer: (1) a line whose own currency is not CAD slips through R7; (2) R6 trusts the `ambiguities` list alone; (3) the date rules check their configuration and dates only on some paths, and the threshold has no upper limit. No new rules and no new outcomes: every change makes an existing rule escalate in more cases, or throw on bad input.

## Acceptance criteria

R7, the line's currency:

- C1: Given a matched line whose `currency` is not `CAD`, then R7 returns `escalate`, `R7`, reason `R7: the line's currency is not CAD.`, `proposedChange: null`, whatever the reply states (a price, a currency, a bare `$`, nothing). It is checked before the stated-currency and price checks. A CAD line behaves exactly as before.
- C2: R6 to R5 still win over it (order unchanged), and a line with `currency` `CAD` and a stated currency `USD` still gives `R7: currency is not CAD: stated USD.`
- C3: A decision from this check parses with `DecisionSchema` and carries no reply text or ids.

R6, ambiguous-state backstop:

- C4: Given any of `lineRef`, `quantity`, `uom`, `unitPrice`, `currency`, `priceBasis`, `promisedDate`, `shipDate`, or a delivery split's `quantity` or `date`, whose state is `ambiguous` but which is missing from `resolved.ambiguities`, then R6 escalates with `R6: ambiguous fields: <names>.`
- C5: The names are the union of the list and the fields found in state `ambiguous`, once each, in this order: `lineRef`, `quantity`, `uom`, `unitPrice`, `currency`, `priceBasis`, `promisedDate`, `shipDate`, then each split's `quantity` and `date` in split order (`deliverySplits.N.quantity`). When the list is complete the reason is the same as before.
- C6: Where R6 sits among its other checks does not change (C6 of the value-rules task).

Date rules, up front:

- C7: Whenever R10, R11 or R12 runs on a matched line, it first validates, and throws `RangeError` on a bad value: `thresholdDays`, the line's `requestedDate`, the line's `promisedDate` when not null, and the `needDate` of every demand item (including items for other parts and with other statuses). This happens whatever the stated date is, including no stated date, an earlier date or an equal date. Unmatched `poMatch` and a null `poMatch` still return null without validating.
- C8: `thresholdDays` must be an integer from 0 to 30 (see open question 1); anything else, including 31, throws `RangeError`.
- C9: The validation lives in one place (the shared setup of the date rules), not three copies.

Housekeeping and tests:

- C10: The comment on `changeFor` in `rules/change.ts` no longer cites C-ids from another task; the day-number comment in `rules/dates.ts` says it is for calendar-day differences only.
- C11: Each new behaviour has a test, and each has a case that tries to slip a risky value through (a USD line with a CAD reply and equal cents; an ambiguous-state field missing from the list; a bad `needDate` with an earlier stated date). Earlier tests change only through fixture data (a line's currency), never assertions.
- C12: Every `Decision` from the changed rules parses with `DecisionSchema`; the rules stay pure, with no clock, environment or module-level state (invariant 5). Tests are named after rule ids or C-ids from this file and import only `@mrp/schemas` and files of `packages/core`.

## Out of scope

- R13, R14 and the end-to-end table (T13).
- Loading demand, rejecting a null `sentAt`, and configuration defaults (M2 and the runner).
- Handling non-CAD lines or conversion (later milestone).
- Narrowing C1 to replies that state a price or currency (an eval decision).

## Open questions

1. **Upper limit on the threshold** (C8). The spec and mvp.md say 3 days; any cap is a policy number. (Working assumption: 30 days, so a typo such as 300 is rejected while real changes stay possible.)
2. **C1 fires on any reply for a non-CAD line**, even a confirmation with no price. (Working assumption: yes, the safe direction; narrow it from eval results.)
3. **`docs/mvp.md` R7 text.** It should say "Stated currency is not CAD, the line's currency is not CAD, or stated unit price differs from the line". I may not edit that file. (Working assumption: you edit it; the code and this file follow that wording.)
4. **Validate everything up front** (C7) means a bad demand row throws even on a reply that would fall to R15. (Working assumption: yes; a bad row is a programming error and should not stay hidden until a later-date reply arrives.)

## Decisions

Criteria C1–C12 approved. All four working assumptions approved as written (threshold cap 30; the user edits docs/mvp.md R7).

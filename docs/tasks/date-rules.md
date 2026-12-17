# Task: Date rules R10 to R12

Branch: `feat/date-rules`
Related: R10, R11, R12 (`docs/mvp.md` section 5, including "Work orders in R11" and "The threshold"; section 6 for what approve writes); invariants 2, 5 (pure decision logic, configuration passed in) and 6 in `docs/architecture.md`. Spec: T12 in `docs/specs/m1-decision-engine.md`.

## Goal

Add rules R10 (earlier date), R11 (a work order needs the part by the new date) and R12 (later by more than the threshold) after R9, with the `proposedChange` they carry. Until T13 the engine still cannot return `auto_apply` or `acknowledge`: a date later by 1 day up to the threshold with no work order at risk falls through to R15 for now.

## Shape

New file `packages/core/src/rules/dates.ts` with its test, exporting `dateRules` (`[r10, r11, r12]`) from `rules/index.ts`. Not wired into the package `index.ts`.

`RulesInput` gains two fields (configuration and loaded data, passed in):

```ts
demand: readonly DemandItem[]   // work orders for the line's part, loaded by the write core
thresholdDays: number           // calendar days; 3 today (mvp.md R12)
```

The stated date is `resolved.promisedDate` (resolved by T6). The **current promised date** is the line's `promisedDate`, else its `requestedDate` (mvp.md section 5). The change-building code in `values.ts` (`changeFor`) moves to a shared file and is reused unchanged by R10 to R12; R7 to R9 behave as before.

## Acceptance criteria

- C1 (R10): Given a resolved `promisedDate` earlier than the current promised date, then `escalate`, `R10`, reason `R10: promised date is earlier: stated 2027-03-01, current 2027-03-10.` (both as business dates), with a `proposedChange` (C10).
- C2 (R10 fallback date): With the line's `promisedDate` null, the current promised date is its `requestedDate`; a stated date before it fires R10.
- C3 (R11): Given a stated date later than the current promised date and at least one demand item with status `open` or `released`, the line's `partId`, and a `needDate` on or before the stated date, then `escalate`, `R11`, reason `R11: 2 work orders need the part on or before the new date 2027-03-14 (current 2027-03-10).` (`1 work order needs` / `N work orders need`; N counts the items at risk), with a `proposedChange`.
- C4 (R11 edges): A `needDate` equal to the stated date counts; one day after does not. A `needDate` already in the past counts. Items with status `completed` or `cancelled`, or a different `partId`, never count. A demand item whose quantity or unit differs from the line is still counted (no stock is modelled).
- C5 (R12): Given a stated date later than the current promised date by more than `thresholdDays` calendar days (and R11 did not fire), then `escalate`, `R12`, reason `R12: promised date is 5 days later, more than the 3-day threshold: stated 2027-03-15, current 2027-03-10.` (`1 day` singular), with a `proposedChange`. Exactly `thresholdDays` later does not fire. Day counts are calendar days across month ends and leap days.
- C6 (R11 before R12): A date later by more than the threshold with a work order at risk gives R11, not R12.
- C7 (no fire): An equal date, no stated date (`not_stated`), or a date later by 1 day up to the threshold with no work order at risk does not fire R10 to R12 (the engine then gives R15 until T13). An `ambiguous` or unresolved promised date does not fire them (R6 handles it).
- C8: `thresholdDays` that is not a non-negative integer, a demand item whose `needDate` is not a real `YYYY-MM-DD` date, or a matched line whose dates are not, makes the rule throw `RangeError` (programming error, not a business case). Threshold 0 makes any later date an R12 case.
- C9: `proposedChange` for R10 to R12 comes from the same shared code as R7 to R9: every stated, resolved value that differs from the line (`promisedDate` always included here, since it differs), and `null` for a partial shipment, more than one delivery split, an unknown unit, or a currency other than CAD (mvp.md section 6; "nothing to write").
- C10: Every `Decision` from `dateRules` parses with `DecisionSchema`.
- C11 (order): With `[...routingRules, ...valueRules, ...dateRules]`, the order is R1 to R5, R6 to R9, then R10, R11, R12; an input that fires several gets the earliest, and one that fires nothing gets R15. `auto_apply` and `acknowledge` still never appear.
- C12 (`sentAt` check): R5 parses `sentAt` before looking at `lastAppliedReplyAt`, so a malformed `sentAt` throws `RangeError` even on a line with no prior applied reply. Nothing else about R5 changes.
- C13: Pure and deterministic, frozen input works, input not modified, no clock, environment or module-level mutable state (invariant 5).
- C14: Reasons hold only rule ids, business dates, counts and the threshold: no reply text, no ids (work order ids included).
- C15: Tests are named after the rule id or criterion they check, add no ids beyond R1 to R15 and the C-ids of this file, import only `@mrp/schemas` and files of `packages/core`, and every rule has a case that tries to sneak a risky date through and must escalate. Earlier tests change only through the shared input helper (new fields).

## Out of scope

- R13, R14 and the end-to-end table (T13).
- Loading demand, reading configuration, building `RulesInput` (M2/runner).
- Comparing quantities or stock against demand (the MVP counts any open or released work order).
- The currency decision flagged after T11, the other T10/T11 follow-ups, and the T2 schema cap.

## Open questions

1. **Need date comparison is inclusive** (C3, C4): `needDate` on or before the new date, as mvp.md R11 says. (Working assumption: yes.)
2. **Demand filtered by the rule** (C4): the rule keeps only items for the line's `partId`, even though the caller loads them for that part, as a second check (invariant 2). (Working assumption: yes.)
3. **R11 reason gives a count, not work order ids** (C3, C14). (Working assumption: yes; the review item carries the details.)
4. **Threshold validation** (C8): non-integer, negative or non-numeric throws `RangeError`. (Working assumption: yes.)
5. **Shared change helper** (Shape, C9): `changeFor` moves out of `values.ts` with no behaviour change. (Working assumption: yes.)
6. **`sentAt` check in R5 is done here** (C12), as promised in T11 question 8, because later rules depend on a valid `sentAt`. (Working assumption: yes; it is the only change to R5.)
7. **A date later by 1 to threshold days** falls to R15 until T13 (C7). (Working assumption: yes, safe default.)

## Decisions

Criteria C1–C15 approved. All seven working assumptions approved as written.

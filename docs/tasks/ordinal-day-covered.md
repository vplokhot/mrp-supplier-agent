# Task: cover an ordinal day that matches the line's date in the uncovered-value scan

Branch: `feat/ordinal-day-covered`
Related: R6, R13; invariants 2 and 5

## Goal

A reply such as "deliver on 2027-03-12 instead of the 10th" escalates under R6 today, because the scan counts the `10` as a value no quote covers. So R13 never fires when a supplier mentions the old date. Treat a day written with an ordinal suffix as covered when it is the day of month of a date the line already has, but only while the reply also states a promised date.

## What the probe showed (line dates 2027-03-10)

| Text                                | Scan result today             |
| ----------------------------------- | ----------------------------- |
| `2027-03-12 instead of the 10th`    | uncovered `number` `10`       |
| `instead of March 10th`             | uncovered `date` `March 10th` |
| `instead of 10 March`               | uncovered `date` `10 March`   |
| `instead of the 10th, now the 12th` | uncovered `10` and `12`       |

Only the first and fourth shapes are in scope (see open question 2).

## Acceptance criteria

- C1 (revised after the second audit): a number token is not returned as uncovered only when all of these hold: it has an ordinal suffix (`st`, `nd`, `rd`, `th`, any case); its value is the day of month of the line's **current** promised date (`promisedDate`, else `requestedDate`); the reply's stated promised date is resolved **and differs from** the current promised date; it directly follows the whole words "instead of the" (any case, any whitespace between words); those words directly follow, with only whitespace between, a date in the same text that is the stated promised date and is covered by the promised date quote; and after the suffix either the text ends (trailing whitespace allowed) or comes a period or comma that is followed by whitespace or the end of the text, and no month name or abbreviation (including "May") appears anywhere later in the same text.
- C12: every other context stays uncovered. At least: "May the 10th", "the 10th in May", "the 10th, May", "cut by a 10th", "1st shipment", "rest on the 10th business day", "$10th", "-10th", "cannot the 10th", "instead of the 10th please", and a day that matches only the requested date while a promised date is set.
- C13: the C13 grid test in `all-rules.test.ts` gets a 30 s timeout. Its grid and assertions do not change.
- C2: Given the same reply but the ordinal day is not the current promised date's day of month (for example "the 11th" with the current date on the 10th), then the token is still returned as uncovered.
- C3: Given an ordinal day equal to a line date's day of month but the reply states no promised date (the promised date field is `not_stated`, `ambiguous` or unresolved), then the token is still returned as uncovered.
- C4: Given a bare number with no ordinal suffix whose value equals a line date's day of month ("the 10", "10"), then it is still returned as uncovered.
- C5: Given an ordinal day that matches (C1) and another uncovered value in the same reply (for example "$99 freight" or "the 12th"), then only the matching ordinal is dropped and the other value is still returned.
- C6: Given an ordinal day of 0 or above 31 with a suffix ("0th", "32nd"), then it is still returned as uncovered.
- C7: Given a line whose `promisedDate` is null, then `requestedDate` is the current promised date; when it is set, `requestedDate` is ignored for this cover.
- C8: End to end through `decide(allRules)`: a date change reply "deliver on 2027-03-12 instead of the 10th" (line dates 2027-03-10, threshold 3) is no longer escalated under R6 and auto-applies under R13. The same reply with a caveat still escalates under R6.
- C9: Given the ordinal day matches but the reply is a confirmation or other reply type that states no new date, then it is still uncovered (follows from C3).
- C10: No existing test changes except where a test asserts the old behaviour for exactly this input shape; any such change is listed in the report. All other assertions stay as they are. `pnpm check` passes.
- C11: The scan stays pure and linear (invariant 5; the existing no-backtracking rule for the scan): no new regular expressions with backtracking, no clock or environment reads.

## Out of scope

- Year-less month and day forms ("March 10th", "10 March"). They stay uncovered.
- The vague-duration scan ("a few days").
- Changing the contract or any rule.
- Editing `docs/mvp.md`. Only the user edits it.

## Open questions

1. Should the ordinal day also be covered when the promised date is not stated? (working assumption: no. "Will ship on the 10th" with the month missing could mean next month's 10th, and a confirmation would then auto-apply with the old date. C3 limits the cover to replies that state a new date.)
2. Should year-less month-day forms ("March 10th", "10 March") that match a line date also be covered? (working assumption: no, out of scope here; handle in a separate task if the evals show it matters.)
3. Is a stated promised date enough, or must it also differ from the old date? (working assumption: enough. The ordinal only has to match a day the line already has.)
4. Is the residual risk acceptable that a stated date plus "also on the 10th" hides a second delivery on the old day? (working assumption: yes for a single quoted promised date; a described split must already be in `deliverySplits`, and R8 sees it.)

## Decisions

The user approved the criteria and answered "yes" to the working assumptions of open questions 1 to 4:

1. The ordinal day is covered only when the reply also states a resolved promised date.
2. Year-less month-day forms stay uncovered and out of scope.
3. A stated promised date is enough, even if it equals the old date.
4. The residual risk of a hidden second delivery on the old day is accepted.

## Revision after review

The audit showed that the first version hid other months, fractions and shipment counts, which then auto-applied. The user approved narrowing C1 (lead-in words, what may follow, current promised date only), added the matching sentence to `docs/mvp.md`, and approved the 30 s timeout on the C13 grid test. This replaces "a date the line already has" in the Goal and in decisions 1 to 4. Existing tests of this task that assert the wider behaviour are updated to the narrow rule.

## Second revision

The second audit showed that the lead-in rule still hid a rejected current date, a withdrawn date ("the correct date was the 10th"), shipment counts and another delivery month. The user approved narrowing C1 again: "not the" and "was the" are dropped, "instead of the" must directly follow the quoted new date, and the new date must differ from the current one. This replaces decision 3 and the lead-in list in the first revision. C12 also covers the audit's replies; each stays uncovered, except those that only the items below explain. Tests of this task that assert the wider behaviour are updated.

Known gaps, not closed here: a month named only in the other text ("May" in an attachment); a split the model does not report; and, existing before this task, an ordinal equal to the line quantity or price ("balance on the 10th" with quantity 10).

## Accepted gap and follow-up

Words before the quoted new date are not checked. A refused, questioned or conditional date ("We cannot do 2027-03-12 instead of the 10th") can auto-apply under R13 if the model reports no caveat. The same sentences without the ordinal already did before this task. The user accepted this until a follow-up task checks for refusals, questions and conditions around the quoted date. That task should land before the write path is built.

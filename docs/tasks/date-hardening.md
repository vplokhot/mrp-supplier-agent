# Task: date-phrase hardening (T4b)

Branch: `feat/date-hardening`
Related: `docs/mvp.md` section 5 "Dates" and "Ambiguous (R6)"; invariants 5 (pure decision logic) and 6 (validate everything from the untrusted side) in `docs/architecture.md`. Follows `docs/tasks/dates.md`, "Review round 4: deferred to a hardening task (T4b)". Spec: T4 in `docs/specs/m1-decision-engine.md`.

## Goal

`parseDate` still resolves some quotes to the wrong day. Make each of them ambiguous instead, so they escalate. Every change makes the parser stricter; nothing that resolves today may start resolving, and no existing test is changed or weakened.

## Shape

Edit `packages/core/src/parsing/dates.ts` and `dates.test.ts` only. The `DateAmbiguity` and `DateParse` types and the function signatures do not change. No new reason code is added; each case below names an existing one.

## Acceptance criteria

All rows are quotes passed to `parseDate` with a normal `sentAt` and `America/Vancouver`. Matching is case-insensitive and on whole words. Each row is pinned with its exact reason.

- C1: A number offset with no unit after `today`, `tomorrow`, an in-N-days offset or a date is `relative_unresolved`: `tomorrow + 1`, `tomorrow +1`, `tomorrow - 1`, `today + 1`, `2027-03-15 + 1`, `2027-03-15+1`, `2027-03-15 +1d`, `2027-03-15 - 1`, `in 2 days + 1`. `2027-03-15-16` stays `multiple_dates` (dates.md R2-1).
- C2: A list of days sharing one month and year is `multiple_dates`, joined by `,`, `, or`, `, and`, `+`, `and/or`, `/or`, `..` or `&`: `15, 16 March 2027`, `15th, 16th March 2027`, `15, or 16 March 2027`, `15 + 16 March 2027`, `15 and/or 16 March 2027`, `2027-03-15, 16`, `2027-03-15, or 16`, `2027-03-15, and 16`, `March 15, 2027, or 16`, `2027-03-15 and/or 16`, `2027-03-15..16`, `2027-03-15 & 16`. A single date followed by a comma and ordinary text (`March 15, 2027, to your dock`) still resolves.
- C3: Negation and exclusion words anywhere in the quote make it `relative_unresolved`: `no` (whole word), `instead of`, `rather than`, `except`, `excluding`, `other than`, `cancelled`, `canceled`. Examples: `no, 2027-03-15`, `2027-03-15 instead of 2027-03-22`, `2027-03-15 rather than tomorrow`, `everything except 2027-03-15`, `excluding 2027-03-15`, `other than 2027-03-15`, `2027-03-15 cancelled`. Words that merely contain these (`november`, `note`, `notice`, `nothing`, `cancellation`) are not affected.
- C4: Week-start forms next to a date or offset are `relative_unresolved`: `wk of 2027-03-15`, `w/c 2027-03-15`, `week commencing 2027-03-15`, `week beginning March 15, 2027`, `week 2027-03-15`, `wk 2027-03-15`, `w/c tomorrow`. (`week of` is already covered by dates.md S4.)
- C5: More hedges next to a date or offset are `relative_unresolved`: `about`, `roughly`, `circa`, `ca.`, `c.` only when directly before a date, `est.`, `estimated`, `maybe`, `possibly`, `perhaps`, `probably`, `hopefully`, a trailing `?`, and `±`. Examples: `about 2027-03-15`, `roughly tomorrow`, `circa March 15, 2027`, `ca. 2027-03-15`, `est. 2027-03-15`, `maybe 2027-03-15`, `2027-03-15?`, `2027-03-15 ?`, `+/- 2027-03-15`, `2027-03-15 +/- 2 days`, `in about 2 weeks` (unchanged).
- C6: Time words next to a date or offset are `relative_unresolved`: `EOD`, `COB`, `end of day`, `close of business`, `morning`, `afternoon`, `evening`, `tonight`, `at 10`, `at 10:30`, `by 5pm` (dates.md R2-6 already covers `a.m.`, `noon` and similar). Examples: `2027-03-15 EOD`, `tomorrow COB`, `2027-03-15 morning`, `tomorrow at 10`.
- C7: Words that mark an old or replaced date make the quote `relative_unresolved`: `was`, `were`, `previously`, `originally`, `formerly`, `moved from`, `delayed from`, `changed from`, `pushed from`, `slipped from`, `instead of` (already C3). Examples: `2027-03-15 was the original`, `originally 2027-03-15`, `moved from 2027-03-15`, `previously promised 2027-03-15`.
- C8: A count of weeks, days or months after the PO is `relative_to_order`: `2 weeks after PO`, `2 weeks after the PO`, `3 days after PO date`, `2 weeks from PO`, `ARO` forms stay as they are. `in 2 weeks after PO` is also `relative_to_order`.
- C9: Nothing that resolves today starts to resolve, and every existing row of `dates.test.ts` still passes unchanged. Words from C3 to C7 that appear only as part of a longer word (`november`, `nothing`, `cancellation`, `abouts`, `waste`, `morningside`, `estimate`) do not change the result: `November 15, 2027` still resolves. Plain quotes that resolve today (`2027-03-15`, `March 15, 2027`, `We can deliver on March 15, 2027 to your dock`, `tomorrow`, `in 2 weeks`) still resolve.
- C10: `parseDate` stays pure, linear in the quote length (a 100,000-character quote with many listed words parses well within a second), and has no module-level mutable state. Quotes with no date expression stay `no_date`, even if they contain a listed word (`no problem`).
- C11: Tests are named after the criterion or the dates.md id they pin, pin the exact reason per row, build non-ASCII characters from escapes, and add no duplicate rows.

## Out of scope

- Over-escalation tuning (`no problem` beside a valid date escalates, as for the `not` rule in dates.md R2-8). Narrow it from eval results, not in advance.
- Wiring into `index.ts`, field resolution, uncovered-value scan changes, or any change to `docs/mvp.md`.
- Languages other than English.

## Open questions

1. **Week-end forms.** `week ending 2027-03-15`, `w/e 2027-03-15`. (Working assumption: also `relative_unresolved`, same rule as week-start forms. Adds them to C4.)
2. **Old-date words, C7.** The Review round 4 note calls this mostly a quote-selection matter. (Working assumption: ambiguous anyway, since the safe default is to escalate.)
3. **Wider word list.** `cancellation`, `cancelling`, `nope`, `none`, `estimate`. (Working assumption: only the exact words in C3 and C5 are listed; the longer forms are not.)
4. **`at 10` and `by 5pm`, C6.** (Working assumption: ambiguous, since a time of day beside a date is already ambiguous in dates.md B3.)

## Decisions

Criteria C1–C11 approved. All four working assumptions approved as written (week-end forms `week ending` and `w/e` are added to C4). Earlier decision (recorded 2026-12-16): negation and exclusion words (`no`, `instead of`, `except`, `excluding`, `other than`, `cancelled`) and week-start forms (`wk of`, `w/c`, `week commencing`) all resolve as ambiguous (C3, C4).

## Review round 1 amendment

Found by `code-reviewer` and `rules-auditor`; all inside the approved criteria, so no new decision. Everything stays stricter-only.

- R1-1 (C9 regression): the `NOT_QTY` lookahead added in T4b made quotes that were `multiple_dates` resolve again (`2027-03-15 or 16/17`, `2027-03-15 & 1/2 pallet`, `2027-03-15 to 1.5 pallets`, `March 15, 2027 & 1/2`, `2027-03-15 through 16/17`, `15/03/2027 to 16/17`). Restore the HEAD behaviour for every existing joiner. The protection for the existing row `2027-03-15, 1/2 inch` (resolves) applies only to the new comma joiners. Pin each quote above as `multiple_dates`, and `2027-03-15/16/17` keeps `multiple_dates`.
- R1-2 (C1): after `today`, `tomorrow` or an in-N-days offset, a minus number of any length with or without spaces is `relative_unresolved`: `today-1`, `tomorrow-1`, `today - 14`, `tomorrow - 10`, `tomorrow -10`, `in 2 weeks -10`. After a date the single-digit limit stays so `2027-03-15 - 16` is still `multiple_dates`.
- R1-3 (C5): `c.`, `ca.` and `est.` directly before a date with no space are hedges: `c.2027-03-15`, `ca.2027-03-15`, `est.2027-03-15`, `c.March 15, 2027`.
- R1-4 (C2): spacing variants of day-list joiners are `multiple_dates`: `15 , 16 March 2027`, `15 ,or 16 March 2027`, `2027-03-15 ,16`, `2027-03-15 , 16`, `15 and / or 16 March 2027`.
- R1-5 (C4): `week-ending 2027-03-15`, `week-commencing 2027-03-15`, `week-beginning 2027-03-15`, `w / c 2027-03-15`, `w / e 2027-03-15` are `relative_unresolved`.
- R1-6 (C9 regression): `at N` and `by N` count as a time of day (C6) only when the number is not the start of a date. `by 15 March 2027`, `by 15/03/2027`, `at 15 March 2027`, `by 15th March 2027` and `by 15 Mar 2027` keep resolving as before (`by 15/03/2027` resolves to 2027-03-15 per C3). `by 5pm`, `at 10`, `at 10:30` stay ambiguous.
- R1-7 (C2, C10): a `?` directly after a date or offset, ASCII or fullwidth (`2027-03-15? Thanks`, `2027-03-15?)`, `2027-03-15 (?)`), is `relative_unresolved`.
- R1-8 (C10, C11 test hygiene): the "100,000-character day list" test must assert the exact reason the input really gives (it currently gives `no_date`) and a second one must build a real day list; drop the five C9 rows that duplicate older rows and leave a comment pointing to them; comment in the C2, C5 and C8 blocks which older rows already pin `2027-03-15 & 16`, `in about 2 weeks` and `in 2 weeks after PO`.

Not fixed here, recorded in the spec "Carried forward" as a follow-up and for the evals: the many other near-miss spellings found by the auditor (apostrophe-less `cant`/`dont`, `w/b`, `abt`, `TBD`, `EOB`, `rescheduled from`, Unicode dashes and look-alike or zero-width letters, `in 2 weeks of PO`), `scan()` rebuilding its text per match (about 1 s at 100,000 characters of repeated `today `), and `PO no. 4501 2027-03-15` escalating on bare `no`.

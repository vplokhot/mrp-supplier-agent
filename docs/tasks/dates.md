# Task: parse dates from quoted text

Branch: `feat/dates`
Related: §5 "Dates" and "Ambiguous (R6)" (docs/mvp.md); invariant 5 (pure decision logic: no I/O, no clock, no environment) and invariant 6 (validate everything from the untrusted side) in docs/architecture.md section 3; spec `docs/specs/m1-decision-engine.md`, T4

## Goal

Add two functions in `packages/core/src/parsing`:

- `parseDate(quote, sentAt, timeZone)`: turns the text quoted for a date field into one calendar day (`YYYY-MM-DD`) or "ambiguous", with a reason. Code decides; the model's own reading of a date is never used.
- `toPlantDate(sentAt, timeZone)`: the calendar day of the sent time in the plant time zone. T6 uses it for the "earlier than the sent date" check.

## Interface

```ts
type DateAmbiguity =
  | "no_date" // the quote contains no date expression
  | "no_year" // month and day, no year; or a year-less numeric date
  | "day_month_swappable" // numeric, day and month could be swapped
  | "invalid_date" // not a real calendar day (Feb 30, 13th month, year 0000)
  | "weekday" // "Friday", "this Friday", "next Friday"
  | "relative_to_order" // "2 weeks ARO"
  | "relative_unresolved" // "next week", "end of month", "in 2 months", "in 5 business days"
  | "multiple_dates"; // more than one distinct date expression

type DateParse =
  | { status: "resolved"; date: string }
  | { status: "ambiguous"; reason: DateAmbiguity };

function parseDate(quote: string, sentAt: string, timeZone: string): DateParse;
function toPlantDate(sentAt: string, timeZone: string): string;
```

`sentAt` is an ISO 8601 time with offset (the `Reply.sentAt` shape). `timeZone` is an IANA name passed in (`America/Vancouver` is the MVP default, supplied by `apps/runner`). Core has no built-in default.

## Acceptance criteria

- C1: Given an ISO date (`2027-03-15`), when parsed, then it resolves to that date.
- C2: Given a month-name date that includes a year, when parsed, then it resolves. Accepted shapes: `March 15, 2027`, `March 15 2027`, `Mar 15, 2027`, `Sept 15, 2027`, `15 March 2027`, `15-Mar-2027`, `March 15th, 2027`, `15th of March 2027`. Month names are English, full or 3-letter (plus `Sept`), in any case; ordinal suffixes `st`, `nd`, `rd`, `th` are accepted and optional.
- C3: Given a numeric date with a year in the form `a/b/yyyy`, `a-b-yyyy` or `a.b.yyyy` (one separator used twice), when exactly one part is above 12, then that part is the day and the other is the month (`15/03/2027` and `03/15/2027` both resolve to 2027-03-15). When both parts are equal (`05/05/2027`), it resolves.
- C4: Given a numeric date where both parts are 12 or below and differ (`03/04/2027`), when parsed, then it is ambiguous with `day_month_swappable`. Given both parts above 12 (`25/25/2027`) or a day that does not exist (`31/04/2027`), then `invalid_date`.
- C5: Given a two-digit year in a numeric or month-name date (`15/03/27`, `15 Mar 27`), when parsed, then the year is 2000 plus those digits. A year with 3 or 5 digits is not a date expression.
- C6: Given a month and day with no year (`March 15`, `15 March`, `03/15`, `15/03`, `3-15`), when parsed, then it is ambiguous with `no_year`. This covers fragments of a longer date such as `03-15` quoted from `2027-03-15` (T3 leaves such fragments to the parser).
- C7: Given a date that is not a real calendar day (`2027-02-30`, `2027-13-01`, `0000-01-01`, `February 29, 2027`), when parsed, then it is ambiguous with `invalid_date`. February 29 in a leap year resolves.
- C8: Given a counted offset, when parsed, then it resolves from the sent date in the plant time zone: `today` is that day, `tomorrow` is +1 day, `in N days` is +N days, `in N weeks` is +7N days (also `in a week`, `in a day`, `in 1 day`). N is digits or the words one to twelve, any case. The result is correct across month ends, year ends and leap days.
- C9: Given a weekday phrase (`Friday`, `this Friday`, `next Friday`, `by Fri`), when parsed, then it is ambiguous with `weekday`. Full names and 3-letter abbreviations, any case.
- C10: Given a date relative to the order (`2 weeks ARO`, `3 weeks after receipt of order`, `2 weeks after order`, `ARO + 10 days`), when parsed, then it is ambiguous with `relative_to_order`.
- C11: Given any other relative phrase (`next week`, `end of month`, `end of March`, `early next month`, `in 2 months`, `in 5 business days`, `within 2 weeks`, `ASAP`, `soon`), when parsed, then it is ambiguous with `relative_unresolved`. Text with no date expression at all (`confirmed, thanks`, `12.50`, `PO-12345`, empty) is `no_date`.
- C12: Given a quote that contains a date expression inside a longer sentence (`We can deliver on March 15, 2027 to your dock`), when parsed, then the date is found and resolves.
- C13: Given a quote with more than one distinct date expression (`March 15, 2027 or March 22, 2027`; or one resolvable and one not, such as `2027-03-15 or next Friday`), when parsed, then it is ambiguous with `multiple_dates`. The same date written twice (`March 15, 2027 (2027-03-15)`) counts once and resolves.
- C14: Given a date expression directly attached to other letters or digits (`12027-03-15`, `x2027-03-15`, `2027-03-15T10:00:00Z`, `2027-03-155`, `March 15, 20271`), when parsed, then it is not read as a date: the result is `no_date`, or another reason if the rest of the quote has an expression of its own. A time of day on a date is therefore not accepted.
- C15: Given any quote, when parsed, then digits must be ASCII (fullwidth or Arabic-Indic digits are not recognized), months and weekdays must be English, and runs of whitespace (including line breaks and non-breaking spaces) count as one space. Text is compared in NFC form.
- C16: Given a `sentAt`, when converted, then the plant date follows the plant time zone and not the offset written in the string: `2027-03-15T02:00:00Z` with `America/Vancouver` is `2027-03-14`, and `2027-03-14T23:30:00-08:00` gives the same day as `2027-03-15T07:30:00Z` would. Daylight saving changes are handled: with `America/Vancouver`, `2027-03-14T07:59:59Z` is 2027-03-13 and `2027-03-14T08:00:00Z` is 2027-03-14 (before the change); `2027-03-15T06:59:59Z` is 2027-03-14 and `2027-03-15T07:00:00Z` is 2027-03-15 (after it); `2027-11-08T07:59:59Z` is 2027-11-07 and `2027-11-08T08:00:00Z` is 2027-11-08 (after the November change).
- C17: Given a `sentAt` that is not a real instant in ISO 8601 form with an offset, or a `timeZone` that is not a known IANA zone, when called, then `parseDate` and `toPlantDate` throw `RangeError`. (Both come from validated data or configuration, so this is a programming error, not a business case.)
- C18: Given the same inputs twice, when parsed, then the results are identical. The functions do no I/O and read no clock or environment (invariant 5); the current time is never used, only `sentAt`.

## Out of scope

- Comparing the date to the sent date or to the line ("earlier than the sent date" is a field-level ambiguity in T6, which calls `toPlantDate`).
- Prices, quantities, thousands separators and a dropped minus sign (T5); the uncovered-value scan over the whole message (T8).
- Languages other than English; non-Gregorian calendars; time of day.
- Wiring into `index.ts`, extraction, or the rules engine.

## Open questions

- Which date formats are in scope (C1–C7)? (working assumption: those listed. Not accepted: year-first with slashes or dots such as `2027/03/15`, month-year only such as `March 2027`, and 2-digit year-first.)
- Which counted offsets resolve (C8)? (working assumption: `today`, `tomorrow`, `in N days`, `in N weeks`, with N in digits or one to twelve. Months, business or working days, `within N …` and `N … from now` are ambiguous in the MVP, as the mvp.md list names only "in 2 weeks" and "tomorrow".)
- Same date written twice counts once (C13)? (working assumption: yes, mirroring the PO-number rule. Anything else is `multiple_dates`.)
- Where does "a date earlier than the sent date" live? (working assumption: T6, using `toPlantDate`. T4 returns the date even if it is in the past.)
- Invalid `sentAt` or `timeZone` throws (C17)? (working assumption: yes. The alternative is a third result kind that escalates.)
- A time of day or full timestamp on the date (C14)? (working assumption: not accepted, so `2027-03-15T10:00:00Z` is ambiguous. Supplier "dates" with times are rare, and the safe default is to escalate.)

## Decisions

All six working assumptions approved as proposed:

- Formats as listed in C1–C7. Not accepted: `2027/03/15`, `March 2027`, 2-digit year-first.
- Counted offsets: `today`, `tomorrow`, `in N days`, `in N weeks` (N digits or one to twelve). Months, business or working days, `within N …` and `N … from now` are ambiguous.
- The same date written twice counts once; anything else is `multiple_dates`.
- "Earlier than the sent date" is checked in T6 using `toPlantDate`; T4 returns past dates as they are.
- Invalid `sentAt` or `timeZone` throws `RangeError`.
- A time of day or full timestamp on a date is not accepted (ambiguous).

## Review round 1: clarifications

Found by `code-reviewer`; B7, S3 and S4 approved by the user. All make the parser stricter.

- B1: Compound offsets are `relative_unresolved`, not a plain offset: `the day after tomorrow`, `2 days after tomorrow`, `2 weeks from tomorrow`, `a week from tomorrow`, `tomorrow + 1 week`, `1 week from today`, `today + 2 weeks`, `in 2 weeks and 3 days`, `in 1 week, 2 days`, `in 2 weeks from the 20th`, `in a week or two`, `in 2 or 3 weeks`.
- B2: An offset applied to a date is `relative_unresolved`: `2027-03-15 + 2 days`, `3 weeks after 2027-03-15`.
- B3: A time of day anywhere beside a date makes the quote ambiguous (`relative_unresolved`): `2027-03-15 10:00`, `2027-03-15 at 10am`, `2027-03-15 at 23:00 UTC`.
- B4: A two-digit year counts only when it ends the expression (not followed by a space and another number or letter). `March 15 30 pcs`, `ship March 15 50 units`, `15 Mar 30 units`, `Mar 27, 28 pcs` are `no_year`. `15 Mar 27` still resolves (C5).
- B5: A `timeZone` must be an IANA region name (`Area/Location`) or `UTC`. Offsets (`-08:00`, `+00:00`) and abbreviations (`PST`, `EST5EDT`) throw `RangeError` (C17).
- B6: C14's "attached to letters or digits" covers any Unicode letter, number, mark or underscore (`\p{L}`, `\p{N}`, `\p{M}`, `_`), not only Latin: `Ж2027-03-15`, `2027-03-15ж`, `α15 March 2027`, `2027-03-15_x`, a combining mark after the date.
- B7 (decided): a numeric date with a two-digit year is `day_month_swappable` when a year-first reading is also a valid calendar date. `28-03-27` and `15/03/27` are ambiguous; `15/03/99` resolves (day 99 does not exist). Four-digit years and month-name dates are unaffected. The user will add the matching wording to the mvp.md Dates paragraph.
- S1: Offset N is 1 to 3 digits or a word. Every returned date is checked as a real `YYYY-MM-DD` (year 0001–9999); otherwise `parseDate` returns `invalid_date` and `toPlantDate` throws `RangeError`.
- S2: Reasons: `in about 2 weeks`, `mid-March`, `yesterday`, `2 weeks` (alone) are `relative_unresolved`. A fraction or version number (`1.5`, `Rev 1.2`, `1/2`, `3/4 inch`) is `no_date`, not `no_year`, and does not count toward `multiple_dates`. `March 15,2027` resolves.
- S3 (decided): a weekday directly attached to a date (`Friday, March 15, 2027`) counts once; the date resolves only if the weekday matches that date. A mismatch is `invalid_date`. A weekday alone is still `weekday`.
- S4 (decided): qualifiers make the quote `relative_unresolved`: `not`, `before`, `until`, `or later` and `week of` next to a date or offset (`not tomorrow`, `before tomorrow`, `until tomorrow`, `2027-03-15 or later`, `in 2 weeks or later`, `the week of 2027-03-15`). `by` and `after` are not qualifiers here: `by March 15, 2027` still resolves.
- S5–S7: tests pin the exact reason per row (no loose "any of these reasons" checks), remove duplicate rows, write invisible characters (NBSP, NFD) as escapes, and name the NFC test for what it shows.

## Review round 2: clarifications

Found by `code-reviewer`; all approved by the user, including a third review round. All make the parser stricter.

- R2-1: A day range is `multiple_dates`: `15-16 March 2027`, `15/16 March 2027`, `15 or 16 March 2027`, `15th-16th March 2027`, `between 15 and 16 March 2027`, `2027-03-15/16`, `2027-03-15-16`, `2027-03-15 or 16`. A bare day (1–31, optional ordinal) joined to a date by `-`, `–`, `/`, `or`, `and`, `to` or `&` counts as a second expression. An ISO date followed directly by `[-/.]` and a digit is not a date.
- R2-2: Two-digit year: followed by `.`, `,`, `/` or `-` plus a digit, or by `%`, it is not a year, so `March 15 12.50`, `March 15 30%`, `March 15 30-40 pcs` are `no_year`. Four-digit year in the form without a comma: followed by a space and another number or a quantity word, it is not a year (`ship March 15 5000 units` is `no_year`); `March 15 2027` still resolves. `Mar 27, 28` (comma, then a two-digit "year" from 01 to 31) is ambiguous: `no_year`.
- R2-3: An offset or `today`/`tomorrow` followed by `from|after|following|upon …` is `relative_unresolved`: `in 2 weeks from now`, `in 2 weeks after receipt of payment`, `in 10 days after deposit`, `in 2 weeks from shipment`, `tomorrow after payment`. When the anchor is the order, PO or receipt of order (`in 2 weeks from order`, `from PO`) it is `relative_to_order`.
- R2-4: Hedged or double offsets are `relative_unresolved`: `in a week or so`, `in 2 weeks or so`, `in 2 weeks and a half`, `in 2 weeks, maybe 3`, `tomorrow or the day after`, `tomorrow or the next day`.
- R2-5: `the day after 2027-03-15`, `the week after 2027-03-15`, `the following day after …`, `prior to 2027-03-15` are `relative_unresolved` (B2 also for non-numeric counts).
- R2-6: Time of day also covers `10 a.m.`, `10 p.m.`, `at noon`, `midnight`, and 24-hour forms such as `1700 hrs` and `17h00`: `relative_unresolved`.
- R2-7: `not` may be followed by `by`, `on` or `for` before the date: `not by tomorrow` is `relative_unresolved`.
- R2-8: Added qualifiers: `no earlier than`, `at the earliest`, `or after`. Any negation word anywhere in the quote (`not`, `cannot`, `can't`, `won't`, `unable`) makes the quote `relative_unresolved`.
- R2-9: Test hygiene: write the raw combining accent at test lines 624–625 as an escape.

## Review round 3: clarifications

Found by `code-reviewer`; approved by the user (fourth round). All make the parser stricter. Over-escalation findings (`net 30 days` counted as a date, a quantity after a joiner read as a range, `4h window` read as a time, negation in unrelated sentences, `March 15-16, 2027` shown as `no_year`) are deferred to T8 and the evals.

- R3-1: Test hygiene (R2-9 completed): the raw U+0301 at test lines 624–625, the raw NBSPs at 646–647 and the NFD `Café` at 651 and 656 are written as escapes.
- R3-2: More day ranges are `multiple_dates`: `15th to the 16th of March 2027` (an optional `the` before the second day), `15./16.03.2027`, `2027-03-15 thru 16`, `2027-03-15 through 16` (`thru` and `through` join like `to`).
- R3-3: Negation (R2-8) also covers `n't` contractions with a straight or curly apostrophe (`isn't`, `don't`, `doesn't`, `wasn't`, `couldn't`, …), `never` and `impossible`: `2027-03-15 isn't possible`, `don't ship 2027-03-15`, `never 2027-03-15`, `2027-03-15 impossible` are `relative_unresolved`.
- R3-4: `on or after` and `earliest` are qualifiers: `on or after 2027-03-15`, `on or after tomorrow`, `2027-03-15 earliest` are `relative_unresolved`.
- R3-5: Hedge qualifiers: `around`, `approx`, `approx.`, `approximately`, `~`, `tentative`, `tentatively` and `TBC` next to a date or offset make the quote `relative_unresolved` (`around 2027-03-15`, `~2027-03-15`, `2027-03-15 tentative`, `TBC 2027-03-15`). Whole words only.

## Review round 4: deferred to a hardening task (T4b)

`code-reviewer` approved R3-1 to R3-5 and C1–C18 as written. The user chose to commit T4 and handle these in a follow-up task before T6 (`parseDate` is not wired into anything yet). They are wrong-day resolves, so T4b must fix them:

- A number offset with no unit: `tomorrow + 1`, `tomorrow +1`, `today + 1`, `2027-03-15 + 1`, `2027-03-15+1`, `2027-03-15 +1d` (should be `relative_unresolved`).
- Day lists with `,`, `, or`, `, and`, `+`, `and/or`, `..`: `15, 16 March 2027`, `15th, 16th March 2027`, `15 + 16 March 2027`, `15 and/or 16 March 2027`, `2027-03-15, 16`, `2027-03-15, or 16`, `March 15, 2027, or 16`, `2027-03-15 and/or 16`, `2027-03-15..16` (should be `multiple_dates`).
- Plain negations and exclusions, needing a user decision: `no` (whole word), `instead of`, `rather than`, `except`, `excluding`, `other than`, `cancelled`.
- Week-start forms, needing a user decision: `wk of`, `w/c`, `week commencing`, `week beginning`, `week 2027-03-15`.
- Suggestions: more hedges (`about`, `roughly`, `circa`, `ca.`, `est.`, `maybe`, `possibly`, trailing `?`, `±`); time words (`EOD`, `COB`, `morning`, `at 10`); words marking an old date (`was`, `previously`, `originally`, `moved from`, `delayed from`; mostly a quote-selection matter for the eval set); `2 weeks after PO` should be `relative_to_order` (C10 pattern lacks `po`).

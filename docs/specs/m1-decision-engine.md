# M1 spec: decision engine

Milestone M1 of [the roadmap](../roadmap.md). Rules are in [mvp.md](../mvp.md) section 5, contracts and invariants in [architecture.md](../architecture.md). If this spec disagrees with either, stop and ask.

**Delivers:** given reply facts, an extraction and a PO line, a correct `Decision`. No I/O, database or model calls.

## Decided

- **R5, what counts as the last applied supplier reply.** `lastAppliedReplyAt` is set by auto-apply, by acknowledge, and by an approval that writes the line. It holds the **sent time of that reply**, not the time of the action, and never moves backwards. M1 only reads it; M2 writes it. A reply sent at exactly that time is not "before" it.
- **R13 is limited by reply type.** It applies only to `confirmation` and `date_change`. Other types fall to R15.
- **Nothing to write on approval.** Whichever rule fired, `proposedChange` is empty when the reply type is `partial_shipment`, there is more than one delivery split, or the stated unit is unknown.
- **`other` reply type.** For invoices, price lists and the like. It always escalates.
- **PO number format is configuration**, because it may change.
- **Two PO numbers in one reply escalate** (R3).
- **A bare number can identify the PO.** `12345` counts when it equals a PO of the sender's own supplier and is not inside a quoted price, quantity or date.
- **A date with no year is ambiguous.**
- **"Next Friday" is ambiguous**, because it can mean the coming Friday or the one after.

`mvp.md` and invariant 2 of `architecture.md` have been updated to match these decisions.

## Tasks

One `/task` and one commit each, in this order. The order keeps auto-apply last: until T13 the engine cannot return `auto_apply`.

| #   | Task                             | Delivers                                                                                                       | Rules      | Needs       |
| --- | -------------------------------- | -------------------------------------------------------------------------------------------------------------- | ---------- | ----------- |
| T1  | Domain contracts                 | Zod schemas for `Supplier`, `PoLine`, `Reply`, `DemandItem`, `ReviewItem`, `AuditEntry`, actions, reason codes |            |             |
| T2  | Extraction and decision contract | Zod schemas for `ExtractedField`, `ReplyExtraction`, `Decision`                                                |            | T1          |
| T3  | Quote verification               | Each quote appears verbatim in subject, new message or attachment text, after whitespace normalization         | inv. 6     | T2          |
| T4  | Dates                            | Quoted text and sent time to a date or "ambiguous"                                                             | §5 Dates   | T1          |
| T5  | Prices and quantities            | Quoted text to integer cents, currency and price basis; to a decimal quantity and unit                         | R7, R8, R9 | T1          |
| T6  | Field resolution                 | Extraction to parsed values: the field-level ambiguity list                                                    | R6         | T3–T5       |
| T7  | PO references                    | Find PO numbers in text, in every configured spelling                                                          | R1, R3     | T1          |
| T8  | Uncovered-value scan             | Values in the new message or attachment text that no quote covers                                              | R6         | T4, T5, T7  |
| T9  | Matching                         | Sender to supplier; reply to PO line                                                                           | R2, R3     | T7          |
| T10 | Rules: routing                   | Engine skeleton with R15 as the default, then set-aside, sender, line, pending item, age                       | R1–R5, R15 | T2, T9      |
| T11 | Rules: values                    | Ambiguity, price and currency, quantity and splits, unit; `proposedChange`                                     | R6–R9      | T6, T8, T10 |
| T12 | Rules: dates at risk             | Earlier date, work-order impact, over threshold                                                                | R10–R12    | T11         |
| T13 | Rules: the two automatic paths   | Small slip auto-applies; confirmation auto-applies or acknowledges. End-to-end table over every rule           | R13, R14   | T12         |

`rules-auditor` runs on T9–T13, and on parsing changes once the rules call that code.

**Extraction trial** (not a task, nothing committed): run a draft prompt on about 5 sample replies and check that the model can fill the T2 contract. Needs an API key. The roadmap puts it at the end of M1; running it right after T2 is better, because a contract change is cheap then.

**New dependency:** `zod` in `packages/schemas`, added with `pnpm add` in T1.

## PO numbers (T7, T9)

Suppliers do not copy our format: `PO 12345`, `PO#12345`, `P.O. 12345`, or just `12345`. A strict pattern would miss these, and R1 could then set aside a reply about a PO (success criterion 3). So there are two kinds of reference.

**Configuration:** the shape of the number (now 5 digits), the labels that introduce it (`PO`, `P.O.`, `Purchase Order`), and the canonical form (`PO-12345`). More than one format can be listed, for a changeover period when old and new numbers are both open. Defaults live in `apps/runner`.

| Kind     | Looks like                                                                                                                 | Blocks set-aside (R1) | Identifies a PO (R3)  |
| -------- | -------------------------------------------------------------------------------------------------------------------------- | --------------------- | --------------------- |
| Labelled | A label, then optional `#`, `-`, `:`, `No.` or `number`, then the number. Any case, with or without spaces.                | Yes                   | Yes                   |
| Bare     | The number alone, not part of a longer run of digits. A suffix such as `12345-1` still counts. Prices and decimals do not. | Yes                   | If it matches (below) |

- **Counting.** Two different PO numbers escalate. The same PO written two ways counts once. A labelled number counts even if no such PO exists.
- **When a bare number identifies a PO.** It equals a PO number of the sender's own supplier, open or closed, and is not inside a quoted price, quantity or date. Otherwise it is not counted: it only blocks set-aside, and a reply with no other reference escalates under R3.
- **Contract (T1).** `Reply.foundPoNumbers` records each number with its kind, labelled or bare, so matching can treat them differently.
- **Line.** The one PO must belong to the sender's supplier, and the line is its sole active line, or the one the quoted line number names.
- **Cost.** A US ZIP code or other 5-digit number will keep an irrelevant reply from being set aside, so it goes to review. That is the safe direction; measure it with evals.

## Other mechanics (proposed; approve or change)

- **UoM aliases.** The table already agreed in [normalize-uom](../tasks/normalize-uom.md): `EA`, `M`, `KG` only.
- **Plant time zone.** `America/Vancouver`, as in `.env.example`. The sent time is converted to a plant date before any date comparison.
- **Threshold.** 3 calendar days (mvp.md R12).
- **Currency.** `CAD`, `CA$` and `C$` mean CAD; `US$` and `USD` and other codes are not CAD. A bare `$` states no currency.
- **Number formats.** `,` groups thousands and `.` is the decimal point. Anything else, such as `1.000,50`, is ambiguous.
- **Uncovered values.** Deliberately broad to start: every number, every date form, relative date phrases ("next week", "end of month", "tomorrow"), and number words from "two" up, plus "dozen" and "half". A value is covered only if it is the value parsed from the quote of its own field, or equals a value the line already has (mvp.md §5). A quote holding more than one value of the type its field expects makes that field ambiguous. The reference that identified the PO and the quoted line reference are not counted as values. Phone numbers and addresses will therefore escalate; narrow this from eval results, not in advance.
- **Reason wording.** One sentence: rule id, what differs, the stated value and the line's value. Example: `R7: unit price differs: stated 13.00 CAD, line 12.50 CAD.` Quotes of reply text are never copied into the reason.

## Carried forward

- **T8, to T9:** `findPoNumbers` returns canonical numbers, not the text as written, but `findUncoveredValues` needs that text in `ignoredTexts` to keep the PO reference from counting as a value. T9 may need a small T7 follow-up that returns spans.
- **T9, to T11:** the PO reference text must not be passed as `ignoredTexts` if it covers digits that are also a value, or both the scan and the matching guard miss it.
- **T9, line reference:** with no `lineRef`, a reply about a closed line of a multi-line PO matches the sole active line. A stricter rule (escalate when the PO has more than one line of any status) would be a spec change.
- **T9, shared domains:** a domain listed by one supplier while another supplier lists an address on it resolves other addresses to the domain owner. Configuration checks could flag it.
- **T8, schema cap (T2):** the quote search is linear per quote, but total time still grows with text length times the number of distinct quotes, and a quote of about 250 characters or more makes the presence check (`indexOf`, also in `verifyQuotes`) slow on near-match text (about 100 ms for 2,000 characters). Cap the extraction schema: about 10 quotes per field, about 50 quote strings per extraction, about 300 characters per quote. Raise with the extraction prompt and T11; a cap would also let the scan be simplified.
- **T8, two-digit years:** `15 March 27 units` reads the `27` as the year, so a quantity can be hidden when the date equals a line date. Check against the evals.
- **T5 follow-up:** `parsePrice` resolves a price with a currency marker glued to the end (`12.50US$`, `12.50C$`) while `parseCurrency` calls the same text ambiguous. T6 escalates on the disagreement. Align the two parsers in a small follow-up.
- **T6:** the word after a price basis is a wildcard in `parsePrice` (`$12.50/approx` resolves to 1250), so T6 must run `parsePriceBasis` on the price quote as well as on the basis field's quote. Currency and quantity quotes that name an unknown unit (`500k`, `5 thousand`) rely on R9 escalating unknown units.
- **T10, small follow-ups:** (1) `routing.ts` has its own strict timestamp parser, duplicating the regex in `parsing/dates.ts`; move both onto one `parseEventTime` helper. (2) R5 parses `sentAt` only when the line has a last applied reply, so a malformed `sentAt` passes unnoticed otherwise; parse it first (C11 allows this reading). (3) `decide` checks `!== null`, so a rule returning `undefined` would be returned as is; use `!= null`, and `== null` for `poMatch`. (4) Add tests for fractional seconds, leap days and year boundaries in R5. (5) Share one test input helper between the two test files. (6) The write core (M2) must give `RulesInput.hasPendingItem` as a real boolean, and T11 and later must validate `sentAt` themselves.
- **T4b (done), follow-up and evals:** the main wrong-day families are closed. Still open, found by `rules-auditor` and not fixed: other spellings of the same ideas (`cant`/`dont` without an apostrophe, `w/b`, `abt`, `TBD`, `EOB`, `rescheduled from`, `in 2 weeks of PO`), Unicode dashes and minus signs, zero-width or look-alike letters that defeat every word list, times such as `by 17.00` or `at 10-11` after a date, `2027-03-15, 16/17`, and `2027-03-15 ( ?)`. `scan()` rebuilds its text per match, so a quote of 100,000 characters of repeated `today ` takes about 1 s. A bare `no` also escalates `PO no. 4501 2027-03-15`. Handle these from eval results, and cap quote length with the T2 schema cap.
- **T11, found by `rules-auditor`, needs a decision before T13:** the rules compare currency with the literal `CAD` and never read the line's `currency`. A line whose currency is not CAD (the shared test lines use `USD`) plus a reply in CAD or a bare `$` passes R7 when the cents are equal, and R14 could then auto-apply or acknowledge it. Options: R7 escalates when `line.currency` is not CAD, or the stated currency is compared with the line's. Changes approved C8 and question 6, so it needs the user.
- **T11, smaller follow-ups:** (1) R6 reads only `resolved.ambiguities`; also fire on any field whose state is `ambiguous`, with a test. (2) With exactly one delivery split, R7 or R9 can still carry a change (including `promisedDate`); decide whether one split blocks every change. (3) The R7 to R9 change can carry an earlier or late `promisedDate` that R10 to R12 would have escalated; M2 must show the whole `proposedChange`. (4) Price basis is checked against the line's unit, not the stated unit. (5) The R3 reason prints `value(s)` unpluralised; the task text read `1 value`, `2 values`. (6) Reasons can print a reply-controlled three-letter code and `String(quantity)` can use exponent notation for extreme values. (7) Rename the C17 test "a unit rule carries a differing quantity" (it fires R8), fix the stray comment in `routing.test.ts`, and share one test input helper (T10 follow-up 5), now copied three times.
- **T12, follow-ups before or in T13:** (1) `thresholdDays` has no upper limit; once R13 exists, a misconfigured value widens the dates that auto-apply, so cap it or validate it in the runner. (2) The rules cannot tell "no work orders" from "demand failed to load": M2 must never default `demand` to `[]` on a load failure, or R11 silently stops firing and R13 could auto-apply a slip with a work order at risk. (3) C8 checks run only on some paths (a bad threshold, line date or demand `needDate` throws only when the stated date is later); validate them all up front in `compare()`, with tests for an earlier date with a bad `needDate` and a valid promised date with a bad requested date. (4) `RulesInput.reply.sentAt` is typed `string` but `ReplySchema` allows null; the runner must reject a null `sentAt` before building the input, and R5 parses it only for matched lines. (5) Tidy: the "(C17, C18)" comment in `change.ts` names ids from another task, the day-number comment in `dates.ts` is loose, and the repeated `poMatch` checks could go. (6) The test "C9: a single delivery split does not block the change" holds only when the date rules run alone (R8 catches every split first).
- **T12b (done), carried into T13:** (1) R13 must go through `compare()` in `dates.ts` so it gets the up-front validation and the 0 to 30 threshold cap. (2) T13's end-to-end table must include a USD line with a date-only +1 day reply; it must give R7, not R13. (3) The non-CAD-line guard lives only in R7, so R13 and R14 depend on rule order and on a matched line. (4) Bad configuration is validated only when R10 to R12 run; R6 to R9 firing first hides it. (5) `docs/mvp.md` R7 still has the old wording; the user edits it to "Stated currency is not CAD, the line's currency is not CAD, or stated unit price differs from the line". (6) Small: one exported ordered field list instead of three copies (`values.ts` twice, `resolve-fields.ts`); a named `MAX_THRESHOLD_DAYS`; a test for a listed name outside the fixed order and for duplicate list entries; tests for a bad `requestedDate` with a null `promisedDate`, and for threshold `Infinity` and `-0`.
- **T13, found by the reviewers, not fixed:** (1) The acceptance-only R14 path can auto-apply a reply that says "We accept the PO, delivery delayed a few days", "...on backorder" or "...with substitute part ABC": the uncovered-value scan flags no vague durations, and the model classifies it as a confirmation. Add these as eval cases and consider flagging "few/several/couple days or weeks" as a relative date. (2) R13 relies on rule order for most safety checks (line currency, forwarded, uncovered, ambiguity, splits, work orders); R14 re-checks the stated fields but not currency, forwarded or uncovered. A second check in both rules is cheap if `autoRules` is ever used outside `allRules`. (3) Tests: validation throws on a closed line (bad threshold or date, with `status: "closed"`), closed status in the C13 grid, sentinels for the uncovered `99` and unknown unit `sleeve` text, and rename the three R13 closed-line tests from `C8:` to `C2:`. (4) R14 and `compare()` each work out the current promised date; share one `currentPromisedDate(line)`. (5) `decide` throws on bad threshold, dates or `sentAt`; M2 must turn every exception into an escalation. (6) The status `confirmed` write for R13 and R14 is not in `proposedChange`; M2 must re-check the line (status, version) when it writes. (7) R5 lets a reply sent at exactly `lastAppliedReplyAt` through, as decided.
- **Caveat field (done), carried forward:** (1) The trial showed the acceptance-only R14 path auto-applying "accepted, on backorder"; `caveatQuote` closes it only when the model fills the field. No code backstop exists for a caveat the model leaves out (invariant 2); the evals must include caveat replies and count an empty field as a failure. (2) On a confirmation or date change a caveat turns R7 to R12 escalations into R6 with no proposed change, so the buyer loses the proposal; the docs should say so. (3) Docs the user edits: `docs/mvp.md` R6 row, "Ambiguous (R6)" and the model-judgment bullet; `docs/architecture.md` line 49, the `ReplyExtraction` table row and invariant 2. (4) M2's `RulesInput` builder needs a test that `caveatQuote` is carried through and never defaulted to null. (5) Still open: the ordinal-day gap ("the 10th" counts as an uncovered number, so R13 does not fire when a reply mentions the old date) and the vague-duration scan. (6) Test tidy-ups: the `withReasons` counter in the C9 test counts every row; the C7 test has no `else` for other reply types; `deepFreeze` is copied into three more tests; a zero-width-only caveat passes the schema (it fails at `verifyQuotes`, as `acceptanceQuote` does).
- **M2:** setting `lastAppliedReplyAt` on acknowledge changes no line value, so M2 must say whether it increments `version`.
- **M3:** decide whether the R1 check also reads quoted earlier messages. A "thanks" whose only PO number is in the quoted text could otherwise be set aside.

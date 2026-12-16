# Task: Uncovered-value scan (`findUncoveredValues`)

Branch: `feat/uncovered-values`
Related: R6 (`docs/mvp.md` section 5, "Ambiguous (R6)", reply level: "an uncovered value appears in the new message or attachment text"); invariants 2 (model judgments have code backstops), 5 (pure decision logic, configuration passed in) and 6 (validate everything from the untrusted side) in `docs/architecture.md`. Spec: "Uncovered values" under "Other mechanics" in `docs/specs/m1-decision-engine.md`.

## Goal

A pure function that lists every price, quantity and date-like value in the new message and the attachment text that nothing accounts for. A value is accounted for ("covered") only if it is the value parsed from the quote of its own field, or equals a value the PO line already has. This is the code backstop for the agent's "not stated" field states: a price, quantity or date the agent missed makes the reply ambiguous (R6) instead of being treated as unchanged. T11 reads the result; any entry means R6 at reply level.

## Shape

New file `packages/core/src/parsing/uncovered-values.ts` (and `uncovered-values.test.ts` next to it). Exports:

```ts
interface UncoveredValue {
  kind: "number" | "date" | "relative_date" | "number_word";
  source: "newMessage" | "attachmentsText";
  text: string; // the matched token, whitespace-normalized; for logs and the review screen only
}
interface UncoveredInput {
  texts: { newMessage: string; attachmentsText: string }; // no subject: it is never scanned
  extraction: ReplyExtraction; // the quotes (T2)
  resolved: ResolvedExtraction; // the parsed values (T6, resolveFields)
  line: Pick<PoLine, "quantity" | "unitPrice" | "requestedDate" | "promisedDate">;
  ignoredTexts: string[]; // e.g. the text that identified the PO
  context: ResolveContext; // sentAt, timeZone, uomAliases (T6)
}
findUncoveredValues(input: UncoveredInput): UncoveredValue[]
```

Like T3 to T7 it is not wired into `index.ts`. It reuses `parseDate`, `parsePrice`, `parseQuantity` and the whitespace normalization and quote-location rules of `verifyQuotes` (the shared helpers may be exported from `verify-quotes.ts` with no change in its behaviour).

## Acceptance criteria

What is found (broad on purpose, per the spec):

- C1 (numbers): every run of decimal digits (Unicode `Nd` and other `N` characters, any script) is a `number` token, with `.` or `,` joining digit groups when a digit follows (`12`, `12.50`, `1,234.56`, `1.234,56`, `0.5`). A `.` or `,` with no digit after it is not part of the token (`see 12345.` gives `12345`). Digits inside words count: `ABC12345`, `12345kg`, `A4`, `3pm`, `1st` give `12345`, `12345`, `4`, `3`, `1`.
- C2 (numeric dates): digit groups joined by the same separator `-`, `/` or `.` are one `date` token when they have three groups of 1 to 4, 1 to 2 and 1 to 4 digits (`2027-03-15`, `15/03/2027`, `03/15/27`, `15.03.2027`), or two groups joined by `/` or `-` of 1 to 4 and 1 to 2 digits or 1 to 2 and 1 to 2 digits (`3/15`, `03-15`, `2027-03`). A two-group token with `.` is a number, not a date (`12.50`). A token never starts or ends next to another digit.
- C3 (month-name dates): a month name (January to December in full; `Jan Feb Mar Apr Jun Jul Aug Sep Sept Oct Nov Dec`, each with an optional full stop; any letter case) together with an adjacent day (1 to 2 digits with optional `st nd rd th`, optionally with `of`) and an adjacent year (2 or 4 digits) is one `date` token in these forms: `15 March 2027`, `15th of March, 2027`, `March 15`, `March 15th, 2027`, `Mar. 15 2027`, `15-Mar-2027`, `March 2027`. A month name alone is also a `date` token (`delivery in March`), except `may`, which counts only inside such a form with a day or year (`May 15`, `15 May`) and never as the lone word.
- C4 (relative dates): each of these is one `relative_date` token, in any letter case: `today`, `tomorrow`, `yesterday`, `tonight`, `asap`, `eod`, `cob`, `eow`, `eom`; a full weekday name (`Friday`); a weekday abbreviation (`Mon Tue Tues Wed Thu Thur Thurs Fri Sat Sun`) only when its first letter is a capital; `this`, `next`, `last`, `coming`, `following`, `previous` or `upcoming` followed by `week`, `weekend`, `month`, `year`, `quarter` or a weekday name (`next week`, `this Friday`); `end`, `beginning`, `start` or `middle` followed by `of` and optionally `the`, then `week`, `month`, `year`, `quarter` or a month name (`end of month`, `end of the month`); `early`, `mid` or `late` followed by a space or hyphen and `week`, `month`, `year` or a month name (`mid-March`, `late week`); and a counted offset: optional `in`, `within` or `after`, then digits, a number word of C5, or (only after one of those three words) `a` or `an`, then optionally `business`, `working` or `calendar`, then `day`, `days`, `week`, `weeks`, `month`, `months`, `year`, `years`, `wk` or `wks`, then optionally `from now`, `from today`, `ARO`, or `after` plus optional `the` plus `PO` or `order` (`in 2 weeks`, `within three business days`, `2 weeks ARO`, `in a week`).
- C5 (number words): each of these is a `number_word` token, any letter case, whole words only: `two` to `twenty`, `thirty forty fifty sixty seventy eighty ninety`, `hundred thousand million billion`, `dozen`, `half`, `halves`; a hyphenated compound such as `twenty-five` is one token. Not counted: `one`, `zero`, ordinals (`second`, `third`), `couple`, `few`, `double`, `pair`, and words that merely contain these (`often`, `tent`, `halfway`, `twofold`).
- C6 (one token per value): at each position the longest token wins, tokens never overlap, and a number inside a date or relative-date token is not also reported (`15 March 2027` is one token; so is `in 2 weeks`; `March 15, 2027 and 16` is a date and a number). Tokens come in text order, `newMessage` first, then `attachmentsText`, with the right `source`.
- C7: Text with no values, or empty text, gives `[]`.
- C8 (normalization): both texts are NFC-normalized with runs of whitespace (including line breaks) collapsed to one space before scanning, so `15\nMarch  2027` is the date `15 March 2027` and the returned `text` is normalized.

What is covered (so not reported):

- C9 (own quote, quantity): a `number` token lying wholly inside an occurrence of the quote of `quantity`, when `resolved.quantity` is resolved and `parseQuantity` of the token gives that value, is covered (`500` inside the quote `500 EA` with quantity 500). The same holds for a delivery split's quantity quote and `resolved.deliverySplits[i].quantity`.
- C10 (own quote, price): a `number` token wholly inside an occurrence of the `unitPrice`, `currency` or `priceBasis` quote, when `resolved.unitPrice` is resolved and `parsePrice` of the token gives exactly that many cents, is covered (`12.50` inside `USD 12.50 each` with unit price 1250). A number in those quotes that is not the price (`per 100 kg`) is not covered.
- C11 (own quote, dates): a `date` or `relative_date` token wholly inside an occurrence of the `promisedDate` quote, the `shipDate` quote, or a delivery split's date quote is covered when that field is resolved and `parseDate` of the token (with `sentAt` and `timeZone` from the context) resolves to the field's date. A token that is ambiguous under `parseDate` is never covered this way (weekdays, `next week`, `15 March`).
- C12 (line values): wherever it appears, a `number` token is covered when `parseQuantity` of it equals `line.quantity`, or `parsePrice` of it equals `line.unitPrice` cents, or `parsePrice` of it equals the line total (`line.quantity` times `line.unitPrice`, rounded to whole cents). A `date` or `relative_date` token is covered when `parseDate` resolves it to `line.requestedDate` or to `line.promisedDate` (a null promised date covers nothing).
- C13 (strict): a token is not covered by a quote when only part of it lies inside the quote, when the owning field is not resolved (`not_stated` or ambiguous), when its value differs from the field's value, or when it lies in a quote of a field of another type (a quantity number inside the `shipDate` quote). Every `number_word` token is always reported: no parser reads number words, so no quote or line value covers one.
- C14 (quote occurrences): a quote is located the way `verifyQuotes` locates it (whitespace-normalized, trimmed, not starting or ending mid-token), in each of the two texts, and every occurrence covers; the same quote text appearing twice covers both. A quote that is not found anywhere covers nothing.

What is ignored (so not reported, not "covered"):

- C15: the text of every `lineRef` quote, in any field state, is ignored: tokens inside any occurrence of it are not reported (spec: the quoted line reference is not a value).
- C16: every occurrence of each non-blank string in `ignoredTexts` (after the same normalization and trimming) is ignored in the same way, when the occurrence does not touch a letter or digit on either side (`12345` ignored does not hide the `6` in `123456`). Blank strings are skipped. Ignored stretches act as separators: tokens beside them are not merged across them.

Contract:

- C17: an invalid `context.sentAt` or `context.timeZone` throws `RangeError`, even when both texts are empty.
- C18: pure, deterministic and non-mutating (frozen inputs are accepted); no I/O, clock or environment (invariant 5). The subject is not an input and is never scanned.
- C19: hostile 200,000-character inputs finish within the default test timeout (digits, `1.` repeated, `March ` repeated, `in ` repeated, `two ` repeated, `next ` repeated, a quote repeated 20,000 times with many occurrences). No pattern may backtrack catastrophically.

## Out of scope

- Reading emails, removing quoted messages, forward detection, choosing which text goes in `newMessage` and `attachmentsText`: M3 ingest.
- Which text identified the PO (what to pass in `ignoredTexts`): T9 matching. `findPoNumbers` (T7) returns canonical numbers, not source text, so T9 may need a small follow-up that returns spans; noted under Carried forward when T8 is written up.
- Turning the result into the R6 escalation, and the reason wording: T11.
- Field-level ambiguity (a quote holding more than one value): T5 and T6, already done.
- Narrowing the scan (phone numbers, addresses, ZIP codes escalate on purpose): done later from eval results.
- Wiring into `packages/core/src/index.ts`.

## Open questions

- **Interface.** The spec does not give the signature. (Working assumption: the `UncoveredInput` above. It takes the already-resolved fields from T6 rather than resolving again, so the caller must pass the `resolved` that belongs to the same `extraction`.)
- **Month names, weekdays and time words as values.** The spec lists "relative date phrases", not these exactly. (Working assumption: C3 and C4 as written: a lone month name counts except `may`; weekday abbreviations count only with a capital first letter, so `sat` the verb and `sun` the noun do not.)
- **Number-word vocabulary.** (Working assumption: C5 as written, from `two` up with `dozen` and `half`; `one`, `zero`, ordinals and `couple`, `few`, `double`, `pair` are not counted. A `one` in "one pallet" is therefore not reported. The agent's quantity field and R9 still cover a one-unit change.)
- **Digits inside identifiers** (`ABC12345`, part numbers, phone numbers, tracking ids, ZIP codes). (Working assumption: reported as numbers, as the spec accepts: "Phone numbers and addresses will therefore escalate".)
- **The returned `text`.** (Working assumption: it is for logs and the review screen; rules must not copy it into a reason, because reasons never contain quotes of reply text.)
- **The wrong-day risk in date parsing.** Coverage of a date relies on `parseDate`. Until T4b lands, a phrase such as `tomorrow + 1` or `15, 16 March 2027` could be covered by the wrong day. (Working assumption: accept, and land T4b before T10 to T13 rely on this, as already planned.)

## Decisions

All six working assumptions approved by the user ("approved"), together with C1 to C19 as written.

## Decision: C15 and C16 amended (implementation round)

`implementer` found that four tests (a `lineRef` quote that is exactly a number word, `two`, `twenty-five`, `dozen`, `half`) contradicted C15, which ignored everything inside a `lineRef` quote. Approved by the user: ignored stretches (C15 and C16) never hide `number_word` tokens. The scan still looks inside `lineRef` quote occurrences and `ignoredTexts` occurrences for `number_word` tokens and reports those; every other kind of token inside them stays ignored. No test is edited.

## Review round 1: amendments (approved by the user: "approved")

`code-reviewer` found one performance bug, two ways the backstop could lose a value, and two test-hygiene items. All approved as one more round:

- C19 (amended): quote location must cost time linear in the text plus the quote, not quote length times occurrences. A quote's edge characters are computed once per quote; the per-occurrence mid-token check is constant time. New test: a 4,000-character self-overlapping `lineRef` quote (`"a a a ..."`) on a 200,000-character text, and many long `lineRef` quotes, finish within the default timeout.
- C15 (amended): a `lineRef` quote is ignored only if `parseLineRef` accepts that quote on its own (a label and a number such as `line 2`, `item 3`). A longer quote such as `Line 1 now 900 pcs at $50` ignores nothing and its tokens are scanned normally. In an ambiguous field with several quotes, each quote that parses is ignored. The "number words are never hidden" amendment stays.
- C15 and C16 (amended): a `date` or `relative_date` token that is only partly inside an ignored stretch is still reported, whole. Examples: the text `line 2 weeks` with the `lineRef` quote `line 2` reports `2 weeks`; the ignored text `PO 2` against `PO 2 weeks` reports `2 weeks`; the ignored text `2027` in `ship 2027-03-15` reports `2027-03-15`. A token wholly inside an ignored stretch stays ignored, and the text `Line 2: delivery in 2 weeks` with the quote `Line 2` still reports `in 2 weeks` because it does not touch the stretch. Plain `number` tokens keep the current splitting around ignored stretches (`1,99,2` with `99` ignored gives `1` and `2`).
- Accepted as is: a two-digit year can read as part of a month-name date (`15 March 27 units` with the line's date 2027-03-15 is covered). To check against evals; recorded under Carried forward.
- Test hygiene: the C8 NFC test builds its decomposed and composed `e` with `String.fromCharCode`; the C19 `1.` repeated and `in 2` repeated tests assert exact output.

## Review round 2: fixes (approved by the user: "approve")

`code-reviewer` found one blocking bug and a runtime suggestion. Approved as a third round:

- Bug (no criterion change): when a date or relative date partly overlaps an ignored stretch and is reported whole, only split tokens wholly inside it are dropped. A split token that extends past the end of the reported date is rescanned from that end, so later values are kept. Examples that must report the trailing number: the `lineRef` quote `item 3` with the line's requested date 2027-03-15 on the text `item 3/15/27/28` (reports `28`) and on `item 3/15/2027/28`; ignored text `2027` on `2027-03-15-44` (reports `44`).
- C19 (amended): total quote-location time stays near-linear when there are many quotes: each quote is first checked with a native substring search and skipped when absent, and identical quotes (owner quotes, accepted `lineRef` quotes, `ignoredTexts`) are de-duplicated before searching. Tests: 2,000 accepted `lineRef` quotes, 5,000 delivery splits, and 10,000 `ignoredTexts` on 200,000-character texts each finish within the default timeout.
- Test hygiene: the C19 `lineRef` self-overlap test uses a long quote that `parseLineRef` accepts (for example `line` followed by a very long run of digits is not accepted; choose a form that is accepted and long, or note why none exists and rely on the ignored-text version).

## Review round 3: fixes (approved by the user: "approved")

`code-reviewer` found two blockers, both inside existing criteria. Approved as a fourth round:

- Dropped value (no criterion change): when a split token starts before a reported partly-ignored date and ends inside it, the part before the date is rescanned and kept, as the tail past the date's end already is. Examples: the text `March 15.03.2027` with ignored text `03.2027` reports `March` and the date `15.03.2027`; `due Sept 1.2.2027` with ignored text `2.2027` reports `Sept` and the date `1.2.2027`.
- C19 (restated): quote location is linear in text length plus quote length for each distinct quote. A native `indexOf` is used only to test whether a quote is present at all; occurrences of a present quote are found with a linear search (KMP or equivalent, prefix table built once per quote). Ignored occurrences are merged into a per-text marker (for example a difference array) instead of collecting every interval first. Tests (each finishing inside the default timeout, on 200,000-character texts): 40 distinct self-overlapping `priceBasis` quotes of about 1,000 characters each, 50 distinct self-overlapping `ignoredTexts` of about 2,000 characters each, and 2,000 distinct short self-overlapping `ignoredTexts` (no out-of-memory).
- Carried forward, not done here: total time is still the text length times the number of distinct present quotes. A cap on the number of quotes per field in the extraction schema (T2) would bound it. To raise with the extraction prompt and T11.

## Review round 4: owner-path runtime (approved by the user: "approved")

`code-reviewer` confirmed the round-3 repros and the run compression for ignored texts (0 differences against a naive version over 300,000 random cases) and found one blocker: owner quotes (quantity, price, currency, priceBasis, ship and promised dates, splits) are still checked and stored occurrence by occurrence. On a 200,000-character text such as `1 1 1 ...`, 80 distinct 2,000-character `priceBasis` quotes took 5.4 s (14.7 s over both texts) and 1,000 short `priceBasis` quotes took 72.6 s. Approved as a fifth round:

- C19 (restated for owner quotes): owner quotes get the same run compression as ignored texts. Occurrences of a periodic quote are kept as runs (start, count, step); the mid-token check runs only on the first two, last two and one middle occurrence of a run, because the neighbouring characters repeat inside a run; the coverage check (does a token lie wholly inside an occurrence of its owner quote) binary-searches the runs and computes the covering occurrence arithmetically. Results must equal those of a per-occurrence implementation.
- Tests: 200 distinct owner quotes over both texts, and 1,000 short `priceBasis` quotes (`1 1`, `1 1 1`, ...), each finishing within 2 s on 200,000-character texts of the shape `1 1 1 ...` (with a `USD 5.00` token so the owner quotes are searched). The existing 80-quote test is tightened to 2 s. A seeded differential test keeps run compression pinned to a naive per-occurrence oracle written in the test file, for ignored texts and for owner-quote coverage, on small periodic texts over a small alphabet.
- Follow-up, separate task, not done here: cap the quotes in the extraction schema (T2): about 10 per field, about 50 quote strings per extraction, about 300 characters per quote. Bounds the long-quote `indexOf` presence check, which is slow for patterns over about 250 characters on near-match texts (about 100 ms per 2,000-character quote; `verifyQuotes` pays the same cost today). Recorded under Carried forward in the spec when T8 is written up.

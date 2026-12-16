# Task: M1 T3, quote verification

Branch: `feat/quote-verification`
Related: task T3 in [the M1 spec](../specs/m1-decision-engine.md); invariant 6 and invariant 2 in architecture.md section 3; R6 and R14 in mvp.md section 5 (quotes are the backstop for the model's judgments)

## Goal

Add `verifyQuotes(extraction, source)` in `packages/core/src/parsing`: a pure check that every quote in a `ReplyExtraction` really appears in the reply text, so a fabricated or misplaced quote is caught before anything is parsed or decided.

## Acceptance criteria

- C1: Given an extraction and the reply's `subject` (may be `null`), `newMessage` and `attachmentsText`, when verified, then the result is `{ ok: true, failures: [] }` if every quote is found, and `{ ok: false, failures }` otherwise.
- C2: Given the quotes of the extraction, when verified, then all of these are checked: every quote of every field (`lineRef`, `quantity`, `uom`, `unitPrice`, `currency`, `priceBasis`, `promisedDate`, `shipDate`), `replyTypeQuote` when set, `acceptanceQuote` when set, and the `quantity` and `date` quotes of each delivery split when set. A `null` quote is skipped. An extraction with no quotes is `ok`.
- C3: Given a quote that appears in the subject, in the new message, or in the attachment text, when verified, then it is found. The three texts are searched one at a time and never joined, so a quote that runs across the end of one text and the start of the next is not found.
- C4: Given text in a quoted earlier message, which ingest has removed from `newMessage`, when a quote contains only that text, then it is not found.
- C5: Given whitespace, when comparing, then every run of whitespace (spaces, tabs, line breaks, no-break space) in both the quote and the text counts as a single space, and a quote's leading and trailing whitespace is ignored. Text is also compared in Unicode NFC form. Nothing else is normalized: case matters, and look-alike characters (fullwidth digits, for example) do not match their ASCII forms.
- C6: Given a quote that has no visible character once whitespace is normalized (empty, only whitespace, or only zero-width and other format characters such as U+200B or U+FEFF), when verified, then it fails with reason `no_visible_text`, even if the text contains those characters.
- C7: Given a quote that is found only inside a longer word or number, when verified, then it fails with reason `mid_token`: a quote that starts with a letter or digit must not follow a letter or digit, one that ends with a letter or digit must not precede a letter or digit, and a digit directly joined to a digit by `.` or `,` counts as the same number. So `12.50` is not found in `112.50` or `12.505`, and `EA` is not found in `each`. A quote that has one proper occurrence passes even if it also occurs inside a word elsewhere.
- C8: Given a quote that is not in any text, when verified, then it fails with reason `not_found`.
- C9: Given several bad quotes, when verified, then the result lists all of them, in the order of the extraction, each as `{ path, quote, reason }`. The path names the quote: `quantity.quotes[0]`, `replyTypeQuote`, `acceptanceQuote`, `deliverySplits[1].quantity` or `deliverySplits[1].date`.
- C10: Given the same input twice, when verified, then the results are identical, and the function does no I/O and reads no clock or environment (invariant 5).

## Out of scope

- Checking the shape of the extraction (done by the schema, T2).
- Wording the tool error for the agent, and counting invalid submissions (`extraction_invalid`), which belong to the MCP server (M4).
- Parsing quote values, and the uncovered-value scan (T4 to T8).
- Wiring into `index.ts`, as for the other parsing helpers.

## Open questions

- Should a quote be rejected when it starts or ends in the middle of a word or number (C7)? This stops a quote of `12.50` from standing in for a reply that says `112.50`. The cost: a reply that writes `100pcs` needs the whole `100pcs` quoted, and a miss costs the agent a retry. (working assumption: yes)
- Should the delivery split quotes be verified (C2)? Invariant 6 in architecture.md names field quotes, `replyTypeQuote` and `acceptanceQuote` only. (working assumption: yes, and the invariant gets the words "and delivery split quotes", which is an edit for the user)
- Is case-sensitive comparison right? A model that changes the case of a quote then fails once and retries. (working assumption: yes; matching is verbatim except for whitespace and NFC)

## Decisions

The user approved the criteria and all three working assumptions:

- A quote that starts or ends in the middle of a word or number is rejected (C7).
- Delivery split quotes are verified (C2). The words "and delivery split quotes" belong in invariant 6 of architecture.md; that edit is the user's.
- Matching is case-sensitive and verbatim, except for whitespace and NFC form (C5).

## Review round 1: clarifications

The reviewer found four ways a misplaced quote could pass. Each is a reading of the approved criteria, not a new rule:

- B1 (C7): a quote that starts or ends at a `.` or `,` that sits inside a number is mid-token. `.50` in `12.50`, `12.` in `12.50`, `,500` in `1,500` and `1,` in `1,500` all fail with `mid_token`. `approx.` in `approx.5` still passes, because that joiner follows a letter.
- B2 (C7): when the boundary check looks at the character before or after a match, it skips format characters (`\p{Cf}`, such as U+200B, U+00AD and U+2060). `12.50` in `1\u200b12.50`, `500` in `1\u00ad500` and `1` in `1\u200b000 pcs` all fail with `mid_token`. The match itself stays verbatim.
- B3 (C8): a quote that is not well-formed Unicode (a lone surrogate) fails with `not_found`, so it can never match half of a character.
- B4 (C9): failures are listed in the order of the schema's keys: `replyTypeQuote`, the eight fields in the order `lineRef`, `quantity`, `uom`, `unitPrice`, `currency`, `priceBasis`, `promisedDate`, `shipDate`, then `deliverySplits`, then `acceptanceQuote`. The test pins this order.

Not decided here, and left for the user: thousands separators other than `.` and `,` (space, apostrophe), date fragments such as `03-15` in `2027-03-15`, a dropped minus sign, and quotes made only of invisible characters outside the format class.

## Interface

`verifyQuotes(extraction: ReplyExtraction, source: { subject: string | null; newMessage: string; attachmentsText: string }): { ok: boolean; failures: { path: string; quote: string; reason: "not_found" | "no_visible_text" | "mid_token" }[] }`, exported from `packages/core/src/parsing/verify-quotes.ts`. `ok` is true exactly when `failures` is empty. `ReplyExtraction` comes from `@mrp/schemas`. `quote` in a failure is the quote as submitted.

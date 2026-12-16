# Task: PO references (`findPoNumbers`)

Branch: `feat/po-references`
Related: R1, R3 (`docs/mvp.md` section 5); success criterion 3 (no reply containing a PO number is set aside); invariants 5 (pure decision logic, configuration passed in) and 6 (validate external data) in `docs/architecture.md`. Spec: "PO numbers (T7, T9)" in `docs/specs/m1-decision-engine.md`.

## Goal

A pure function that scans text for PO numbers in every configured spelling and returns each distinct PO once, as its canonical number plus whether it was found labelled (`PO 12345`) or bare (`12345`). Ingest (M3) will call it to fill `Reply.foundPoNumbers`; R1 and R3 (T9, T10) will read the result.

## Shape

New file `packages/core/src/parsing/po-numbers.ts` (and `po-numbers.test.ts` next to it). Exports:

```ts
interface PoFormat {
  digits: number; // length of the number, e.g. 5
  labels: string[]; // e.g. ["PO", "P.O.", "Purchase Order"]
  canonicalPrefix: string; // e.g. "PO-"  (canonical form: PO-12345)
}
findPoNumbers(text: string, formats: PoFormat[]): { number: string; kind: "labelled" | "bare" }[]
```

Each result element must satisfy the `Reply.foundPoNumbers` element schema. Like T3 to T6, it is not wired into `index.ts`.

## Acceptance criteria

- C1: Given the format `{digits: 5, labels: ["PO", "P.O.", "Purchase Order"], canonicalPrefix: "PO-"}`, when the text holds `PO 12345`, `PO12345`, `PO#12345`, `PO-12345`, `PO: 12345`, `PO - 12345`, `PO No. 12345`, `PO no 12345`, `PO number 12345`, `PO number: 12345`, `P.O. 12345`, `P.O.12345` or `Purchase Order 12345`, then each gives `[{number: "PO-12345", kind: "labelled"}]`.
- C2: Labels match in any letter case (`po 12345`, `Po#12345`, `PURCHASE ORDER 12345`), and a space in a label matches any run of whitespace including line breaks (`Purchase   Order 12345`, `Purchase\nOrder 12345`). Whitespace between label, separator and number may be absent, a run of spaces or tabs, or a line break.
- C3: A label must start at a word boundary. `ESPO 12345` and `TYPO 12345` do not carry the label `PO`; the number is then found as `bare` (C5). A label with no number after it finds nothing.
- C4: The labelled number must be exactly `digits` digits long (C6 for the neighbours). A suffix after a hyphen is allowed and dropped: `PO 12345-1` gives `PO-12345`.
- C5: A number with no label is found as `bare` when it is exactly `digits` digits, e.g. `Re: 12345`, `shipping 12345 on Friday`, `see 12345.`, `12345, 12346` (two bare numbers), `12345-1` (gives `PO-12345`), and when letters touch it (`ABC12345`, `12345kg`).
- C6: A bare number is not found when it is part of a longer digit run on either side (`123456`, `1234`, `012345`), when it is a decimal (`12345.50`, `1.12345`, `12345.0`), or when it directly follows a currency symbol `$`, the euro sign or the pound sign, with optional whitespace between (`$12345`, `$ 12345`). A full stop followed by a non-digit does not make a decimal (`see 12345.`, `PO 12345.`). The same digit-run and decimal rules apply to labelled numbers: `PO 123456` and `PO 12345.50` find nothing.
- C7: The same PO written twice, or two ways (`PO 12345` and `12345` and `P.O. 12345-1`), is returned once. Its kind is `labelled` if any occurrence was labelled, else `bare`. Results are in order of first appearance of any occurrence.
- C8: Different POs are returned separately, one entry each (`PO 12345 and PO 12346`; `PO 12345, 12346` gives one labelled and one bare).
- C9: With more than one format, each is scanned with its own digits, labels and prefix, and results use that format's canonical prefix (`{digits: 5, ..."PO-"}` and `{digits: 6, labels: ["PO"], canonicalPrefix: "P-"}`: `PO 123456` gives `P-123456`, `PO 12345` gives `PO-12345`). A run of N digits matches only formats whose `digits` is N, so a 5-digit run is never read as the start of a 6-digit PO. If two formats give the same canonical number, it is returned once.
- C10: Labels are literal text, not patterns: `P.O.` does not match `PXOX 12345` (the number is bare), and labels containing `+`, `(`, `*`, `[`, `\` or `?` neither throw nor match anything but themselves.
- C11: Text with no match, or empty text, gives `[]`.
- C12: Invalid configuration throws `RangeError`, even when the text is empty: an empty `formats` list, `digits` not a positive integer, an empty `labels` list, a label that is empty or only whitespace, an empty `canonicalPrefix`.
- C13: Pure and deterministic: same input gives the same output, the inputs (including frozen `formats`) are not mutated, and no I/O, clock or environment is read (invariant 5).
- C14: A hostile text (a 200,000-character run of `PO ` repeated, and the same of `1`) completes within the default test timeout. No pattern may backtrack catastrophically.
- C15: Every returned element parses under the `foundPoNumbers` element schema from `@mrp/schemas` (a `Reply` built with it validates).

## Out of scope

- Reading emails, removing quoted text, choosing which text to scan (subject, new message, attachment text): M3 ingest.
- Whether a bare number identifies a PO of the sender's supplier, and whether it sits inside a quoted price, quantity or date: T9 (matching).
- Reading `PO_NUMBER_PATTERN` or any environment variable, and the default formats: `apps/runner` config (later).
- The R1 and R3 decisions themselves: T10.
- Wiring into `packages/core/src/index.ts`.

## Open questions

- **Configuration shape.** The spec says the shape, labels and canonical form are configuration, with a list of formats for a changeover. The runner's `.env.example` today has one string, `PO_NUMBER_PATTERN`. (Working assumption: the `PoFormat` interface above, a digit count rather than a free pattern, so code never builds a regex from untrusted configuration text. How the runner maps its env to `PoFormat[]` is decided when the runner is wired.)
- **Wrong-length numbers after a label.** `PO 1234` or `PO 123456` with a 5-digit format. (Working assumption: not found. The format is configuration, and a changeover lists both formats. Risk: a typo'd PO number does not block R1 set-aside, though R1 also needs the agent to call the reply irrelevant.)
- **Letters touching a bare number** (`ABC12345`, `12345kg`). (Working assumption: found as bare. Over-detection only blocks set-aside or sends the reply to review, which is the safe direction.)
- **Currency symbols.** The spec says prices do not count. (Working assumption: only a directly preceding `$`, euro sign or pound sign, with optional whitespace, excludes a bare number, plus decimals. A trailing code, as in `12345 USD`, still counts as bare, and T9 refuses it when it sits inside a quoted price.)
- **Lists after one label** (`POs 12345, 12346`). (Working assumption: `POs` is not a label, so both are bare. `PO 12345, 12346` gives one labelled and one bare.)
- **Result order and kind.** (Working assumption: order of first appearance; `labelled` beats `bare` for the same PO.)

## Decisions

All six working assumptions approved by the user ("approved"), together with C1 to C15 as written.

## Review round 1: follow-up (approved by the user: "approved, do the follow-up on this branch")

`code-reviewer` approved with no blocking findings and two suggestions, both taken on this branch as a second commit.

- C16: After a label, the separator is one or more of `#`, `:`, `-`, `/`, the en dash and the em dash, in any order, with optional whitespace between and around them, and optionally after the word of C1. `PO#: 12345`, `PO #: 12345`, `PO - 12345`, the en dash and em dash spellings (`PO <en dash> 12345`, `PO<em dash>12345`), `PO/12345` and `PO:- 12345` give `[{PO-12345, labelled}]`. A full stop alone is not a separator: `PO.12345` and `Re our PO. 12345 shipped` keep the number bare. (`P.O 12345` is a label spelling for configuration, not a separator.)
- C17: The word between label and separator may be `no`, `no.`, `number`, `nr`, `nr.`, `num` or `num.`, in any case (`PO Nr. 12345`, `PO num 12345`, `PO num. #12345`), only when the next character is not a letter (`PO nothing 12345`, `PO numbers 12345` stay unlabelled and the number is bare).
- C18: A label that starts or ends with whitespace is invalid: `findPoNumbers` throws `RangeError`, even on empty text. (Today `" PO"` is accepted and the scan is quadratic on long runs of spaces.) A C14 test on a text of 200,000 spaces with a configured label `"PO"` stays linear.
- Dash characters in tests and source are built with `String.fromCharCode` (no raw non-ASCII).
- Unchanged: C1 to C15 and the six approved assumptions.

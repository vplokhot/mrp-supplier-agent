# Task: resolve the extraction's quotes to parsed values and field-level ambiguities

Branch: `feat/field-resolution`
Related: R6 (field-level ambiguity), R7, R8, R9, R10–R13 inputs (docs/mvp.md §5); invariant 1 and 2 (the model finds, code decides, with backstops), 5 (pure decision logic) and 6 (validate the untrusted side) in docs/architecture.md section 3; spec `docs/specs/m1-decision-engine.md` (T6 and its carried-forward notes); parsers from T4 (`parseDate`, `toPlantDate`) and T5 (`parsePrice`, `parseCurrency`, `parsePriceBasis`, `parseQuantity`) and `normalizeUom`

## Goal

Add `resolveFields(extraction, context)` in `packages/core/src/parsing`. It takes a validated, quote-verified `ReplyExtraction` and turns each field's quote into a parsed value, or into a field-level ambiguity with a reason. It returns the parsed values and the list of ambiguities that R6 uses. It makes no decision: R6 and the other rules (T10–T13) read its result.

It also adds `parseLineRef(quote)`: the line number a quote names ("line 2", "item 3").

## Interface

```ts
type FieldName =
  | "lineRef"
  | "quantity"
  | "uom"
  | "unitPrice"
  | "currency"
  | "priceBasis"
  | "promisedDate"
  | "shipDate"
  | `deliverySplits.${number}.quantity`
  | `deliverySplits.${number}.date`;

type Parsed<T> =
  | { state: "not_stated" }
  | { state: "resolved"; value: T }
  | { state: "ambiguous"; reason: string };

type Unit = { kind: "known"; uom: UomCode } | { kind: "unknown"; text: string };

type ResolvedExtraction = {
  lineRef: Parsed<number>; // line number
  quantity: Parsed<number>;
  uom: Parsed<Unit>;
  unitPrice: Parsed<number>; // integer cents
  currency: Parsed<string>; // "CAD", "USD", ...
  priceBasis: Parsed<{ uom: UomCode | null }>; // null: per one of the line's own unit
  promisedDate: Parsed<string>; // YYYY-MM-DD
  shipDate: Parsed<string>;
  deliverySplits: {
    quantity: Parsed<number> | null;
    date: Parsed<string> | null;
  }[];
  ambiguities: { field: FieldName; reason: string }[]; // every field whose state is "ambiguous", in schema order
};

type ResolveContext = {
  sentAt: string;
  timeZone: string;
  uomAliases: UomAliases;
};

function resolveFields(
  extraction: ReplyExtraction,
  context: ResolveContext,
): ResolvedExtraction;

type LineRefParse =
  | { status: "resolved"; line: number }
  | {
      status: "ambiguous";
      reason: "no_number" | "multiple_numbers" | "unrecognized_text";
    };
function parseLineRef(quote: string): LineRefParse;
```

`reason` is the parser's own reason string for a failed parse (for example `no_year`, `multiple_numbers`, `unrecognized_text`), or one of the new reasons below.

## Acceptance criteria

### Per field

- C1: Given a field with state `not_stated`, when resolved, then it is `{state: "not_stated"}` and no parser runs. An absent delivery-split quantity or date is `null`.
- C2: Given a field with state `ambiguous` (two or more quotes), when resolved, then it is `{state: "ambiguous", reason: "agent_ambiguous"}`, whatever the quotes would parse to. The quotes are not parsed.
- C3: Given a field with state `stated` (one quote), when resolved, then the quote goes to the parser for its field: `promisedDate`, `shipDate` and split dates to `parseDate(quote, sentAt, timeZone)`; `quantity` and split quantities to `parseQuantity` (value only); `unitPrice` to `parsePrice`; `currency` to `parseCurrency`; `priceBasis` to `parsePriceBasis`; `uom` to `normalizeUom` (known, or unknown with the quote text kept as written); `lineRef` to `parseLineRef`. A resolved parse is `{state: "resolved", value}`. An ambiguous parse is `{state: "ambiguous", reason}` with the parser's reason, and the field is in `ambiguities`.
- C4: Given a currency quote for which `parseCurrency` returns `none`, when resolved, then the field is `{state: "ambiguous", reason: "no_currency"}` (the agent called it stated but the quote names no currency).

### `parseLineRef`

- C5: Given a quote that is a line number with an optional label from `line`, `line item`, `item`, `ln`, `pos`, `position` and optional `#` or `no.` or `no` (`Line 2`, `line #2`, `item 3`, `ln. 4`, `pos 10`, `#2`, `2`, `No. 2`), when parsed, then it resolves to the integer. Any case; trailing `.`, `,`, `;`, `:` allowed.
- C6: Given more than one number (`line 1 of 3`, `lines 2 and 3`, `1, 2`) then `multiple_numbers`; given no number (`the second line`, empty) then `no_number`; given anything else (`line 2.5`, `line 0`, `line -1`, `line 1e3`, `line 2 parts`, a number above 9999, non-ASCII digits, `item two`) then `unrecognized_text`. Line numbers start at 1.

### Cross-field rules (R6, field level)

- C7: Given a stated `shipDate` and `promisedDate` `not_stated`, when resolved, then `promisedDate` is `{state: "ambiguous", reason: "only_ship_date"}` (promised date means delivery at our site). A stated `shipDate` with a stated `promisedDate` raises nothing.
- C8: Given a resolved date (`promisedDate`, `shipDate` or a split date) that is earlier than the sent date in the plant time zone (`toPlantDate(sentAt, timeZone)`), when resolved, then that field is `{state: "ambiguous", reason: "before_sent_date"}`. A date equal to the sent date is fine.
- C9: Given a stated `unitPrice` whose quote also names a currency (`USD 12.50`, `C$12.50`), when resolved and the `currency` field is `not_stated`, then `currency` is `{state: "resolved", value}` from the price quote. Given both and they differ, then `currency` is `{state: "ambiguous", reason: "currency_conflict"}`. A bare `$` or no currency in the price quote adds nothing. A conflict, an unknown symbol, or other text in the price quote (`parseCurrency` ambiguous for those reasons) is ignored here, because `parsePrice` already judged the quote's text.
- C10: Given a stated `unitPrice` whose quote carries a basis phrase (`12.50 per 100`, `12.50/kg`), when resolved, then `parsePriceBasis` runs on the price quote as well as on the `priceBasis` field's quote (the T6 requirement from the T5 notes): a basis ambiguity other than `no_basis` (`not_per_unit`, `unknown_unit`, `unrecognized_text`) makes `priceBasis` ambiguous with that reason; two resolved bases that differ make it `{ambiguous, "basis_conflict"}`; one resolved basis is used. `no_basis` from the price quote is ignored (a plain `12.50` states no basis). A `priceBasis` field that is `not_stated` with no basis in the price quote is `not_stated`: the price is taken as per one of the line's own unit.
- C11: Given a stated `quantity` whose quote carries a unit (`500 pcs`) and a stated `uom` field, when resolved and the two units are both known and differ, or one is known and the other unknown, then `uom` is `{state: "ambiguous", reason: "unit_conflict"}`. When `uom` is `not_stated`, the unit from the quantity quote becomes `uom`: known, or unknown with its text. Two unknown units with the same text agree.
- C12: Given any field ambiguity, when resolved, then it appears once in `ambiguities`, in field order `lineRef`, `quantity`, `uom`, `unitPrice`, `currency`, `priceBasis`, `promisedDate`, `shipDate`, then splits in order (quantity before date), with the field name and reason. A field never appears twice. `ambiguities` is empty when every field is `not_stated` or `resolved`.
- C17: Given a delivery split whose quantity quote carries a unit that differs from the resolved `uom` (the `uom` field if resolved, otherwise the main quantity quote's unit) because it is a different known unit, or a known unit against an unknown one, or two unknown units with different text, when resolved, then that split's quantity is `{state: "ambiguous", reason: "unit_conflict"}` and is listed in `ambiguities`. When no `uom` is resolved, nothing is checked, and a split's unit is never adopted as the `uom`. A split quantity with no unit is not checked.
- C13: Given delivery splits, when resolved, then the result has one entry per split in the same order, each with its parsed quantity and date (or `null` when the split has none). The number of splits is not judged here (R8 is a rule).

### Properties

- C14: Given a context with an invalid `sentAt` or `timeZone`, when resolved, then it throws `RangeError` (from `toPlantDate`), even when no date field is stated.
- C15: Given the same input twice, the results are identical, the input extraction is not mutated, and the function does no I/O and reads no clock or environment (invariant 5).
- C16: Given an extraction whose quotes were never verified, the function still works: quote verification is T3's job and is the caller's step before this one. `resolveFields` does not read the reply text.

## Out of scope

- Quote verification (T3) and the uncovered-value scan over the reply text (T8).
- Comparing any value with the line or the demand (R7–R12): rules, T10–T13. In particular "a price not stated per unit of the line's unit of measure" is checked where the line is known: the rule compares `priceBasis.uom` with the line's unit.
- Reply-level ambiguity (forwarded, uncertain quote removal): the rules read the `Reply`.
- Matching a line number to a PO line (T9); PO references (T7).
- Wiring into `index.ts`.

## Open questions

- Does line-number parsing belong here (C5–C6)? (working assumption: yes, as an allowlist parser. The spec says "the line is its sole active line, or the one the quoted line number names", and something has to turn the quote into a number. T9 then only matches.)
- A `priceBasis` that is `not_stated` and not in the price quote: fine, taken as per the line's own unit (C10)? (working assumption: yes. The only price-basis ambiguity is a stated basis that is not per one unit; suppliers rarely write "per each". A rule in T11 compares a stated basis unit with the line's.)
- A quantity quote's unit that disagrees with the `uom` field makes `uom` ambiguous (C11)? (working assumption: yes. Disagreement means the extraction is unreliable.)
- Is a date equal to the sent date fine and only earlier ambiguous (C8)? (working assumption: yes, per "a date earlier than the sent date".)
- Does a `currency` field whose quote names no currency count as ambiguous (C4)? (working assumption: yes; the agent said "stated" and nothing is stated.)
- Reason strings for the new cases (`agent_ambiguous`, `no_currency`, `only_ship_date`, `before_sent_date`, `currency_conflict`, `basis_conflict`, `unit_conflict`): are these acceptable as the codes T11 and the review reasons will use? (working assumption: yes. Reason wording for the buyer is built in T11 from these, per "one sentence: rule id, what differs, the stated value and the line's value".)

## Decisions

All six working assumptions approved as proposed:

- Line-number parsing (`parseLineRef`) belongs in T6, as an allowlist parser; T9 only matches.
- A `priceBasis` that is `not_stated` and absent from the price quote is taken as per one of the line's own unit. A rule in T11 compares a stated basis unit with the line's.
- A quantity quote's unit that disagrees with the `uom` field makes `uom` ambiguous (`unit_conflict`).
- A date equal to the sent date is fine; only an earlier one is ambiguous.
- A `currency` field whose quote names no currency is ambiguous (`no_currency`).
- The new reason strings are accepted as listed.

## Review round 1: clarifications

`code-reviewer` approved the implementation and found one gap, approved by the user:

- C17 (added above): the unit in a split quantity is compared with the resolved `uom`. Without it, a single split of `500 kg` on a line in EA equals the line quantity and passes R8 and R9.
- Test hygiene (no behaviour change): write the raw `¥` and the Arabic-Indic and fullwidth digits as `\u` escapes; replace the loose `.not.toContain("currency")` check with an exact `ambiguities` list; pin `deliverySplits` in the split ambiguity cases and `ambiguities` in the ship-date C8 rows; drop or replace the weak C15 "does not alias" test.
- Left alone (safe over-escalation): `line 2-3` is `unrecognized_text`, and unknown units compare by exact text (`Boxes` vs `500 boxes`, `pcs.` vs `500 pcs` give `unit_conflict`).

## Review round 2: C9 corrected

`code-reviewer` found that C9's premise was false: `parsePrice` strips every currency marker, so a price quote naming two currencies (`12.50 USD CAD`, `C$12.50 USD`, `USD 12.50 EUR`) resolved with no ambiguity, and R7 never saw the second currency. Approved by the user:

- C9 amended: when `parseCurrency` on the price quote returns `conflict`, `currency` is `{state: "ambiguous", reason: "currency_conflict"}` whatever the `currency` field says (not_stated, resolved or equal), and it is listed in `ambiguities`. A bare `$` and `none` are still ignored. `unknown_symbol` and `unrecognized_text` in the price quote are still ignored here, because `parsePrice` is then ambiguous for the same text and `unitPrice` is listed.
- Test row change: `12.50 USD CAD` was pinned to price 1250, no ambiguities; it becomes currency ambiguous `currency_conflict` with `currency` in `ambiguities`. New rows: `C$12.50 USD`, `USD 12.50 EUR` with a stated `USD` field, and a stated `CAD` field with price `12.50 USD CAD`.

## Review round 3: C9 backstop

`code-reviewer` found that a currency marker glued to the end of the price (`12.50US$`, `12.50C$`, `12.50CA$`, `C$12.50US$`, `12.50USD$`) is dropped: `parsePrice` resolves the price, `parseCurrency` says `unrecognized_text` (or `unknown_symbol`), and C9 ignored both on the premise that `parsePrice` would be ambiguous too. Approved by the user (third round):

- C9 amended again: when `unitPrice` resolves and `parseCurrency` on the price quote is ambiguous for any reason other than `bare_symbol` (`conflict`, `unrecognized_text`, `unknown_symbol`), `currency` is `{state: "ambiguous", reason}` with `currency_conflict` for a conflict and the parser's reason otherwise, whatever the `currency` field says, listed once in `ambiguities`. `none` and `bare_symbol` are still ignored. When `unitPrice` is itself ambiguous the currency is left as the earlier rules give it.
- New exact rows: `12.50US$` (no field, and with `CAD`), `12.50C$`, `12.50CA$`, `C$12.50US$` with `CAD`, `12.50USD$`. Controls that still resolve normally: `12.50 each`, `unit price 12.50`, `$12.50`, `12.50 per kg`.
- The weak test checking only `currency.state` is replaced by an exact pin or removed.
- Follow-up, not here: make `parsePrice` use the same glued-marker rule as `parseCurrency` (`12.50US$` should be ambiguous in T5 too). Recorded in the spec's carried-forward notes.

# Task: parse prices, currencies, price bases and quantities from quoted text

Branch: `feat/prices-quantities`
Related: R7, R8, R9 and "Ambiguous (R6)" field level (docs/mvp.md §5); §6 "Other currency"; invariant 5 (pure decision logic), invariant 6 (validate the untrusted side) and the "money as integer cents" decision in docs/architecture.md; spec `docs/specs/m1-decision-engine.md` (T5, "Other mechanics": currency, number formats)

## Goal

Add four pure functions in `packages/core/src/parsing`. Each takes the text the agent quoted for one field and returns a value or "ambiguous" with a reason. Code reads the text; the model's own reading of a value is never used.

- `parsePrice(quote)`: a unit price in integer cents.
- `parseCurrency(quote)`: the currency the text names, if any.
- `parsePriceBasis(quote, aliases)`: the unit the price is "per", so T6 can check it is per one unit of the line's unit of measure.
- `parseQuantity(quote, aliases)`: a decimal quantity, and the unit written beside it, if any.

## Approach: an allowlist, not a blocklist

T4 needed four review rounds because each round found another phrase that resolved to a wrong value. Here the parser recognises a small set of tokens and nothing else. After the number, the currency markers, the basis phrase and a short filler list are removed, any other text makes the quote ambiguous (`unrecognized_text`). Hedges (`about`, `approx`), qualifiers (`at least`, `minimum`), negations (`not`), tax and freight words (`+ GST`, `plus freight`) and every unexpected word are therefore ambiguous without being listed one by one. The cost is that a quote with extra words escalates; the extraction prompt (M4) asks for minimal quotes.

## Interface

```ts
type NumberAmbiguity =
  | "no_number" // no number in the quote
  | "multiple_numbers" // more than one number (ranges, "12.50 or 13", "1/2")
  | "bad_number_format" // grouping or decimal mark not "," and "." (1.000,50, 1 500, 1'500, 1,00)
  | "negative" // a minus sign, or accounting parentheses
  | "too_large" // beyond Number.MAX_SAFE_INTEGER in cents, or 1e12 as a quantity
  | "unrecognized_text"; // any word, symbol or non-ASCII digit outside the allowlist

type PriceAmbiguity = NumberAmbiguity | "below_one_cent" | "fractional_cents";
type QuantityAmbiguity = NumberAmbiguity | "zero";

type PriceParse =
  | { status: "resolved"; cents: number }
  | { status: "ambiguous"; reason: PriceAmbiguity };

type CurrencyParse =
  | { status: "resolved"; currency: string } // "CAD", "USD", ...
  | { status: "none" } // the quote names no currency (for example "12.50")
  | {
      status: "ambiguous";
      reason: "bare_symbol" | "conflict" | "unknown_symbol";
    };

type PriceBasisParse =
  | { status: "resolved"; uom: UomCode | null } // null: "per unit", meaning one of the line's own unit
  | {
      status: "ambiguous";
      reason:
        "not_per_unit" | "unknown_unit" | "no_basis" | "unrecognized_text";
    };

type UnitMention =
  | { kind: "none" }
  | { kind: "known"; uom: UomCode }
  | { kind: "unknown"; text: string };

type QuantityParse =
  | { status: "resolved"; value: number; unit: UnitMention }
  | { status: "ambiguous"; reason: QuantityAmbiguity };
```

`aliases` is the `UomAliases` table already used by `normalizeUom`; core has no built-in unit list.

## Acceptance criteria

### Numbers (shared)

- C1: Given a number in a price or quantity quote, when parsed, then `.` is the decimal mark and `,` groups thousands only in groups of exactly three digits after one to three leading digits (`1,000`, `12,345.67`, `1,000,000`). Plain digits (`1000`, `12.5`, `12`, `.50`) are accepted. Anything else is `bad_number_format`: `1.000,50`, `1,00`, `1,0000`, `12,34.5`, `1.2.3`, `1,000,00`, and digit groups separated by a space, apostrophe or non-breaking/thin space (`1 500`, `1'500`, `1’500`).
- C2: Given digits other than ASCII `0-9` (fullwidth, Arabic-Indic, superscripts, `½`), or exponent notation (`1e3`), when parsed, then the result is ambiguous with `unrecognized_text`.
- C3: Given more than one number (`12.50 or 13.00`, `500-600`, `1/2`, `12.50 and 500`), when parsed, then it is `multiple_numbers`. A quote with no number (`five hundred`, `a dozen`, empty, `soon`) is `no_number`.
- C4: Given a minus sign directly before the number (`-12.50`, `-500`, `− 5`), a `−` (U+2212) or accounting parentheses (`(12.50)`), when parsed, then it is `negative`. (A dropped minus sign is T3's deferred item: `12.50` quoted from `-12.50` cannot be seen here; T8's uncovered-value scan covers it.)
- C5: Given the same input twice, the results are identical, and the functions do no I/O and read no clock or environment (invariant 5).

### Prices (R7, R6 field level)

- C6: Given a price (`12.50`, `$12.50`, `12.5`, `12`, `.50`, `1,250.00`, `CAD 12.50`, `$12.50 CAD`, `US$12.50`, `12.50 each`, `12.50/ea`, `12.50 per pcs`, `unit price 12.50`, `Price is now $12.50.`), when parsed, then it resolves to integer cents (`1250`, `1250`, `1250`, `1200`, `50`, `125000`, …) with no floating-point arithmetic (`0.29` is `29`, `1.15` is `115`, `4.35` is `435`).
- C7: Given the allowlist, the only text allowed besides the number is: a currency marker (C9), a basis phrase of the form `per <word>`, `/<word>`, `each` or `ea` (the number after `per` or `/`, as in `12.50 per 100` or `12.50/1000`, is part of the basis phrase and is not counted as a second number), the filler words `unit price`, `price`, `is`, `now`, `at`, `of`, `new`, and trailing `.`, `,`, `;` or `:`. Case is ignored. Any other text (`approximately $12.50`, `$12.50 + GST`, `$12.50 plus freight`, `at least $12.50`, `from $12.50`, `net $12.50`, `not $12.50`, `$12.50 tbc`, `~$12.50`) is `unrecognized_text`.
- C8: Given a price below one cent (`0`, `0.00`, `0.005`), then `below_one_cent`; given more than two decimals that do not round-trip to whole cents (`12.505`, `12.5050`), then `fractional_cents`; but `12.500` is `1250`. A price larger than can be held as a safe integer of cents is `too_large`.

### Currency (R7, spec "Currency")

- C9: Given `CAD`, `CA$` or `C$` (any case for the letters), when parsed, then `{resolved, currency: "CAD"}`. Given `USD` or `US$`, then `"USD"`. Given `EUR` or `€`, then `"EUR"`; `GBP` or `£`, then `"GBP"`. Given any other three-letter word in capitals that is not a normal word (`MXN`, `JPY`), then that code.
- C10: Given a bare `$` with no code (`$12.50`, `$`), when parsed, then `{ambiguous, bare_symbol}` (a bare `$` states no currency). `$` together with a code is fine (`CAD $12.50`, `$12.50 USD`). Given two different currencies in one quote (`CAD 12.50 / USD 9.00`, `C$12.50 USD`), then `conflict`. Given another currency symbol (`¥`, `₹`, `₩`, `R$`), then `unknown_symbol`.
- C11: Given a quote with no currency marker at all (`12.50`, empty), when parsed, then `{status: "none"}`. A currency word inside a longer word (`Scadenza`, `ACADIA`, `USDA`) is not a marker.

### Price basis (R6 field level: "a price not stated per unit of the line's unit of measure")

- C12: Given a basis naming one unit (`per pcs`, `per ea`, `/ea`, `each`, `ea`, `per m`, `/metre`, `per kg`, `per 1 kg`, `per each`), when parsed with the alias table, then `{resolved, uom}` using `normalizeUom` (so `per pcs` is `EA` and `per kg` is `KG`; the MVP table has no `piece` or `pc`, so `per piece` and `per pc` are `unknown_unit` under C13). `per unit`, `/unit` and `per 1 unit` resolve to `uom: null` (one of the line's own unit).
- C13: Given a basis for a count of units (`per 100`, `/100`, `per 1000`, `per hundred`, `per thousand`, `per dozen`, `per pair`, `per gross`, `per 10 pcs`), when parsed, then `not_per_unit`. Given a unit not in the table (`per box`, `/pallet`, `per ft`), then `unknown_unit` (including `per piece` and `per pc`, which the approved table does not list). Given no basis phrase (`12.50`, empty), then `no_basis`. Given other text (`per piece, net 30`), then `unrecognized_text`.

### Quantities (R8, R9)

- C14: Given a quantity (`500`, `1,000`, `12.5`, `0.5`, `500 pcs`, `500pcs`, `500 EA`, `2.5 m`, `qty 500`, `quantity: 500`, `500.`), when parsed, then it resolves to that decimal value as a number, never rounded (`12.5` stays `12.5`).
- C15: Given a quantity quote, when the number is followed by one unit word (letters and `/`, no digits), then the unit is `known` when `normalizeUom` maps it, otherwise `unknown` with the text kept as written (`500 pallets`, `500 pcs/box`); with no unit word it is `none`. Given a unit word before the number or more than one word after it (`pcs 500`, `500 pieces total`, `500 pcs of 12345`), then `unrecognized_text`.
- C16: Given a quantity that is zero (`0`, `0.0`), then `zero`; given a number of 1e12 or more, then `too_large`. Hedges and qualifiers (`about 500`, `approx. 500`, `at least 500`, `up to 500`, `min 500`, `not 500`, `~500`) are `unrecognized_text`.

## Out of scope

- Comparing values to the line (R7, R8, R9 live in the rules engine) and the field-level checks that combine fields (price basis against the line's unit; currency not CAD; quote holding more than one value is already `multiple_numbers`): T6 and T11.
- The unit field's own quote: T6 passes it to `normalizeUom` as it is.
- The uncovered-value scan over the whole message, including a number split by spaces or a dropped minus sign in the message text: T8.
- Number words, fractions, currency conversion, tax and freight handling, and unit conversion (mvp.md §3 excludes conversion).
- Wiring into `index.ts`, extraction, or the rules engine.

## Open questions

- Should text outside the allowlist make a quote ambiguous (C7, C14–C16)? (working assumption: yes. It is safe, because ambiguous always escalates, and it avoids T4's endless list of wrong phrases. The extraction prompt asks for minimal quotes.)
- Is the filler list in C7 right (`unit price`, `price`, `is`, `now`, `at`, `of`, `new`)? (working assumption: yes. Anything else escalates.)
- Does `.50` (no leading zero) count as 50 cents (C6)? (working assumption: yes.)
- Do a stated unit word and `qty`/`quantity` labels belong in a quantity quote (C14–C15)? (working assumption: yes, one trailing unit word; T6 decides what to do when it disagrees with the `uom` field.)
- Which currencies resolve to a code (C9)? (working assumption: CAD, USD, EUR, GBP by marker, and any other unmistakable three-letter capital code; other symbols are ambiguous. Anything that is not CAD escalates under R7 either way.)
- Is a bare `$` ambiguous (C10), or "no currency stated"? (working assumption: ambiguous when the agent chose it as the currency quote. In a price quote it is ignored, because the spec says a bare `$` states no currency.)
- `per M` means metre in the alias table but is "per thousand" in some industries (C12). (working assumption: follow the alias table: `M` is metre. A line in EA with a `per M` price then mismatches and escalates.)

## Decisions

All seven working assumptions approved as proposed:

- Text outside the allowlist makes a quote ambiguous (`unrecognized_text`).
- Filler words in price quotes: `unit price`, `price`, `is`, `now`, `at`, `of`, `new`.
- `.50` counts as 50 cents.
- A quantity quote may carry one trailing unit word and a `qty`/`quantity` label; T6 decides what to do when the unit disagrees with the `uom` field.
- Currency: CAD, USD, EUR, GBP by marker, other unmistakable three-letter capital codes as written; other symbols are `unknown_symbol`.
- A bare `$` is ambiguous in a currency quote and ignored inside a price quote.
- `per M` follows the alias table (`M` is metre).

Added after `test-writer` found that C12 conflicted with the approved alias table (user approved option 1, keep the table as approved):

- C12 and C13 examples use only spellings in the approved table. `per piece` and `per pc` are `unknown_unit`. Widening the table is a runner config change, not a core change.
- `500 pcs.` (trailing punctuation after a unit) resolves with the known unit `EA`.
- `0 pcs` is `zero`.
- `500 approx` and `500 min` resolve with an unknown unit (`approx`, `min`); R9 then escalates, so they cannot auto-apply.
- `12.50 + GST` and `NET 30` in a currency quote are not pinned: the currency parser ignores other words.

## Review round 1: clarifications

Found by `code-reviewer`; all approved by the user. All make the parsers stricter.

- R1-1 (C13): `parsePriceBasis` allows at most one number, and only directly after `per` or `/` (the count). A number anywhere else makes the quote ambiguous: `per unit of 100`, `12.50 per unit at 100`, `per unit 100`, `each of 12`, `per kg 1.000` are `not_per_unit` when the number is not a bare `1`, otherwise `unrecognized_text`. Numbers are never deleted wholesale before the leftover-text check.
- R1-2 (C12–C13): a digit directly after the unit word is `unrecognized_text`: `per m2`, `/m2`, `per kg2`.
- R1-3 (C7): in `parsePrice` the basis phrase (`per <word>`, `/<word>`) is recognised only after the number. A basis phrase before the number is `unrecognized_text`: `per approx $12.50`, `/about 12.50`, `is/was 12.50`.
- R1-4 (C10): any currency symbol other than `$`, `€`, `£` (`₽`, `¢`, `¥`, `₹`, `₩`, …) is `unknown_symbol` in `parseCurrency`.
- R1-5 (C14): more than 15 significant digits in a number is `bad_number_format` in `parsePrice` and `parseQuantity` (`12.50000000000000001`), so a value is never silently rounded.
- R1-6 (decided): `parseCurrency` is an allowlist like the other parsers. Allowed besides the currency markers: numbers, the price filler words (`unit price`, `price`, `is`, `now`, `at`, `of`, `new`) and trailing `.`, `,`, `;`, `:`. Any other text is `{ambiguous, unrecognized_text}`, so `not CAD`, `12.50 + GST` and `NET 30` are ambiguous. A bare `CAD`, `CA$`, `USD` and so on are unaffected. This replaces the earlier note that the currency parser ignores other words. The `reason` set gains `unrecognized_text`.
- R1-7 (decided): for quantities, a number with one to three digits, a `.` and exactly three decimals (`1.000`, `12.500`, `0.500`, `1.000 pcs`) is `bad_number_format`, because it may be European thousands grouping. Prices keep `12.500` as 1250 (C8). More than three decimals (`1.5000`) or fewer than three (`1.50`, `0.5`) still resolve.
- Note for T6 (spec): the word after a price basis is a wildcard in `parsePrice` (`$12.50/approx` resolves to 1250). T6 must always run `parsePriceBasis` on the price quote as well as on the basis field's quote.

### Review round 1: refinements (approved with the round 1 clarifications)

`test-writer` found that R1-1, R1-5 and R1-6 as first written contradicted existing rows. The user approved these refinements and the two row changes below.

- R1-5 applies to `parseQuantity` only. `parsePrice` computes cents from the digit string with integer arithmetic and never rounds: more than two decimals with a nonzero digit past the cent is `fractional_cents`, too large is `too_large`. Existing price rows stand. The R1-5 price rows that `test-writer` added are removed.
- Precedence for quantities: `too_large` (1e12 or more) wins over `bad_number_format`. `99999999999999999999` stays `too_large`.
- R1-6: `parseCurrency` also allows a basis phrase after the number (`12.50 each`, `12.50 per kg`, `$12.50 each` keep `none`, `none`, `bare_symbol`). Precedence: `conflict`, then `unrecognized_text`, then `bare_symbol`. `CAD 12.50 / USD 9.00` stays `conflict`; `about $12.50` is `unrecognized_text`.
- R1-1: one price number may come before the basis phrase (`12.50 per kg`, `12.50 per 1 kg`, `CAD 12.50/m`, `12.50 per 100`); a count may follow `per` or `/`; any other number is ambiguous.
- Row change 1: quantity `0.001` becomes `bad_number_format` (R1-7).
- Row change 2: eight `parseCurrency` rows change from `none` to `unrecognized_text` (R1-6): `Scadenza`, `Scadenza 12.50`, `ACADIA`, `ACADIA 12.50`, `USDA`, `12.50 USDA`, `cadence 12.50`, `decade 12.50`. (`test-writer` listed ten with `12.50 each` and `$12.50 each`; those two keep their old results.)

## Review round 2: clarifications

Found by `code-reviewer`; approved by the user (third round).

- R2-1 (C10): `parseCurrency` never hides a second currency inside a basis phrase. A basis phrase keeps its content when any word in it resolves as a currency code, or when a `$` follows it. `CAD 12.50/US$9.00`, `C$12.50 per US$9`, `CAD 12.50/MXN`, `CAD 12.50 per 100 JPY`, `USD 9/CA$12`, `CAD 12.50 each JPY` are `conflict`; `12.50 per AUD` resolves to `AUD`. `12.50 per pcs` and `12.50/ea` stay `none`.
- R2-2: a currency marker needs a word boundary before it: `12c$` and `12US$` glued to digits are not markers (`unrecognized_text`).
- Deferred: `CDN$`, `CAN$` and `Cdn` as CAD markers. Today they resolve as non-CAD codes and escalate; add them only if the evals show suppliers write them.
- The spec notes (T6 requirement, T4b pointer) are committed separately as a `docs:` commit on this branch.

## Review round 3: clarifications

Found by `code-reviewer`; approved by the user (fourth round).

- R3-1 (C10, R2-1 completed): a basis phrase in `parseCurrency` also keeps its content when a `$`, a digit or a `.` follows it (after optional whitespace), so a `$` separated from its prefix cannot hide a second currency. `CAD 12.50 per US $9`, `CAD 12.50 per HK $9`, `C$12.50 per A $9`, `CAD 12.50 per 9 US $`, `CAD 12.50 per US 9`, `USD 9 per C $12` are `conflict` (or the resolved code where only one currency is stated); `12.50 per US $9` is `unrecognized_text` or `bare_symbol` as the allowlist rules decide, never `none` or `CAD`. `12.50 per pcs`, `12.50/ea` and `CAD 12.50 per kg` are unchanged.
- Decision (no code change): a lowercase ISO code in a basis phrase (`CAD 12.50 per jpy`, `CAD 12.50/aud`) is treated as a basis word, because C9 counts only capital three-letter words as codes. T6 closes the gap: it must run `parsePriceBasis` on the price quote, which returns `unknown_unit` for `per jpy`, and that makes the field ambiguous (R6).

## Review round 4: redesign of the basis handling in `parseCurrency`

Found by `code-reviewer`; the user approved the redesign and the resulting row changes (fifth round).

Patching the basis-phrase strip kept leaving holes (`CAD 12.50 per US: $9` resolved to CAD; `12.50 per US 9` gave `none`). This supersedes R2-1 and R3-1 by fixing the root cause:

- R4-1: `parseCurrency` removes a basis phrase (`per <word>`, `/<word>`, `each`, `ea`, optionally with a count) only when the word is on a fixed list of unit words: `ea`, `each`, `pc`, `pcs`, `piece`, `pieces`, `unit`, `units`, `kg`, `kgs`, `kilogram`, `kilograms`, `m`, `meter`, `meters`, `metre`, `metres`, `box`, `pallet`, `pair`, `dozen`, `hundred`, `thousand`, `gross`, any case, and a bare count (`per 100`, `/1000`). Any other word after `per` or `/` is never removed: it stays in the text and is read as a currency code, an unknown symbol, or `unrecognized_text` by the normal allowlist rules, so a second currency cannot be hidden by a basis phrase.
- R4-2: the "flag" mechanism from the round 3 implementation is removed. Results: `CAD 12.50 per US: $9`, `CAD 12.50 per US ,9`, `CAD 12.50 per US $9`, `CAD 12.50 per US 9`, `12.50 per US 9`, `12.50 per US9`, `12.50 per yen 9` must not be `CAD` or `none`; `conflict` is returned only when two different currency codes or symbols are present; otherwise ambiguous with `unrecognized_text` or `unknown_symbol`, or a code as in C9. Previously pinned `conflict` rows where only one code is parseable become `unrecognized_text` (both escalate). `12.50 per US $9` becomes `unrecognized_text` or `bare_symbol` as the rules give; never `none` or `CAD`.
- R4-3: unchanged results: `12.50 per pcs`, `12.50/ea`, `12.50 each`, `12.50 per 100 pcs`, `12.50 per kg` are `none`; `CAD 12.50 per kg`, `CAD 12.50 each` are CAD; `$12.50 per kg` is `bare_symbol`; `12.50 per AUD` is AUD; the six R2-1 conflict rows with two real codes stay `conflict`.
- Carry to T6: `CAD 12.50 per yen`, `CAD 12.50 per jpy` and similar must also be caught by running `parsePriceBasis` on the price quote.

## Review round 5: approved, with notes for later

`code-reviewer` approved the redesign. Not changed here:

- `KGS` is also an ISO code (Kyrgyz som). It is on the approved unit-word list, so `CAD 12.50 per KGS` resolves to CAD; the realistic meaning is kilograms. Revisit only if the evals show it.
- `ea$` and `each$` slip past the `$` guard: `CAD 12.50 per ea$9` resolves to CAD with the `$` read as a bare `$`. No currency is hidden. Tighten if evals show it.
- A bare `$` after a dropped unit word still resolves to CAD (`CAD 12.50 per kg $9`), as the spec says a bare `$` states no currency. The second number is the uncovered-value scan's job (T8).
- T6 must still run `parsePriceBasis` on the price quote as a second check.

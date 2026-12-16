# Task: Matching (`matchSender`, `matchPoLine`)

Branch: `feat/matching`
Related: R2, R3 (`docs/mvp.md` section 5, "Active PO line" in section 7); invariants 5 (pure decision logic, configuration passed in) and 6 (validate external data) in `docs/architecture.md`. Spec: "PO numbers (T7, T9)" in `docs/specs/m1-decision-engine.md`.

## Goal

Two pure functions. `matchSender` resolves the sender address to exactly one supplier or says why it cannot. `matchPoLine` takes the PO numbers found in the reply, the line reference and the supplier's PO lines, and returns exactly one active line or says why it cannot. T10 turns every "cannot" into an R2 or R3 escalation; this task decides nothing about routing.

## Shape

New folder `packages/core/src/matching/`: `sender.ts`, `po-line.ts`, a test file next to each, and an `index.ts` re-exporting both. Not wired into the package `index.ts` (like T3 to T8).

```ts
matchSender(sender: string | null, suppliers: Supplier[]): SenderMatch

type SenderMatch =
  | { status: "matched"; supplierId: string; via: "address" | "domain" }
  | { status: "unmatched"; reason: "no_sender" | "invalid_sender" | "no_supplier" }
  | { status: "ambiguous"; supplierIds: string[] }   // sorted, no duplicates

matchPoLine(input: PoMatchInput): PoLineMatch

interface PoMatchInput {
  supplierId: string;
  foundPoNumbers: Reply["foundPoNumbers"];
  valueQuotes: string[];            // quotes of quantity, unit price, currency, price basis, promised date, ship date, split quantities and split dates
  lineRef: Parsed<number>;          // from resolveFields
  lines: PoLine[];                  // the supplier's lines, any status
}

type PoLineMatch =
  | { status: "matched"; line: PoLine }
  | { status: "unmatched"; reason: PoUnmatchedReason; candidates: string[] }  // candidates: ids of active lines, in input order

type PoUnmatchedReason =
  | "no_po_number" | "several_pos" | "unknown_po" | "no_active_line"
  | "several_lines" | "line_ref_ambiguous" | "line_not_found";
```

## Acceptance criteria

Sender (R2):

- C1: Given a sender that is exactly one listed address of one supplier, when matched, then `matched` with `via: "address"`. Comparison ignores case and surrounding whitespace.
- C2: Given a sender whose address is not listed but whose domain (the part after the single `@`) is listed for exactly one supplier, then `matched` with `via: "domain"`. The domain must be equal; a subdomain (`mail.acme.com` for `acme.com`) or a longer name (`notacme.com`) does not match.
- C3: Given a domain listed for more than one supplier and an address listed for none of them, then `ambiguous` with every supplier that lists it.
- C4: Given an address listed by exactly one supplier and a domain listed by another or by several, then the address wins: `matched` with `via: "address"`.
- C5: Given one address listed by two suppliers, then `ambiguous` with both ids. A supplier that lists the same address or domain twice counts once.
- C6: Given `null`, then `unmatched` with `no_sender`. Given an empty or whitespace-only string, text with no `@`, more than one `@`, an empty local part or domain, or any whitespace, `<` or `>` inside the address, then `unmatched` with `invalid_sender`. Given a valid address no supplier lists (address or domain), then `unmatched` with `no_supplier`.
- C7: Given no suppliers, then `unmatched` with `no_supplier`. The input is never modified.

PO line (R3):

- C8: Given one labelled PO number that belongs to the supplier, one active line (`open` or `confirmed`) and no line reference, then `matched` with that line.
- C9: Given the number appears only on lines of another supplier, or on no line, then `unmatched` with `unknown_po`. Lines of other suppliers in the input are ignored.
- C10: Given the PO exists but every line is `closed`, then `unmatched` with `no_active_line` and no candidates.
- C11: Given no found numbers, then `unmatched` with `no_po_number`.
- C12: Given two different counted numbers, then `unmatched` with `several_pos`, whatever else is true. The same number found twice counts once.
- C13: A labelled number always counts. A bare number counts only if it equals a PO number of the supplier's own lines (any status) and its digits do not occur as a standalone digit run (not touching another digit) inside any of `valueQuotes`. A bare number that does not count is ignored, so a reply with only such numbers gives `no_po_number`. "Its digits" are all digit characters of the canonical number (`PO-12345` gives `12345`).
- C14: Given a labelled number and a bare number that does not count (C13), then the labelled one decides. Given a labelled number and a counted bare number that differ, then `several_pos`.
- C15: Given one PO with several active lines and `lineRef` `not_stated`, then `unmatched` with `several_lines` and every active line as candidates. Two active lines with the same line number are also `several_lines`.
- C16: Given `lineRef` resolved to a line number that is an active line of that PO, then `matched` with that line, whatever the other lines are.
- C17: Given `lineRef` resolved to a number that is not on the PO, or is a `closed` line, then `unmatched` with `line_not_found` and the PO's active lines as candidates. It does not fall back to the sole active line.
- C18: Given `lineRef` `ambiguous`, then `unmatched` with `line_ref_ambiguous` and the PO's active lines as candidates, even if only one line is active.
- C19: PO numbers are compared as exact strings, case included. Lines are never modified, and the returned `line` is the input object.
- C20: The functions are pure and deterministic, read no clock or environment, and have no module-level mutable state. An input with a thousand suppliers or lines, or a hundred found numbers, runs in linear time (checked with a timing test).
- C21: Tests are named after R2 or R3 where they check a rule, and `@mrp/schemas` is the only `@mrp/*` import in `packages/core`.

## Out of scope

- Routing and reason wording (T10), and reading the sender or PO number from a file (ingest, M3).
- Choosing the formats for `findPoNumbers` or calling it. T9 reads `Reply.foundPoNumbers` as ingest stored it.
- Passing the PO reference text to `findUncoveredValues` as `ignoredTexts`. `matchPoLine` needs no spans (C13 uses the value quotes), so the T7 span follow-up is left to the task that wires the scan (T11).
- Whether the R1 check also reads quoted earlier messages (M3).
- Pending item, age, demand and every other rule input.

## Open questions

1. **Sender format.** Ingest stores `Reply.sender` as a string. (Working assumption: it is a bare address, `buyer@acme.com`. A display-name form such as `Acme <buyer@acme.com>` is `invalid_sender` and escalates. Ingest can strip the name in M3.)
2. **Domain matching.** (Working assumption: exact domain only, as in C2. Subdomains escalate under R2.)
3. **Address beats domain** (C4). (Working assumption: yes, as `architecture.md` says a shared domain resolves only through an exact address.)
4. **Line reference present but unreadable** (C18). (Working assumption: escalate even when only one line is active, because the supplier may be talking about a different line.)
5. **Line reference names an inactive or missing line** (C17). (Working assumption: escalate and do not fall back to the sole active line.)
6. **Bare number also used as a value** (C13). (Working assumption: if its digits appear inside a value quote it is dropped, even when it also appears elsewhere as a reference. This is the safe direction: the reply then escalates.)
7. **PO number comparison** (C19). (Working assumption: exact string match on the canonical form, which ingest and the MRP both use.)

## Decisions

Criteria C1–C21 approved. All seven working assumptions approved as written.

## Review round 1 amendment (approved)

`rules-auditor` found that a digit in a PO format's `canonicalPrefix` (for example `PO26-`) makes the C13 digit comparison never match, so a quantity could be read as a bare PO number. Approved: option (a), plus rejecting non-ASCII senders and applying the reviewer's tidy-ups.

- C22: `findPoNumbers` throws `RangeError` when any format's `canonicalPrefix` contains a digit (any `\p{Nd}` character). Existing T7 behaviour is otherwise unchanged. This edits the merged T7 code and its tests (new tests only; none weakened).
- C23: `matchSender` returns `unmatched` with `invalid_sender` for any sender, after trimming, that contains a character outside printable ASCII (code points 0x21 to 0x7E). This includes control characters, zero-width characters, non-breaking spaces and compatibility characters such as the Kelvin sign. Config entries are not validated here.
- C24: Timing tests compare the time for n and 4n inputs (ratio bound generous, for example under 12) plus a generous absolute cap, and their names state the sizes actually used. Add a case with a hundred labelled numbers that all belong to the supplier.
- C25: Remove the unreachable fallbacks in `po-line.ts` (type-only guards are written as a single narrowing check, or carry a comment). Behaviour is unchanged.
- C26: In `po-line.test.ts`, line ids no longer depend on a module-level counter that leaks between tests (explicit ids, or reset in `beforeEach`).

Notes carried forward (not changed here), also added to the spec's "Carried forward":

- T11: the PO reference text must not be passed as `ignoredTexts` if it covers digits that are also a value.
- A reply with no `lineRef` about a closed line of a multi-line PO matches the sole active line (C8 as approved). A stricter rule would be a spec change.
- A domain listed by one supplier while another supplier lists an address on it resolves to the domain owner for other addresses. Configuration checks could flag it.

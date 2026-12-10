# Task: add normalizeUom to core parsing

Branch: `feat/normalize-uom`
Related: R9 (docs/mvp.md); invariant 5 (pure decision logic, UoM aliases are configuration passed in) in docs/architecture.md section 3

## Goal

Add `normalizeUom(value: string, aliases: UomAliases)` in `packages/core/src/parsing` that maps supplier unit spellings to the canonical codes `EA`, `M` and `KG` using an alias table. A spelling not in the table is reported as unknown so R9 can treat it as different from the line's unit.

## Acceptance criteria

- C1: Given `pcs`, `ea` or `each`, when normalized, then the result is `EA`.
- C2: Given `m`, `meter`, `meters`, `metre` or `metres`, when normalized, then the result is `M`.
- C3: Given `kg`, `kgs`, `kilogram` or `kilograms`, when normalized, then the result is `KG`.
- C4: Given the canonical codes `EA`, `M` or `KG`, when normalized, then each maps to itself.
- C5: Given any alias in a different case (`PCS`, `Each`, `KG`), when normalized, then the result is the same as for the lowercase spelling.
- C6: Given an alias with leading or trailing whitespace (`"  pcs "`), when normalized, then the result is the same as without it.
- C7: Given an alias table, a spelling not listed in it (for example `lb`, `box`, `ft`, `pcs/box` with the MVP table) returns `null` (R9: unknown counts as different).
- C8: Given an empty or whitespace-only string, when normalized, then the result is `null`.
- C9: Given a near-miss that merely contains an alias (`kgx`, `each of 5`, `p cs`), when normalized, then the result is `null` (whole-string match only; no substring or fuzzy matching).
- C10: Given the same input twice, when normalized, then the results are identical, and the function does no I/O and reads no clock or environment.
- C11: Matching uses only the alias table passed in; the function contains no built-in unit list.

## Out of scope

- Unit conversion (e.g. `g` to `KG`, `ft` to `M`); excluded by docs/mvp.md section 3.
- Comparing the normalized unit to the PO line (R9 itself lives in the rules engine).
- Wiring into extraction, the rules engine, or `index.ts`.

## Open questions

- What does an unknown spelling return: `null`, `undefined`, or throw? (working assumption: `null`, so the caller must handle it and the safe default is escalate.)
- Is the alias list in C1–C3 right? mvp.md only gives `pcs`, `ea`, `each`; the M and KG spellings are my guesses. (working assumption: as listed above, nothing broader; the list is settled in the milestone spec per mvp.md section 8.)
- Should trailing punctuation (`pcs.`, `kg.`) or plural/internal-space variants be accepted? (working assumption: no; anything not exact after trim and case-fold is unknown and escalates.)
- Where does the MVP default alias table live? (working assumption: a config module in `apps/runner` (the composition root), passed into core, with only `EA`, `M` and `KG` for now.)

## Decisions

- The alias table is a required argument: `normalizeUom(value, aliases)`. Core has no default table and no built-in unit list (user edited the signature; see C11).
- Unknown spelling returns `null`.
- Alias lists as in C1–C3 (nothing broader).
- No trailing punctuation, plural or internal-space variants beyond the listed aliases.
- The MVP default alias table lives in a config module in `apps/runner`, passed into core, with only `EA`, `M` and `KG` for now.

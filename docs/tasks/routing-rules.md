# Task: Rules engine skeleton and routing rules R1 to R5 (`decide`)

Branch: `feat/routing-rules`
Related: R1, R2, R3, R4, R5, R15 (`docs/mvp.md` section 5); invariants 2 (model judgments have code backstops), 5 (pure decision logic, configuration passed in) and 6 in `docs/architecture.md`. Spec: T10 in `docs/specs/m1-decision-engine.md`; "Decided" there fixes R5 (a reply sent at exactly the last applied time is not "before" it).

## Goal

The first part of the rules engine. A small engine that runs an ordered list of rules, first match wins, and falls back to R15; plus the first five rules: set-aside (R1), sender (R2), PO line (R3), pending item (R4) and age (R5). T11 to T13 add R6 to R14 to the same list. Until T13 the engine cannot return `auto_apply` or `acknowledge`.

## Shape

New folder `packages/core/src/rules/`: `engine.ts`, `routing.ts`, tests next to each, and an `index.ts` re-exporting. Not wired into the package `index.ts`.

```ts
interface RulesInput {
  reply: { sentAt: string; foundPoNumbers: Reply["foundPoNumbers"] };
  extraction: Pick<ReplyExtraction, "replyType">;
  senderMatch: SenderMatch;          // from matchSender
  poMatch: PoLineMatch | null;       // from matchPoLine; null when the sender did not resolve
  hasPendingItem: boolean;           // does the matched line have a pending review item
}

type Rule = (input: RulesInput) => Decision | null;   // null: this rule does not apply

decide(input: RulesInput, rules: readonly Rule[]): Decision
const routingRules: readonly Rule[]                    // [R1, R2, R3, R4, R5], in this order
```

Later tasks add fields to `RulesInput` (resolved extraction, uncovered values, demand, threshold) and rules to the list; they update the test helper that builds an input, not the tests of earlier rules.

## Acceptance criteria

Engine:

- C1: Given a list of rules, when `decide` runs, then it returns the first non-null `Decision` in list order and does not call later rules.
- C2: Given a list where every rule returns null (including an empty list), then `decide` returns `{ outcome: "escalate", ruleId: "R15", reason: "R15: no rule applies.", proposedChange: null }`.
- C3: Every `Decision` produced by `routingRules` or by `decide` parses with `DecisionSchema`, and `decide` never returns `auto_apply` or `acknowledge` with `routingRules`.
- C4: `decide` and the rules are pure and deterministic, read no clock or environment, never modify the input (a frozen input works), and keep no module-level mutable state (invariant 5).

Rules (each pinned with its exact `reason`, and `proposedChange: null`):

- C5 (R1): Given `replyType` `irrelevant` and `foundPoNumbers` empty, then `set_aside`, `R1`, reason `R1: no PO number found and the reply is classified irrelevant.` Any found number, labelled or bare, stops R1. Any other reply type stops R1 (`other` included). R1 comes before the sender check: an irrelevant reply from an unknown sender with no PO number is set aside.
- C6 (R2): Given `senderMatch` not `matched`, then `escalate`, `R2`, reason `R2: sender does not resolve to one supplier: <detail>.` where detail is `no sender` (`no_sender`), `invalid sender address` (`invalid_sender`), `no supplier lists the address or its domain` (`no_supplier`), and `N suppliers list the address or domain` for `ambiguous` with N suppliers.
- C7 (R3): Given a matched sender and `poMatch` `unmatched`, then `escalate`, `R3`, reason `R3: reply does not match one active PO line: <detail>.` with detail by reason: `no_po_number` `no PO number identifies a line`; `several_pos` `the reply names more than one PO`; `unknown_po` `the PO is not one of this supplier's`; `no_active_line` `the PO has no active line`; `several_lines` `the reply does not say which of N active lines` (N = number of candidates); `line_ref_ambiguous` `the line reference cannot be read`; `line_not_found` `the named line is not an active line of the PO`.
- C8 (R4): Given a matched line and `hasPendingItem` true, then `escalate`, `R4`, reason `R4: the line has a pending review item.` `hasPendingItem` is ignored when R2 or R3 fire first.
- C9 (R5): Given a matched line whose `lastAppliedReplyAt` is later than `reply.sentAt`, comparing the instants (offsets in the strings may differ), then `escalate`, `R5`, reason `R5: reply sent <sentAt> is before the last applied reply <lastAppliedReplyAt>.` with both strings as given. A reply sent at exactly that instant, or a line with `lastAppliedReplyAt` null, does not fire R5.
- C10 (order): With `routingRules`, the first match wins in the order R1, R2, R3, R4, R5, so an input that would fire several rules gets the earliest one. A matched sender, matched line, no pending item, a sent time not before the last applied reply and a reply that is not `irrelevant`-without-PO gives R15 (C2).
- C11: Given `senderMatch` `matched` and `poMatch` null, then `decide` throws `RangeError` (a programming error, not a business case). Given a `sentAt` or `lastAppliedReplyAt` that is not a real ISO 8601 time with offset, R5 throws `RangeError`.
- C12: No rule reads reply text. No reason contains a quote of reply text, and there are no ids in reasons.
- C13: Tests are named after the rule id or criterion they check, add no new ids beyond R1 to R15 and C-ids from this file, and `@mrp/schemas` and files in `packages/core` are the only imports.

## Out of scope

- R6 to R14 (T11 to T13), the resolved extraction, uncovered values, demand and the threshold.
- Building `RulesInput`, loading the line or the pending-item flag, writing review items, `matchCandidates` and audit entries (write core, M2).
- Checking that ingest produced `sentAt` and `sender` (ingest escalates missing headers before the engine runs).

## Open questions

1. **Rules passed in, no built-in list.** `decide` takes the rule list instead of using a fixed one, so T10 can test the fall-through to R15 without that test changing when T11 to T13 land. (Working assumption: yes. T13 exports the full list.)
2. **Null `poMatch` with a matched sender** (C11). (Working assumption: throw `RangeError`. The write core must always call `matchPoLine` once the sender resolves.)
3. **Invalid timestamps** (C11). (Working assumption: throw `RangeError` as `parseDate` does, since both come from validated data.)
4. **R1 and found numbers** (C5). (Working assumption: any found number, labelled or bare, counts as "a PO number found", as the PO-numbers section of the spec says both kinds block set-aside.)
5. **Reason wording** (C6, C7, C9). (Working assumption: exactly as written above. No ids in reasons; the review item carries the candidates.)
6. **No runtime check of rule output.** (Working assumption: `decide` does not re-validate a rule's `Decision` with `DecisionSchema`; tests do. A rule returning an invalid pair is a bug the tests catch.)

## Decisions

Criteria C1–C13 approved. All six working assumptions approved as written.

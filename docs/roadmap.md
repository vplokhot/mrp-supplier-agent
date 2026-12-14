# MVP roadmap

The order and scope of the work, in six milestones. Requirements and business rules are in [mvp.md](mvp.md), and structure and invariants in [architecture.md](architecture.md). Those two are the source of truth: if this roadmap disagrees with them, stop and ask.

## Approach

- **Safety first, inside out.** The hardest criterion is zero false auto-updates. The code that guarantees it (parsing, matching, rules, write core) is pure or local, so it is built and audited before a model is involved.
- **Model risk checked early.** The biggest unknown is whether extraction is good enough, so M1 ends with a short throwaway trial and eval emails are written from M3 on.
- **Each milestone** starts with a spec in `docs/specs/` (settling its items from mvp.md §9), is built as one-commit `/task` units, and closes with `pnpm check` green, plus live evals once they exist (M4 on).

## Milestones

### M1: Decision engine

**Delivers:** given facts, an extraction and a PO line, a correct `Decision`.

- Zod contracts in `packages/schemas` for every entity in architecture §5
- `core/src/parsing`: dates, prices, quantities (reusing `isIsoDate`, `normalizeUom`), quote verification, uncovered-value scan
- `core/src/matching`: sender to supplier, reply to PO line
- `core/src/rules`: R1–R15, table-driven, each rule with a "sneak a risky change through" case
- Trial: run a draft extraction prompt on about 5 sample replies to check the schema is something the model can fill (throwaway, not committed; needs an API key)

**Why first:** it holds the business risk, needs no I/O or API, and fixes the contracts everything else uses.
**Spec settles:** PO number pattern, UoM aliases, uncovered-value patterns, time zone, reason wording.

### M2: State and write core

**Delivers:** decisions change data safely, and every action is audited.

- Repository interfaces and contract tests in `packages/adapters`
- `packages/mrp-mock`: SQLite schema, seed data, version trigger
- `core/src/write`: act on a `Decision`; approve, reject, mark stale, reprocess, send to review; idempotency; one audit entry per action

**Why second:** invariants 3, 7, 8 and 9 are properties of this layer. All state changes are built together, including buyer actions, so no second write path appears later.
**Design choice:** separate interfaces for MRP data and for this system's own records (replies, review items, audit), both on one SQLite file for the MVP so that a change and its audit entry share a transaction. This needs a decision entry in architecture §6.

### M3: Ingest

**Delivers:** a folder of `.eml` files becomes stored `Reply` records.

- Header parsing, quote removal with uncertainty flag, forward detection, PDF text, PO number scan, duplicate skip, `missing_headers` and `no_content` escalations
- First 15–20 labeled `.eml` cases, used as fixtures now and evals later

**Why here:** it needs M2 to store and escalate. Quote removal and PDF text are where real emails break assumptions, so they get their own milestone.
**Spec settles:** quote-removal method and signals, forward detection, PDF extraction.

### M4: Agent and first end-to-end run

**Delivers:** `.eml` in, PO lines updated, review items or set-aside out.

- `packages/mcp-server`: four read tools, `propose_po_update`, `escalate_reply`, session bound to one reply, second invalid submission escalates
- `packages/agent`: prompt and Agent SDK session, MCP tools only, reply text delimited as untrusted data
- `apps/runner`: configuration, wiring, ordering, turn and time limits, `agent_incomplete`
- `evals/`: runner (3 runs per case), recorded extractions, live eval command

**Why here:** everything the agent calls already exists and is tested, so failures point at extraction and not at plumbing.
**Gate:** no false auto-updates on the cases so far, including prompt-injection cases.
**Spec settles:** extraction prompt and schema details, line-reference scoring.

### M5: Buyer review

**Delivers:** the buyer can work the three lists and decide items.

- `packages/review-api`: the endpoints in architecture §5, localhost only
- `packages/review-ui`: queue, activity, set-aside; agent summary labelled AI-generated and rendered as text

**Why here:** the behavior already exists in M2, so this is a thin layer. It depends only on M2 and can move ahead of M4 if a demo is needed sooner.

### M6: Eval completion and acceptance

**Delivers:** evidence that the MVP meets mvp.md §2.

- At least 40 labeled cases covering each rule, each reply type, ambiguity and injection
- Tune the prompt, uncovered-value scan and date threshold against results (rule or threshold changes are proposed to you, not made)
- Run all six success criteria and write up results

**Why last, and separate:** tuning can take several rounds, and the strict R6 scan may escalate more than is useful. That deserves its own time.

## Questions to settle before the milestone that needs them

The docs do not answer these. Each needs your decision; I will not edit the docs.

| By  | Question                                                                             | Proposed answer                                                           |
| --- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------- |
| M1  | R5: which events set `lastAppliedReplyAt`?                                           | **Decided:** auto-apply, acknowledge and an approval that writes the line |
| M3  | A file with no Message-ID has no reply id, and would be escalated again on every run | Use a hash of the file as the id in that case only                        |
| M4  | `evals/` is not in the workspace, TypeScript build or Vitest projects                | Add it as a workspace package                                             |
| M5  | No package may currently serve the UI: `runner` does not depend on `review-ui`       | Build static files and add that one dependency to `runner`                |

New third-party dependencies (SQLite, mail and PDF parsing, MCP SDK, Agent SDK, Fastify) are added with `pnpm add` in the milestone that needs them.

## Verification

- Every task: `pnpm check`; one package with `pnpm exec vitest run packages/<name>`
- M1, M2: `rules-auditor` in addition to `code-reviewer`
- M2: adapter contract tests pass against the mock; tests for double decide, stale approve and one audit entry per action
- M4 on: live evals, each case 3 times; run the runner on a sample folder twice and confirm the second run changes nothing
- M5: in a browser, approve, reject, reprocess and send to review, then check the data and audit log
- M6: the six criteria in mvp.md §2

# Architecture: Supplier PO Confirmation Agent

Scope and business rules: `docs/mvp.md`. This document describes structure, trust boundaries, and the invariants every implementation must keep. Implementation details belong in specs (`docs/specs/`).

## 1. System boundary and trust

**Outside the system:**

- **Supplier replies:** untrusted external input (`.eml` files in a local folder). Reply text may contain instructions aimed at the model (prompt injection).
- **The MRP:** system of record (MVP: the mock; later: the custom MRP via its own adapter).
- **The buyer:** the human who decides every escalated case.
- **Claude API:** used by the agent only.

**Two sides inside the system:**

- **Trusted side (code):** ingest, write core, rules engine, adapters, review API. Makes every decision and every change.
- **Untrusted side (model):** the agent. Reads untrusted text and proposes an extraction. Treated like external input: everything it sends is validated, and nothing it sends can set facts the trusted side already knows (sender, sent date, reply id).

**Deployment assumption (MVP):** everything runs on one local machine. The review API listens on localhost without authentication; this is safe only because the agent has no tools except its MCP tools (no shell, file, or web access).

## 2. Components and responsibilities

| Component         | Package                      | Owns                                                                                                                                                                                                                                                                                    |
| ----------------- | ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Schemas           | `packages/schemas`           | Shared zod contracts. Imports nothing internal.                                                                                                                                                                                                                                         |
| Ingest            | `packages/core/src/ingest`   | Reading `.eml` files; parsing Message-ID, sender, sent time, subject; removing quoted messages and flagging uncertain removal; flagging forwarded emails; extracting attachment text; scanning for PO numbers; storing replies; skipping duplicates.                                    |
| Parsing           | `packages/core/src/parsing`  | Turning quoted text into values: dates, prices, quantities, UoM normalization; deciding format ambiguity. Pure functions.                                                                                                                                                               |
| Matching          | `packages/core/src/matching` | Resolving the sender to a supplier and the reply to PO lines. Pure functions.                                                                                                                                                                                                           |
| Rules engine      | `packages/core/src/rules`    | R1 to R15. Pure functions. Input: reply facts, parsed extraction, sender match, PO match, PO line, pending-item flag, demand, threshold. Output: `Decision`.                                                                                                                            |
| Write core        | `packages/core/src/write`    | The only code that changes PO lines, review items, reply status, or the audit log. Idempotency, version checks, approval effects.                                                                                                                                                       |
| MRP MCP server    | `packages/mcp-server`        | The agent's interface: read tools, `propose_po_update`, `escalate_reply`. Each session is bound to one reply id by the orchestrator. No approval capability.                                                                                                                            |
| Review API        | `packages/review-api`        | The buyer's interface (HTTP, localhost): queue, activity, set-aside list, approve, reject, reprocess, send to review.                                                                                                                                                                   |
| Orchestrator      | `apps/runner`                | The composition root: the only package that imports the adapter, core, MCP server, and agent together and wires them. Runs a batch: triggers ingest, processes stored replies in sent-time order, starts one agent session per reply, enforces turn and time limits. Owns no decisions. |
| Agent             | `packages/agent/src/agent`   | The Claude Agent SDK session and its prompt. Classifies the reply, locates and quotes facts, writes a summary for the buyer. Owns no decisions and no data access.                                                                                                                      |
| Adapter interface | `packages/adapters`          | Repository interfaces and the contract tests every adapter must pass.                                                                                                                                                                                                                   |
| Mock MRP          | `packages/mrp-mock`          | SQLite schema, seed data, and the MVP adapter.                                                                                                                                                                                                                                          |
| Review UI         | `packages/review-ui`         | Showing the buyer's lists and calling the review API. Owns no rules.                                                                                                                                                                                                                    |
| Eval suite        | `evals/`                     | Labeled replies, recorded extractions, and the runner.                                                                                                                                                                                                                                  |

## 3. Invariants

Changing one requires a decision entry in section 6.

1. **Reply facts come from ingest only.** Reply id, sender, sent date, subject, and found PO numbers are set by ingest. No agent tool accepts them as input; the agent session is bound to its reply id.
2. **The model finds, code decides, and model judgments have code backstops.** The agent supplies classification, quotes, and field states. Parsing, matching, ambiguity of formats, and every outcome are decided in code. The model judgments the rules still depend on are the irrelevant classification (R1), the confirmation or date-change classification (R13), the confirmation classification (R14), "not stated" field states, and the caveat report. Each except the caveat report is backed by code: R1 also requires no PO number found by ingest; quotes are verified (invariant 6); and any price, quantity, or date in the reply not covered by a quote makes the reply ambiguous (R6). A caveat the agent leaves out has no code backstop, so it is the largest residual risk of R14's acceptance-only path. Residual risk is measured by the live evals.
3. **One writer inside this system.** All changes this system makes to PO lines, review items, reply status, and the audit log go through the write core. This system changes a PO line only when the rules return `auto_apply` or the buyer approves a pending, non-stale review item. People may also edit lines directly in the MRP (for example after a record-only approval); invariant 9 keeps those edits visible.
4. **The agent cannot approve.** No MCP tool approves. The review API is a separate interface the agent is not given, and the agent runs with only its MCP tools.
5. **Pure decision logic.** Parsing, matching, and rules are pure: same input, same output, no I/O. Configuration (threshold, time zone, PO number pattern, UoM aliases) is passed in.
6. **Validate everything from the untrusted side.** Agent tool input is parsed against a schema, and every quote (field quotes, delivery split quotes, replyTypeQuote, acceptanceQuote, caveatQuote) must appear verbatim, after whitespace normalization, in the subject, new message, or attachment text. Invalid input is returned as a tool error; the second invalid submission in a session escalates the reply automatically (`extraction_invalid`).
7. **Exactly one audit entry per action** (section 5). Returning an earlier result for a duplicate is not an action.
8. **Idempotency.** A Message-ID is ingested once. A reply is decided once (reprocess creates a new decision and supersedes the old item, and is itself audited). A review item is decided once.
9. **Version checks.** Every change to a PO line's values increments its version, whoever makes it. The adapter contract requires this (the mock uses a database trigger; the real MRP adapter must provide an equivalent, such as a version column or last-modified time). Approval applies only if the version matches the one stored on the review item; otherwise the item becomes `stale`.
10. **Only the adapter layer knows which MRP backend is in use.**

## 4. Main flows

**A run**

1. **Orchestrator** triggers **ingest**, which stores each new `.eml` as a `Reply` (or escalates it with `missing_headers` or `no_content`, or skips a duplicate Message-ID).
2. **Orchestrator** takes `pending` replies in sent-time order and starts an agent session bound to each.
3. **Agent** reads the reply (subject, new message, attachment text), may call read tools, then calls `propose_po_update` with its extraction and summary, or `escalate_reply` with a reason code and note.
4. **Write core** validates the extraction and verifies its quotes, scans for uncovered values, parses quotes, resolves the sender, matches the PO line, loads the line, pending-item flag, and demand, runs the rules, acts, audits, and returns the outcome, rule id, and reason to the agent.
5. If the agent session ends without either call (turn limit, error), the **orchestrator** escalates the reply with `agent_incomplete`.

**Buyer actions:** see `docs/mvp.md` section 6. Approve: write core checks the item is `pending` and the line version matches, applies or records, audits. Reprocess: write core marks the item `superseded`, resets the reply to `pending`, and the next run processes it again.

## 5. Key data

Names and meaning only; full schemas live in `packages/schemas`.

| Entity            | Important fields                                                                                                                                                                                                                                                                                                                                                                                                           |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Supplier`        | `id`, `name`, `emailAddresses`, `emailDomains`. A domain listed for more than one supplier resolves only through an exact address.                                                                                                                                                                                                                                                                                         |
| `PoLine`          | `id`, `poNumber`, `lineNumber`, `supplierId`, `partId`, `quantity` (decimal), `uom`, `unitPrice` (integer cents), `currency`, `requestedDate`, `promisedDate` (nullable), `status`, `lastAppliedReplyAt` (nullable timestamp), `version`                                                                                                                                                                                   |
| `Reply`           | `id` (Message-ID), `sender`, `sentAt` (timestamp), `subject`, `newMessage`, `attachmentsText`, `foundPoNumbers`, `forwarded`, `quoteRemoval` (`clean`, `uncertain`), `status` (`pending`, `auto_applied`, `acknowledged`, `escalated`, `set_aside`)                                                                                                                                                                        |
| `ExtractedField`  | `state` (`stated`, `not_stated`, `ambiguous`), `quotes` (exact text, one per candidate)                                                                                                                                                                                                                                                                                                                                    |
| `ReplyExtraction` | `replyType` with `replyTypeQuote`, `lineRef`, `quantity`, `uom`, `unitPrice` (with `currency` and `priceBasis`), `promisedDate`, `shipDate`, `deliverySplits` (list of quoted quantity and date pairs), `acceptanceQuote`(nullable),`caveatQuote` (nullable: a quote of anything beyond a plain acceptance that could change the delivery, quantity, price, part, or terms); the value fields are each an `ExtractedField` |
| `DemandItem`      | `workOrderId`, `status`, `partId`, `quantityNeeded`, `needDate`, `salesOrderId` (nullable)                                                                                                                                                                                                                                                                                                                                 |
| `Decision`        | `outcome` (`auto_apply`, `acknowledge`, `escalate`, `set_aside`), `ruleId`, `reason`, `proposedChange` (set for every escalation that approval can apply, and for every auto-apply, where it holds only the promised date)                                                                                                                                                                                                 |
| `ReviewItem`      | `id`, `replyId`, `source` (`rules`, `agent`, `ingest`, `buyer`), `ruleId` (nullable), `reasonCode`, `poLineId` (nullable), `poLineVersion` (nullable), `matchCandidates`, `proposedChange` (nullable), `agentSummary` (nullable), `status` (`pending`, `approved`, `rejected`, `stale`, `superseded`), `decidedBy`, `decidedAt`                                                                                            |
| `AuditEntry`      | `id`, `timestamp`, `action`, `actor`, `replyId`, `reviewItemId` (nullable), `poLineId` (nullable), `ruleId` (nullable), `reasonCode`, `reason`, `before` (nullable), `after` (nullable)                                                                                                                                                                                                                                    |

**Audit actions:** `auto_apply`, `acknowledge`, `escalate`, `set_aside`, `send_to_review`, `approve`, `reject`, `mark_stale`, `reprocess`. `ruleId` is set when the rules engine decided. `before` and `after` are set when a PO line is involved.

**Actor:** `system` (write core and ingest), `agent` (`escalate_reply`), or the configured buyer name.

**Reason codes:** `rule` (decided by a rule; see `ruleId`), `missing_headers`, `no_content`, `extraction_invalid`, `agent_incomplete`, `agent_cannot_extract`, `agent_other` (with the agent's note), `buyer_sent_to_review`.

**Agent summary:** plain text written by the model from untrusted input. Stored on the review item, shown to the buyer labelled as AI-generated, never used for decisions, rendered as text only.

**Conventions:** IDs are opaque strings; business dates (requested, promised, need) are ISO `YYYY-MM-DD`; event times (sent, applied, decided, audit) are ISO 8601 timestamps with offset; money is integer cents with a currency code; quantities are decimals and always carry a `uom`.

**MCP tools (agent only; each session bound to one reply)**

| Tool                  | Type   | Purpose                                                                                  |
| --------------------- | ------ | ---------------------------------------------------------------------------------------- |
| `find_po_lines`       | read   | Active PO lines by PO number or part (to understand the reply; does not affect matching) |
| `get_po_line`         | read   | Current values of one PO line                                                            |
| `get_demand_for_part` | read   | Open and released work orders and their sales orders for a part                          |
| `get_inventory`       | read   | Stock on hand for a part                                                                 |
| `propose_po_update`   | submit | Submit the extraction and summary for the bound reply; the write core decides and acts   |
| `escalate_reply`      | submit | Send the bound reply to review with a reason code and note; never changes a PO line      |

**Review API (buyer only, HTTP on localhost):** `GET /review-items`, `GET /activity`, `GET /set-aside`, `POST /review-items/:id/approve`, `POST /review-items/:id/reject`, `POST /review-items/:id/reprocess` (stale items only), `POST /set-aside/:replyId/review`.

**Evals:** deterministic tests (parsing, matching, rules, write core) run on every change, using recorded extractions as fixtures. Live evals call Claude, run each case 3 times, and run on demand and before each milestone closes, not on every commit (cost and an API key).

## 6. Key decisions

| Decision                                                                                                   | Alternatives considered                                   | Why                                                                                                                                                                                    |
| ---------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ingest is code on the trusted side                                                                         | Agent reads the file and passes the facts                 | Sender, date, and id must not depend on a model reading untrusted text; prevents prompt injection from changing them                                                                   |
| Agent sessions are bound to one reply id                                                                   | Reply id as a tool input                                  | The agent cannot act on a different reply                                                                                                                                              |
| The model finds and quotes; code parses and decides                                                        | The model returns normalized values and decides ambiguity | Parsing is deterministic and testable; the model's reading is never trusted for values                                                                                                 |
| R14 uses the model's confirmation classification                                                           | Require every field to be restated                        | Suppliers often confirm in one line. Risk is limited: R14 never changes a value, only sets the line's existing date as confirmed, and requires a quoted confirmation; evals measure it |
| Code backstops for the model's "not stated" and classifications (quote verification, uncovered-value scan) | Trust the agent's field states                            | A missed price or quantity would otherwise be treated as unchanged and could auto-apply; a fabricated quote could trigger R14                                                          |
| Forwarded emails and uncertain quote removal escalate (R6)                                                 | Process them normally                                     | Inline answers can be stripped with the quoted text, leaving a reply that looks like a plain confirmation                                                                              |
| The write core matches PO lines                                                                            | Agent picks the line                                      | Matching is a business decision                                                                                                                                                        |
| Write core reloads data before deciding                                                                    | Trust values from the agent                               | Decisions use the system of record                                                                                                                                                     |
| Separate review API for the buyer                                                                          | Approval through an MCP tool                              | With no authentication, any approval input on the agent's interface could be sent by the agent                                                                                         |
| Approval applies the stored change with a version check; reprocess for stale items                         | Re-run the rules on approval                              | Re-running would escalate the same change again; the version check prevents applying to a changed line                                                                                 |
| A pending review item blocks auto-apply on its line (R4)                                                   | Let later replies auto-apply                              | Prevents a later reply from silently making a pending decision stale                                                                                                                   |
| Replies processed in sent-time order, and older replies escalate (R5); times are timestamps                | File order; day-only dates                                | An older reply must not overwrite newer information, including two replies on the same day                                                                                             |
| Message-ID as reply id                                                                                     | Hash of the file                                          | The same email exported twice is the same reply                                                                                                                                        |
| One agent per reply with tools, orchestrated by code                                                       | One workflow with no agent; several agents                | The agent adds value in reading messy replies; code keeps control of order, limits, and decisions; split only if evals show a benefit                                                  |
| Ports and adapters with a SQLite mock first                                                                | Build against the custom MRP directly                     | Build and test before the MRP exists; contract tests guarantee the swap                                                                                                                |
| TypeScript on Node, zod, MCP TypeScript SDK, Claude Agent SDK, better-sqlite3, Vitest, Fastify             | Python stack                                              | First-class SDK support; one language end to end                                                                                                                                       |
| Money as integer cents; prices below one cent out of scope                                                 | Floating point; decimal strings                           | No rounding errors in R7; sub-cent pricing is rare for this MVP                                                                                                                        |
| R13 applies only to confirmations and date changes                                                         | R13 looks only at the date                                | A partial shipment, or an irrelevant reply with a PO number, could otherwise auto-apply a small slip                                                                                   |

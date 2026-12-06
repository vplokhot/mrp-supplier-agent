# Architecture: Supplier PO Confirmation Agent

Scope and business rules: `docs/mvp.md`. This document describes structure, boundaries, and the invariants every implementation must keep. Implementation details belong in specs (`docs/specs/`).

## 1. System boundary

**Inside the system:** agent service, MRP MCP server (tools, rules engine, audit log), adapter layer, mock MRP, review UI, eval suite.

**Outside the system:**

- **Supplier replies:** untrusted external input (MVP: files in a local folder).
- **The MRP:** system of record for PO, inventory, and order data (MVP: the mock; later: the custom MRP via its own adapter).
- **The buyer:** the human who decides every escalated case.
- **Claude API:** used by the agent service only.

Everything entering from outside (reply text, attachments, model output) is untrusted and validated before use.

## 2. Components and responsibilities

| Component         | Package                         | Owns                                                                                                                                                                             |
| ----------------- | ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Schemas           | `packages/schemas`              | The shared data contracts (zod) used by every other package. Imports nothing internal.                                                                                           |
| Agent service     | `packages/agent`                | Understanding a reply: classifying it, extracting its facts into the extraction schema, and calling MCP tools. Owns **no** business decisions and has **no** direct data access. |
| MRP MCP server    | `packages/mcp-server`           | All access to MRP data, the auto-apply vs. escalate decision (rules engine), review items, and the audit log. The only component that writes.                                    |
| Rules engine      | `packages/mcp-server/src/rules` | Pure functions implementing rules R1 to R12 from `docs/mvp.md`. Input: extracted facts, PO line, demand. Output: decision, rule id, reason. No I/O.                              |
| Adapter interface | `packages/adapters`             | Repository interfaces (`PurchaseOrderRepo`, `DemandRepo`, `InventoryRepo`, `AuditRepo`, `ReviewRepo`) and the contract tests every adapter must pass.                            |
| Mock MRP          | `packages/mrp-mock`             | SQLite schema, seed data, and the adapter implementation used in the MVP.                                                                                                        |
| Review UI         | `packages/review-ui`            | Showing review items to the buyer and sending approve or reject decisions to the MCP server. Owns no rules.                                                                      |
| Eval suite        | `evals/`                        | Labeled supplier replies and the runner that scores the full pipeline against the success criteria.                                                                              |

## 3. Invariants

These hold regardless of implementation. Changing one requires a decision entry in section 6.

1. The agent service accesses MRP data only through MCP tools. It never imports `adapters` or `mrp-mock`.
2. `propose_po_update` is the only path that changes PO data, for agent and buyer alike.
3. The auto-apply vs. escalate decision is made by the rules engine in code, never by a model or a prompt.
4. The rules engine is pure: same input, same output, no I/O.
5. Human approval is recorded by the review UI through the MCP server, never asserted by the agent. No tool input the agent controls can mark a change as approved.
6. Every outcome (auto-apply, escalate, approve, reject, no change) writes an audit entry with reply id, rule id, reason, and before and after values.
7. External input and model output are parsed against a schema before use. Failure means retry once, then escalate; never guess.
8. Processing the same reply twice causes no additional change (idempotency keyed on reply id).
9. Only the adapter layer knows which MRP backend is in use.

## 4. Main flow (one reply)

1. **Agent service** loads a reply and its attachments from the input folder and derives a reply id (content hash).
2. **Agent service** classifies the reply and extracts its facts with Claude; output is validated against `ReplyExtraction`. Invalid output is retried once with the validation errors, then marked for escalation.
3. **Agent service** calls `find_po_lines` to identify the PO line.
4. **Agent service** calls `get_demand_for_part` to understand impact (used to explain the case; the decision is still made in step 6).
5. **Agent service** calls `propose_po_update` with the reply id, the extraction, and the matched PO line id.
6. **MCP server** checks idempotency, reloads the PO line and demand itself (it does not trust values passed by the agent), and runs the rules engine.
7. **MCP server** either applies the change or creates a review item, writes the audit entry, and returns the outcome, rule id, and reason.
8. **Buyer** opens the review UI and approves or rejects. Approval calls the same write path with the buyer's decision recorded by the UI; the audit entry records who approved.

## 5. Key data

Names and meaning only; full schemas live in `packages/schemas`.

| Entity            | Important fields                                                                                                                                                                         |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PoLine`          | `id`, `poNumber`, `lineNumber`, `supplierId`, `partId`, `quantity`, `uom`, `unitPrice`, `currency`, `requestedDate`, `promisedDate` (nullable), `status` (`open`, `confirmed`, `closed`) |
| `ReplyExtraction` | `replyId`, `replyType`, `poNumber`, `lineNumber`, `quantity`, `uom`, `unitPrice`, `promisedDate`, `ambiguousFields` (list), `evidence` (quoted text per field)                           |
| `DemandItem`      | `workOrderId`, `partId`, `quantityNeeded`, `needDate`, `salesOrderId` (nullable)                                                                                                         |
| `Decision`        | `outcome` (`auto_apply`, `escalate`, `no_change`), `ruleId` (`R1` to `R12`), `reason`                                                                                                    |
| `ReviewItem`      | `id`, `replyId`, `poLineId`, `extraction`, `decision`, `status` (`pending`, `approved`, `rejected`), `decidedBy`, `decidedAt`                                                            |
| `AuditEntry`      | `id`, `timestamp`, `replyId`, `poLineId`, `actor` (`system` or buyer id), `ruleId`, `outcome`, `before`, `after`, `reason`                                                               |

Conventions: IDs are opaque strings; dates are ISO `YYYY-MM-DD`; money is stored as integer cents with a currency code; quantities always carry a `uom`.

**MCP tools (MVP)**

| Tool                  | Type          | Purpose                                                        |
| --------------------- | ------------- | -------------------------------------------------------------- |
| `find_po_lines`       | read          | Find open PO lines by PO number, supplier, or part             |
| `get_po_line`         | read          | Current values of one PO line                                  |
| `get_demand_for_part` | read          | Work orders and sales orders that need a part, with need dates |
| `get_inventory`       | read          | Stock on hand for a part                                       |
| `propose_po_update`   | write (gated) | Run the rules and apply or escalate; the only write path       |

## 6. Key decisions

| Decision                                                                                       | Alternatives considered                            | Why                                                                                                  |
| ---------------------------------------------------------------------------------------------- | -------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| MCP server is the single seam to the MRP                                                       | Agent calls the MRP API directly                   | One place for rules, audit, and validation; backend can be swapped; tools can be tested on their own |
| Rules live in code inside the write tool                                                       | Rules in the system prompt                         | Decisions must be deterministic, testable, and impossible for the model to bypass                    |
| Server reloads PO and demand data before deciding                                              | Trust values passed by the agent                   | The agent could pass wrong or stale values; the decision must use the system of record               |
| Escalation signals are objective (null, multiple candidates, validation failure)               | Model self-reported confidence                     | Self-reported confidence is poorly calibrated                                                        |
| One agent loop with tools for the MVP                                                          | Separate intake, reconciliation, and action agents | Fewer handoffs, cheaper, easier to evaluate; split later only if evals show a benefit                |
| Ports and adapters with a SQLite mock first                                                    | Build directly against the custom MRP              | The agent can be built and tested before the MRP exists; contract tests guarantee the later swap     |
| TypeScript on Node, zod, MCP TypeScript SDK, Claude Agent SDK, better-sqlite3, Vitest, Fastify | Python stack                                       | Matches the custom MRP's ecosystem; first-class SDK support; one language end to end                 |
| Money as integer cents                                                                         | Floating-point numbers                             | Prevents rounding errors in price comparisons (R4)                                                   |

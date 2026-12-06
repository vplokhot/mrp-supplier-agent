# MVP: Supplier PO Confirmation Agent

## 1. Problem and user

Buyers at manufacturing companies send purchase orders (POs) to suppliers and must read every reply by hand, compare it to the PO, and retype confirmed quantities, prices, and dates into the MRP. Replies arrive in inconsistent formats and are often missed, so the MRP plans against outdated supplier dates. Shortages are then discovered when production starts, when fixing them is slow and expensive.

The MVP lets a buyer drop in a batch of supplier replies and get back: the PO lines that were safely updated, and a review queue of everything that needs a human decision, each with a reason.

## 2. Success criteria

Measured on the eval set (at least 40 labeled supplier replies):

1. **False auto-updates: 0.** No reply that should be escalated is ever auto-applied.
2. **Escalation recall for price and quantity changes: 100%.**
3. **Extraction accuracy of at least 95%** for each of: PO number, line number, quantity, unit price, promised date.
4. **Idempotency:** processing the same reply twice produces no additional changes.
5. **Every outcome has an audit entry** with the reply id, the rule applied, and the before and after values.

## 3. Scope

**In scope**

- Supplier replies loaded from a local folder (`.eml` or `.txt`), including text-based PDF attachments
- One PO line per reply
- Reply types: confirmation, date change, quantity change, price change, partial shipment, irrelevant
- A mock MRP (SQLite) with seed data: parts, suppliers, PO lines, inventory, work orders, sales orders
- MCP server with read tools and one gated write tool (`propose_po_update`)
- Rules engine implementing the decision table in section 5
- Review queue with approve and reject
- Audit log
- Eval suite with labeled cases, runnable locally and in CI

**Out of scope (deferred)**

- Live inbox connection (Gmail, Microsoft Graph, IMAP)
- Scanned or image-only PDFs (OCR)
- Replies covering more than one PO line
- Sending or drafting emails to suppliers
- Currencies other than CAD; unit-of-measure conversion
- Connecting to the real MRP (the adapter is built later)
- User accounts, roles, authentication
- Deployment, hosting, monitoring
- Splitting the agent into several cooperating agents

## 4. Core workflow

1. The **buyer** places supplier replies in the input folder and starts a run.
2. The **agent** reads one reply and classifies its type.
3. The **agent** extracts the reply's facts into the extraction schema (section 6 terms). Output that fails schema validation is retried once with the validation errors, then escalated.
4. The **MCP server** finds the matching PO line and returns its current values.
5. The **MCP server** finds demand for the part: work orders that need it, their need dates, and the sales orders they serve.
6. The **rules engine** compares the extracted facts with the PO line and demand, and decides the outcome using the table in section 5.
7. The **MCP server** applies the change (auto-apply) or creates a review item (escalate), and writes an audit entry either way.
8. The **buyer** reviews escalated items and approves or rejects each one. Approved changes are applied through the same write path and audited.

## 5. Business rules: auto-apply vs. escalate

Rules are evaluated top to bottom; the **first match wins**.

| #   | Situation                                                                                       | Outcome                             |
| --- | ----------------------------------------------------------------------------------------------- | ----------------------------------- |
| R1  | Reply is irrelevant (not about a PO)                                                            | No change; audit only               |
| R2  | Reply cannot be matched to exactly one open PO line                                             | Escalate                            |
| R3  | Any required field is missing or ambiguous (see note)                                           | Escalate                            |
| R4  | Unit price differs from the PO line                                                             | Escalate                            |
| R5  | Quantity differs from the PO line (including partial shipments)                                 | Escalate                            |
| R6  | Unit of measure differs from the PO line                                                        | Escalate                            |
| R7  | Promised date is earlier than the current promised date                                         | Escalate                            |
| R8  | Promised date is later and any open work order needs the part before the new promised date      | Escalate                            |
| R9  | Promised date is later by more than 3 calendar days                                             | Escalate                            |
| R10 | Promised date is later by 1 to 3 calendar days and no work order is affected (R8 did not match) | Auto-apply: update promised date    |
| R11 | Quantity, price, unit of measure, and date all match the PO line                                | Auto-apply: set status to confirmed |
| R12 | Anything not covered above                                                                      | Escalate                            |

Notes:

- **"Missing or ambiguous" (R3)** is decided by objective signals, not by the model rating its own confidence: a required field is null, the extractor found more than one candidate value (e.g. two dates in the new message), or schema validation failed after one retry. Model self-reported confidence is not used for decisions.
- **"Current promised date"** is the PO line's promised date if the supplier has confirmed before, otherwise its requested date.
- **The 3-day threshold (R9, R10)** assumes work orders are typically scheduled with about a week of buffer. It is a configuration value, revisited after the first eval runs.
- **R12 is the default and fails safe.** A new situation is escalated until a rule is added for it.

## 6. Glossary

- **Purchase order (PO):** a formal order sent to a supplier. Has one or more lines.
- **PO line:** one part on a PO, with quantity, unit of measure, unit price, requested date, promised date, and status.
- **Requested date:** the date the buyer asked for delivery.
- **Promised date:** the date the supplier has committed to. Empty until the supplier confirms.
- **Status (PO line):** `open` (sent, not confirmed), `confirmed`, `closed`.
- **Supplier reply:** any message from a supplier about a PO, including attachments.
- **Work order (WO):** an instruction to the factory to build a quantity of a product. Consumes parts.
- **Need date:** the date a work order needs a part in stock.
- **Sales order (SO):** a customer order. Work orders are linked to the sales orders they fulfill.
- **Demand:** the work orders (and through them, sales orders) that need a part.
- **Pegging:** the link from a supply (a PO line) to the demand it will cover.
- **Unit of measure (UoM):** the unit a quantity is counted in, e.g. `EA` (each), `M` (metre), `KG`.
- **Buyer:** the person responsible for purchasing and supplier follow-up; reviews escalations.
- **Auto-apply:** a change written to the MRP without human approval, allowed only by rules R10 and R11.
- **Escalate:** create a review item for the buyer; no change is made until they approve.

## 7. Open questions

Each question has a working assumption so development can proceed.

1. Do suppliers confirm several PO lines in one reply? _Assume no for the MVP; if more than one PO line is detected, escalate (R2)._
2. Should an earlier promised date ever be auto-applied? _Assume no (R7); early stock ties up cash and space, so a buyer decides._
3. Should work-order impact consider stock on hand (a later date may be fine if inventory covers the need)? _Assume no for the MVP; any work order with a need date before the new promised date escalates. Revisit in v2._
4. How long after a PO is sent should a missing reply trigger a follow-up? _Out of scope for the MVP._
5. Are calendar days or working days used for date thresholds? _Assume calendar days._

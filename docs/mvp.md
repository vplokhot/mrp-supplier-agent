# MVP: Supplier PO Confirmation Agent

## 1. Problem and user

Buyers at manufacturing companies send purchase orders (POs) to suppliers and must read every reply by hand, compare it to the PO, and retype confirmed quantities, prices, and dates into the MRP. Replies arrive in inconsistent formats and are often missed, so the MRP plans against outdated supplier dates. Shortages are then discovered when production starts, when fixing them is slow and expensive.

The MVP lets a buyer drop in a batch of supplier replies and get back three lists: PO lines that were updated automatically, a review queue of everything that needs a human decision (each with a reason), and replies set aside as irrelevant.

## 2. Success criteria

Measured on the eval set (at least 40 labeled supplier replies), with every case run 3 times:

1. **False auto-updates: 0** across all runs. No reply that should be escalated is ever auto-applied.
2. **Escalation recall for price and quantity changes: 100%** across all runs.
3. **No reply containing a PO number is set aside.**
4. **Extraction accuracy of at least 95%** for each of: line reference, quantity, unit price, promised date. An "ambiguous" result counts as correct when the label is ambiguous.
5. **Idempotency:** a reply with a Message-ID already seen is skipped, and a review item can be decided only once.
6. **Every action has exactly one audit entry** (actions are listed in `docs/architecture.md` section 5).

## 3. Scope

**In scope**

- Supplier replies as `.eml` files in a local folder, processed in a run, oldest first by sent time
- Text from the subject, the new message, and text-based PDF attachments
- Replies about one PO line; anything else is escalated
- Reply types: confirmation, date change, quantity change, price change, partial shipment, irrelevant, other (anything else, such as an invoice or a price list)
- A mock MRP (SQLite) with seed data: suppliers (with email addresses and domains), parts, PO lines, inventory, work orders, sales orders
- Ingest (code), an orchestrator (code), and one agent (Claude) per reply
- MCP server for the agent: read tools, `propose_po_update`, `escalate_reply`
- Rules engine implementing section 5
- Review UI for one buyer: review queue, activity list (auto-applied and acknowledged lines), set-aside list
- Audit log
- Eval suite with labeled cases

**Out of scope (deferred)**

- Live inbox connection; files that are not `.eml`
- Processing forwarded emails and inline answers written inside a quoted PO (both are detected and escalated by R6)
- Email authentication (SPF/DKIM); the From header is trusted
- Scanned or image-only PDFs (OCR)
- Applying replies that cover more than one PO line, or splitting a line into several deliveries (the buyer handles these in the MRP)
- Invoices, advance shipping notices, and price-list updates as their own types (if they contain a PO number, they are escalated)
- Supplier part number mapping
- Sending or drafting emails to suppliers
- Currencies other than CAD; unit-of-measure conversion; prices below one cent
- Connecting to the real MRP
- User accounts, roles, authentication (one buyer, named in configuration)
- Deployment, hosting, monitoring
- Splitting the agent into several cooperating agents

## 4. Core workflow

1. The **buyer** places `.eml` files in the input folder and starts a run.
2. **Ingest (code)** reads each new file: parses Message-ID, sender, sent date, and subject; removes quoted earlier messages and flags the reply when removal is uncertain (for example, text written inside the quoted part); flags forwarded emails; extracts attachment text; scans for PO numbers; and stores the reply. A Message-ID seen before is skipped. A file with missing headers, or with no new message and no attachment text, is escalated with a reason code.
3. The **orchestrator (code)** takes stored replies in sent-time order and starts one agent session per reply, bound to that reply.
4. The **agent (Claude)** reads the reply, may use read tools to understand it, and submits its extraction with `propose_po_update`, or calls `escalate_reply` if it cannot. The agent locates and quotes facts; it does not decide anything. Code checks that every quote actually appears in the reply. If the extraction fails validation twice, the server escalates the reply.
5. The **write core (code)** parses the quoted values, matches the reply to a PO line, loads the line and its demand, runs the rules, and acts: auto-apply, acknowledge, escalate, or set aside. Every action is audited.
6. The **buyer** works the review queue (approve, reject, or reprocess a stale item), checks the activity list, and can spot-check set-aside replies and send any of them to review.

## 5. Business rules

The rules engine decides; the agent only supplies the extraction. Rules are evaluated top to bottom; the **first match wins**.

| #   | Situation                                                                                                                                                                                                                  | Outcome                                                                                                                                        |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| R1  | No PO number found in the reply (code scan) **and** the agent classified it irrelevant                                                                                                                                     | Set aside                                                                                                                                      |
| R2  | Sender does not resolve to exactly one supplier                                                                                                                                                                            | Escalate                                                                                                                                       |
| R3  | Reply does not match exactly one active PO line of that supplier, or names two different PO numbers                                                                                                                        | Escalate                                                                                                                                       |
| R4  | The matched line has a pending review item                                                                                                                                                                                 | Escalate                                                                                                                                       |
| R5  | Reply was sent before the line's last applied supplier reply                                                                                                                                                               | Escalate                                                                                                                                       |
| R6  | The reply or any field is ambiguous or the reply is a confirmation or date change that carries a caveat (see below)                                                                                                        | Escalate                                                                                                                                       |
| R7  | Stated currency is not CAD, the line's currency is not CAD, or stated unit price differs from the line                                                                                                                     | Escalate                                                                                                                                       |
| R8  | Stated quantity differs from the line, or delivery is split across more than one date or quantity                                                                                                                          | Escalate                                                                                                                                       |
| R9  | Stated unit of measure (after normalization) differs from the line                                                                                                                                                         | Escalate                                                                                                                                       |
| R10 | Stated promised date is earlier than the current promised date                                                                                                                                                             | Escalate                                                                                                                                       |
| R11 | Stated promised date is later than the current promised date, and any open or released work order needs the part on or before the new date                                                                                 | Escalate                                                                                                                                       |
| R12 | Stated promised date is later than the current promised date by more than the threshold (3 calendar days)                                                                                                                  | Escalate                                                                                                                                       |
| R13 | The reply is classified as a confirmation or a date change, and the stated promised date is later than the current promised date by 1 day up to the threshold                                                              | Auto-apply: set promised date; status `confirmed`                                                                                              |
| R14 | Agent classified the reply as a confirmation with quoted evidence, every stated field equals the line, and either the stated date equals the current promised date or no date is stated and acceptance of the PO is quoted | Line `open`: auto-apply, set promised date to the current promised date, status `confirmed`. Line already `confirmed`: acknowledge (no change) |
| R15 | Anything not covered above                                                                                                                                                                                                 | Escalate                                                                                                                                       |

**The model finds, code decides**

- The agent returns, for each field, whether it is stated, not stated, or has several candidates, with the exact text it quoted. Code parses and normalizes those quotes; the agent's own reading of a value is never used.
- Text searched: subject, new message, and attachment text. If they disagree on a field, the field is ambiguous.
- Rules compare only stated fields. A field that is not stated is treated as unchanged.
- **Where the model's judgment still matters, and the backstops.** Five outcomes depend on the agent: its "irrelevant" classification (R1), its "confirmation or date change" classification (R13), its "confirmation" classification (R14), its report that a field is not stated, and its report that a reply carries a caveat. Each has a code backstop except the last: R1 also requires that code finds no PO number; every quote must appear verbatim in the reply; and any price, quantity, or date in the reply that no quote covers makes the reply ambiguous (R6). R13 applies only after R2 to R12, and moves the promised date by no more than the threshold. A caveat the agent does not report has no code backstop, because the code can compare numbers and dates but cannot read intent from words such as "backorder". The remaining risk is measured by the evals, not assumed away; the evals must include replies with caveats, and a missed caveat counts as a failure.
- **Current promised date** = the line's promised date if set, otherwise its requested date.
- **Last applied supplier reply** = the sent time of the latest reply that was auto-applied, acknowledged, or approved with a write to the line.

**Ambiguous (R6)** at the reply level means any of: the reply is a forwarded email; quote removal was uncertain; an uncovered value appears in the new message or attachment text; the reply is a confirmation or date change and the agent quoted a caveat. A **caveat** is anything in the reply beyond a plain acceptance that could change the delivery, quantity, price, part, or terms, for example a delay, a backorder, a substitute part, or a condition such as "subject to credit approval. A price, quantity, or date is **covered** if it is the value parsed from the quote of its own field (a quantity from the quantity quote, a price from the unit price, currency, or price basis quote, a date from the promised date, ship date, or a delivery split quote), or if it equals a value the line already has (quantity, unit price, line total of quantity times unit price, requested date, current promised date). The subject is not scanned. Anything else, such as tax, freight, or an unexplained date, is uncovered. A day of month with an ordinal suffix is also covered when it is the day of the current promised date and directly follows "instead of the", which itself directly follows the quoted new promised date; the new date must differ from the current one, the ordinal must end its clause, and no month may be named later in the same text. This is deliberately strict and is tuned with the evals. At the field level it means any of: more than one candidate value, including a quote that holds more than one value of the type its field expects; a date code cannot resolve to one calendar day; a date earlier than the sent date; only a ship date given (promised date means delivery at our site); a price not stated per unit of the line's unit of measure; a price below one cent.

**Dates** (resolved by code, in the plant time zone): ISO dates and month-name dates that include a year resolve; a date with no year is ambiguous; numeric dates resolve only when the day, month and year cannot be swapped (one part is above 12, or both day and month are equal, and a two-digit year does not also form a valid year-first date); two-digit years are 20xx; counted offsets ("in 2 weeks", "tomorrow") resolve from the sent date; weekday phrases ("next Friday", "this Friday", "Friday") are ambiguous; dates relative to the order ("2 weeks ARO") are ambiguous in the MVP.

**Work orders in R11** are those with status `open` or `released`, including need dates already past.

**Units of measure** are normalized by a code alias table (for example `pcs`, `ea`, `each` → `EA`). An unknown spelling counts as different (R9).

**The threshold** in R12 and R13 is a configuration value passed to the rules engine. It assumes work orders are scheduled with about a week of buffer and is revisited after the first eval runs.

**R15 is the default and fails safe.** A new situation is escalated until a rule is added for it.

## 6. What buyer actions do

| Review item came from                                                                                                           | Approve                                                                                                                           |
| ------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| R7, R8 (supplier changes the total quantity), R9, R10, R11, R12                                                                 | Writes the stated values to the line. Status becomes `confirmed` if the line then has a promised date; otherwise it stays `open`. |
| R8 (partial shipment or split delivery), R2, R3, R4, R5, R6, R15, ingest or agent escalations, replies the buyer sent to review | Records the decision only. The buyer updates the MRP by hand.                                                                     |

- **Nothing to write:** whatever rule fired, approve records the decision only when the reply is a partial shipment, states more than one delivery split, or states an unknown unit of measure.
- **Reject** changes nothing and closes the item.
- **Stale:** if the line changed after the item was created, approve is refused and the item is marked stale. Only a stale item can be **reprocessed**: the item is superseded, the reply goes back to pending, and the next run processes it against the current line.
- **Send to review:** moves a set-aside reply into the review queue.
- **Other currency:** a stated price in a currency other than CAD gives approve nothing to write.

## 7. Glossary

- **Purchase order (PO):** a formal order sent to a supplier. Has one or more lines.
- **PO number:** the PO identifier, in a format configured for the plant (for example `PO-12345`).
- **PO line:** one part on a PO, with quantity, unit of measure, unit price, requested date, promised date, and status.
- **Active PO line:** a line with status `open` or `confirmed`.
- **Requested date:** the delivery date the buyer asked for.
- **Promised date:** the delivery date at our site that the supplier has committed to. Empty until the supplier commits.
- **Current promised date:** the promised date if set, otherwise the requested date.
- **Status (PO line):** `open` (no committed date yet), `confirmed` (supplier has committed to a date), `closed` (received or cancelled).
- **Supplier reply:** an email from a supplier, with its attachments.
- **New message:** the part of a reply written by the sender, excluding quoted earlier messages.
- **Stated / not stated / ambiguous:** the three states of an extracted field.
- **Work order (WO):** an instruction to the factory to build a quantity of a product. Consumes parts. Status `open`, `released`, `completed`, or `cancelled`.
- **Need date:** the date a work order needs a part in stock.
- **Sales order (SO):** a customer order. Work orders are linked to the sales orders they fulfill.
- **Demand:** the open and released work orders (and through them, sales orders) that need a part.
- **Unit of measure (UoM):** the unit a quantity is counted in, e.g. `EA` (each), `M` (metre), `KG`.
- **Run:** one processing pass over the new files in the input folder.
- **Buyer:** the person responsible for purchasing and supplier follow-up; decides review items.
- **Auto-apply:** a change written to a PO line without human approval, allowed only by R13 and R14.
- **Acknowledge:** a reply that confirms what the line already says; recorded, no change.
- **Escalate:** create a review item for the buyer. The system changes nothing for that reply; the buyer's decision determines what, if anything, changes.
- **Set aside:** an irrelevant reply (R1); no change, listed for spot checks.

## 8. Open questions

Each question has a working assumption so development can proceed.

1. Should an earlier promised date ever be auto-applied? _Assume no (R10); early stock ties up cash and space._
2. Should work-order impact consider stock on hand? _Assume no for the MVP (R11). Revisit in v2._
3. Can suppliers' line numbers differ from ours? _Assume they match; a line number not on the PO fails R3._
4. Calendar days or working days for the threshold? _Assume calendar days._
5. Follow-up on missing replies? _Out of scope for the MVP._

## 9. Decided in milestone specs, not here

These are mechanics, not policy. Each is settled in the spec for the milestone that builds it, within the rules above: the PO number pattern; the UoM alias table; the quote-removal method and its uncertainty signals; forward detection; the patterns for the uncovered-value scan; PDF text extraction; the plant time zone; the extraction prompt and schema details; reason code wording; the eval case list and scoring of line references.

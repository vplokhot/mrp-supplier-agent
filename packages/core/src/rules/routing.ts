import type { Decision } from "@mrp/schemas";
import type { PoUnmatchedReason } from "../matching/index.js";
import { isIsoDate } from "../parsing/iso-date.js";
import type { Rule } from "./engine.js";

const escalate = (
  ruleId: "R2" | "R3" | "R4" | "R5",
  reason: string,
): Decision => ({
  outcome: "escalate",
  ruleId,
  reason,
  proposedChange: null,
});

/** R1: no PO number found and the reply is irrelevant. */
const r1: Rule = (input) =>
  input.extraction.replyType === "irrelevant" &&
  input.reply.foundPoNumbers.length === 0
    ? {
        outcome: "set_aside",
        ruleId: "R1",
        reason:
          "R1: no PO number found and the reply is classified irrelevant.",
        proposedChange: null,
      }
    : null;

/** R2: the sender must resolve to one supplier. */
const r2: Rule = ({ senderMatch }) => {
  if (senderMatch.status === "matched") return null;
  let detail: string;
  if (senderMatch.status === "ambiguous") {
    detail = `${String(senderMatch.supplierIds.length)} suppliers list the address or domain`;
  } else if (senderMatch.reason === "no_sender") {
    detail = "no sender";
  } else if (senderMatch.reason === "invalid_sender") {
    detail = "invalid sender address";
  } else {
    detail = "no supplier lists the address or its domain";
  }
  return escalate(
    "R2",
    `R2: sender does not resolve to one supplier: ${detail}.`,
  );
};

const PO_DETAIL: Record<Exclude<PoUnmatchedReason, "several_lines">, string> = {
  no_po_number: "no PO number identifies a line",
  several_pos: "the reply names more than one PO",
  unknown_po: "the PO is not one of this supplier's",
  no_active_line: "the PO has no active line",
  line_ref_ambiguous: "the line reference cannot be read",
  line_not_found: "the named line is not an active line of the PO",
};

/** R3: the reply must match one active PO line. */
const r3: Rule = ({ senderMatch, poMatch }) => {
  if (senderMatch.status !== "matched") return null;
  if (poMatch === null) {
    throw new RangeError("poMatch is null although the sender matched");
  }
  if (poMatch.status === "matched") return null;
  const detail =
    poMatch.reason === "several_lines"
      ? `the reply does not say which of ${String(poMatch.candidates.length)} active lines`
      : PO_DETAIL[poMatch.reason];
  return escalate(
    "R3",
    `R3: reply does not match one active PO line: ${detail}.`,
  );
};

/** R4: the matched line has a pending review item. */
const r4: Rule = ({ poMatch, hasPendingItem }) =>
  poMatch?.status === "matched" && hasPendingItem
    ? escalate("R4", "R4: the line has a pending review item.")
    : null;

const TIMESTAMP =
  /^([0-9]{4}-[0-9]{2}-[0-9]{2})T([0-9]{2}):([0-9]{2}):([0-9]{2})(?:\.([0-9]+))?(Z|[+-]([0-9]{2}):([0-9]{2}))$/;

interface Instant {
  ms: number;
  /** Fraction digits beyond milliseconds. */
  rest: string;
}

function parseInstant(value: string): Instant {
  const m = TIMESTAMP.exec(value);
  if (!m) throw new RangeError("not an ISO 8601 time with offset");
  const date = m[1] ?? "";
  const hour = Number(m[2]);
  const minute = Number(m[3]);
  const second = Number(m[4]);
  const fraction = m[5] ?? "";
  const offset = m[6] ?? "";
  if (!isIsoDate(date) || hour > 23 || minute > 59 || second > 59) {
    throw new RangeError("not a real instant");
  }
  let offsetMinutes = 0;
  if (offset !== "Z") {
    const oh = Number(m[7]);
    const om = Number(m[8]);
    if (oh > 23 || om > 59) throw new RangeError("bad offset");
    offsetMinutes = (oh * 60 + om) * (offset.startsWith("-") ? -1 : 1);
  }
  const local = new Date(0);
  local.setUTCFullYear(
    Number(date.slice(0, 4)),
    Number(date.slice(5, 7)) - 1,
    Number(date.slice(8, 10)),
  );
  local.setUTCHours(
    hour,
    minute,
    second,
    Number(fraction.slice(0, 3).padEnd(3, "0")),
  );
  return {
    ms: local.getTime() - offsetMinutes * 60_000,
    rest: fraction.slice(3).replace(/0+$/, ""),
  };
}

function isBefore(a: Instant, b: Instant): boolean {
  if (a.ms !== b.ms) return a.ms < b.ms;
  const width = Math.max(a.rest.length, b.rest.length);
  return a.rest.padEnd(width, "0") < b.rest.padEnd(width, "0");
}

/** R5: the reply was sent before the last applied reply. */
const r5: Rule = ({ reply, poMatch }) => {
  if (poMatch?.status !== "matched") return null;
  const sent = parseInstant(reply.sentAt);
  const last = poMatch.line.lastAppliedReplyAt;
  if (last === null) return null;
  if (isBefore(sent, parseInstant(last))) {
    return escalate(
      "R5",
      `R5: reply sent ${reply.sentAt} is before the last applied reply ${last}.`,
    );
  }
  return null;
};

/** R1 to R5 in order. */
export const routingRules: readonly Rule[] = [r1, r2, r3, r4, r5];

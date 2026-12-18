import type { Decision } from "@mrp/schemas";
import { compare } from "./dates.js";
import type { Rule, RulesInput } from "./engine.js";

/** True when any stated field is ambiguous. */
function anyAmbiguous({ resolved }: RulesInput): boolean {
  const scalars = [
    resolved.lineRef,
    resolved.quantity,
    resolved.uom,
    resolved.unitPrice,
    resolved.currency,
    resolved.priceBasis,
    resolved.promisedDate,
    resolved.shipDate,
  ];
  return (
    resolved.ambiguities.length > 0 ||
    scalars.some((f) => f.state === "ambiguous") ||
    resolved.deliverySplits.some(
      (s) => s.quantity?.state === "ambiguous" || s.date?.state === "ambiguous",
    )
  );
}

/** R13: a small slip later auto-applies the new promised date. */
const r13: Rule = (input) => {
  const c = compare(input);
  if (input.extraction.caveatQuote !== null) return null;
  if (c === null || input.poMatch?.status !== "matched") return null;
  if (input.poMatch.line.status === "closed") return null;
  const { replyType, replyTypeQuote } = input.extraction;
  if (
    (replyType !== "confirmation" && replyType !== "date_change") ||
    replyTypeQuote === null ||
    input.resolved.shipDate.state !== "not_stated" ||
    c.diff < 1 ||
    c.diff > input.thresholdDays
  ) {
    return null;
  }
  const days = `${String(c.diff)} ${c.diff === 1 ? "day" : "days"}`;
  return {
    outcome: "auto_apply",
    ruleId: "R13",
    reason: `R13: promised date moves ${days} later, within the ${String(input.thresholdDays)}-day threshold: stated ${c.stated}, current ${c.current}.`,
    proposedChange: { promisedDate: c.stated },
  } satisfies Decision;
};

/** R14: a confirmation that matches the line. */
const r14: Rule = (input) => {
  const c = compare(input); // validates inputs even when no date is stated
  if (input.extraction.caveatQuote !== null) return null;
  if (input.poMatch?.status !== "matched") return null;
  const { line } = input.poMatch;
  const { resolved, extraction } = input;
  if (
    extraction.replyType !== "confirmation" ||
    extraction.replyTypeQuote === null ||
    line.status === "closed" ||
    resolved.shipDate.state !== "not_stated" ||
    resolved.deliverySplits.length > 0 ||
    anyAmbiguous(input)
  ) {
    return null;
  }
  if (
    (resolved.quantity.state === "resolved" &&
      resolved.quantity.value !== line.quantity) ||
    (resolved.unitPrice.state === "resolved" &&
      resolved.unitPrice.value !== line.unitPrice) ||
    (resolved.currency.state === "resolved" &&
      resolved.currency.value !== "CAD")
  ) {
    return null;
  }
  if (resolved.uom.state === "resolved") {
    const unit = resolved.uom.value;
    if (unit.kind === "unknown") return null;
    if (unit.uom !== line.uom) return null;
  }
  if (
    resolved.priceBasis.state === "resolved" &&
    resolved.priceBasis.value.uom !== null &&
    resolved.priceBasis.value.uom !== line.uom
  ) {
    return null;
  }
  const current = line.promisedDate ?? line.requestedDate;
  if (c !== null) {
    if (c.diff !== 0) return null;
  } else if (
    resolved.promisedDate.state !== "not_stated" ||
    extraction.acceptanceQuote === null
  ) {
    return null;
  }
  if (line.status === "confirmed") {
    return {
      outcome: "acknowledge",
      ruleId: "R14",
      reason:
        "R14: confirmation matches the line and the line is already confirmed.",
      proposedChange: null,
    } satisfies Decision;
  }
  return {
    outcome: "auto_apply",
    ruleId: "R14",
    reason: `R14: confirmation matches the line; promised date confirmed as ${current}.`,
    proposedChange: { promisedDate: current },
  } satisfies Decision;
};

/** R13 and R14, in order. */
export const autoRules: readonly Rule[] = [r13, r14];

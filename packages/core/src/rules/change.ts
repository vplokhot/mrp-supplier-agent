import type { PoLine, ProposedChange } from "@mrp/schemas";
import type { RulesInput } from "./engine.js";

/** Every stated, resolved value that differs from the line (C17, C18). */
export function changeFor(
  input: RulesInput,
  line: PoLine,
): ProposedChange | null {
  const { resolved, extraction } = input;
  if (
    extraction.replyType === "partial_shipment" ||
    resolved.deliverySplits.length > 1 ||
    (resolved.uom.state === "resolved" &&
      resolved.uom.value.kind === "unknown") ||
    (resolved.currency.state === "resolved" &&
      resolved.currency.value !== "CAD")
  ) {
    return null;
  }
  const change: ProposedChange = {};
  if (
    resolved.unitPrice.state === "resolved" &&
    resolved.unitPrice.value !== line.unitPrice
  ) {
    change.unitPrice = resolved.unitPrice.value;
  }
  if (
    resolved.quantity.state === "resolved" &&
    resolved.quantity.value !== line.quantity
  ) {
    change.quantity = resolved.quantity.value;
  }
  if (
    resolved.uom.state === "resolved" &&
    resolved.uom.value.kind === "known" &&
    resolved.uom.value.uom !== line.uom
  ) {
    change.uom = resolved.uom.value.uom;
  }
  if (
    resolved.promisedDate.state === "resolved" &&
    resolved.promisedDate.value !== line.promisedDate
  ) {
    change.promisedDate = resolved.promisedDate.value;
  }
  return Object.keys(change).length > 0 ? change : null;
}

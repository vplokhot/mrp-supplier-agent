import type { Decision, ProposedChange } from "@mrp/schemas";
import type {
  FieldName,
  ResolvedExtraction,
} from "../parsing/resolve-fields.js";
import { changeFor } from "./change.js";
import type { Rule } from "./engine.js";

const escalate = (
  ruleId: "R6" | "R7" | "R8" | "R9",
  reason: string,
  proposedChange: ProposedChange | null = null,
): Decision => ({ outcome: "escalate", ruleId, reason, proposedChange });

/** Integer cents as a decimal with two places. */
const money = (cents: number): string =>
  `${String(Math.floor(cents / 100))}.${String(cents % 100).padStart(2, "0")}`;

/** Every checkable field name in schema order. */
function schemaOrder(resolved: ResolvedExtraction): FieldName[] {
  const names: FieldName[] = [
    "lineRef",
    "quantity",
    "uom",
    "unitPrice",
    "currency",
    "priceBasis",
    "promisedDate",
    "shipDate",
  ];
  resolved.deliverySplits.forEach((_s, i) => {
    for (const f of ["quantity", "date"] as const) {
      names.push(`deliverySplits.${String(i)}.${f}` as FieldName);
    }
  });
  return names;
}

/** Names of fields whose state is ambiguous, in schema order. */
function ambiguousStateNames(resolved: ResolvedExtraction): FieldName[] {
  const names: FieldName[] = [];
  const scalars = [
    "lineRef",
    "quantity",
    "uom",
    "unitPrice",
    "currency",
    "priceBasis",
    "promisedDate",
    "shipDate",
  ] as const;
  for (const f of scalars) {
    if (resolved[f].state === "ambiguous") names.push(f);
  }
  resolved.deliverySplits.forEach((split, i) => {
    for (const f of ["quantity", "date"] as const) {
      if (split[f]?.state === "ambiguous") {
        names.push(`deliverySplits.${String(i)}.${f}` as FieldName);
      }
    }
  });
  return names;
}

/** R6: anything ambiguous goes to a human. */
const r6: Rule = ({ reply, resolved, uncovered, poMatch, extraction }) => {
  if (reply.forwarded) {
    return escalate("R6", "R6: the reply is a forwarded email.");
  }
  if (reply.quoteRemoval === "uncertain") {
    return escalate(
      "R6",
      "R6: quoted text could not be removed with certainty.",
    );
  }
  const listed = [...new Set(resolved.ambiguities.map((a) => a.field))];
  const found = ambiguousStateNames(resolved);
  if (listed.length > 0 || found.length > 0) {
    // A complete list keeps its own order; otherwise merge in schema order.
    const names = found.every((n) => listed.includes(n))
      ? listed
      : [
          ...schemaOrder(resolved).filter(
            (n) => found.includes(n) || listed.includes(n),
          ),
          ...listed.filter((n) => !schemaOrder(resolved).includes(n)),
        ];
    return escalate("R6", `R6: ambiguous fields: ${names.join(", ")}.`);
  }
  if (
    poMatch?.status === "matched" &&
    resolved.priceBasis.state === "resolved" &&
    resolved.priceBasis.value.uom !== null &&
    resolved.priceBasis.value.uom !== poMatch.line.uom
  ) {
    return escalate(
      "R6",
      "R6: the price is not per the line's unit of measure.",
    );
  }
  if (uncovered.length > 0) {
    return escalate(
      "R6",
      `R6: the reply holds ${String(uncovered.length)} value(s) that no quote covers.`,
    );
  }
  if (
    (extraction.replyType === "confirmation" ||
      extraction.replyType === "date_change") &&
    extraction.caveatQuote !== null
  ) {
    return escalate(
      "R6",
      "R6: the reply carries a caveat to the confirmation.",
    );
  }
  return null;
};

/** R7: currency must be CAD and the price must match. */
const r7: Rule = (input) => {
  const { resolved, poMatch } = input;
  if (poMatch?.status !== "matched") return null;
  if (poMatch.line.currency !== "CAD") {
    return escalate("R7", "R7: the line's currency is not CAD.");
  }
  if (
    resolved.currency.state === "resolved" &&
    resolved.currency.value !== "CAD"
  ) {
    return escalate(
      "R7",
      `R7: currency is not CAD: stated ${resolved.currency.value}.`,
    );
  }
  const { line } = poMatch;
  if (
    resolved.unitPrice.state === "resolved" &&
    resolved.unitPrice.value !== line.unitPrice
  ) {
    return escalate(
      "R7",
      `R7: unit price differs: stated ${money(resolved.unitPrice.value)} CAD, line ${money(line.unitPrice)} CAD.`,
      changeFor(input, line),
    );
  }
  return null;
};

/** R8: partial shipments, splits and quantity changes. */
const r8: Rule = (input) => {
  const { resolved, extraction, poMatch } = input;
  if (poMatch?.status !== "matched") return null;
  if (extraction.replyType === "partial_shipment") {
    return escalate("R8", "R8: the reply is a partial shipment.");
  }
  if (resolved.deliverySplits.length > 0) {
    return escalate("R8", "R8: the reply splits the delivery.");
  }
  const { line } = poMatch;
  if (
    resolved.quantity.state === "resolved" &&
    resolved.quantity.value !== line.quantity
  ) {
    return escalate(
      "R8",
      `R8: quantity differs: stated ${String(resolved.quantity.value)}, line ${String(line.quantity)}.`,
      changeFor(input, line),
    );
  }
  return null;
};

/** R9: the unit must be known and match the line. */
const r9: Rule = (input) => {
  const { resolved, poMatch } = input;
  if (poMatch?.status !== "matched" || resolved.uom.state !== "resolved") {
    return null;
  }
  const { line } = poMatch;
  const unit = resolved.uom.value;
  if (unit.kind === "unknown") {
    return escalate("R9", "R9: unit of measure is not recognised.");
  }
  if (unit.uom !== line.uom) {
    return escalate(
      "R9",
      `R9: unit of measure differs: stated ${unit.uom}, line ${line.uom}.`,
      changeFor(input, line),
    );
  }
  return null;
};

/** R6 to R9 in order. */
export const valueRules: readonly Rule[] = [r6, r7, r8, r9];

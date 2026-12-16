import type { PoLine, Reply } from "@mrp/schemas";
import type { Parsed } from "../parsing/resolve-fields.js";

export interface PoMatchInput {
  supplierId: string;
  foundPoNumbers: Reply["foundPoNumbers"];
  valueQuotes: string[];
  lineRef: Parsed<number>;
  lines: PoLine[];
}

export type PoUnmatchedReason =
  | "no_po_number"
  | "several_pos"
  | "unknown_po"
  | "no_active_line"
  | "several_lines"
  | "line_ref_ambiguous"
  | "line_not_found";

export type PoLineMatch =
  | { status: "matched"; line: PoLine }
  | {
      status: "unmatched";
      reason: PoUnmatchedReason;
      candidates: string[];
    };

const unmatched = (
  reason: PoUnmatchedReason,
  candidates: string[] = [],
): PoLineMatch => ({ status: "unmatched", reason, candidates });

function digitRuns(quotes: string[]): Set<string> {
  const runs = new Set<string>();
  for (const quote of quotes) {
    for (const m of quote.matchAll(/\d+/g)) runs.add(m[0]);
  }
  return runs;
}

export function matchPoLine(input: PoMatchInput): PoLineMatch {
  const own = input.lines.filter((l) => l.supplierId === input.supplierId);
  const ownNumbers = new Set(own.map((l) => l.poNumber));
  const hasBare = input.foundPoNumbers.some((f) => f.kind === "bare");
  const runs = hasBare ? digitRuns(input.valueQuotes) : new Set<string>();

  const counted = new Set<string>();
  for (const found of input.foundPoNumbers) {
    if (found.kind === "labelled") {
      counted.add(found.number);
    } else if (
      ownNumbers.has(found.number) &&
      !runs.has(found.number.replace(/\D/g, ""))
    ) {
      counted.add(found.number);
    }
  }

  if (counted.size === 0) return unmatched("no_po_number");
  if (counted.size > 1) return unmatched("several_pos");
  const [poNumber] = counted;

  const poLines = own.filter((l) => l.poNumber === poNumber);
  if (poLines.length === 0) return unmatched("unknown_po");
  const active = poLines.filter(
    (l) => l.status === "open" || l.status === "confirmed",
  );
  if (active.length === 0) return unmatched("no_active_line");
  const ids = active.map((l) => l.id);

  const ref = input.lineRef;
  if (ref.state === "ambiguous") return unmatched("line_ref_ambiguous", ids);
  if (ref.state === "resolved") {
    const hits = active.filter((l) => l.lineNumber === ref.value);
    if (hits.length === 0) return unmatched("line_not_found", ids);
    if (hits.length > 1) return unmatched("several_lines", ids);
    const [hit] = hits;
    // hits has exactly one element here; the check only narrows the type.
    if (!hit) return unmatched("line_not_found", ids);
    return { status: "matched", line: hit };
  }
  if (active.length > 1) return unmatched("several_lines", ids);
  const [only] = active;
  // active is non-empty (checked above); the check only narrows the type.
  if (!only) return unmatched("no_active_line");
  return { status: "matched", line: only };
}

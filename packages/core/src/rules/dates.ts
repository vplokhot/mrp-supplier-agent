import type { Decision, ProposedChange } from "@mrp/schemas";
import { isIsoDate } from "../parsing/iso-date.js";
import { changeFor } from "./change.js";
import type { Rule, RulesInput } from "./engine.js";

const escalate = (
  ruleId: "R10" | "R11" | "R12",
  reason: string,
  proposedChange: ProposedChange | null,
): Decision => ({ outcome: "escalate", ruleId, reason, proposedChange });

/** Day number for calendar-day differences only; not an epoch offset. */
function dayNumber(date: string): number {
  if (!isIsoDate(date)) throw new RangeError("not a YYYY-MM-DD date");
  const y0 = Number(date.slice(0, 4));
  const m = Number(date.slice(5, 7));
  const d = Number(date.slice(8, 10));
  const y = m <= 2 ? y0 - 1 : y0;
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const doy = Math.floor((153 * (m > 2 ? m - 3 : m + 9) + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe;
}

export interface Dated {
  input: RulesInput;
  stated: string;
  current: string;
  /** Stated minus current, in calendar days. */
  diff: number;
}

/** Shared setup for R10 to R14; null when no date comparison applies. */
export function compare(input: RulesInput): Dated | null {
  const { poMatch, resolved, thresholdDays } = input;
  if (poMatch?.status !== "matched") return null;
  const { line } = poMatch;
  if (
    !Number.isInteger(thresholdDays) ||
    thresholdDays < 0 ||
    thresholdDays > 30
  ) {
    throw new RangeError("thresholdDays must be an integer from 0 to 30");
  }
  dayNumber(line.requestedDate);
  if (line.promisedDate !== null) dayNumber(line.promisedDate);
  for (const item of input.demand) dayNumber(item.needDate);
  if (resolved.promisedDate.state !== "resolved") return null;
  const stated = resolved.promisedDate.value;
  const current = line.promisedDate ?? line.requestedDate;
  return {
    input,
    stated,
    current,
    diff: dayNumber(stated) - dayNumber(current),
  };
}

/** R10: an earlier date. */
const r10: Rule = (input) => {
  const c = compare(input);
  if (c === null || c.diff >= 0 || input.poMatch?.status !== "matched") {
    return null;
  }
  return escalate(
    "R10",
    `R10: promised date is earlier: stated ${c.stated}, current ${c.current}.`,
    changeFor(input, input.poMatch.line),
  );
};

/** Open or released work orders for the part needing it by `stated`. */
function atRisk(input: RulesInput, partId: string, stated: string): number {
  const statedDay = dayNumber(stated);
  let n = 0;
  for (const item of input.demand) {
    const need = dayNumber(item.needDate);
    if (
      item.partId === partId &&
      (item.status === "open" || item.status === "released") &&
      need <= statedDay
    ) {
      n++;
    }
  }
  return n;
}

/** R11: a work order needs the part by the new date. */
const r11: Rule = (input) => {
  const c = compare(input);
  if (c === null || c.diff <= 0 || input.poMatch?.status !== "matched") {
    return null;
  }
  const { line } = input.poMatch;
  const n = atRisk(input, line.partId, c.stated);
  if (n === 0) return null;
  const who = n === 1 ? "1 work order needs" : `${String(n)} work orders need`;
  return escalate(
    "R11",
    `R11: ${who} the part on or before the new date ${c.stated} (current ${c.current}).`,
    changeFor(input, line),
  );
};

/** R12: later by more than the threshold. */
const r12: Rule = (input) => {
  const c = compare(input);
  if (
    c === null ||
    c.diff <= input.thresholdDays ||
    input.poMatch?.status !== "matched"
  ) {
    return null;
  }
  const days = `${String(c.diff)} ${c.diff === 1 ? "day" : "days"}`;
  return escalate(
    "R12",
    `R12: promised date is ${days} later, more than the ${String(input.thresholdDays)}-day threshold: stated ${c.stated}, current ${c.current}.`,
    changeFor(input, input.poMatch.line),
  );
};

/** R10 to R12 in order. */
export const dateRules: readonly Rule[] = [r10, r11, r12];

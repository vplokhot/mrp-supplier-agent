import type {
  Decision,
  DemandItem,
  Reply,
  ReplyExtraction,
} from "@mrp/schemas";
import type { ResolvedExtraction } from "../parsing/resolve-fields.js";
import type { UncoveredValue } from "../parsing/uncovered-values.js";
import type { PoLineMatch, SenderMatch } from "../matching/index.js";

export interface RulesInput {
  reply: {
    sentAt: string;
    foundPoNumbers: Reply["foundPoNumbers"];
    forwarded: boolean;
    quoteRemoval: "clean" | "uncertain";
  };
  extraction: Pick<
    ReplyExtraction,
    "replyType" | "replyTypeQuote" | "acceptanceQuote" | "caveatQuote"
  >;
  senderMatch: SenderMatch;
  /** From matchPoLine; null when the sender did not resolve. */
  poMatch: PoLineMatch | null;
  /** Does the matched line have a pending review item. */
  hasPendingItem: boolean;
  /** From resolveFields. */
  resolved: ResolvedExtraction;
  /** From findUncoveredValues; empty when none. */
  uncovered: readonly UncoveredValue[];
  /** Work orders for the line's part, loaded by the write core. */
  demand: readonly DemandItem[];
  /** Calendar days a later date may slip before R12 fires. */
  thresholdDays: number;
}

/** Returns null when the rule does not apply. */
export type Rule = (input: RulesInput) => Decision | null;

/** First non-null decision in list order; R15 (escalate) when none applies. */
export function decide(input: RulesInput, rules: readonly Rule[]): Decision {
  for (const rule of rules) {
    const decision = rule(input);
    if (decision !== null) return decision;
  }
  return {
    outcome: "escalate",
    ruleId: "R15",
    reason: "R15: no rule applies.",
    proposedChange: null,
  };
}

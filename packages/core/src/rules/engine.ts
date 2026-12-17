import type { Decision, Reply, ReplyExtraction } from "@mrp/schemas";
import type { PoLineMatch, SenderMatch } from "../matching/index.js";

export interface RulesInput {
  reply: { sentAt: string; foundPoNumbers: Reply["foundPoNumbers"] };
  extraction: Pick<ReplyExtraction, "replyType">;
  senderMatch: SenderMatch;
  /** From matchPoLine; null when the sender did not resolve. */
  poMatch: PoLineMatch | null;
  /** Does the matched line have a pending review item. */
  hasPendingItem: boolean;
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

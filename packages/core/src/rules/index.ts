export { decide } from "./engine.js";
export type { Rule, RulesInput } from "./engine.js";
export { routingRules } from "./routing.js";
export { valueRules } from "./values.js";
export { dateRules } from "./dates.js";
export { autoRules } from "./auto.js";

import { routingRules } from "./routing.js";
import { valueRules } from "./values.js";
import { dateRules } from "./dates.js";
import { autoRules } from "./auto.js";
import type { Rule } from "./engine.js";

/** The production rule list, R1 to R14 in order; `decide` adds R15. */
export const allRules: readonly Rule[] = [
  ...routingRules,
  ...valueRules,
  ...dateRules,
  ...autoRules,
];

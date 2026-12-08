---
paths:
  - "packages/core/src/parsing/**"
  - "packages/core/src/matching/**"
  - "packages/core/src/rules/**"
---

# Decision logic (parsing, matching, rules)

- Pure functions only. No `Date.now()`, `new Date()` without arguments,
  `Math.random()`, or environment reads: time and configuration are passed
  in as arguments. (Lint blocks I/O imports but cannot see these.)
- Rules follow `docs/mvp.md` section 5 exactly: first match wins, and R15
  (escalate) is the default. Reference the rule id in code and test names.
- Tests are table-driven. Every rule gets at least one case that tries to
  sneak a risky change through and must escalate.

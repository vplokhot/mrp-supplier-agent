# MRP Supplier Agent

Reads supplier replies to purchase orders, auto-applies only provably safe PO
updates, and escalates everything else to a human buyer.

## Source of truth

- Requirements and business rules R1–R15: `docs/mvp.md`
- Architecture, trust boundaries, invariants: `docs/architecture.md`
- Read the relevant section before changing behavior. If code and docs
  disagree, stop and ask. Do not pick one.

## Commands

- `pnpm check`: the definition of done (format, typecheck, lint, tests).
  It must pass before you report a task as complete.
- `pnpm test`, `pnpm lint`, `pnpm typecheck`, `pnpm format`
- One package: `pnpm --filter @mrp/<name> <script>`

## Layout

- `packages/*` are libraries; `apps/runner` is the composition root and the
  only place that wires packages together.
- Allowed dependencies between packages are declared in each package.json and
  tsconfig and enforced by the build. Never add an `@mrp/*` dependency to make
  an import compile; stop and explain why you think you need it.

## Conventions the tooling does not check

- Validate all external data and all model output with zod at the boundary.
- Money is integer cents. Business dates are `YYYY-MM-DD`; event times are
  ISO 8601 with offset.
- Tests sit next to the code as `*.test.ts` and are named after the rule or
  acceptance criterion they cover, e.g. `it("R7: escalates a price change", …)`.
- Conventional commit messages; one task per commit.

## Never

- Edit `docs/mvp.md` or `docs/architecture.md`. Propose the change instead.
- Weaken a test, assertion, rule, threshold, or lint rule to make something
  pass. Report the conflict.
- Edit `.env*`, `.github/workflows/`, `.claude/settings.json`, or
  `pnpm-lock.yaml` by hand.
- Push to `main` or merge pull requests.

## When unsure

Ask instead of guessing. For business behavior, the safe default is the
system's own default: escalate.

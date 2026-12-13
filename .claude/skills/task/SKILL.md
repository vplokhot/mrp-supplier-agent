---
name: task
description: Run one development task end to end - task file, failing tests, implementation, review, local commit. Only when the user types /task.
argument-hint: "<what to build>"
disable-model-invocation: true
---

# Task: $ARGUMENTS

## Current state

```!
git branch --show-current
git status --short
```

You are the orchestrator. Don't edit tests or source yourself: tests go to
`test-writer`, source to `implementer`, reviews to `code-reviewer` (and
`rules-auditor` where step 5 says). Run each subagent and wait for its report
before the next step.

## 1. Branch

If the working tree has uncommitted changes unrelated to this task, stop and
ask. If on `main`, create `feat/<short-slug>`.

## 2. Task file (checkpoint: wait for approval)

Write `docs/tasks/<short-slug>.md` using [template.md](template.md):

- Acceptance criteria numbered C1, C2, …, each one testable.
- Cite rule ids from `docs/mvp.md` and invariants from `docs/architecture.md`
  where they apply. Don't invent other ids.
- Put anything that needs a business or policy decision under Open questions,
  each with a proposed working assumption. Don't decide it yourself.

Show the user the criteria and open questions, then stop. Continue only after
they approve or answer; record their answers under Decisions.

## 3. Failing tests

Give `test-writer` the task file path. When it reports, confirm the new tests
fail only because the implementation is missing. Commit nothing yet.

## 4. Implementation

Give `implementer` the task file path. When it reports, run `pnpm check`
yourself. If either agent says a criterion or test is wrong, stop and bring
it to the user.

## 5. Review

Stage only this task's files and the task file (`git add <paths>`). Run
`code-reviewer`. Also run `rules-auditor` if the diff touches
`packages/core/src/{matching,rules,write}`, or `parsing` code that the rules
engine already calls.

For BLOCKING findings, send them to the agent that owns the file, then review
again. After two rounds, stop and summarize for the user.

## 6. Commit

Commit the staged files with a conventional message, e.g.
`feat(core): add normalizeUom`. Don't push or open a pull request.

## 7. Report

In a few lines: criteria met, files changed, review verdicts, anything still
open. For the next step, give the exact commands to push and open a PR
(`git push -u origin <branch>`, `gh pr create --fill`). Only mention slash
commands that exist in `.claude/skills/`.

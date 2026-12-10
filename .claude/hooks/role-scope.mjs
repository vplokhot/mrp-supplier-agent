// PreToolUse (Edit|Write): limit which files each writing subagent may change.
import { readFileSync } from "node:fs";
import path from "node:path";

const input = JSON.parse(readFileSync(0, "utf8"));
const agent = input.agent_type; // undefined in the main session
const root = process.env.CLAUDE_PROJECT_DIR ?? process.cwd();
const target = input.tool_input?.file_path;
if (!agent || !target) process.exit(0);

const rel = path
  .relative(root, path.resolve(root, target))
  .split(path.sep)
  .join("/");
const isTest = /\.test\.ts$/.test(rel);

const scopes = {
  "test-writer": isTest ? null : "test-writer may only write *.test.ts files.",
  implementer: isTest
    ? "implementer may not edit tests. If a test looks wrong, stop and report it."
    : null,
};

const reason = scopes[agent];
if (reason) {
  process.stderr.write(`Blocked (${agent} -> ${rel}): ${reason}\n`);
  process.exit(2);
}
process.exit(0);

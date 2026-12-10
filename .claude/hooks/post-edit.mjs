// PostToolUse (Edit|Write): format the edited file, then lint it.
// Lint problems go back to Claude immediately (exit 2 + stderr).
import { readFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";

const input = JSON.parse(readFileSync(0, "utf8"));
const file = input.tool_input?.file_path;
if (
  !file ||
  !existsSync(file) ||
  !/\.(ts|tsx|mjs|js|json|md|ya?ml)$/.test(file)
)
  process.exit(0);

const root = process.env.CLAUDE_PROJECT_DIR ?? process.cwd();
const bin = (name) => path.join(root, "node_modules", ".bin", name);
const run = (cmd, args) => {
  try {
    execFileSync(cmd, args, { cwd: root, encoding: "utf8", stdio: "pipe" });
    return "";
  } catch (err) {
    return `${err.stdout ?? ""}${err.stderr ?? ""}`.trim();
  }
};

run(bin("prettier"), ["--write", "--log-level", "warn", file]);

if (/\.(ts|tsx|mjs|js)$/.test(file)) {
  const problems = run(bin("eslint"), ["--no-warn-ignored", file]);
  if (problems) {
    process.stderr.write(
      `ESLint problems in ${path.relative(root, file)}:\n${problems.slice(0, 4000)}\n`,
    );
    process.exit(2);
  }
}
process.exit(0);

// SessionStart: plain stdout is added to Claude's context.
import { execFileSync } from "node:child_process";

const root = process.env.CLAUDE_PROJECT_DIR ?? process.cwd();
const git = (...args) => {
  try {
    return execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
  } catch {
    return "";
  }
};

const branch = git("branch", "--show-current");
const status = git("status", "--short").split("\n").slice(0, 20).join("\n");
console.log(
  `Current branch: ${branch || "(none)"}` +
    (branch === "main"
      ? "\nYou are on main. Create a branch before making changes."
      : "") +
    `\nUncommitted changes:\n${status || "(none)"}`,
);

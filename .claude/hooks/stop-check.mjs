// Stop: if source files changed, refuse to finish while `pnpm check` fails.
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

const input = JSON.parse(readFileSync(0, "utf8"));
// Already continuing because of this hook once: let Claude stop and report,
// instead of looping forever on a problem it can't fix.
if (input.stop_hook_active) process.exit(0);

const root = process.env.CLAUDE_PROJECT_DIR ?? process.cwd();
let status = "";
try {
  // -uall lists every untracked file. Without it, a new folder shows up as a
  // single "dir/" entry and its files would be missed.
  status = execFileSync("git", ["status", "--porcelain", "-uall"], {
    cwd: root,
    encoding: "utf8",
  });
} catch {
  process.exit(0); // not a git repository
}

// Porcelain lines look like "XY path", or "XY old -> new" for renames.
const changed = status
  .split("\n")
  .filter(Boolean)
  .map((line) => line.slice(3).split(" -> ").pop() ?? "")
  .filter((file) => /\.(ts|tsx|mjs|js|json|ya?ml)$/.test(file));

// Nothing relevant changed, or only tests changed.
if (changed.length === 0 || changed.every((file) => /\.test\.ts$/.test(file)))
  process.exit(0);

try {
  execFileSync("pnpm", ["check"], {
    cwd: root,
    encoding: "utf8",
    stdio: "pipe",
  });
} catch (err) {
  const out = `${err.stdout ?? ""}${err.stderr ?? ""}`.trim();
  process.stderr.write(
    "pnpm check is failing. Fix the cause before finishing. " +
      "Do not weaken tests, rules, or lint config to make it pass. " +
      "If fixing it needs a decision from the user (scope, policy, or which agent " +
      "does the work), stop and ask instead of proceeding. If you can't fix it, say so.\n\n" +
      `${out.slice(-5000)}\n`,
  );
  process.exit(2);
}
process.exit(0);

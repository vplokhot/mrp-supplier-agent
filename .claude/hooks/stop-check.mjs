// Stop: if source files changed, refuse to finish while `pnpm check` fails.
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

const input = JSON.parse(readFileSync(0, "utf8"));
// Already continuing because of this hook once: let Claude stop and report,
// instead of looping forever on a problem it can't fix.
if (input.stop_hook_active) process.exit(0);

const root = process.env.CLAUDE_PROJECT_DIR ?? process.cwd();
let changed = "";
try {
  changed = execFileSync("git", ["status", "--porcelain"], {
    cwd: root,
    encoding: "utf8",
  });
} catch {
  process.exit(0);
}
if (!/\.(ts|tsx|mjs|js|json|ya?ml)$/m.test(changed)) process.exit(0);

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
      "Do not weaken tests, rules, or lint config to make it pass; if you can't fix it, say so.\n\n" +
      `${out.slice(-5000)}\n`,
  );
  process.exit(2);
}
process.exit(0);

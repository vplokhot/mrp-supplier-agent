// PreToolUse (Bash): block any shell command that touches an env file
// (except the template) or uses a network tool, however it is written.
import { readFileSync } from "node:fs";

const input = JSON.parse(readFileSync(0, "utf8"));
const command = String(input.tool_input?.command ?? "");

// Split on whitespace, quotes, and shell punctuation, so `sh -c 'cut .env'`
// and `/usr/bin/curl` are seen as their parts.
const tokens = command.split(/[\s'"`=<>|;&(){}$]+/).filter(Boolean);
const basename = (t) => t.split("/").pop() ?? t;

const envFile = tokens.find((t) => {
  const b = basename(t);
  return b.startsWith(".env") && b !== ".env.example";
});
const NETWORK = new Set([
  "curl",
  "wget",
  "nc",
  "ncat",
  "netcat",
  "scp",
  "sftp",
  "ssh",
  "ftp",
  "telnet",
]);
const networkTool = tokens.find((t) => NETWORK.has(basename(t)));

if (envFile) {
  process.stderr.write(
    `Blocked: this command references ${envFile}. Env files hold secrets and are off-limits. ` +
      `Use .env.example to see which settings exist.\n`,
  );
  process.exit(2);
}
if (networkTool) {
  process.stderr.write(
    `Blocked: ${basename(networkTool)} is not allowed from the shell. ` +
      `Use the WebFetch tool for documentation lookups.\n`,
  );
  process.exit(2);
}
process.exit(0);

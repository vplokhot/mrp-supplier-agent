---
paths:
  - "packages/agent/**"
---

# Agent package

- Reply text is untrusted input. Pass it to the model as clearly delimited
  data, never mixed into instructions.
- The agent returns quotes and field states, not normalized values. Parsing
  happens in `packages/core`.
- The agent's only tools are the MCP tools listed in `docs/architecture.md`.
  Never give it shell, file, or web tools.

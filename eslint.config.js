import { defineConfig, globalIgnores } from "eslint/config";
import js from "@eslint/js";
import tseslint from "typescript-eslint";
import prettier from "eslint-config-prettier";
import globals from "globals";

const restrict = (groups, message) => [
  "error",
  { patterns: [{ group: groups.flatMap((g) => [g, `${g}/*`]), message }] },
];

export default defineConfig(
  globalIgnores(["**/dist/**", "**/coverage/**"]),

  // Baseline: JS recommended + strict, type-aware TS rules
  js.configs.recommended,
  tseslint.configs.strictTypeChecked,
  tseslint.configs.stylisticTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: { allowDefaultProject: ["*.config.ts"] },
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  // Plain JS files (like this one) aren't in any tsconfig: no type-aware rules
  {
    files: ["**/*.js", "**/*.mjs"],
    extends: [tseslint.configs.disableTypeChecked],
  },

  // Invariant 1: the agent reaches MRP data only through MCP tools
  {
    files: ["packages/agent/**"],
    rules: {
      "no-restricted-imports": restrict(
        [
          "@mrp/core",
          "@mrp/adapters",
          "@mrp/mrp-mock",
          "@mrp/mcp-server",
          "@mrp/review-api",
        ],
        "The agent reaches MRP data only through MCP tools (architecture.md, invariant 1).",
      ),
    },
  },

  // Invariant 5: parsing, matching and rules are pure (no I/O, no data access)
  {
    files: ["packages/core/src/{parsing,matching,rules}/**"],
    rules: {
      "no-restricted-imports": restrict(
        [
          "node:*",
          "fs",
          "path",
          "http",
          "https",
          "net",
          "child_process",
          "@mrp/adapters",
        ],
        "Decision logic must be pure: no I/O or data access (architecture.md, invariant 5).",
      ),
    },
  },
  {
    files: [".claude/hooks/**/*.mjs"],
    languageOptions: { globals: globals.node },
  },
  // Last: turn off any rule that would fight Prettier
  prettier,
);

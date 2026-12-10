import { readdirSync } from "node:fs";
import { defineConfig } from "vitest/config";

const projectDirs = [
  ...readdirSync("packages").map((name) => ({ name, dir: `packages/${name}` })),
  ...readdirSync("apps").map((name) => ({ name, dir: `apps/${name}` })),
];

export default defineConfig({
  test: {
    exclude: ["**/node_modules/**", "**/dist/**"],
    projects: projectDirs.map(({ name, dir }) => ({
      test: {
        name: `@mrp/${name}`,
        root: dir,
        include: ["src/**/*.test.ts"],
      },
    })),
  },
});

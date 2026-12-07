import { describe, expect, it } from "vitest";
import * as mod from "./index.js";

import { coreSchemas } from "./index.js";

it("resolves @mrp/schemas at runtime", () => {
  expect(coreSchemas).toBe("0.0.0");
});

describe("package entry", () => {
  it("loads", () => {
    expect(mod).toBeDefined();
  });
});

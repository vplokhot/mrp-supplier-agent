import { describe, expect, it } from "vitest";
import * as mod from "./index.js";

describe("package entry", () => {
  it("loads", () => {
    expect(mod).toBeDefined();
  });
});

// C13 of docs/tasks/domain-contracts.md. This file sits outside parsing/
// because it reads source text, and parsing/ may not import node modules.
import { readFileSync } from "node:fs";
import { UomCodeSchema, type UomCode } from "@mrp/schemas";
import { describe, expect, expectTypeOf, it } from "vitest";
import { normalizeUom, type UomAliases } from "./parsing/normalize-uom.js";

const source = readFileSync(
  new URL("./parsing/normalize-uom.ts", import.meta.url),
  "utf8",
);

describe("normalizeUom and @mrp/schemas", () => {
  it("C13: returns and accepts the UomCode of @mrp/schemas", () => {
    expectTypeOf<
      ReturnType<typeof normalizeUom>
    >().toEqualTypeOf<UomCode | null>();
    expectTypeOf<UomAliases>().toEqualTypeOf<Record<string, UomCode>>();

    for (const code of ["EA", "M", "KG"]) {
      const parsed = UomCodeSchema.parse(code);
      expect(normalizeUom(code, { [code.toLowerCase()]: parsed })).toBe(parsed);
    }
  });

  // Two identical unions are the same type to TypeScript, so only the source
  // can show that core does not keep its own copy.
  it("C13: takes UomCode from @mrp/schemas", () => {
    expect(source).toMatch(
      /(?:import|export)\s+(?:type\s+)?\{[^}]*\bUomCode\b[^}]*\}\s*from\s*["']@mrp\/schemas["']/,
    );
  });

  it("C13: does not declare its own UomCode union", () => {
    expect(source).not.toMatch(/\btype\s+UomCode\s*=\s*\|?\s*["']/);
  });
});

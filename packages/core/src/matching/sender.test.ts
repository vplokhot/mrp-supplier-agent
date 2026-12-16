import type { Supplier } from "@mrp/schemas";
import { describe, expect, it } from "vitest";
import { matchSender } from "./sender.js";

const supplier = (
  id: string,
  emailAddresses: string[],
  emailDomains: string[] = [],
): Supplier => ({ id, name: `Supplier ${id}`, emailAddresses, emailDomains });

const code = (...c: number[]): string => String.fromCharCode(...c);

const acme = supplier("s-acme", ["buyer@acme.com"], ["acme.com"]);
const globex = supplier("s-globex", ["sales@globex.com"], []);

describe("matchSender", () => {
  describe("R2: exact address", () => {
    it.each([
      ["exact", "sales@globex.com"],
      ["upper case", "SALES@GLOBEX.COM"],
      ["mixed case", "Sales@Globex.Com"],
      ["surrounding spaces", "  sales@globex.com  "],
      ["surrounding tab and newline", "\t sales@globex.com\n"],
    ])("C1: matches by address (%s)", (_name, sender) => {
      expect(matchSender(sender, [acme, globex])).toEqual({
        status: "matched",
        supplierId: "s-globex",
        via: "address",
      });
    });

    it("C1: a listed address in different case still matches", () => {
      const s = supplier("s1", ["Buyer@Acme.COM"]);
      expect(matchSender("buyer@acme.com", [s])).toEqual({
        status: "matched",
        supplierId: "s1",
        via: "address",
      });
    });
  });

  describe("R2: domain", () => {
    it("C2: matches an unlisted address by exact domain", () => {
      expect(matchSender("other@acme.com", [acme, globex])).toEqual({
        status: "matched",
        supplierId: "s-acme",
        via: "domain",
      });
    });

    it("C2: domain comparison ignores case and whitespace", () => {
      expect(matchSender(" Other@ACME.com ", [acme, globex])).toEqual({
        status: "matched",
        supplierId: "s-acme",
        via: "domain",
      });
    });

    it.each([
      ["subdomain", "x@mail.acme.com"],
      ["longer name", "x@notacme.com"],
      ["suffix appended", "x@acme.com.evil.io"],
      ["parent domain", "x@com"],
      ["lookalike with hyphen", "x@acme-com.com"],
    ])("C2: %s does not match", (_name, sender) => {
      expect(matchSender(sender, [acme, globex])).toEqual({
        status: "unmatched",
        reason: "no_supplier",
      });
    });
  });

  describe("R2: several suppliers", () => {
    it("C3: shared domain with an unlisted address is ambiguous, sorted", () => {
      const a = supplier("s3", [], ["shared.com"]);
      const b = supplier("s1", [], ["shared.com"]);
      const c = supplier("s2", [], ["shared.com"]);
      const d = supplier("s9", [], ["other.com"]);
      expect(matchSender("x@shared.com", [a, d, b, c])).toEqual({
        status: "ambiguous",
        supplierIds: ["s1", "s2", "s3"],
      });
    });

    it("C4: an address listed by one supplier beats a domain shared by others", () => {
      const a = supplier("s1", ["buyer@shared.com"], []);
      const b = supplier("s2", [], ["shared.com"]);
      const c = supplier("s3", [], ["shared.com"]);
      expect(matchSender("buyer@shared.com", [b, a, c])).toEqual({
        status: "matched",
        supplierId: "s1",
        via: "address",
      });
    });

    it("C4: an address beats a domain listed by one other supplier", () => {
      const a = supplier("s1", ["buyer@shared.com"], []);
      const b = supplier("s2", [], ["shared.com"]);
      expect(matchSender("buyer@shared.com", [b, a])).toEqual({
        status: "matched",
        supplierId: "s1",
        via: "address",
      });
    });

    it("C5: one address listed by two suppliers is ambiguous", () => {
      const a = supplier("s2", ["buyer@acme.com"]);
      const b = supplier("s1", ["BUYER@acme.com"]);
      const c = supplier("s3", ["other@acme.com"], ["acme.com"]);
      expect(matchSender("buyer@acme.com", [a, b, c])).toEqual({
        status: "ambiguous",
        supplierIds: ["s1", "s2"],
      });
    });

    it("C5: two suppliers on an address stay ambiguous even if a third lists the domain", () => {
      const a = supplier("s1", ["buyer@acme.com"]);
      const b = supplier("s2", ["buyer@acme.com"]);
      const c = supplier("s3", [], ["acme.com"]);
      expect(matchSender("buyer@acme.com", [a, b, c])).toEqual({
        status: "ambiguous",
        supplierIds: ["s1", "s2"],
      });
    });

    it("C5: a supplier listing the same address twice counts once", () => {
      const a = supplier("s1", ["buyer@acme.com", "Buyer@acme.com"]);
      expect(matchSender("buyer@acme.com", [a])).toEqual({
        status: "matched",
        supplierId: "s1",
        via: "address",
      });
    });

    it("C5: a supplier listing the same domain twice counts once", () => {
      const a = supplier("s1", [], ["acme.com", "ACME.com"]);
      expect(matchSender("x@acme.com", [a])).toEqual({
        status: "matched",
        supplierId: "s1",
        via: "domain",
      });
    });

    it("C5: duplicates are removed from an ambiguous list", () => {
      const a = supplier("s1", [], ["acme.com", "acme.com"]);
      const b = supplier("s2", [], ["acme.com"]);
      expect(matchSender("x@acme.com", [a, b])).toEqual({
        status: "ambiguous",
        supplierIds: ["s1", "s2"],
      });
    });
  });

  describe("R2: unmatched", () => {
    it("C6: null is no_sender", () => {
      expect(matchSender(null, [acme])).toEqual({
        status: "unmatched",
        reason: "no_sender",
      });
    });

    it.each([
      ["empty", ""],
      ["spaces only", "   "],
      ["tab and newline only", "\t\n"],
      ["no at sign", "acme.com"],
      ["two at signs", "a@b@acme.com"],
      ["only at sign", "@"],
      ["empty local part", "@acme.com"],
      ["empty domain", "buyer@"],
      ["space in local part", "bu yer@acme.com"],
      ["space in domain", "buyer@acme .com"],
      ["space after at", "buyer@ acme.com"],
      ["tab inside", "buyer\t@acme.com"],
      ["newline inside", "buyer@acme.com\nbcc@evil.com"],
      ["display name form", "Acme Buyer <buyer@acme.com>"],
      ["angle brackets only", "<buyer@acme.com>"],
      ["leading angle", "<buyer@acme.com"],
      ["trailing angle", "buyer@acme.com>"],
      ["angle in domain", "buyer@acme<.com"],
    ])("C6: %s is invalid_sender", (_name, sender) => {
      expect(matchSender(sender, [acme, globex])).toEqual({
        status: "unmatched",
        reason: "invalid_sender",
      });
    });

    describe("C23: only printable ASCII is allowed", () => {
      const odd: [string, string][] = [
        ["NUL", code(0)],
        ["bell", code(7)],
        ["escape", code(0x1b)],
        ["delete", code(0x7f)],
        ["C1 control", code(0x85)],
        ["zero-width space", code(0x200b)],
        ["zero-width joiner", code(0x200d)],
        ["byte order mark", code(0xfeff)],
        ["non-breaking space", code(0xa0)],
        ["ideographic space", code(0x3000)],
        ["Kelvin sign", code(0x212a)],
        ["Latin e with acute", code(0xe9)],
        ["Cyrillic a", code(0x430)],
        ["fullwidth Latin A", code(0xff21)],
        ["fullwidth commercial at", code(0xff20)],
      ];
      const invalid = { status: "unmatched", reason: "invalid_sender" };
      it.each(odd)("C23: %s in the local part", (_n, ch) => {
        expect(matchSender(`buy${ch}er@acme.com`, [acme])).toEqual(invalid);
      });
      it.each(odd)("C23: %s in the domain", (_n, ch) => {
        expect(matchSender(`buyer@ac${ch}me.com`, [acme])).toEqual(invalid);
      });
      // trailing NBSP, BOM and ideographic space are removed by trimming
      it.each(odd.filter(([, ch]) => ch.trim() !== ""))(
        "C23: %s at the end of the domain",
        (_n, ch) => {
          const s = supplier("s-k", [], ["acme.com"]);
          expect(matchSender(`buyer@acme.com${ch}`, [s])).toEqual(invalid);
        },
      );
      it("C23: Kelvin sign does not match a supplier listing k", () => {
        const s = supplier("s-k", [`k@acme.com`], []);
        expect(matchSender(`${code(0x212a)}@acme.com`, [s])).toEqual(invalid);
      });
      it("C23: plain ASCII still matches", () => {
        expect(matchSender("buyer@acme.com", [acme])).toMatchObject({
          status: "matched",
          supplierId: "s-acme",
        });
        expect(matchSender("  Buyer+po_1@ACME.com  ", [acme])).toMatchObject({
          status: "matched",
          supplierId: "s-acme",
        });
      });
    });

    it("C6: a valid address no supplier lists is no_supplier", () => {
      expect(matchSender("who@unknown.org", [acme, globex])).toEqual({
        status: "unmatched",
        reason: "no_supplier",
      });
    });

    it("C7: no suppliers is no_supplier", () => {
      expect(matchSender("buyer@acme.com", [])).toEqual({
        status: "unmatched",
        reason: "no_supplier",
      });
    });

    it("C7: invalid sender with no suppliers is still invalid_sender", () => {
      expect(matchSender("nonsense", [])).toEqual({
        status: "unmatched",
        reason: "invalid_sender",
      });
    });

    it("C7: null with no suppliers is no_sender", () => {
      expect(matchSender(null, [])).toEqual({
        status: "unmatched",
        reason: "no_sender",
      });
    });
  });

  describe("purity", () => {
    it("C7: never modifies its input", () => {
      const suppliers = [
        supplier("s2", ["B@Acme.com", "b@acme.com"], ["ACME.com"]),
        supplier("s1", ["b@acme.com"], ["acme.com"]),
      ];
      const copy = structuredClone(suppliers);
      deepFreeze(suppliers);
      matchSender(" B@acme.com ", suppliers);
      matchSender("x@acme.com", suppliers);
      expect(suppliers).toEqual(copy);
    });

    it("C20: is deterministic", () => {
      const suppliers = [acme, globex];
      expect(matchSender("x@acme.com", suppliers)).toEqual(
        matchSender("x@acme.com", suppliers),
      );
    });

    it("C20: 20,000 and 80,000 suppliers scale roughly linearly", () => {
      const build = (n: number): Supplier[] => {
        const many: Supplier[] = [];
        for (let i = 0; i < n; i++) {
          many.push(
            supplier(
              `s${String(i)}`,
              [
                `a${String(i)}@d${String(i)}.com`,
                `b${String(i)}@d${String(i)}.com`,
              ],
              [`d${String(i)}.com`, "shared.com"],
            ),
          );
        }
        return many;
      };
      const run = (n: number): number => {
        const many = build(n);
        let best = Infinity;
        for (let r = 0; r < 3; r++) {
          const start = performance.now();
          const byAddress = matchSender(
            `a${String(n - 1)}@d${String(n - 1)}.com`,
            many,
          );
          const byShared = matchSender("x@shared.com", many);
          const none = matchSender("x@nowhere.com", many);
          best = Math.min(best, performance.now() - start);
          expect(byAddress).toEqual({
            status: "matched",
            supplierId: `s${String(n - 1)}`,
            via: "address",
          });
          expect(byShared.status).toBe("ambiguous");
          expect(none).toEqual({ status: "unmatched", reason: "no_supplier" });
        }
        return best;
      };
      const small = run(20_000);
      const large = run(80_000);
      expect(large).toBeLessThan(5000);
      // floor avoids dividing by timer noise
      expect(large / Math.max(small, 5)).toBeLessThan(12);
    });
  });
});

function deepFreeze(value: unknown): void {
  if (typeof value === "object" && value !== null) {
    Object.freeze(value);
    for (const v of Object.values(value)) deepFreeze(v);
  }
}

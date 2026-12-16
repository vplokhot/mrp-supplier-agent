import type { PoLine, Reply } from "@mrp/schemas";
import { beforeEach, describe, expect, it } from "vitest";
import type { Parsed } from "../parsing/resolve-fields.js";
import { matchPoLine, type PoMatchInput } from "./po-line.js";

type Found = Reply["foundPoNumbers"];

const NOT_STATED: Parsed<number> = { state: "not_stated" };
const ref = (n: number): Parsed<number> => ({ state: "resolved", value: n });
const AMBIGUOUS: Parsed<number> = { state: "ambiguous", reason: "x" };

let seq = 0;
beforeEach(() => {
  seq = 0;
});
const line = (over: Partial<PoLine> = {}): PoLine => ({
  id: `l${String(++seq)}`,
  poNumber: "PO-12345",
  lineNumber: 1,
  supplierId: "s1",
  partId: "p1",
  quantity: 10,
  uom: "EA",
  unitPrice: 1000,
  currency: "USD",
  requestedDate: "2027-03-01",
  promisedDate: null,
  status: "open",
  lastAppliedReplyAt: null,
  version: 1,
  ...over,
});

const idAt = (lines: PoLine[], i: number): string => {
  const found = lines[i];
  if (!found) throw new Error(`no line at ${String(i)}`);
  return found.id;
};

const labelled = (number: string): Found[number] => ({
  number,
  kind: "labelled",
});
const bare = (number: string): Found[number] => ({ number, kind: "bare" });

const input = (over: Partial<PoMatchInput> = {}): PoMatchInput => ({
  supplierId: "s1",
  foundPoNumbers: [labelled("PO-12345")],
  valueQuotes: [],
  lineRef: NOT_STATED,
  lines: [],
  ...over,
});

const unmatched = (reason: string, candidates: string[] = []) => ({
  status: "unmatched",
  reason,
  candidates,
});

describe("matchPoLine", () => {
  describe("R3: one PO, one line", () => {
    it.each(["open", "confirmed"] as const)(
      "C8: matches the single %s line without a line reference",
      (status) => {
        const l = line({ status });
        expect(matchPoLine(input({ lines: [l] }))).toEqual({
          status: "matched",
          line: l,
        });
      },
    );

    it("C8: closed lines of the same PO do not block the single active one", () => {
      const closed = line({ lineNumber: 2, status: "closed" });
      const active = line({ lineNumber: 1 });
      const result = matchPoLine(input({ lines: [closed, active] }));
      expect(result).toEqual({ status: "matched", line: active });
    });

    it("C8: other POs of the supplier are ignored", () => {
      const other = line({ poNumber: "PO-99999" });
      const mine = line();
      expect(matchPoLine(input({ lines: [other, mine] }))).toEqual({
        status: "matched",
        line: mine,
      });
    });
  });

  describe("R3: unknown PO", () => {
    it("C9: number on no line is unknown_po", () => {
      const l = line({ poNumber: "PO-00001" });
      expect(matchPoLine(input({ lines: [l] }))).toEqual(
        unmatched("unknown_po"),
      );
    });

    it("C9: number only on another supplier's lines is unknown_po", () => {
      const theirs = line({ supplierId: "s2" });
      expect(matchPoLine(input({ lines: [theirs] }))).toEqual(
        unmatched("unknown_po"),
      );
    });

    it("C9: no lines at all is unknown_po", () => {
      expect(matchPoLine(input({ lines: [] }))).toEqual(
        unmatched("unknown_po"),
      );
    });

    it("C9: another supplier's active line is never a candidate or match", () => {
      const theirs = line({ supplierId: "s2" });
      const mine = line({ lineNumber: 2 });
      expect(
        matchPoLine(input({ lines: [theirs, mine], lineRef: ref(1) })),
      ).toEqual(unmatched("line_not_found", [mine.id]));
    });
  });

  describe("R3: no active line", () => {
    it.each([NOT_STATED, ref(1), AMBIGUOUS])(
      "C10: every line closed is no_active_line (lineRef %j)",
      (lineRef) => {
        const lines = [
          line({ lineNumber: 1, status: "closed" }),
          line({ lineNumber: 2, status: "closed" }),
        ];
        expect(matchPoLine(input({ lines, lineRef }))).toEqual(
          unmatched("no_active_line", []),
        );
      },
    );
  });

  describe("R3: PO numbers found", () => {
    it("C11: no found numbers is no_po_number", () => {
      expect(
        matchPoLine(input({ foundPoNumbers: [], lines: [line()] })),
      ).toEqual(unmatched("no_po_number"));
    });

    it("C12: two different labelled numbers are several_pos", () => {
      const lines = [line(), line({ poNumber: "PO-22222" })];
      expect(
        matchPoLine(
          input({
            foundPoNumbers: [labelled("PO-12345"), labelled("PO-22222")],
            lines,
          }),
        ),
      ).toEqual(unmatched("several_pos"));
    });

    it("C12: several_pos wins over everything else", () => {
      const l = line();
      const cases: Partial<PoMatchInput>[] = [
        { lines: [] },
        { lines: [l], lineRef: AMBIGUOUS },
        { lines: [l], lineRef: ref(7) },
        { lines: [line({ status: "closed" })] },
        { lines: [l, line({ lineNumber: 2 })] },
      ];
      for (const over of cases) {
        expect(
          matchPoLine(
            input({
              foundPoNumbers: [labelled("PO-12345"), labelled("PO-77777")],
              ...over,
            }),
          ),
        ).toEqual(unmatched("several_pos"));
      }
    });

    it("C12: a second number unknown to anyone still makes several_pos", () => {
      expect(
        matchPoLine(
          input({
            foundPoNumbers: [labelled("PO-12345"), labelled("PO-00000")],
            lines: [line()],
          }),
        ),
      ).toEqual(unmatched("several_pos"));
    });

    it("C12: the same number found twice counts once", () => {
      const l = line();
      expect(
        matchPoLine(
          input({
            foundPoNumbers: [labelled("PO-12345"), labelled("PO-12345")],
            lines: [l],
          }),
        ),
      ).toEqual({ status: "matched", line: l });
    });

    it("C12: a labelled and a bare copy of the same number count once", () => {
      const l = line();
      expect(
        matchPoLine(
          input({
            foundPoNumbers: [labelled("PO-12345"), bare("PO-12345")],
            lines: [l],
          }),
        ),
      ).toEqual({ status: "matched", line: l });
    });
  });

  describe("R3: labelled and bare numbers", () => {
    it("C13: a labelled number counts even if no line has it", () => {
      expect(
        matchPoLine(
          input({ foundPoNumbers: [labelled("PO-55555")], lines: [line()] }),
        ),
      ).toEqual(unmatched("unknown_po"));
    });

    it("C13: a labelled number counts even if its digits are in a value quote", () => {
      const l = line();
      expect(
        matchPoLine(
          input({
            foundPoNumbers: [labelled("PO-12345")],
            valueQuotes: ["12345 pcs"],
            lines: [l],
          }),
        ),
      ).toEqual({ status: "matched", line: l });
    });

    it("C13: a bare number equal to a PO number of the supplier counts", () => {
      const l = line();
      expect(
        matchPoLine(
          input({
            foundPoNumbers: [bare("PO-12345")],
            valueQuotes: ["10 pcs", "2027-03-10"],
            lines: [l],
          }),
        ),
      ).toEqual({ status: "matched", line: l });
    });

    it("C13: a bare number counts when the PO has only closed lines", () => {
      expect(
        matchPoLine(
          input({
            foundPoNumbers: [bare("PO-12345")],
            lines: [line({ status: "closed" })],
          }),
        ),
      ).toEqual(unmatched("no_active_line"));
    });

    // lines are built inside the test body, after the beforeEach reset of seq
    it.each([
      ["unknown to everyone", () => [line()]],
      [
        "only on another supplier",
        () => [line(), line({ poNumber: "PO-88888", supplierId: "s2" })],
      ],
    ])("C13: a bare number %s is ignored", (_name, makeLines) => {
      expect(
        matchPoLine(
          input({ foundPoNumbers: [bare("PO-88888")], lines: makeLines() }),
        ),
      ).toEqual(unmatched("no_po_number"));
    });

    it("C13: a value quote with non-ASCII digits does not drop an ASCII bare number", () => {
      const l = line();
      // Arabic-Indic digits 1 2 3 4 5 followed by " pcs"
      const arabic = [0x661, 0x662, 0x663, 0x664, 0x665]
        .map((c) => String.fromCharCode(c))
        .join("");
      expect(
        matchPoLine(
          input({
            foundPoNumbers: [bare("PO-12345")],
            valueQuotes: [`${arabic} pcs`],
            lines: [l],
          }),
        ),
      ).toEqual({ status: "matched", line: l });
    });

    it("C13: a thousands-separated quote does not drop a bare number elsewhere", () => {
      // "12,345 pcs" is two digit runs (12 and 345), so the bare 12345 still
      // counts. Accepted safe-direction behaviour per assumption 6: the bare
      // number is kept, and any ambiguity surfaces later as several_pos or
      // an escalation, never as a silent drop.
      const l = line();
      expect(
        matchPoLine(
          input({
            foundPoNumbers: [bare("PO-12345")],
            valueQuotes: ["12,345 pcs"],
            lines: [l],
          }),
        ),
      ).toEqual({ status: "matched", line: l });
    });

    it.each([
      ["quantity", "12345 pcs"],
      ["quantity alone", "12345"],
      ["price with decimals", "$12345.50"],
      ["price after dot", "0.12345"],
      ["comma-separated tail", "12345,"],
      ["number in words around", "qty=12345;"],
      ["among other digits runs", "12 12345 99"],
      ["date-like", "2027/12345"],
    ])(
      "C13: a bare number whose digits appear in a value quote (%s) is dropped",
      (_n, quote) => {
        expect(
          matchPoLine(
            input({
              foundPoNumbers: [bare("PO-12345")],
              valueQuotes: ["unrelated", quote],
              lines: [line()],
            }),
          ),
        ).toEqual(unmatched("no_po_number"));
      },
    );

    it.each([
      ["longer run before", "112345 pcs"],
      ["longer run after", "123456"],
      ["both sides", "9123459"],
      ["split by space", "123 45"],
      ["split by comma", "123,45"],
      ["different digits", "12346"],
    ])(
      "C13: digits only inside a longer run (%s) do not drop the bare number",
      (_n, quote) => {
        const l = line();
        expect(
          matchPoLine(
            input({
              foundPoNumbers: [bare("PO-12345")],
              valueQuotes: [quote],
              lines: [l],
            }),
          ),
        ).toEqual({ status: "matched", line: l });
      },
    );

    it("C13: digits are all digit characters of the canonical number", () => {
      const l = line({ poNumber: "PO-12-345" });
      expect(
        matchPoLine(
          input({
            foundPoNumbers: [bare("PO-12-345")],
            valueQuotes: ["12345 pcs"],
            lines: [l],
          }),
        ),
      ).toEqual(unmatched("no_po_number"));
      expect(
        matchPoLine(
          input({
            foundPoNumbers: [bare("PO-12-345")],
            valueQuotes: ["12 345"],
            lines: [l],
          }),
        ),
      ).toEqual({ status: "matched", line: l });
    });

    it("C14: a labelled number beats a bare number that does not count", () => {
      const l = line();
      expect(
        matchPoLine(
          input({
            foundPoNumbers: [bare("PO-77777"), labelled("PO-12345")],
            lines: [l],
          }),
        ),
      ).toEqual({ status: "matched", line: l });
    });

    it("C14: a labelled number beats a bare number dropped by a value quote", () => {
      const l = line();
      const other = line({ poNumber: "PO-22222" });
      expect(
        matchPoLine(
          input({
            foundPoNumbers: [labelled("PO-12345"), bare("PO-22222")],
            valueQuotes: ["22222 pcs"],
            lines: [l, other],
          }),
        ),
      ).toEqual({ status: "matched", line: l });
    });

    it("C14: a labelled number and a different counted bare number are several_pos", () => {
      const lines = [line(), line({ poNumber: "PO-22222" })];
      expect(
        matchPoLine(
          input({
            foundPoNumbers: [labelled("PO-12345"), bare("PO-22222")],
            valueQuotes: ["5 pcs"],
            lines,
          }),
        ),
      ).toEqual(unmatched("several_pos"));
    });

    it("C14: two different counted bare numbers are several_pos", () => {
      const lines = [line(), line({ poNumber: "PO-22222" })];
      expect(
        matchPoLine(
          input({
            foundPoNumbers: [bare("PO-12345"), bare("PO-22222")],
            lines,
          }),
        ),
      ).toEqual(unmatched("several_pos"));
    });
  });

  describe("R3: several lines and line reference", () => {
    const two = () => [
      line({ lineNumber: 1 }),
      line({ lineNumber: 2, status: "confirmed" }),
    ];

    it("C15: several active lines without a reference are several_lines", () => {
      const lines = [
        line({ lineNumber: 1 }),
        line({ lineNumber: 2, status: "closed" }),
        line({ lineNumber: 3, status: "confirmed" }),
      ];
      expect(matchPoLine(input({ lines }))).toEqual(
        unmatched("several_lines", [idAt(lines, 0), idAt(lines, 2)]),
      );
    });

    it("C15: a reference to a number shared by two active lines is several_lines", () => {
      const lines = [line({ lineNumber: 2 }), line({ lineNumber: 2 })];
      expect(matchPoLine(input({ lines, lineRef: ref(2) }))).toEqual(
        unmatched("several_lines", [idAt(lines, 0), idAt(lines, 1)]),
      );
    });

    it("C15: candidates keep the input order", () => {
      const lines = [
        line({ lineNumber: 3 }),
        line({ lineNumber: 1 }),
        line({ lineNumber: 2 }),
      ];
      expect(matchPoLine(input({ lines }))).toEqual(
        unmatched(
          "several_lines",
          lines.map((l) => l.id),
        ),
      );
    });

    it("C15: two active lines with the same number are several_lines", () => {
      const lines = [line({ lineNumber: 1 }), line({ lineNumber: 1 })];
      expect(matchPoLine(input({ lines }))).toEqual(
        unmatched(
          "several_lines",
          lines.map((l) => l.id),
        ),
      );
    });

    it("C16: a resolved reference matches that active line", () => {
      const lines = two();
      expect(matchPoLine(input({ lines, lineRef: ref(2) }))).toEqual({
        status: "matched",
        line: lines[1],
      });
    });

    it("C16: other lines closed or on other POs do not matter", () => {
      const target = line({ lineNumber: 2 });
      const lines = [
        line({ lineNumber: 2, status: "closed" }),
        line({ lineNumber: 2, poNumber: "PO-99999" }),
        line({ lineNumber: 2, supplierId: "s2" }),
        target,
        line({ lineNumber: 3 }),
      ];
      expect(matchPoLine(input({ lines, lineRef: ref(2) }))).toEqual({
        status: "matched",
        line: target,
      });
    });

    it("C16: a resolved reference matches the sole active line", () => {
      const l = line({ lineNumber: 4 });
      expect(matchPoLine(input({ lines: [l], lineRef: ref(4) }))).toEqual({
        status: "matched",
        line: l,
      });
    });

    it.each([
      ["not on the PO", ref(9)],
      ["zero", ref(0)],
    ])(
      "C17: a reference %s is line_not_found with active candidates",
      (_n, lineRef) => {
        const lines = two();
        expect(matchPoLine(input({ lines, lineRef }))).toEqual(
          unmatched(
            "line_not_found",
            lines.map((l) => l.id),
          ),
        );
      },
    );

    it("C17: a reference to a closed line is line_not_found", () => {
      const lines = [
        line({ lineNumber: 1 }),
        line({ lineNumber: 2, status: "closed" }),
      ];
      expect(matchPoLine(input({ lines, lineRef: ref(2) }))).toEqual(
        unmatched("line_not_found", [idAt(lines, 0)]),
      );
    });

    it("C17: does not fall back to the sole active line", () => {
      const sole = line({ lineNumber: 1 });
      expect(matchPoLine(input({ lines: [sole], lineRef: ref(2) }))).toEqual(
        unmatched("line_not_found", [sole.id]),
      );
    });

    it("C18: an ambiguous reference is line_ref_ambiguous with active candidates", () => {
      const lines = [
        line({ lineNumber: 1 }),
        line({ lineNumber: 2, status: "closed" }),
        line({ lineNumber: 3 }),
      ];
      expect(matchPoLine(input({ lines, lineRef: AMBIGUOUS }))).toEqual(
        unmatched("line_ref_ambiguous", [idAt(lines, 0), idAt(lines, 2)]),
      );
    });

    it("C18: an ambiguous reference escalates even with one active line", () => {
      const sole = line();
      expect(matchPoLine(input({ lines: [sole], lineRef: AMBIGUOUS }))).toEqual(
        unmatched("line_ref_ambiguous", [sole.id]),
      );
    });
  });

  describe("R3: exact comparison and purity", () => {
    it.each([
      ["lower case", "po-12345"],
      ["trailing space", "PO-12345 "],
      ["no separator", "PO12345"],
      ["digits only", "12345"],
    ])("C19: %s is not the same PO number", (_n, number) => {
      expect(
        matchPoLine(
          input({ foundPoNumbers: [labelled(number)], lines: [line()] }),
        ),
      ).toEqual(unmatched("unknown_po"));
    });

    it("C19: case-different numbers are two different POs", () => {
      const lines = [line(), line({ poNumber: "po-12345" })];
      expect(
        matchPoLine(
          input({
            foundPoNumbers: [labelled("PO-12345"), labelled("po-12345")],
            lines,
          }),
        ),
      ).toEqual(unmatched("several_pos"));
    });

    it("C19: a bare number differing only in case is ignored", () => {
      expect(
        matchPoLine(
          input({ foundPoNumbers: [bare("po-12345")], lines: [line()] }),
        ),
      ).toEqual(unmatched("no_po_number"));
    });

    it("C19: the returned line is the input object and inputs are unchanged", () => {
      const lines = [line({ lineNumber: 1 }), line({ lineNumber: 2 })];
      const arg = input({
        lines,
        lineRef: ref(2),
        valueQuotes: ["5 pcs"],
        foundPoNumbers: [labelled("PO-12345"), bare("PO-12345")],
      });
      const copy = structuredClone(arg);
      deepFreeze(arg);
      const result = matchPoLine(arg);
      expect(result.status).toBe("matched");
      if (result.status === "matched") expect(result.line).toBe(lines[1]);
      expect(arg).toEqual(copy);
    });

    it("C19: unmatched results do not alias or modify the input", () => {
      const lines = [line({ lineNumber: 1 }), line({ lineNumber: 2 })];
      const arg = input({ lines });
      const copy = structuredClone(arg);
      deepFreeze(arg);
      matchPoLine(arg);
      expect(arg).toEqual(copy);
    });

    it("C20: is deterministic", () => {
      const arg = input({ lines: [line(), line({ lineNumber: 2 })] });
      expect(matchPoLine(arg)).toEqual(matchPoLine(arg));
    });

    const best = (f: () => void): number => {
      let b = Infinity;
      for (let r = 0; r < 3; r++) {
        const start = performance.now();
        f();
        b = Math.min(b, performance.now() - start);
      }
      return b;
    };
    const ratioOk = (small: number, large: number) => {
      expect(large).toBeLessThan(5000);
      // floor avoids dividing by timer noise
      expect(large / Math.max(small, 5)).toBeLessThan(12);
    };

    it("C20: 50,000 and 200,000 lines scale roughly linearly", () => {
      const run = (n: number): number => {
        const lines: PoLine[] = [];
        for (let i = 0; i < n; i++) {
          lines.push(
            line({
              poNumber: i % 2 === 0 ? "PO-12345" : `PO-${String(100000 + i)}`,
              lineNumber: i,
            }),
          );
        }
        return best(() => {
          const several = matchPoLine(input({ lines }));
          const byRef = matchPoLine(input({ lines, lineRef: ref(n - 2) }));
          const missing = matchPoLine(input({ lines, lineRef: ref(1) }));
          expect(several.status).toBe("unmatched");
          expect(byRef.status).toBe("matched");
          expect(missing).toMatchObject({ reason: "line_not_found" });
        });
      };
      ratioOk(run(50_000), run(200_000));
    });

    it("C20: 100 found numbers with 50,000 and 200,000 quotes scale roughly linearly", () => {
      const found: Found = [];
      const lines: PoLine[] = [];
      for (let i = 0; i < 100; i++) {
        found.push(
          i % 2 === 0
            ? bare(`PO-${String(10000 + i)}`)
            : labelled(`PO-${String(20000 + i)}`),
        );
        lines.push(line({ poNumber: `PO-${String(10000 + i)}` }));
      }
      const run = (n: number): number => {
        const quotes: string[] = [];
        for (let i = 0; i < n; i++)
          quotes.push(`${String(i)} pcs and 0.${String(i)}`);
        return best(() => {
          const result = matchPoLine(
            input({ foundPoNumbers: found, valueQuotes: quotes, lines }),
          );
          expect(result).toEqual(unmatched("several_pos"));
        });
      };
      ratioOk(run(50_000), run(200_000));
    });

    it("C24: 100 labelled numbers with 5,000 and 20,000 quotes", () => {
      // all labelled: quotes are never scanned, so this pins that they stay
      // irrelevant; the floor makes it an absolute cap
      const found: Found = [];
      const lines: PoLine[] = [];
      for (let i = 0; i < 100; i++) {
        const po = `PO-${String(30000 + i)}`;
        found.push(labelled(po));
        lines.push(line({ poNumber: po }));
      }
      const run = (n: number): number => {
        const quotes: string[] = [];
        for (let i = 0; i < n; i++)
          quotes.push(`${String(i)} pcs and 0.${String(i)}`);
        return best(() => {
          const result = matchPoLine(
            input({ foundPoNumbers: found, valueQuotes: quotes, lines }),
          );
          expect(result).toEqual(unmatched("several_pos"));
        });
      };
      ratioOk(run(5_000), run(20_000));
    });

    it("C24: 20,000 and 80,000 labelled numbers, each with its own supplier line", () => {
      // The small run may still be under the 5 ms floor, in which case
      // ratioOk acts as an absolute cap (large < 60 ms). A quadratic
      // implementation takes seconds at 80,000 and fails either way.
      const run = (n: number): number => {
        const found: Found = [];
        const lines: PoLine[] = [];
        for (let i = 0; i < n; i++) {
          const po = `PO-${String(100000 + i)}`;
          found.push(labelled(po));
          lines.push(line({ poNumber: po }));
        }
        return best(() => {
          const result = matchPoLine(
            input({ foundPoNumbers: found, valueQuotes: ["5 pcs"], lines }),
          );
          expect(result).toEqual(unmatched("several_pos"));
        });
      };
      ratioOk(run(20_000), run(80_000));
    });
  });
});

function deepFreeze(value: unknown): void {
  if (typeof value === "object" && value !== null) {
    Object.freeze(value);
    for (const v of Object.values(value)) deepFreeze(v);
  }
}

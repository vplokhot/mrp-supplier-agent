import { ReplySchema } from "@mrp/schemas";
import { describe, expect, it } from "vitest";
import { findPoNumbers, type PoFormat } from "./po-numbers.js";

const EURO = String.fromCharCode(0x20ac);
const POUND = String.fromCharCode(0x00a3);

const F5: PoFormat = {
  digits: 5,
  labels: ["PO", "P.O.", "Purchase Order"],
  canonicalPrefix: "PO-",
};
const F6: PoFormat = { digits: 6, labels: ["PO"], canonicalPrefix: "P-" };

interface Found {
  number: string;
  kind: "labelled" | "bare";
}
const lab = (n: string): Found => ({ number: `PO-${n}`, kind: "labelled" });
const bare = (n: string): Found => ({ number: `PO-${n}`, kind: "bare" });

function table(cases: [text: string, expected: Found[]][], formats = [F5]) {
  it.each(cases)("%j", (text, expected) => {
    expect(findPoNumbers(text, formats)).toEqual(expected);
  });
}

describe("C1: every spelling of a labelled number", () => {
  table(
    [
      "PO 12345",
      "PO12345",
      "PO#12345",
      "PO-12345",
      "PO: 12345",
      "PO - 12345",
      "PO No. 12345",
      "PO no 12345",
      "PO number 12345",
      "PO number: 12345",
      "P.O. 12345",
      "P.O.12345",
      "Purchase Order 12345",
    ].map((t) => [t, [lab("12345")]]),
  );
  table([
    ["Please confirm PO 12345 today", [lab("12345")]],
    ["(PO 12345)", [lab("12345")]],
    ["PO : 12345", [lab("12345")]],
    ["PO number : 12345", [lab("12345")]],
  ]);
});

describe("C2: case and whitespace", () => {
  table([
    ["po 12345", [lab("12345")]],
    ["Po#12345", [lab("12345")]],
    ["pO-12345", [lab("12345")]],
    ["PURCHASE ORDER 12345", [lab("12345")]],
    ["purchase order 12345", [lab("12345")]],
    ["p.o. 12345", [lab("12345")]],
    ["Purchase   Order 12345", [lab("12345")]],
    ["Purchase\nOrder 12345", [lab("12345")]],
    ["Purchase \t\r\n Order 12345", [lab("12345")]],
    ["PO\n12345", [lab("12345")]],
    ["PO\r\n12345", [lab("12345")]],
    ["PO\t12345", [lab("12345")]],
    ["PO \t 12345", [lab("12345")]],
    ["PO:\n12345", [lab("12345")]],
    ["PO #\n 12345", [lab("12345")]],
    ["PO     12345", [lab("12345")]],
  ]);
});

describe("C3: a label starts at a word boundary", () => {
  table([
    ["ESPO 12345", [bare("12345")]],
    ["TYPO 12345", [bare("12345")]],
    ["TYPO#12345", [bare("12345")]],
    ["xPurchase Order 12345", [bare("12345")]],
    ["PO", []],
    ["PO ", []],
    ["PO:", []],
    ["PO number", []],
    ["Purchase Order", []],
    ["PO and then nothing", []],
    ["PO abc", []],
  ]);
});

describe("C4: labelled number length and suffix", () => {
  table([
    ["PO 12345-1", [lab("12345")]],
    ["PO 12345-12", [lab("12345")]],
    ["PO-12345-1", [lab("12345")]],
    ["P.O. 12345-A", [lab("12345")]],
    ["PO 1234", []],
    ["PO 123456", []],
  ]);
});

describe("C5: bare numbers", () => {
  table([
    ["Re: 12345", [bare("12345")]],
    ["shipping 12345 on Friday", [bare("12345")]],
    ["see 12345.", [bare("12345")]],
    ["12345", [bare("12345")]],
    ["(12345)", [bare("12345")]],
    ["12345, 12346", [bare("12345"), bare("12346")]],
    ["12345-1", [bare("12345")]],
    ["ABC12345", [bare("12345")]],
    ["12345kg", [bare("12345")]],
    ["12345 USD", [bare("12345")]],
    ["line1\n12345\nline3", [bare("12345")]],
  ]);
});

describe("C6: what a bare or labelled number must not be part of", () => {
  table([
    ["123456", []],
    ["1234", []],
    ["012345", []],
    ["1234567890", []],
    ["12345.50", []],
    ["1.12345", []],
    ["12345.0", []],
    ["$12345", []],
    ["$ 12345", []],
    ["$\t12345", []],
    [`${EURO}12345`, []],
    [`${EURO} 12345`, []],
    [`${POUND}12345`, []],
    [`${POUND}  12345`, []],
    ["PO 123456", []],
    ["PO 12345.50", []],
    ["PO 1234567", []],
    ["PO 012345", []],
    ["PO 1.12345", []],
    ["PO 12345.0", []],
    ["PO 12345.", [lab("12345")]],
    ["see 12345.", [bare("12345")]],
    ["12345. Next", [bare("12345")]],
    ["total $12345 for PO 12346", [lab("12346")]],
    ["12345 USD", [bare("12345")]],
  ]);
});

describe("C7: duplicates collapse", () => {
  table([
    ["PO 12345 PO 12345", [lab("12345")]],
    ["12345 and 12345", [bare("12345")]],
    ["PO 12345 and 12345 and P.O. 12345-1", [lab("12345")]],
    ["12345 then PO 12345", [lab("12345")]],
    ["12345-1 and 12345-2", [bare("12345")]],
    ["PO 12346, 12345, PO 12345", [lab("12346"), lab("12345")]],
    ["12345 12346 PO 12345", [lab("12345"), bare("12346")]],
  ]);
});

describe("C8: different POs are separate", () => {
  table([
    ["PO 12345 and PO 12346", [lab("12345"), lab("12346")]],
    ["PO 12345, 12346", [lab("12345"), bare("12346")]],
    ["POs 12345, 12346", [bare("12345"), bare("12346")]],
    ["12346 and PO 12345", [bare("12346"), lab("12345")]],
  ]);
});

describe("C9: several formats", () => {
  const both = [F5, F6];
  it("C9: a 6-digit labelled number uses the 6-digit prefix", () => {
    expect(findPoNumbers("PO 123456", both)).toEqual([
      { number: "P-123456", kind: "labelled" },
    ]);
  });
  it("C9: a 5-digit labelled number uses the 5-digit prefix", () => {
    expect(findPoNumbers("PO 12345", both)).toEqual([lab("12345")]);
  });
  it("C9: a bare 6-digit run is read only by the 6-digit format", () => {
    expect(findPoNumbers("123456", both)).toEqual([
      { number: "P-123456", kind: "bare" },
    ]);
  });
  it("C9: a 5-digit run is never the start of a 6-digit PO", () => {
    expect(findPoNumbers("12345", [F6])).toEqual([]);
    expect(findPoNumbers("PO 12345", [F6])).toEqual([]);
  });
  it("C9: a mix keeps first-appearance order", () => {
    expect(findPoNumbers("PO 123456 and 12345", both)).toEqual([
      { number: "P-123456", kind: "labelled" },
      bare("12345"),
    ]);
  });
  it("C9: format order does not change the result", () => {
    const text = "PO 12345 / PO 123456";
    expect(findPoNumbers(text, [F6, F5])).toEqual(findPoNumbers(text, both));
  });
  it("C9: the same canonical number from two formats is returned once", () => {
    const ref: PoFormat = {
      digits: 5,
      labels: ["REF"],
      canonicalPrefix: "PO-",
    };
    expect(findPoNumbers("REF 12345", [F5, ref])).toEqual([lab("12345")]);
    expect(findPoNumbers("PO 12345 REF 12345", [F5, ref])).toEqual([
      lab("12345"),
    ]);
    expect(findPoNumbers("12345", [F5, ref])).toEqual([bare("12345")]);
  });
  it("C9: labelled in one format wins over bare in the other", () => {
    const ref: PoFormat = {
      digits: 5,
      labels: ["REF"],
      canonicalPrefix: "PO-",
    };
    expect(findPoNumbers("REF 12345", [F5, ref])).toEqual([lab("12345")]);
  });
});

describe("C10: labels are literal text", () => {
  const dots: PoFormat = {
    digits: 5,
    labels: ["P.O."],
    canonicalPrefix: "PO-",
  };
  it.each([
    ["PXOX 12345", [bare("12345")]],
    ["PXOX12345", [bare("12345")]],
    ["P.O. 12345", [lab("12345")]],
  ] as [string, Found[]][])("C10: P.O. against %j", (text, expected) => {
    expect(findPoNumbers(text, [dots])).toEqual(expected);
  });

  it.each([
    ["P+O", "P+O 12345", [lab("12345")]],
    ["P+O", "PPO 12345", [bare("12345")]],
    ["(PO", " (PO 12345", [lab("12345")]],
    ["(PO", " PO 12345", [bare("12345")]],
    ["PO*", "PO* 12345", [lab("12345")]],
    ["PO*", "POOO 12345", [bare("12345")]],
    ["[PO]", " [PO] 12345", [lab("12345")]],
    ["[PO]", " P 12345", [bare("12345")]],
    ["PO\\", "PO\\ 12345", [lab("12345")]],
    ["PO\\", "PO 12345", [bare("12345")]],
    ["PO?", "PO? 12345", [lab("12345")]],
    ["PO?", "P 12345", [bare("12345")]],
    ["PO?", "PO 12345", [bare("12345")]],
    [".*", "abc 12345", [bare("12345")]],
    ["a|b", "a 12345", [bare("12345")]],
    ["a|b", "a|b 12345", [lab("12345")]],
  ] as [string, string, Found[]][])(
    "C10: label %j against %j",
    (label, text, expected) => {
      const f: PoFormat = {
        digits: 5,
        labels: [label],
        canonicalPrefix: "PO-",
      };
      expect(findPoNumbers(text, [f])).toEqual(expected);
    },
  );
});

describe("C11: nothing to find", () => {
  table([
    ["", []],
    [" ", []],
    ["\n\t", []],
    ["hello world", []],
    ["no numbers here", []],
    ["call 555-1234", []],
    ["PO", []],
  ]);
});

describe("C12: invalid configuration throws RangeError", () => {
  const ok = F5;
  const bad: [string, PoFormat[]][] = [
    ["empty formats", []],
    ["digits 0", [{ ...ok, digits: 0 }]],
    ["digits negative", [{ ...ok, digits: -5 }]],
    ["digits fractional", [{ ...ok, digits: 5.5 }]],
    ["digits NaN", [{ ...ok, digits: Number.NaN }]],
    ["digits Infinity", [{ ...ok, digits: Number.POSITIVE_INFINITY }]],
    ["empty labels list", [{ ...ok, labels: [] }]],
    ["empty label", [{ ...ok, labels: [""] }]],
    ["blank label", [{ ...ok, labels: ["   "] }]],
    ["tab-only label", [{ ...ok, labels: ["\t"] }]],
    ["one good label, one empty", [{ ...ok, labels: ["PO", ""] }]],
    ["empty canonicalPrefix", [{ ...ok, canonicalPrefix: "" }]],
    ["second format invalid", [ok, { ...F6, digits: 0 }]],
  ];
  it.each(bad)("C12: %s throws on text", (_name, formats) => {
    expect(() => findPoNumbers("PO 12345", formats)).toThrow(RangeError);
  });
  it.each(bad)("C12: %s throws on empty text", (_name, formats) => {
    expect(() => findPoNumbers("", formats)).toThrow(RangeError);
  });
});

describe("C13: pure and deterministic", () => {
  const deepFreeze = <T extends object>(o: T): T => {
    for (const v of Object.values(o)) {
      if (typeof v === "object" && v !== null) deepFreeze(v);
    }
    return Object.freeze(o);
  };

  it("C13: frozen formats are accepted and not mutated", () => {
    const formats = deepFreeze([
      { ...F5, labels: [...F5.labels] },
      { ...F6, labels: [...F6.labels] },
    ]);
    const snapshot = JSON.stringify(formats);
    const out = findPoNumbers("PO 12345 and PO 123456 and 99999", formats);
    expect(out).toEqual([
      lab("12345"),
      { number: "P-123456", kind: "labelled" },
      bare("99999"),
    ]);
    expect(JSON.stringify(formats)).toBe(snapshot);
  });

  it("C13: the same input gives the same output, repeatedly", () => {
    const text = "PO 12345, 12346, P.O. 12347-1, $12348, 12345";
    const first = findPoNumbers(text, [F5]);
    for (let i = 0; i < 5; i++) {
      expect(findPoNumbers(text, [F5])).toEqual(first);
    }
  });

  it("C13: results are fresh; editing one does not affect the next call", () => {
    const first = findPoNumbers("PO 12345", [F5]);
    const entry = first[0];
    if (entry === undefined) throw new Error("expected one result");
    entry.number = "tampered";
    first.push(bare("99999"));
    expect(findPoNumbers("PO 12345", [F5])).toEqual([lab("12345")]);
  });

  it("C13: a global-regex lastIndex does not leak between calls", () => {
    for (let i = 0; i < 3; i++) {
      expect(findPoNumbers("xx 12345 yy 12346", [F5])).toEqual([
        bare("12345"),
        bare("12346"),
      ]);
      expect(findPoNumbers("PO 12345", [F5])).toEqual([lab("12345")]);
    }
  });
});

describe("C14: hostile text finishes", () => {
  const N = 200_000;
  it("C14: 200,000 characters of repeated 'PO '", () => {
    expect(findPoNumbers("PO ".repeat(Math.ceil(N / 3)), [F5])).toEqual([]);
  });
  it("C14: 200,000 ones", () => {
    expect(findPoNumbers("1".repeat(N), [F5])).toEqual([]);
  });
  it("C14: repeated 'P.O. ' and 'Purchase ' and 'Purchase Order '", () => {
    expect(findPoNumbers("P.O. ".repeat(N / 5), [F5])).toEqual([]);
    expect(findPoNumbers("Purchase ".repeat(N / 9), [F5])).toEqual([]);
    expect(findPoNumbers("Purchase Order ".repeat(N / 15), [F5])).toEqual([]);
  });
  it("C14: a label followed by 200,000 spaces and nothing", () => {
    expect(findPoNumbers("PO" + " ".repeat(N), [F5])).toEqual([]);
    expect(findPoNumbers("PO" + " ".repeat(N) + "x", [F5])).toEqual([]);
  });
  it("C14: a label, 200,000 spaces, then a number", () => {
    expect(findPoNumbers("PO" + " ".repeat(N) + "12345", [F5])).toEqual([
      lab("12345"),
    ]);
  });
  it("C14: alternating digits and dots, and many distinct POs", () => {
    expect(findPoNumbers("1.".repeat(N / 2), [F5])).toEqual([]);
    const many = Array.from({ length: 20_000 }, (_, i) =>
      String(10000 + i),
    ).join(" ");
    expect(findPoNumbers(many, [F5])).toHaveLength(20_000);
  });
});

describe("C15: results satisfy the Reply foundPoNumbers schema", () => {
  const elementSchema = ReplySchema.shape.foundPoNumbers.element;
  const text = "PO 12345 and 12346 and PO 123456 and P.O. 12347-1";
  const found = findPoNumbers(text, [F5, F6]);

  it("C15: each element parses under the element schema", () => {
    expect(found).toHaveLength(4);
    for (const el of found) {
      expect(elementSchema.safeParse(el).success).toBe(true);
    }
  });

  it("C15: a Reply built with the result validates", () => {
    const reply = {
      id: "reply-1",
      sender: "sales@supplier.example",
      sentAt: "2027-03-15T12:00:00-07:00",
      subject: "Re: PO 12345",
      newMessage: text,
      attachmentsText: "",
      foundPoNumbers: found,
      forwarded: false,
      quoteRemoval: "clean",
      status: "pending",
    };
    expect(ReplySchema.safeParse(reply).success).toBe(true);
  });

  it("C15: an empty result validates as an empty array", () => {
    const empty = findPoNumbers("nothing here", [F5]);
    expect(ReplySchema.shape.foundPoNumbers.safeParse(empty).success).toBe(
      true,
    );
  });
});

const EN = String.fromCharCode(8211);
const EM = String.fromCharCode(8212);

describe("C16: separators after a label", () => {
  table(
    [
      "PO#: 12345",
      "PO #: 12345",
      "PO/12345",
      "PO / 12345",
      "PO:- 12345",
      "PO - 12345",
      `PO ${EN} 12345`,
      `PO${EN}12345`,
      `PO ${EM} 12345`,
      `PO${EM}12345`,
      "PO#-12345",
      "PO -: 12345",
      "PO #/ 12345",
      "PO # : - 12345",
      `PO:${EN}${EM}/#-12345`,
      `PO \t ${EN} \n ${EM} 12345`,
      "PO number: 12345",
      "PO No.: 12345",
      "PO Nr. - 12345",
      "P.O.#: 12345",
      "Purchase Order #: 12345",
    ].map((t) => [t, [lab("12345")]]),
  );
  table([
    ["PO.12345", [bare("12345")]],
    ["Re our PO. 12345 shipped", [bare("12345")]],
    ["PO. 12345", [bare("12345")]],
    ["PO.#12345", [bare("12345")]],
    ["PO:.12345", [bare("12345")]],
  ]);
});

describe("C17: the word between label and separator", () => {
  table(
    [
      "PO Nr. 12345",
      "PO num 12345",
      "PO num. #12345",
      "PO NR 12345",
      "PO No. 12345",
      "PO number: 12345",
      "PO NUM. 12345",
      "PO nr 12345",
      "PO Number #12345",
      "PO nr.: 12345",
      "PO num.-12345",
      "PO no#12345",
    ].map((t) => [t, [lab("12345")]]),
  );
  table([
    ["PO nothing 12345", [bare("12345")]],
    ["PO numbers 12345", [bare("12345")]],
    ["PO nrx 12345", [bare("12345")]],
    ["PO nox 12345", [bare("12345")]],
    ["PO numx 12345", [bare("12345")]],
    ["PO number1 12345", [bare("12345")]],
  ]);
});

describe("C18: labels with edge whitespace are invalid", () => {
  const badLabels = [
    " PO",
    "PO ",
    "\tPO",
    "PO\t",
    "\nPO",
    "PO\n",
    " PO ",
    "  ",
  ];
  const withLabel = (label: string): PoFormat[] => [{ ...F5, labels: [label] }];
  it.each(badLabels)("C18: label %j throws on empty text", (label) => {
    expect(() => findPoNumbers("", withLabel(label))).toThrow(RangeError);
  });
  it.each(badLabels)("C18: label %j throws on non-empty text", (label) => {
    expect(() => findPoNumbers("PO 12345", withLabel(label))).toThrow(
      RangeError,
    );
  });
  it("C18: one bad label among good ones throws", () => {
    expect(() =>
      findPoNumbers("PO 12345", [{ ...F5, labels: ["PO", " P.O."] }]),
    ).toThrow(RangeError);
  });
  it("C18: 200,000 spaces with label PO stays linear", () => {
    expect(
      findPoNumbers(" ".repeat(200_000), [{ ...F5, labels: ["PO"] }]),
    ).toEqual([]);
  });
});

describe("C22: canonicalPrefix must not contain a digit", () => {
  const ARABIC_INDIC_ONE = String.fromCharCode(0x0661);
  const FULLWIDTH_TWO = String.fromCharCode(0xff12);
  const DEVANAGARI_SIX = String.fromCharCode(0x096c);
  const bad: [string, string][] = [
    ["ASCII digit at the end", "PO2-"],
    ["ASCII digit in the middle", "PO26-"],
    ["ASCII digit at the start", "2PO-"],
    ["digits only", "26"],
    ["Arabic-Indic digit", `PO${ARABIC_INDIC_ONE}-`],
    ["fullwidth digit", `PO${FULLWIDTH_TWO}-`],
    ["Devanagari digit", `${DEVANAGARI_SIX}PO-`],
  ];
  it.each(bad)("C22: %s throws RangeError", (_name, canonicalPrefix) => {
    const formats: PoFormat[] = [{ ...F5, canonicalPrefix }];
    expect(() => findPoNumbers("PO 12345", formats)).toThrow(RangeError);
    expect(() => findPoNumbers("", formats)).toThrow(RangeError);
  });
  it("C22: a digit in the second format's prefix throws", () => {
    const formats: PoFormat[] = [F5, { ...F6, canonicalPrefix: "P6-" }];
    expect(() => findPoNumbers("PO 12345", formats)).toThrow(RangeError);
  });
  it.each(["PO-", "P-", "ORDER_", "x", "PO "])(
    "C22: digit-free prefix %j still works",
    (canonicalPrefix) => {
      expect(findPoNumbers("PO 12345", [{ ...F5, canonicalPrefix }])).toEqual([
        { number: `${canonicalPrefix}12345`, kind: "labelled" },
      ]);
    },
  );
});

import type { Supplier } from "@mrp/schemas";

export type SenderMatch =
  | { status: "matched"; supplierId: string; via: "address" | "domain" }
  | {
      status: "unmatched";
      reason: "no_sender" | "invalid_sender" | "no_supplier";
    }
  | { status: "ambiguous"; supplierIds: string[] };

// Anything outside 0x21-0x7E (checked before lowercasing, which would fold
// compatibility characters such as the Kelvin sign into ASCII).
const NON_PRINTABLE_ASCII = new RegExp("[^!-~]");

const normalize = (value: string): string => value.trim().toLowerCase();

function index(
  suppliers: Supplier[],
  pick: (s: Supplier) => string[],
): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>();
  for (const supplier of suppliers) {
    for (const raw of pick(supplier)) {
      const key = normalize(raw);
      let ids = map.get(key);
      if (!ids) {
        ids = new Set();
        map.set(key, ids);
      }
      ids.add(supplier.id);
    }
  }
  return map;
}

function resolve(
  ids: Set<string> | undefined,
  via: "address" | "domain",
): SenderMatch | null {
  if (!ids || ids.size === 0) return null;
  if (ids.size === 1) {
    for (const supplierId of ids) return { status: "matched", supplierId, via };
  }
  return { status: "ambiguous", supplierIds: [...ids].sort() };
}

export function matchSender(
  sender: string | null,
  suppliers: Supplier[],
): SenderMatch {
  if (sender === null) return { status: "unmatched", reason: "no_sender" };
  const trimmed = sender.trim();
  if (NON_PRINTABLE_ASCII.test(trimmed)) {
    return { status: "unmatched", reason: "invalid_sender" };
  }
  const address = normalize(trimmed);
  const parts = address.split("@");
  const [local, domain] = parts;
  if (parts.length !== 2 || !local || !domain || /[<>]/.test(address)) {
    return { status: "unmatched", reason: "invalid_sender" };
  }
  const byAddress = resolve(
    index(suppliers, (s) => s.emailAddresses).get(address),
    "address",
  );
  if (byAddress) return byAddress;
  const byDomain = resolve(
    index(suppliers, (s) => s.emailDomains).get(domain),
    "domain",
  );
  return byDomain ?? { status: "unmatched", reason: "no_supplier" };
}

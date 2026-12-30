// Round LM-C317: steps that say with every one of them where they belong.
//
//   com.acme.sales.order.placed.v1        ORDER_STATUS_IN_TRANSIT        com.acme.events.OrderPlacedEvent
//   com.acme.billing.payment.declined.v1  ORDER_STATUS_DELIVERED         com.acme.events.OrderShippedEvent
//
// Message buses (CloudEvents, Kafka, EventBridge), a program's classes and the constants of a database name their events so. The map
// had boxes of "com.acme.billing.payme…" and every sentence two such names in it. What all of them share says nothing about a step, nor does
// the version of its form or the service it came from where its other words tell it apart: they read "Order placed", "In transit".

/** How the steps of a column are read: what stands between their parts, how many of these all share, and how many more say too little. */
export interface Beginnings { by: "." | "/" | ":" | "_"; shared: readonly string[]; more: number; /** Each ends in "Event" or "Message". */ event?: true }

const PART = String.raw`[\p{L}\p{N}$-]`, VERSION = /^v\d+$/i, SAYS_EVENT = /(?<=.)(?:Event|Message|_event|_message)$/;
const PATHS: readonly (readonly [Beginnings["by"], RegExp])[] = [
  [".", new RegExp(`^(?:${PART}|_)+(?:\\.(?:${PART}|_)+)+$`, "u")], ["/", new RegExp(`^(?:${PART}|_)+(?:/(?:${PART}|_)+)+$`, "u")], [":", new RegExp(`^(?:${PART}|_)+(?::(?:${PART}|_)+)+$`, "u")],
  // A constant: in capitals throughout.
  ["_", /^\p{Lu}[\p{Lu}\p{N}]*(?:_[\p{Lu}\p{N}]+)+$/u],
];
/** Different steps a column has at least and at most; parts that must be left out for it to be worth another name. */
const FEWEST = 3, MOST = 200, LEFT_OUT = 2;

const partsOf = (value: string, by: Beginnings["by"]) => { const parts = value.split(by), own = parts.filter((part) => !VERSION.test(part)); return own.length ? own : parts; };

/** The words of a name as programs write it: "OrderPlaced", "payment_failed" and "SKU-created". */
function inWords(parts: readonly string[], capitals: boolean): string {
  const words = parts.join(" ").replace(/(\p{Ll}|\p{N})(?=\p{Lu})/gu, "$1 ").replace(/(\p{Lu})(?=\p{Lu}\p{Ll})/gu, "$1 ").split(/[\s_-]+/).filter(Boolean)
    // An abbreviation stays one ("SKU created"), where not everything is in capitals.
    .map((word) => !capitals && word.length > 1 && word === word.toUpperCase() ? word : word.toLowerCase()).join(" ");
  return words.replace(/^\p{Ll}/u, (first) => first.toUpperCase());
}

/** A step by what tells it apart; as it stands where it does not begin like the others. */
export function withoutBeginning(value: string, { by, shared, more, event }: Beginnings): string {
  const text = value.trim(), parts = partsOf(text, by);
  if (!text || parts.length <= shared.length || shared.some((part, at) => parts[at] !== part) || !PATHS.find(([own]) => own === by)![1].test(text)) return text;
  const left = parts.slice(shared.length), own = left.slice(Math.min(more, left.length - 1));
  if (event) own[own.length - 1] = own[own.length - 1].replace(SAYS_EVENT, "");
  return inWords(own, by === "_") || text;
}

/** How different steps are read that all begin alike; null where they do not, or where two would then be called the same. */
export function sharedBeginnings(values: readonly string[]): Beginnings | null {
  const texts = [...new Set(values.map((value) => value.trim()).filter(Boolean))];
  if (texts.length < FEWEST || texts.length > MOST) return null;
  const by = PATHS.find(([, form]) => texts.every((text) => form.test(text)))?.[0];
  if (by === undefined) return null;
  const all = texts.map((text) => partsOf(text, by)), shortest = Math.min(...all.map((parts) => parts.length));
  let same = 0;
  while (same < shortest - 1 && all.every((parts) => parts[same] === all[0][same])) same++;
  const shared = all[0].slice(0, same), event = all.every((parts) => SAYS_EVENT.test(parts[parts.length - 1])), versions = texts.some((text) => text.split(by).some((part) => VERSION.test(part)));
  if (same < LEFT_OUT && !(versions && by !== "_")) return null;
  // Those that differ in their version alone are one step.
  const different = new Set(all.map((parts) => parts.join(by))).size, tellApart = (reading: Beginnings) => new Set(texts.map((text) => withoutBeginning(text, reading))).size === different;
  let best: Beginnings = { by, shared, more: 0, ...(event ? { event } : {}) };
  if (different < 2 || !tellApart(best)) return null;
  // The service an event comes from, where two parts or more are left without it: "sales.order.placed" is "Order placed".
  for (let more = 1; by !== "_" && more <= shortest - same - 2; more++) { const next = { ...best, more }; if (!tellApart(next)) break; best = next; }
  return best;
}

// Round LM-C333: steps that name where they lead, one of a few places.
//
//   Colis expédié de Roissy vers Lyon      →  Colis expédié de Roissy    (Lyon)
//   Colis arrivé à l’agence de Lyon        →  Colis arrivé à l’agence    (Lyon)
//   Colis arrivé à l’agence de Marseille   →  Colis arrivé à l’agence    (Marseille)
//
// A carrier's tracking names the depot of each parcel in its texts. Many such texts have been read without what changes in them since
// round LM-C89, but with six depots they are too few to be told from steps by their number: the map had six ways side by side, the usual
// one was that of the largest depot, and that parcels lie four days at one of them was told as a wait after a step only its parcels have.
import { runState } from "./csv-run-states";

const TOWARDS = "to|from|at|in|into|via|for|of|by|nach|von|bei|aus|für|über|an|durch|à|de|vers|pour|chez|depuis|du|des|au|en|par|a|hacia|desde|para|por|em|no|na|do|da|di|per|verso|naar|van|bij|voor|z|w|od|przez|till|til|från|fra";
/** A name after such a word, with the region it lies in: "Lyon", "Belo Horizonte - MG", "Frankfurt am Main, DE". */
const PLACE = new RegExp(`(?<=\\p{L}.*\\s(?:${TOWARDS})\\s+)(?<![\\p{L}\\d])\\p{Lu}[\\p{L}'’.]+(?:-\\p{Lu}[\\p{L}'’]+)*(?:\\s+(?:(?:am|an der|do|da|de|del|di|la|le|sur|sous|upon|on)\\s+)?\\p{Lu}[\\p{L}'’]+)*(?:\\s?(?:-|,|/)\\s?\\p{Lu}{2,3}(?!\\p{L})|\\s?\\(\\p{Lu}{2,3}\\))?`, "gu");
const HOLE = "…";
/** Columns that say where something is or who has it: what they hold may stand in a step's text. */
const PLACE_COLUMN = /(^|[^a-z])(?:unit|office|agency|depot|branch|city|town|place|location|site|region|hub|station|terminal|warehouse|facility|destination|origin|carrier|courier|supplier|customer|lieu|ville|agence|entrepot|ort|stadt|standort|filiale|niederlassung|lager|unidade|cidade|local|uf|agencia|ciudad|lugar|oficina|centro|sede|citta|luogo|plaats|vestiging|miasto|oddzial|miejsce)(?:$|[^a-z])/;
/** What a text says came of a case ("Moved to Approved") is no place. */
const OUTCOME = /^(?:approved|rejected|accepted|declined|closed|open|resolved|won|lost|paid|review|testing|draft|new|\p{L}+ed)$/iu;
/** Names a place in a text has at least, how many texts are looked at, and the part of the names and of the cases that must agree. */
const NAMES = 3, MOST_TEXTS = 400, MOST = 0.6, ONE_EACH = 0.95;

const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
/** The name without its region. */
const core = (name: string) => name.replace(/\s?(?:-|,|\/)\s?\p{Lu}{2,3}$|\s?\(\p{Lu}{2,3}\)$/u, "");

/** Each text with the step it is read as and the place it names; null where the texts name none, or other things. */
export function placesInTexts(texts: Iterable<string>, names: readonly string[], rows: readonly (readonly string[])[], columns: { id: number; step: number }): Map<string, [step: string, place: string]> | null {
  const all = [...texts];
  if (all.length > MOST_TEXTS || all.length < NAMES + 1 || columns.id < 0) return null;
  const holes = new Map<string, Map<string, string>>();
  for (const text of all) for (const found of text.matchAll(PLACE)) {
    const hole = `${text.slice(0, found.index)}${HOLE}${text.slice(found.index + found[0].length)}`, named = holes.get(hole) ?? new Map<string, string>();
    named.set(text, found[0]);
    holes.set(hole, named);
  }
  const many = [...holes].filter(([, named]) => named.size >= NAMES && ![...named.values()].some((name) => runState(name) !== null || OUTCOME.test(name)));
  if (!many.length) return null;
  const beside = names.map((name, at) => at !== columns.step && at !== columns.id && PLACE_COLUMN.test(plain(name)) ? new Set(rows.map((row) => plain(row[at] ?? ""))) : null).filter((values) => values !== null).map((values) => [...values].map((value) => ` ${value.replace(/[^\p{L}\d]+/gu, " ")} `));
  const read = new Map<string, [string, string]>(), steps = new Set(all);
  for (const [hole, named] of many) {
    // The same places stand in another text too ("arrivé à l’agence de Lyon"), or in a column of places.
    const cores = [...named.values()].map((name) => plain(core(name))), known = (has: (name: string) => boolean) => cores.filter(has).length >= Math.max(NAMES, MOST * cores.length);
    const elsewhere = many.some(([other, its]) => other !== hole && ![...its.keys()].some((text) => named.has(text)) && known((name) => [...its.values()].some((one) => plain(core(one)) === name)));
    if (!elsewhere && !beside.some((values) => known((name) => values.some((value) => value.includes(` ${name.replace(/[^\p{L}\d]+/gu, " ")} `))))) continue;
    // A case goes to one of them. One that is moved from place to place has as many steps.
    const goes = new Map<string, Set<string>>();
    for (const row of rows) { const name = named.get((row[columns.step] ?? "").trim()), id = row[columns.id] ?? ""; if (name !== undefined) goes.set(id, (goes.get(id) ?? new Set()).add(name)); }
    if (goes.size < NAMES || [...goes.values()].filter((own) => own.size === 1).length < ONE_EACH * goes.size) continue;
    const short = hole.replace(new RegExp(`\\s+(?:${TOWARDS})\\s+${HOLE}\\.?$`, "u"), ""), step = steps.has(short) ? hole : short;
    steps.add(step);
    for (const [text, name] of named) if (!read.has(text)) read.set(text, [step, name]);
  }
  return read.size ? read : null;
}

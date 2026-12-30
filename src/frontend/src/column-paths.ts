// Round LM-C170: columns named by a path. A nested JSON export has "order.totals.grandTotal" and "customer.address.country",
// and so has a table made of one (pandas' json_normalize, Kibana, mongoexport); every sentence, table, menu and download said
// the whole path. The log opens with the part of it that tells the column apart: "grandTotal", "customer country".
// The columns are guessed, picked and remembered by the names of the file; only the log itself has the short ones.
import {csvHeaderLine, csvHeaderNames} from "./app-logic";
import {fileWithHeader} from "./csv-headerless";
import {jsonTableNote} from "./json-table";

const SEGMENT = /^[\p{L}_$@][\p{L}\p{N}_$@-]*$/u;
/** Parts of a path that only hold others, and say nothing about them. */
const HOLDER = /^(?:_?source|address|adresse|attributes?|attrs?|body|content|contents|custom_?fields?|data|details?|document|embedded|_embedded|entity|event|extensions?|extra|fields?|info|item|meta|metadata|node|object|params?|parameters|payload|props|properties|record|resource|resources|result|root|summary|totals?|values?|\$?date|\$oid)$/i;
/** Two words of which the second says so: "DynamicProperties", "SpecificContent". */
const BAG = /^\p{Lu}\p{Ll}+(?:Properties|Content|Fields|Attributes)$/u;
/** Names the readers take for a role of their own: a column must not come by one through being shortened. */
const TAKEN = /^(?:case[ _]?id|activity|timestamp|start[ _]?timestamp|end[ _]?timestamp|resource|lifecycle|cost|variant)$/i;

/** Two words that say no more than one: whose name it is comes with them. */
const PLAIN = /^(?:display|full|first|last|short|long|user|file)[_-]?name$|^(?:created|updated|changed|modified|started|ended|completed)[_-]?(?:at|on|by|date|time)$/i;

/** The words of a name: "grandTotal", "grand_total" and "grand-total" are two. */
const wordsIn = (name: string) => name.replace(/(\p{Ll}|\p{N})(\p{Lu})/gu, "$1 $2").split(/[\s_-]+/).filter(Boolean).length;

/** The parts of a path, or null for a name that is none ("Amount (excl. VAT)", "3.5", "v1.2"). */
function pathOf(name: string, json: boolean): string[] | null {
  const parts = name.split(".");
  if (parts.length < 2 || !parts.every((part) => SEGMENT.test(part))) return null;
  // R writes "Order.Date" for "Order Date": only names as programs give them are paths in a table that was no JSON.
  // Round LM-C316: but for a robot's "DynamicProperties.Amount" and an audit's "SpecificContent.Item", whose first part only holds others.
  return json || BAG.test(parts[0]) || parts.every((part) => !/^\p{Lu}/u.test(part)) ? parts : null;
}

/**
 * The names of a log's columns, a short one for each that is a path. A last part of two words tells enough ("grandTotal");
 * one of a single word ("name", "country") comes with what it is of. Two that would be alike, or like another column, get
 * more of their paths until they are not.
 */
export function shortColumnNames(names: readonly string[], json = false): string[] {
  const held = names.map((name) => {
    const prefix = name.startsWith("case:") ? "case:" : "", path = pathOf(name.slice(prefix.length), json);
    // Round LM-C319: Disco writes "(case) Region" for what it keeps of the whole case.
    const ofCase = path ? undefined : /^\(case\) (\S.*)$/iu.exec(name)?.[1];
    if (ofCase && !TAKEN.test(ofCase)) return { prefix: "", ways: [ofCase] };
    if (!path) return null;
    // Round LM-C317: "properties.$browser" is how Mixpanel and PostHog mark what they add themselves: "browser".
    const last = path[path.length - 1].replace(/^\$(?=\p{L})/u, ""), over = path.slice(0, -1), telling = over.filter((part) => !HOLDER.test(part) && !BAG.test(part));
    const steps = [last, ...telling.map((_, at) => [...telling.slice(-1 - at), last].join(" ")), [...over, last].join(" ")];
    return { prefix, ways: steps.filter((way, at) => steps.indexOf(way) === at && !TAKEN.test(way) && (at > 0 || wordsIn(last) > 1 && !PLAIN.test(last) || !telling.length)) };
  });
  const at = names.map(() => 0);
  const named = (index: number) => { const own = held[index], way = own?.ways[at[index]]; return way === undefined ? names[index] : own!.prefix + way; };
  // "case:country" and "country" are one name in two places: they are told apart as two alike ones are.
  const plain = (name: string) => name.replace(/^case:/, "").toLowerCase();
  for (let again = true; again;) {
    again = false;
    const seen = new Map<string, number[]>();
    names.forEach((_, index) => { const key = plain(named(index)); seen.set(key, [...seen.get(key) ?? [], index]); });
    for (const same of seen.values()) if (same.length > 1) {
      // The one whose path has no more to say keeps its name; where none has, they go back to their whole paths.
      const longer = same.filter((index) => held[index] && at[index] + 1 < held[index]!.ways.length);
      for (const index of longer.length ? longer : same) if (held[index] && at[index] < held[index]!.ways.length) { at[index]++; again = true; }
    }
  }
  return names.map((_, index) => named(index));
}

/** The table with the short names in its header, and what each column is called now; null where none is a path. */
export async function fileWithShortNames(file: File, delimiter: string): Promise<{ file: File; named: ReadonlyMap<string, string> } | null> {
  const header = csvHeaderLine(await file.slice(0, 1 << 16).text());
  if (!header || !/\.|\(case\) /iu.test(header)) return null;
  const names = csvHeaderNames(header, delimiter), short = shortColumnNames(names, !!jsonTableNote(file));
  if (short.every((name, index) => name === names[index])) return null;
  return { file: await fileWithHeader(file, delimiter, short), named: new Map(names.map((name, index) => [name, short[index]])) };
}

const ROLES = ["caseColumn", "activityColumn", "timestampColumn", "resourceColumn", "lifecycleColumn"] as const;
type Roles = Partial<Record<(typeof ROLES)[number], string>>;

/** The columns chosen on the open log, by their names in the file it is opened from again: the short ones are only the log's. */
export function rolesInFile<T extends Roles>(roles: T, names: readonly string[], json: boolean): T {
  if (ROLES.every((role) => !roles[role] || names.includes(roles[role]!))) return roles;
  const short = shortColumnNames(names, json), out = { ...roles };
  for (const role of ROLES) { const name = out[role], at = name && !names.includes(name) ? short.indexOf(name) : -1; if (at >= 0) out[role] = names[at]; }
  return out;
}

/** The same columns by the names the log has for them. */
export const rolesNamed = <T extends Roles>(roles: T, named: ReadonlyMap<string, string>): T =>
  ({ ...roles, ...Object.fromEntries(ROLES.flatMap((role) => roles[role] && named.has(roles[role]!) ? [[role, named.get(roles[role]!)!]] : [])) });

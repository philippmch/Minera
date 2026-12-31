// Round LM-C99: histories that write a change into one text.
//
// Mantis says "Status" in one column and "new => assigned" in the next, Redmine and many home-made tools "Status changed
// from New to In Progress" or "Status: New → In Progress" in one. A history whose old and new values have columns of
// their own has opened with the states as its steps since round LM-C57; here every change was a step ("new => assigned"),
// or all of them were one ("Status"). The two values are read into columns of their own, and the rest goes as before.
// Mantis also numbers its notes ("Note Added: 0001234"), so each was a step no other case had, and OTRS (Znuny) packs what
// changed between percent signs ("%%new%%open%%"), so its cases had a "StateUpdate" but not to what.
import { changeLogColumns, fieldNamed } from "./csv-activity-join";
import { csvDataRows, csvHeaderLine, csvHeaderNames, csvRecords, delimiterForHeader } from "./app-logic";
import { fileRewrittenInPieces, forEachPieceOf } from "./csv-date-time";
import { inWords } from "./json-values";

const ARROW = /^(.*?)\s*(?:=>|->|→|⇒|➔|➜)\s*(.*)$/;
const NAMED_ARROW = /^\s*([^:=\n]{2,40}?)\s*:\s*(.*?)\s*(?:=>|->|→|⇒|➔|➜)\s*(.+?)\s*$/;
const IN_WORDS = /^\s*(?:changed\s+)?(.{2,40}?)\s+(?:(?:was |has been )?(?:changed|updated|set|moved)\s+from|geändert von|wurde von)\s+["“'„]?(.*?)["”'“]?\s+(?:to|auf|zu|in)\s+["“'„]?(.+?)["”'“]?(?:\s+geändert)?\.?\s*$/i;
/** Round LM-C333: the same of a status in other languages: "Zmiana statusu z "Nowe" na "Opłacone"" (a Polish shop's order log), "Statut modifié de Payée à Expédiée". */
const STATUS_WORDS: readonly [status: string, change: string, from: string, to: string][] = [
  ["status(?:u|em)?", "zmian[ay]|zmienion[yo]|zmieniono", "ze?", "na"], ["statut", "chang(?:é|ement)|modifi(?:é|cation)|passé|passage", "de", "à|en"], ["estado", "cambi(?:ado|ó|o)|modificad[oa]|actualizad[oa]", "de", "a"],
  ["stato", "cambi(?:ato|o)|modificat[oa]|modifica", "da", "a"], ["status|toestand", "gewijzigd|wijziging|veranderd|aangepast", "van", "naar|in"], ["status|estado|situação", "alterad[oa]|alteração|mudou|mudança|atualizad[oa]", "de", "para"],
  ["status|zustand", "geändert|gewechselt|änderung|wechsel|gesetzt", "von", "auf|zu|nach"], ["status", "ändrad|ändrats|endret|ændret|ändring", "från|fra", "till|til"],
];
const STATUS_IN_WORDS = STATUS_WORDS.map(([status, change, from, to]) => new RegExp(`^\\s*(?=[^"“„»]{0,60}(?:${status}))(?=[^"“„»]{0,60}(?:${change}))[^"“„»:]{4,60}?\\s(?:${from})\\s+["“„'«»]?(.+?)["”“'«»]?\\s+(?:${to})\\s+["“„'«»]?(.+?)["”“'«»]?(?:\\s+(?:geändert|gewechselt|gesetzt))?\\.?\\s*$`, "iu"));
/** Round LM-C109: "from New to Assigned", beside what was changed ("Status changed", Autotask's and many ticket histories). */
const FROM_TO = /^\s*(?:from\s+["“'„]?(.*?)["”'“]?\s+to|von\s+["“'„]?(.*?)["”'“]?\s+(?:auf|zu|nach)|van\s+["“'„]?(.*?)["”'“]?\s+naar|de\s+["“'„]?(.*?)["”'“]?\s+(?:a|à))\s+["“'„]?(.+?)["”'“]?\s*$/i;
/**
 * Round LM-C303: GLPI's history has the field in "Champ" and "Changement de Nouveau à En cours (Attribué)" in "Mise à jour", in the words of
 * whoever exports it, and among them "Ajout d'un lien avec un élément : T. Garnier (11)": each change was a step of its own.
 */
const SAYS_CHANGE = /^\s*(?:change|changement de|änderung von|cambiar|mudança de|modifica|wijzig|zmiana)\s["“]?(.*?)["”]?(?:\s(?:to|à|nach|a|para|con|in)(?=\s|$)|\s?na(?=\s))\s*["“]?(.*?)["”]?\s*$/i;
/** And the entry a ticket begins with there, which names no field. */
const ADDED = /^(?:add the item|ajouter l.élément|satz hinzugefügt|añadir el elemento|adicionar o item|aggiunta dell.elemento|item toege?voegd?en|dodany element)$/i;
const CHANGED = /chang|updat|modif|geändert|gewijzigd|status|state|stage/i;
/** The old and the new value of a text that says no more than that, beside `name`: "from Berlin to Hamburg" beside "Transported" is no change. */
const both = (text: string, name: string): [string, string] | null => {
  const arrow = ARROW.exec(text) ?? SAYS_CHANGE.exec(text), words = !arrow && CHANGED.test(name) ? FROM_TO.exec(text) : null;
  return arrow ? [arrow[1], arrow[2]] : words && [words.slice(1, 5).find((old) => old !== undefined) ?? "", words[5]];
};
/** "Status changed" and "Changed status" are about the status. */
const about = (name: string) => name.replace(/^(?:changed?|updated?|set)\s+(?:the\s+)?|\s+(?:(?:was |has been )?(?:changed?|updated?|modified)|geändert|gewijzigd)$/gi, "").trim() || name;
const FIELD = /^(?:field|feld|what|item|property|attribute|change type|type of change|action|champ|campo|veld|pole)(?:[ _-]?name)?$/i;
/** Round LM-C236: a history's "Activity" beside "Open → In progress", where it says that something changed (Autodesk's issues). */
const HAPPENED = /^(?:activity|event|entry)(?:[ _-]?(?:name|type))?$/i;
const OPENED = /^(?:(?:new|create|open)\s+(?:issue|ticket|case|bug|task|request|record)|(?:(?:issue|ticket|case|bug|task|request|record)\s+)?(?:created|opened|submitted|reported)|angelegt|erstellt|eröffnet)$/i;
const TYPE = /(?:^|[^a-z])(?:history|event|action)[ _-]?type(?:$|[^a-z])/i;

export type WrittenChanges =
  /** The field in one column, "old => new" in another. */
  | { kind: "beside"; field: number; change: number; column: string }
  /** "Field: old → new" or "Field changed from old to new" in one. */
  | { kind: "within"; change: number; column: string }
  /** OTRS's "%%new%%open%%" beside its kind of entry. */
  | { kind: "percent"; field: number; change: number; column: string };

/** Round LM-C131: "Stock levels reduced: Mug (#11) 45→44" (WooCommerce) counts pieces; no field had the value "Mug (#11) 45". */
const counts = (old: string, now: string) => /^\d+$/.test(now.trim()) && /\s\d+$/.test(old.trim()) && /\p{L}/u.test(old);
/** Round LM-C132: Rally writes "changed from [Defined] to [In-Progress]". */
const bare = (value: string) => value.trim().replace(/^\[([^[\]]*)\]$/, "$1");
const inOtherWords = (text: string): readonly string[] | null => { for (const words of STATUS_IN_WORDS) { const match = words.exec(text); if (match) return [match[0], "Status", match[1], match[2]]; } return null; };
const within = (text: string) => { const match = NAMED_ARROW.exec(text) ?? IN_WORDS.exec(text) ?? inOtherWords(text); return match && !counts(match[2], match[3]) && { field: match[1].trim(), old: bare(match[2]), now: bare(match[3]) } || null; };

/** Of the entries, the part that must be changes where each of them says that it is one; the others put somebody or a file to the case. */
const SAID_SO = 0.4;
/** What a state is called. */
const STATE = /^(?:status|state|stage|statut|état|estado|stato)$/i;

const SAYS_STATUS = /(?<!\p{L})(?:status\p{L}{0,2}|state|statut|estado|stato|zustand|situação)(?!\p{L})/iu;

/** Round LM-C329: which way something went: a charging station's messages go "CP->CS" or "CS->CP", a bus from one stop to the next. Nothing changed. */
const WHICH_WAY = /(?:^|[^a-z])(?:direction|richtung|sens|direccion|direzione|direcao|route|strecke|relation|leg|lane|od[ _-]?pair|from[ _-]?to)$/i;

/** How a table writes its changes, or null for one that has them in columns, or none. */
export function writtenChanges(names: readonly string[], rows: readonly string[][]): WrittenChanges | null {
  if (rows.length < 10 || changeLogColumns(names, rows)) return null;
  const cells = (at: number) => rows.map((row) => (row[at] ?? "").trim()).filter(Boolean);
  for (const [change, column] of names.entries()) {
    const texts = cells(change);
    if (WHICH_WAY.test(column.normalize("NFD").replace(/\p{M}/gu, "").trim())) continue;
    if (texts.length < Math.max(8, rows.length * 0.25)) continue;
    const type = names.findIndex((name) => TYPE.test(name));
    if (type >= 0 && type !== change && texts.filter((text) => /^%%/.test(text)).length >= texts.length * 0.6) return { kind: "percent", field: type, change, column };
    const beside = names.findIndex((name, at) => at !== change && FIELD.test(name.trim())), happened = beside >= 0 ? -1 : names.findIndex((name, at) => at !== change && HAPPENED.test(name.trim()));
    const field = happened >= 0 && rows.every((row) => !ARROW.test((row[change] ?? "").trim()) || CHANGED.test(row[happened] ?? "")) ? happened : beside, arrows = field < 0 ? 0 : rows.filter((row) => both((row[change] ?? "").trim(), row[field] ?? "")).length;
    if (field >= 0 && (arrows >= texts.length * 0.8 || arrows >= texts.length * SAID_SO && texts.filter((text) => SAYS_CHANGE.test(text)).length >= 0.9 * arrows)) {
      const fields = new Map<string, number>();
      for (const row of rows) if (both((row[change] ?? "").trim(), row[field] ?? "")) fields.set((row[field] ?? "").trim(), (fields.get((row[field] ?? "").trim()) ?? 0) + 1);
      if (!fields.has("") && fields.size <= Math.max(2, texts.length * 0.3)) return { kind: "beside", field, change, column };
    }
    const told = texts.map(within).filter((found) => found !== null);
    if (told.length >= texts.length * 0.5 && new Set(told.map((found) => found.field)).size <= Math.max(2, told.length * 0.2)) return { kind: "within", change, column };
  }
  return null;
}

/** An entry without what changes in it: "Note Added: 0001234" is "Note Added", and so is "File Added: scan.pdf" where the names after it differ. */
function entryNames(texts: Iterable<string>): (text: string) => string {
  const tails = new Map<string, Set<string>>();
  const parts = (text: string) => /^([^:]{3,40}?)\s*:\s*(.+)$/.exec(text);
  for (const text of texts) { const match = parts(text); if (match) { const known = tails.get(match[1]) ?? new Set<string>(); if (known.size < 4) known.add(match[2]); tails.set(match[1], known); } }
  return (text) => { const match = parts(text); return match && (/^#?\d+$/.test(match[2]) || (tails.get(match[1])?.size ?? 0) > 3) ? match[1] : text.replace(/\s*[:#]?\s*#?\d{3,}$/, "") || text; };
}

/** OTRS's kinds of entry with what they led to: "State: open", "Queue: Service". */
function otrsStep(type: string, text: string): string {
  const parts = text.split("%%").slice(1);
  if (/^StateUpdate$/i.test(type) && parts[1]) return `State: ${parts[1]}`;
  if (/^(?:SetPendingTime)$/i.test(type)) return "Set pending time";
  if (/^Move$/i.test(type) && parts[0]) return `Queue: ${parts[0]}`;
  if (/^PriorityUpdate$/i.test(type) && parts[2]) return `Priority: ${parts[2]}`;
  return inWords(type);
}

const cell = (value: string, delimiter: string) => value.includes(delimiter) || /["\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
const free = (names: readonly string[], ...wanted: string[]) => wanted.find((name) => !names.some((other) => other.trim().toLowerCase() === name.toLowerCase())) ?? `${wanted[0]} (2)`;

const read = new WeakMap<File, { found: WrittenChanges; example: [string, string] }>();
export function keepWrittenChanges(from: File, to: File): void { const found = read.get(from); if (found) read.set(to, found); }

/** The table with what changed in columns of their own, or null for one that needs none. */
export async function fileWithWrittenChanges(file: File, sample: string, truncated: boolean): Promise<File | null> {
  const header = csvHeaderLine(sample);
  if (!header) return null;
  const lines = csvDataRows(sample, truncated, 400), delimiter = delimiterForHeader(file.name, header, lines) ?? ",";
  const names = csvHeaderNames(header, delimiter), rows = lines.map((row) => csvHeaderNames(row, delimiter)), found = writtenChanges(names, rows);
  if (!found) return null;
  const texts = new Set<string>(), at = found.kind === "beside" ? found.field : found.change;
  if (found.kind !== "percent") await forEachPieceOf(file, (text) => { for (const record of csvRecords(text, false, Number.POSITIVE_INFINITY).slice(1)) if (texts.size < 200_000) texts.add((csvHeaderNames(record, delimiter)[at] ?? "").trim()); });
  // The entry that opened a case says so beside the states ("New Issue"): it is the first of them, or the time to the second is lost.
  const state = found.kind === "beside" ? rows.map((row) => both((row[found.change] ?? "").trim(), row[found.field] ?? "") ? about((row[found.field] ?? "").trim()) : "").find((name) => STATE.test(name)) : undefined;
  // GLPI's first entry says "Ajouter l'élément" and no state: it is the one that others leave and none comes to.
  const moves = found.kind !== "beside" || state === undefined ? [] : rows.flatMap((row) => { const name = (row[found.field] ?? "").trim(), match = both((row[found.change] ?? "").trim(), name); return match && about(name) === state ? [match] : []; });
  const left = moves.map(([from]) => from).filter((from) => from && !moves.some(([, to]) => to === from)), begins = left.sort((a, b) => left.filter((one) => one === b).length - left.filter((one) => one === a).length)[0];
  const entry = entryNames(texts), old = free(names, "Old value", "From"), now = free(names, "New value", "To"), fieldName = free(names, "Field", "Changed field");
  // Round LM-C333: "Order added with status "New"" is the first of the states that later entries change.
  const stated = found.kind !== "within" ? [] : [...texts].map(within).filter((told) => told && STATE.test(told.field)), firsts = [...new Set(stated.map((told) => told!.old).filter((value) => value.length > 1))].sort((a, b) => b.length - a.length);
  const opensAs = (text: string) => { const bareText = text.replace(/[\s"”“'«».]+$/u, ""); return SAYS_STATUS.test(text) ? firsts.find((value) => bareText.length > value.length && bareText.endsWith(value) && !/[\p{L}\d]/u.test(bareText[bareText.length - value.length - 1])) : undefined; };
  let example: [string, string] | null = null;
  const written = await fileRewrittenInPieces(file, (text) => csvRecords(text, false, Number.POSITIVE_INFINITY).map((record, row) => {
    const values = csvHeaderNames(record, delimiter);
    if (row > 0 && values.length === 1) return record;
    while (values.length < names.length) values.push("");
    const change = values[found.change].trim();
    if (found.kind === "percent") {
      if (row > 0) {
        const type = values[found.field].trim(), step = otrsStep(type, change);
        if (/^StateUpdate$/i.test(type)) example ??= [change, step];
        values[found.field] = step;
        values[found.change] = change.split("%%").filter(Boolean).join(", ");
      }
    } else if (row === 0) {
      if (found.kind === "within") values.push(fieldName, old, now); else { values[found.field] = fieldNamed(names[found.field]) ? names[found.field] : fieldName; values.push(old, now); }
    } else if (found.kind === "beside") {
      const match = both(change, values[found.field]);
      if (match && match[1]) example ??= [change, match[1]];
      const name = values[found.field].trim(), added = !match && !name && ADDED.test(change), opened = !match && state !== undefined && (OPENED.test(name) || added);
      values[found.field] = opened ? state : match ? about(name) : entry(name);
      values.push(match?.[0] ?? "", opened ? added ? begins ?? change : name : match?.[1] ?? "");
    } else {
      const told = within(change);
      if (told) example ??= [change, told.now];
      const first = told ? undefined : opensAs(change);
      values.push(...told ? [told.field, told.old, told.now] : first !== undefined ? [stated[0]!.field, "", first] : [entry(change), "", ""]);
    }
    return values.map((value) => cell(value, delimiter)).join(delimiter);
  }).join("\n") + "\n");
  read.set(written, { found, example: example ?? ["", ""] });
  return written;
}

/** What is said of a table read so, or null. */
export function writtenChangesText(file: File | null | undefined): string | null {
  const told = file && read.get(file);
  if (!told) return null;
  const { found, example: [from, to] } = told, short = (text: string) => text.length > 80 ? `${text.slice(0, 79)}…` : text;
  const such = from ? `: “${short(from)}” is “${short(to)}”` : "";
  return found.kind === "percent" ? `“${found.column}” packs what changed between percent signs, so each entry says what it led to${such}.`
    : `“${found.column}” writes the old and the new value in one text, so they are columns of their own${such}.`;
}

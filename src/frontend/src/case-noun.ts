// Round LM-C380: what one case is called. A report said "1,450 cases, half of them finish within 31 days" of building
// permits, and whoever was sent it, without ever having seen the log, had to work out what a case is. The name of the
// column the cases were read from mostly says it ("Application No." is an application), else the writer does; the report
// and its files then speak of applications wherever they said cases. What the log itself calls its steps, columns and
// values stays as it is.

import type { Report, ReportBlock, ReportSection, ReportText } from "./report";
import type { ReportPicture } from "./report-pictures";
import type { SheetTable, WorkbookCover } from "./sheet-export";
import { readStored, writeStored } from "./storage";

/** One of them and several: "application", "applications". */
export interface CaseNoun { one: string; many: string; }

/** Names of columns, without the word for an id, and what one of them is called. Only what can be nothing else: a "document" or a "number" may be anything. */
const KNOWN: Readonly<Record<string, string>> = {
  ...Object.fromEntries(("application applicant assignment audit batch bill booking call candidate car change claim complaint consignment container contract customer deal defect delivery dossier employee enquiry flight grant incident inquiry inspection invoice " +
    "issue job lead loan lot opportunity order package parcel passenger patient payment permit policy problem project proposal quote referral repair request reservation return sample session shipment student submission subscription survey task tender ticket transfer trip truck vehicle vessel visit voyage").split(" ").map((name) => [name, name])),
  "purchase order": "purchase order", "sales order": "sales order", "work order": "work order", "production order": "production order", "service request": "request", "change request": "change request", "support ticket": "ticket", "insurance claim": "claim", "loan application": "application", "pull request": "pull request", "purchase requisition": "requisition", requisition: "requisition", "credit note": "credit note", po: "purchase order", rma: "return", incidents: "incident",
  // The report is in English whatever the log's columns are called.
  auftrag: "order", bestellung: "order", antrag: "application", rechnung: "invoice", patienten: "patient", reklamation: "complaint", lieferung: "delivery", vertrag: "contract", schadenfall: "claim", schaden: "claim", anfrage: "request", bewerbung: "application", kunde: "customer", kunden: "customer", sendung: "shipment", projekt: "project",
  commande: "order", facture: "invoice", demande: "request", dossiers: "file", pedido: "order", factura: "invoice", solicitud: "request", ordine: "order", fattura: "invoice", bestelling: "order", factuur: "invoice", aanvraag: "application",
};
const ID_WORDS = /^(?:ids?|nos?|nr|num|number|numbers?|key|code|ref|reference|nummer|numero|número|numéro|name|text|value)$/u;

/** What the cases of a log are called, by the column they were read from; null where it does not say. */
export function guessedNoun(column: string | undefined): string | null {
  if (!column) return null;
  const words = column.replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2").toLowerCase().split(/[^\p{L}]+/u).filter(Boolean);
  while (words.length > 1 && ID_WORDS.test(words[words.length - 1])) words.pop();
  const name = words.join(" "), names = [name, name.replace(/s$/u, "")], stem = /^(.{4,})(?:nummer|nr|id)$/u.exec(name)?.[1];
  // "Auftragsnummer", "OrderNr", "Bestellnummer".
  if (stem) names.push(stem, stem.replace(/(?:s|n)$/u, ""), `${stem}ung`);
  const own = names.find((each) => Object.hasOwn(KNOWN, each));
  return own === undefined ? null : KNOWN[own];
}

const CONSONANT_Y = /[^aeiou]y$/iu, HISSING = /(?:s|x|z|ch|sh)$/iu;
const ODD: Readonly<Record<string, string>> = { person: "people", child: "children", man: "men", woman: "women" };
const plural = (one: string): string => {
  const odd = /\p{L}+$/u.exec(one)?.[0].toLowerCase();
  if (odd && Object.hasOwn(ODD, odd)) return one.slice(0, -odd.length) + ODD[odd];
  return CONSONANT_Y.test(one) ? `${one.slice(0, -1)}ies` : HISSING.test(one) ? `${one}es` : `${one}s`;
};
const singular = (many: string): string => {
  const odd = Object.entries(ODD).find(([, own]) => many.toLowerCase().endsWith(own) && !/\p{L}$/u.test(many.slice(0, -own.length)));
  if (odd) return many.slice(0, -odd[1].length) + odd[0];
  return /[^aeiou]ies$/iu.test(many) ? `${many.slice(0, -3)}y` : /(?:ss|x|z|ch|sh)es$/iu.test(many) ? many.slice(0, -2) : /[^siu]s$/iu.test(many) ? many.slice(0, -1) : many;
};

/** The noun as typed, one or several of them ("permit", "permits"), for both; null for "case" and where nothing was typed. */
export function nounFrom(typed: string | null | undefined): CaseNoun | null {
  const words = typed?.replace(/["“”<>]/gu, "").replace(/\s+/gu, " ").trim().slice(0, 40).replace(/^(?:an?|the) /iu, "") ?? "";
  if (!/\p{L}/u.test(words)) return null;
  // A sentence does not go on with a capital, unless the word is written in them: "RMA", "PO".
  const own = singular(/^\p{Lu}\p{Ll}/u.test(words) ? words.charAt(0).toLowerCase() + words.slice(1) : words);
  return own.toLowerCase() === "case" ? null : { one: own, many: plural(own) };
}

/** Whether "an" stands before it: by its sound, and by the letter's where it is read letter by letter. */
const vowel = (word: string) => /^\p{Lu}{2}/u.test(word) ? /^[AEFHILMNORSX]/u.test(word) : /^(?:[aeio]|u(?!n[ij]|s[aeiou]|t[ei])|hour|honou?r)/iu.test(word) && !/^(?:one|eu)/iu.test(word);
const raised = (word: string) => word.charAt(0).toLocaleUpperCase("en") + word.slice(1);
const escaped = (name: string) => name.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");

/** Writes a noun for "case" in a text; `names`: what the log calls its steps, columns and people, which stays. What stands in quotation marks does too. */
export function caseNamer(noun: CaseNoun, names: Iterable<string> = []): (text: string) => string {
  const kept = [...new Set(names)].filter((name) => /\bcases?\b/iu.test(name) && !/^cases?$/iu.test(name.trim())).sort((a, b) => b.length - a.length).map(escaped);
  const words = new RegExp(`“[^”]*”${kept.length ? `|(?<![\\p{L}\\p{N}])(?:${kept.join("|")})(?![\\p{L}\\p{N}])` : ""}|(?<![\\p{L}\\p{N}_:-])(?:(an?) )?(cases?)(?![\\p{L}\\p{N}_-]|:[\\p{L}])`, "giu");
  return (text) => /case/i.test(text) ? text.replace(words, (found: string, article: string | undefined, own: string | undefined) => {
    if (own === undefined) return found;
    const word = own.length > 4 ? noun.many : noun.one, said = own.startsWith("C") ? raised(word) : word;
    return article === undefined ? said : `${article.charAt(0)}${vowel(word) ? "n" : ""} ${said}`;
  }) : text;
}

/** What the app itself writes into a cell or beside a bar, and no step or value of a log: "All cases", "12 cases", "Cases with Ward “Old Town”", "…, as 25% of all cases do". */
const OWN_WORDS = /^(?:(?:all|other|the other|open|unfinished|finished) cases|[\d,]+ cases?|cases (?:with|that|by|through|where|whose|going|started|ending|without|in progress)|the cases that)(?![\p{L}])|\b(?:of all|of the|than most|in all) cases\b/iu;
const ownCell = (say: (text: string) => string) => (text: string) => OWN_WORDS.test(text) ? say(text) : text;

const pictureIn = (picture: ReportPicture, say: (text: string) => string): ReportPicture => {
  const cell = ownCell(say);
  return {
    ...picture, alt: say(picture.alt),
    svg: /case/i.test(picture.svg) ? picture.svg.replace(/(<text[^>]*>)([^<]*)/gu, (_, open: string, words: string) => open + cell(words)) : picture.svg,
    ...(picture.charts ? { charts: picture.charts.map((chart) => ({ ...chart, ...(chart.title ? { title: say(chart.title) } : {}), head: say(chart.head), names: chart.names.map(cell), series: chart.series.map((series) => ({ ...series, name: /^cases$/iu.test(series.name) ? say(series.name) : cell(series.name) })) })) } : {}),
  };
};
const runsIn = (text: readonly ReportText[], say: (text: string) => string): ReportText[] => text.map((run) => typeof run === "string" ? say(run) : { b: say(run.b) });

function blockIn(block: ReportBlock, say: (text: string) => string): ReportBlock {
  switch (block.kind) {
    case "text": return { ...block, text: runsIn(block.text, say) };
    case "subheading": return { ...block, text: say(block.text) };
    case "list": return { ...block, items: block.items.map((item) => runsIn(item, say)) };
    case "figures": return { ...block, items: block.items.map(({ value, label }) => ({ value, label: say(label) })) };
    case "table": return { ...block, columns: block.columns.map((column) => ({ ...column, header: say(column.header) })), rows: block.rows.map((row) => row.map(ownCell(say))) };
    case "picture": return { ...block, ...pictureIn(block, say) };
  }
}
export const sectionIn = (section: ReportSection, say: (text: string) => string): ReportSection => ({ ...section, title: say(section.title), blocks: section.blocks.map((block) => blockIn(block, say)) });

/** A report in the noun of its cases; its title and the notes are the writer's own words. */
export const reportIn = (report: Report, say: ((text: string) => string) | null): Report =>
  say ? { ...report, about: report.about.map((line) => runsIn(line, say)), sections: report.sections.map((section) => sectionIn(section, say)) } : report;

/** The same of the workbook behind it: its sheets and headings, and what the app writes into their cells. */
export function sheetIn<T extends SheetTable>(table: T, say: ((text: string) => string) | null): T {
  if (!say) return table;
  // Whole sentences of the app, and what it counts by.
  const cell = ownCell(say), told = table.columns.map(({ header }) => (table.name === "What changed" && header === "Finding") || (table.name === "Numbers by value" && header === "Compared"));
  return { ...table, name: say(table.name), ...(table.about ? { about: say(table.about) } : {}), columns: table.columns.map((column) => ({ ...column, header: say(column.header) })),
    rows: { *[Symbol.iterator]() { for (const row of table.rows) yield row.map((value, at) => typeof value !== "string" ? value : told[at] ? say(value) : cell(value)); } } };
}
export const coverIn = (cover: WorkbookCover, say: ((text: string) => string) | null): WorkbookCover =>
  say ? { ...cover, rows: cover.rows.map((row) => row.head === "Notes" ? row : { ...row, lines: row.lines.map(say) }) } : cover;

const KEY = "minera.caseNouns", MOST = 20;
const all = (): [column: string, noun: string][] => {
  try { const stored = JSON.parse(readStored(KEY) ?? "[]") as unknown; return Array.isArray(stored) ? stored.filter((own): own is [string, string] => Array.isArray(own) && own.length === 2 && own.every((part) => typeof part === "string")) : []; } catch { return []; }
};
/** What was typed for the cases of a column: the next export of a process is a file of another name, with the same columns. */
export const keptNoun = (column: string | undefined): string | null => column ? all().find(([name]) => name === column)?.[1] ?? null : null;
export function keepNoun(column: string | undefined, noun: string): void {
  if (column) writeStored(KEY, JSON.stringify([...all().filter(([name]) => name !== column), [column, noun]].slice(-MOST)));
}
/** What the cases read from a column are called: as typed for it, else as its name says; null for "case". */
export const nounOf = (column: string | undefined): CaseNoun | null => nounFrom(keptNoun(column) ?? guessedNoun(column));

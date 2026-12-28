// Round LM-C243: the report in a design of one's own. Slides and documents came in Minera's plain look, and whoever
// shows them at work had to move everything into the company's template. A PowerPoint or Word template (or any
// presentation or document made with it) is read here: its parts, how they refer to each other, and what a file
// written from it keeps. report-pptx.ts and report-docx.ts put the report into it.

import { indexedDbStore, type LastLogStore } from "./last-log";
import { archiveEntries, extractEntry } from "./zip-archive";
import { xmlEscape, zipBlob, type ZipPart } from "./sheet-export";

export type TemplateKind = "pptx" | "docx";

// --- a small XML tree: what is not touched is written back as it was read ------------------------

export interface XmlNode { name: string; attributes: string; children: (XmlNode | string)[]; }

export const localName = (name: string): string => name.slice(name.indexOf(":") + 1);
const TOKEN = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[[\s\S]*?\]\]>|<(\/?)([^\s/>!?]+)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>|[^<]+/g;

/** The root of an XML part. */
export function parseXml(text: string): XmlNode {
  const top: XmlNode = { name: "", attributes: "", children: [] }, open = [top];
  for (const [token, closing, name, attributes, empty] of text.matchAll(TOKEN)) {
    const last = open[open.length - 1];
    if (!name) { if (open.length > 1) last.children.push(token); continue; }
    if (closing) { if (open.length > 1) open.pop(); continue; }
    const node: XmlNode = { name, attributes, children: [] };
    last.children.push(node);
    if (!empty) open.push(node);
  }
  const root = top.children.find((child): child is XmlNode => typeof child !== "string");
  if (!root || open.length > 1) throw new Error("a part of the file is damaged");
  return root;
}
export const writeXml = (node: XmlNode | string): string => typeof node === "string" ? node
  : `<${node.name}${node.attributes.trimEnd()}${node.children.length ? `>${node.children.map(writeXml).join("")}</${node.name}>` : "/>"}`;
export const XML_HEAD = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n`;

const unescaped = (text: string) => text.replace(/&(?:#(\d+)|#x([\da-f]+)|(amp|lt|gt|quot|apos));/gi, (_, ten: string, hex: string, word: string) => ten ? String.fromCodePoint(Number(ten)) : hex ? String.fromCodePoint(parseInt(hex, 16)) : ({ amp: "&", lt: "<", gt: ">", quot: `"`, apos: "'" })[word.toLowerCase()]!);
/** An attribute by its name, with ("r:id") or without its prefix. */
export function attribute(node: XmlNode | null | undefined, name: string): string | undefined {
  if (!node) return undefined;
  for (const [, own, twice, once] of node.attributes.matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) if (own === name || !name.includes(":") && localName(own) === name && !own.startsWith("xmlns")) return unescaped(twice ?? once ?? "");
  return undefined;
}
/** The id of the relation a node names, whatever the prefix ("r:id", "r:embed"). */
export const relationOf = (node: XmlNode): string | undefined => /\s[^\s=:]+:id\s*=\s*["']([^"']*)["']/.exec(node.attributes)?.[1];
export const nodesOf = (node: XmlNode | null | undefined): XmlNode[] => (node?.children ?? []).filter((child): child is XmlNode => typeof child !== "string");
export const child = (node: XmlNode | null | undefined, ...path: string[]): XmlNode | null => path.reduce<XmlNode | null>((at, name) => nodesOf(at).find((own) => localName(own.name) === name) ?? null, node ?? null);
/** Every node of a name, however deep. */
export function* within(node: XmlNode | null | undefined, name: string): Generator<XmlNode> {
  for (const own of nodesOf(node)) { if (localName(own.name) === name) yield own; yield* within(own, name); }
}
export const textOf = (node: XmlNode | string): string => typeof node === "string" ? unescaped(node) : node.children.map(textOf).join("");
/** Leaves out the children `of` names. */
export const without = (node: XmlNode, of: (own: XmlNode) => boolean): void => { node.children = node.children.filter((own) => typeof own === "string" || !of(own)); };

// --- the file ------------------------------------------------------------------------------------

export interface Relation { id: string; type: string; target: string; external: boolean; }
/** A template: its parts by name ("ppt/presentation.xml"), as they lie in the file. */
export interface OfficeFile { name: string; kind: TemplateKind; main: string; parts: Map<string, Blob>; types: Map<string, string>; byEnding: Map<string, string>; }

const PROGRAM: Record<TemplateKind, string> = { pptx: "PowerPoint", docx: "Word" };
/** What to choose from in the browser's dialog. */
export const TEMPLATE_FILES = ".pptx,.potx,.pptm,.potm,.docx,.dotx,.docm,.dotm";
const LARGEST = 100 << 20;

const folder = (part: string) => part.slice(0, part.lastIndexOf("/") + 1);
export const relationsPart = (part: string): string => `${folder(part)}_rels/${part.slice(folder(part).length)}.rels`;
/** Where a relation of `part` leads: targets are written from its folder, or from the top. */
function resolved(part: string, target: string): string {
  const path = target.startsWith("/") ? [] : folder(part).split("/").filter(Boolean);
  for (const step of target.replace(/^\//, "").split("/")) if (step === "..") path.pop(); else if (step && step !== ".") path.push(step);
  return path.join("/");
}

export async function partText(file: OfficeFile, part: string): Promise<string> {
  const blob = file.parts.get(part);
  if (!blob) throw new Error("a part of the file is missing");
  return (await blob.text()).replace(/^\uFEFF/, "");
}
export const partXml = async (file: OfficeFile, part: string): Promise<XmlNode> => parseXml(await partText(file, part));
export async function relationsOf(file: Pick<OfficeFile, "parts">, part: string): Promise<Relation[]> {
  const blob = file.parts.get(relationsPart(part));
  if (!blob) return [];
  return nodesOf(parseXml((await blob.text()).replace(/^\uFEFF/, ""))).flatMap((own) => {
    const id = attribute(own, "Id"), type = attribute(own, "Type"), target = attribute(own, "Target"), external = attribute(own, "TargetMode") === "External";
    return id && type && target !== undefined ? [{ id, type, external, target: external ? target : resolved(part, target.replace(/#.*$/, "")) }] : [];
  });
}
/** "slideLayout" of ".../relationships/slideLayout". */
export const relationKind = (relation: Relation): string => relation.type.slice(relation.type.lastIndexOf("/") + 1);

export const relationsXml = (relations: readonly Relation[]): string =>
  `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${relations.map(({ id, type, target, external }) => `<Relationship Id="${xmlEscape(id)}" Type="${xmlEscape(type)}" Target="${xmlEscape(external ? target : `/${target}`)}"${external ? ` TargetMode="External"` : ""}/>`).join("")}</Relationships>`;

/** Reads a template's parts, or says in words why it cannot serve as one. */
export async function openOffice(file: File): Promise<OfficeFile> {
  const { name } = file, refuse = (why: string): never => { throw new Error(`“${name}” ${why}`); };
  if (file.size > LARGEST) refuse(`is larger than ${LARGEST >> 20} MB. Save a copy without its videos and pictures, and choose that.`);
  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  if (head[0] === 0xd0 && head[1] === 0xcf) refuse(/\.(ppt|pot|pps|doc|dot)$/i.test(name) ? `is in the old format of ${/\.(doc|dot)$/i.test(name) ? "Word" : "PowerPoint"}. Open it there, save it as ${/\.(doc|dot)$/i.test(name) ? ".docx" : ".pptx"}, and choose that.` : "is protected by a password. Save a copy without one, and choose that.");
  if (head[0] !== 0x50 || head[1] !== 0x4b) refuse("is no PowerPoint or Word file.");
  const parts = new Map<string, Blob>(), types = new Map<string, string>(), byEnding = new Map<string, string>();
  try { for (const entry of await archiveEntries(file)) parts.set(entry.path, await extractEntry(file, entry)); } catch { refuse("is damaged and could not be read."); }
  if (!parts.has("[Content_Types].xml")) refuse(/\.(odp|otp|odt|ott|key|pages)$/i.test(name) ? "is no PowerPoint or Word file. Save it as .pptx or .docx, and choose that." : "is no PowerPoint or Word file.");
  for (const own of nodesOf(await partXml({ parts } as OfficeFile, "[Content_Types].xml"))) {
    const type = attribute(own, "ContentType") ?? "";
    if (localName(own.name) === "Default") byEnding.set((attribute(own, "Extension") ?? "").toLowerCase(), type); else types.set((attribute(own, "PartName") ?? "").replace(/^\//, ""), type);
  }
  const main = (await relationsOf({ parts }, "")).find((relation) => relationKind(relation) === "officeDocument")?.target ?? "", type = types.get(main) ?? "";
  const kind = /presentationml|powerpoint/i.test(type) ? "pptx" : /wordprocessingml|ms-word/i.test(type) ? "docx" : null;
  if (!kind || !parts.has(main)) return refuse(/spreadsheetml|excel/i.test(type) ? "is an Excel workbook. Choose a PowerPoint or Word template." : "is no PowerPoint or Word file.");
  if (/purl\.oclc\.org\/ooxml/.test((await parts.get(main)!.slice(0, 4_096).text()))) refuse(`is saved as “Strict Open XML”. Save it as an ordinary .${kind} in ${PROGRAM[kind]}, and choose that.`);
  return { name, kind, main, parts, types, byEnding };
}

/** A part written anew, with what it refers to. */
export interface NewPart { data: string | Uint8Array; type?: string; relations?: Relation[]; }

const OF_ITS_OWN = new Set(["extended-properties", "thumbnail", "core-properties", "origin", "extensibility"]);
const CORE = "docProps/core.xml", CORE_TYPE = "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties";

/**
 * The file: the new parts, and of the template's own what they still lead to. Slides, pictures, macros and links of the
 * template that nothing of the report names are left out by that.
 * `follows` says which relations of a part of the template count.
 */
export async function writeOffice(file: OfficeFile, fresh: ReadonlyMap<string, NewPart>, title: string, type: string, follows: (part: string, relation: Relation) => Relation | null): Promise<Blob> {
  const now = new Date().toISOString().replace(/\.\d+Z$/, "Z"), written: ZipPart[] = [], seen = new Set<string>(), endings = new Map(file.byEnding), overrides = new Map<string, string>();
  const root: Relation[] = [...(await relationsOf(file, "")).filter((relation) => !relation.external && !OF_ITS_OWN.has(relationKind(relation)) && (relation.target === file.main || file.parts.has(relation.target))), { id: "mineraCore", type: CORE_TYPE, target: CORE, external: false }];
  endings.set("rels", "application/vnd.openxmlformats-package.relationships+xml"); endings.set("xml", "application/xml"); endings.set("png", "image/png");
  const queue = root.map(({ target }) => target);
  written.push({ name: "_rels/.rels", data: [relationsXml(root)] });
  while (queue.length) {
    const part = queue.shift()!;
    if (seen.has(part)) continue;
    seen.add(part);
    const own = fresh.get(part), blob = file.parts.get(part);
    if (part === CORE) {
      written.push({ name: part, data: [`${XML_HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xmlEscape(title)}</dc:title><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created></cp:coreProperties>`] });
      overrides.set(part, "application/vnd.openxmlformats-package.core-properties+xml");
      continue;
    }
    const relations = own?.relations ?? (await relationsOf(file, part)).flatMap((relation) => { const followed = follows(part, relation); return followed && (followed.external || fresh.has(followed.target) || file.parts.has(followed.target)) ? [followed] : []; });
    written.push({ name: part, data: [own ? own.data : new Uint8Array(await blob!.arrayBuffer())] });
    const told = part === file.main ? `${type}.main+xml` : own?.type ?? file.types.get(part);
    if (told) overrides.set(part, told);
    if (relations.length) written.push({ name: relationsPart(part), data: [relationsXml(relations)] });
    queue.push(...relations.filter((relation) => !relation.external).map((relation) => relation.target));
  }
  const kinds = `${XML_HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">${[...endings].map(([ending, own]) => `<Default Extension="${xmlEscape(ending)}" ContentType="${xmlEscape(own)}"/>`).join("")}${[...overrides].map(([part, own]) => `<Override PartName="/${xmlEscape(part)}" ContentType="${xmlEscape(own)}"/>`).join("")}</Types>`;
  return zipBlob([{ name: "[Content_Types].xml", data: [kinds] }, ...written], type);
}

// --- the templates kept in this browser ------------------------------------------------------------

export type Templates = Partial<Record<TemplateKind, File>>;
const KEY = (kind: TemplateKind) => `report-template-${kind}`;
let kept: Promise<Templates> | null = null, store: LastLogStore | null | undefined;
const storage = () => store === undefined ? store = indexedDbStore() : store;
/** For tests: where templates are kept. */
export function useTemplateStore(own: LastLogStore | null | undefined): void { store = own; kept = null; }

/** The templates chosen before, for every log. */
export function keptTemplates(): Promise<Templates> {
  return kept ??= (async () => {
    const templates: Templates = {};
    for (const kind of ["pptx", "docx"] as const) {
      const file = await storage()?.get(KEY(kind)).catch(() => undefined);
      if (file instanceof File) templates[kind] = file;
    }
    return templates;
  })();
}
/** Keeps a template (null: goes back to Minera's own look); without a store it holds until the page is closed. */
export async function keepTemplate(kind: TemplateKind, file: File | null): Promise<Templates> {
  const { [kind]: _, ...others } = await keptTemplates(), templates: Templates = file ? { ...others, [kind]: file } : others;
  kept = Promise.resolve(templates);
  await (file ? storage()?.put(KEY(kind), file) : storage()?.delete(KEY(kind)))?.catch(() => undefined);
  return templates;
}

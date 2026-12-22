// Round LM-C82: a plain XML export opens as a log.
//
// ERP and insurance systems, SQL Server ("FOR XML"), Access, mysqldump and many
// interfaces write tables and documents as XML of their own names. Such a
// file was handed to the XES reader, which found no traces in it. Its elements
// are read here into the records they stand for (an element that comes back is
// a list, one that holds text a field, an attribute a field), which then go
// the way of a JSON export: the list with the events is found, an order's
// history keeps the order's fields, lists with dates of their own are steps.
import { decodedMarkup, markupText } from "./markup-sheets";
import type { Slices } from "./slices";

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type JsonObject = { [key: string]: Json };

/** Above this an XML file is not read whole in the browser. */
export const XML_LIMIT = 256 << 20;

const PROLOG = /^\uFEFF?\s*(?:<\?[\s\S]*?\?>\s*|<!--[\s\S]*?-->\s*|<!DOCTYPE[^>[]*(?:\[[\s\S]*?\]\s*)?>\s*)*/i;
/** The name of an XML's first element, without its prefix; null for text that is no XML. */
export function xmlRoot(head: string): string | null {
  const start = head.slice(PROLOG.exec(head)?.[0].length ?? 0);
  return /^<(?:[\w.-]+:)?([A-Za-z_\u00c0-\uffff][\w.\-\u00c0-\uffff]*)[\s/>]/.exec(start)?.[1] ?? null;
}

/** Whether an XML's first bytes are of a format with a reader of its own (XES, MXML, OCEL, a workbook, a web page) or of a process model. */
export function isKnownXml(head: string): boolean {
  const root = xmlRoot(head);
  return root === null || /^(log|WorkflowLog|Workbook|html|svg)$/i.test(root) || isModelXml(head);
}
/** BPMN, PNML and process trees saved as ".xml". */
export const isModelXml = (head: string): boolean => {
  const root = xmlRoot(head);
  return /^(pnml|ptml)$/i.test(root ?? "") || root === "definitions" && /bpmn/i.test(head);
};

interface Element { name: string; fields: Array<[string, string]>; children: Element[]; text: string; }

/** A table whose name is an attribute (phpMyAdmin's and mysqldump's exports) goes by that name. */
const NAMED_TABLE = /^table(?:_data)?$/i;
/** What a dump says of its tables' columns, not of their rows. */
const STRUCTURE = /^(?:table_structure|schema|structure_schemas)$/i;
const local = (name: string) => name.slice(name.indexOf(":") + 1);

function openedElement(tag: string): Element {
  const space = tag.search(/[\s]/), whole = space < 0 ? tag : tag.slice(0, space), fields: Array<[string, string]> = [];
  if (space >= 0) for (const match of tag.slice(space).matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    // Where the names come from, and how a schema types a value, are no data.
    if (/^xmlns(?::|$)|^xsi:/i.test(match[1])) continue;
    fields.push([local(match[1]), decodedMarkup(match[2] ?? match[3] ?? "")]);
  }
  let name = local(whole);
  const title = NAMED_TABLE.test(name) ? fields.findIndex(([key]) => key === "name") : -1;
  if (title >= 0) name = fields.splice(title, 1)[0][1] || name;
  return { name, fields, children: [], text: "" };
}

/** The elements of an XML text; throws in words where they are not closed in order. */
function* elementTree(xml: string): Slices<Element> {
  const top: Element = { name: "", fields: [], children: [], text: "" }, open: Element[] = [top], names: string[] = [""];
  let at = PROLOG.exec(xml)?.[0].length ?? 0, read = 0;
  while (at < xml.length) {
    const start = xml.indexOf("<", at), here = open[open.length - 1];
    if (start < 0) break;
    if (start > at && open.length > 1) here.text += decodedMarkup(xml.slice(at, start));
    if (xml.startsWith("<!--", start)) { const end = xml.indexOf("-->", start + 4); at = end < 0 ? xml.length : end + 3; continue; }
    if (xml.startsWith("<![CDATA[", start)) { const end = xml.indexOf("]]>", start + 9); here.text += xml.slice(start + 9, end < 0 ? xml.length : end); at = end < 0 ? xml.length : end + 3; continue; }
    if (xml[start + 1] === "?" || xml[start + 1] === "!") { const end = xml.indexOf(">", start); at = end < 0 ? xml.length : end + 1; continue; }
    // A quoted value may hold ">".
    let end = xml.indexOf(">", start + 1);
    for (let from = start; end >= 0;) {
      const quote = /["']/.exec(xml.slice(from, end))?.[0];
      if (!quote) break;
      const close = xml.indexOf(quote, xml.indexOf(quote, from) + 1);
      if (close < 0) { end = -1; break; }
      from = close + 1;
      if (close > end) end = xml.indexOf(">", close);
    }
    if (end < 0) throw new Error("it ends in the middle of a tag");
    const tag = xml.slice(start + 1, end);
    at = end + 1;
    if (tag[0] === "/") {
      const name = tag.slice(1).trim();
      if (names.pop() !== name || open.length < 2) throw new Error(`“</${name}>” closes an element that was not opened`);
      open.pop();
    } else {
      const empty = tag.endsWith("/"), body = empty ? tag.slice(0, -1) : tag, element = openedElement(body);
      if (!STRUCTURE.test(element.name)) here.children.push(element);
      if (!empty) { open.push(element); names.push(/^\S+/.exec(body)?.[0] ?? ""); }
    }
    if (++read % 5000 === 0) yield;
  }
  if (open.length > 1) throw new Error(`it ends before “<${names[names.length - 1]}>” is closed`);
  return top;
}

/** The elements that come back beside each other somewhere: a list wherever they stand, also where there is one of them. */
function* repeatedChildren(top: Element): Slices<Set<string>> {
  const repeated = new Set<string>(), stack: Array<{ element: Element; path: string }> = [{ element: top, path: "" }];
  let read = 0;
  while (stack.length) {
    const { element, path } = stack.pop()!, seen = new Set<string>();
    for (const child of element.children) {
      const key = `${path}/${child.name}`;
      if (seen.has(child.name)) repeated.add(key);
      seen.add(child.name);
      if (child.children.length) stack.push({ element: child, path: key });
    }
    if (++read % 5000 === 0) yield;
  }
  return repeated;
}

/** The name a child gives its field by an attribute: `<field name="status">Open</field>`, as dumps write their columns. */
const FIELD_NAME = /^(?:name|key|id)$/i, FIELD_TAG = /^(?:field|column|col|property|prop|attribute|attr|param|item|entry|data|value|cell)$/i;
function namedFields(children: readonly Element[]): JsonObject | null {
  if (!children.length || !children.every((child) => !child.children.length && FIELD_TAG.test(child.name) && child.fields.some(([key]) => FIELD_NAME.test(key)))) return null;
  const out: JsonObject = {};
  for (const child of children) {
    const name = child.fields.find(([key]) => FIELD_NAME.test(key))![1], other = child.fields.find(([key]) => /^value$/i.test(key));
    if (!name || name in out) return null;
    out[name] = child.text.trim() || other?.[1] || "";
  }
  return out;
}

const put = (out: JsonObject, name: string, value: Json) => { let free = name; for (let n = 2; free in out; n++) free = `${name} ${n}`; out[free] = value; };

function valueOf(element: Element, path: string, repeated: ReadonlySet<string>): Json {
  const text = element.text.trim();
  if (!element.children.length && !element.fields.length) return text;
  const out: JsonObject = {};
  for (const [name, value] of element.fields) put(out, name, value);
  const named = namedFields(element.children);
  if (named) { for (const [name, value] of Object.entries(named)) put(out, name, value); return out; }
  const lists = new Map<string, Json[]>();
  for (const child of element.children) {
    const key = `${path}/${child.name}`, value = valueOf(child, key, repeated);
    if (repeated.has(key)) {
      let list = lists.get(child.name);
      if (!list) { lists.set(child.name, list = []); put(out, child.name, list); }
      list.push(value);
    } else if (!child.children.length && child.text.trim() && child.fields.length) {
      // `<Status code="10">Open</Status>`: the text is the field, what is said of it stands beside it.
      put(out, child.name, child.text.trim());
      for (const [name, said] of child.fields) put(out, `${child.name} ${name}`, said);
    } else put(out, child.name, value);
  }
  if (text) put(out, element.children.length ? "text" : element.name, text);
  // `<History><Entry/><Entry/></History>` is the list, whatever its items are called.
  const keys = Object.keys(out);
  return keys.length === 1 && Array.isArray(out[keys[0]]) && path.includes("/", 1) ? out[keys[0]] : out;
}

/** The document an XML text holds, its outer elements that wrap a single other one (an envelope, a body) left out. */
export function* xmlDocumentSlices(xml: string): Slices<Json> {
  const top = yield* elementTree(xml), repeated = yield* repeatedChildren(top);
  if (!top.children.length) return null;
  // SQL Server's "FOR XML" writes the rows without an element around them.
  let root = top.children.length > 1 ? top : top.children[0], path = root === top ? "" : `/${root.name}`;
  while (root.children.length === 1 && root.children[0].children.length && !repeated.has(`${path}/${root.children[0].name}`)) { root = root.children[0]; path += `/${root.name}`; }
  const out: JsonObject = {}, children = root.children;
  // The records of a large file one after another, so that the page stays alive.
  if (children.length > 1000 && children.every((child) => child.name === children[0].name)) {
    const list: Json[] = [];
    for (const child of children) { list.push(valueOf(child, `${path}/${child.name}`, repeated)); if (list.length % 1000 === 0) yield; }
    out[children[0].name] = list;
    return out;
  }
  const value = valueOf(root, path, repeated);
  return Array.isArray(value) ? { [children[0].name]: value } : lifted(value);
}

const isObject = (value: Json): value is JsonObject => typeof value === "object" && value !== null && !Array.isArray(value);
/** An answer that holds its records many elements down (an envelope with a header, a result with its page number): the innermost element with the longest list. */
function lifted(document: Json): Json {
  let best: { holder: JsonObject; length: number; depth: number } | null = null;
  const look = (value: JsonObject, depth: number) => {
    for (const inner of Object.values(value)) {
      if (Array.isArray(inner)) { if (inner.length > (best?.length ?? 0) && inner.some(isObject)) best = { holder: value, length: inner.length, depth }; }
      else if (isObject(inner)) look(inner, depth + 1);
    }
  };
  if (isObject(document)) look(document, 1);
  const found = best as { holder: JsonObject; length: number; depth: number } | null;
  return found && found.depth > 3 ? found.holder : document;
}

/** The text of an XML file, in the encoding it names. */
export async function xmlText(file: Blob): Promise<string> { return markupText(new Uint8Array(await file.arrayBuffer())); }

// Round LM-C369: logs that exist only as a PDF.
//
// A list printed by an ERP program, saved out of Excel or sent by an authority is often all one gets, and "a PDF cannot
// be opened directly" was the answer to it. A PDF holds no table, only pieces of text with a place on the page and lines
// drawn between them; Mozilla's pdf.js tells both. This file asks it, pdf-tables.ts makes rows and columns of the answer.
import { partedAt, type PdfCell, type PdfPage, type PdfRule, type PdfText, type PdfTreeTable } from "./pdf-tables";

const SCAN = "this PDF holds no text Minera can read, only pictures of its pages, as a scan or a photo does. Ask for the list as Excel or CSV, or let a text recognition (OCR) go over it, save what that gives, and open that file.";
const LOCKED = "this PDF is protected by a password. Open it in a PDF reader with the password, print or save it as a new PDF without one, and open that file.";
const DAMAGED = "this PDF is damaged or ends in the middle: its download may have broken off before it was done. Download it again, and open that file.";

type Matrix = [number, number, number, number, number, number];
const times = (m: Matrix, n: ArrayLike<number>): Matrix => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const at = (m: Matrix, x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

type Library = typeof import("pdfjs-dist");
type Reader = Awaited<ReturnType<Library["getDocument"]>["promise"]>;
type Page = Awaited<ReturnType<Reader["getPage"]>>;
type TreeNode = { role?: string; type?: string; id?: string; children?: TreeNode[] };

let library: Promise<Library> | null = null;
/** pdf.js, asked for with the first PDF: nobody else waits for its 2 MB. */
function pdfLibrary(): Promise<Library> {
  library ??= (async () => {
    const lib = await import("pdfjs-dist/legacy/build/pdf.mjs") as unknown as Library;
    if (typeof Worker !== "undefined" && typeof window !== "undefined") lib.GlobalWorkerOptions.workerPort = new Worker(new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url), { type: "module" });
    return lib;
  })();
  library.catch(() => { library = null; });
  return library;
}

/** What pdf.js asks the page for while it reads: of its own files only the tables of letters are needed to read text. */
class Letters {
  async fetch({ kind, filename }: { kind: string; filename: string }): Promise<Uint8Array> {
    if (kind !== "cMapUrl") throw new Error(`${filename} is not needed to read text`);
    return (await import("./pdf-letters")).letterTable(filename);
  }
}

interface Drawn { rules: PdfRule[]; /** Where text was begun at a place of its own. */ starts: { x: number; y: number }[]; /** Whether blanks are written: a file without any places each word. */ blanks: boolean; }

/** The straight lines and the edges of boxes a page draws, and where it begins to write, as pdf.js lists what to draw. */
function drawnOn(lib: Library, list: { fnArray: number[]; argsArray: unknown[] }, view: Matrix): Drawn {
  const { OPS } = lib, rules: PdfRule[] = [], starts: Drawn["starts"] = [], stack: Matrix[] = [], written = new Set<number>([OPS.showText, OPS.showSpacedText, OPS.nextLineShowText, OPS.nextLineSetSpacingShowText]);
  let line: Matrix = [1, 0, 0, 1, 0, 0], leading = 0, placed = false, blanks = false, before = "", size = 0, spaced = 0, done: [number, number] | null = null;
  const moved = (x: number, y: number) => { line = times(line, [1, 0, 0, 1, x, y]); placed = true; };
  const unseen = new Set<number>([OPS.endPath, OPS.clip, OPS.eoClip]);
  let now = view;
  const edge = (x0: number, y0: number, x1: number, y1: number) => {
    const [ax, ay] = at(now, x0, y0), [bx, by] = at(now, x1, y1);
    if (Math.abs(ay - by) < 0.7 && Math.abs(ax - bx) > 3) rules.push({ flat: true, at: (ay + by) / 2, from: Math.min(ax, bx), to: Math.max(ax, bx) });
    else if (Math.abs(ax - bx) < 0.7 && Math.abs(ay - by) > 3) rules.push({ flat: false, at: (ax + bx) / 2, from: Math.min(ay, by), to: Math.max(ay, by) });
  };
  list.fnArray.forEach((name, index) => {
    const given = list.argsArray[index] as unknown[] | null;
    if (name === OPS.save) stack.push(now);
    else if (name === OPS.restore) now = stack.pop() ?? now;
    else if (name === OPS.transform && given) now = times(now, given as number[]);
    else if (name === OPS.paintFormXObjectBegin) { stack.push(now); if (given?.[0]) now = times(now, given[0] as number[]); }
    else if (name === OPS.paintFormXObjectEnd) now = stack.pop() ?? now;
    else if (name === OPS.beginText) { line = [1, 0, 0, 1, 0, 0]; placed = true; }
    else if (name === OPS.setTextMatrix && given) { const to = given.length === 1 ? given[0] as number[] : given as number[]; line = [to[0], to[1], to[2], to[3], to[4], to[5]]; placed = true; }
    else if (name === OPS.setFont && given) size = Number(given[1]);
    else if (name === OPS.setCharSpacing && given) spaced = Number(given[0]);
    else if (name === OPS.setLeading && given) leading = -Number(given[0]);
    else if (name === OPS.moveText && given) moved(Number(given[0]), Number(given[1]));
    else if (name === OPS.setLeadingMoveText && given) { leading = Number(given[1]); moved(Number(given[0]), Number(given[1])); }
    else if (name === OPS.nextLine) moved(0, leading);
    else if (written.has(name) && given) {
      const glyphs = Array.isArray(given[0]) ? given[0] as unknown[] : [];
      let said = "", wide = 0;
      for (const glyph of glyphs) if (typeof glyph === "number") wide -= glyph / 1000 * size; else if (glyph) { const { unicode, width } = glyph as { unicode?: string; width?: number }; said += unicode ?? ""; wide += (width ?? 0) / 1000 * size + spaced; }
      if (/\s/.test(said)) blanks = true;
      const here = times(now, line), from = at(here, 0, 0), height = Math.hypot(here[2], here[3]) * size || 8;
      // A browser begins anew within a word as well, to set two letters closer: it goes on where it stopped.
      const far = done === null ? null : Math.hypot(from[0] - done[0], from[1] - done[1]) / height;
      const goesOn = far !== null && (far < 0.12 || far < 1.5 && (/\s$/.test(before) || /^\s/.test(said))) || far === null && /\s$/.test(before);
      if (placed && said.trim() && !goesOn) starts.push({ x: from[0], y: from[1] });
      if (said) { done = placed ? at(here, wide, 0) : null; before = said; }
      placed = false;
    } else if (name === OPS.constructPath && given && !unseen.has(given[0] as number)) {
      const path = (given[1] as (ArrayLike<number> | null)[] | null)?.[0];
      if (!path || typeof path.length !== "number") return;
      let x = 0, y = 0, sx = 0, sy = 0;
      for (let i = 0; i < path.length;) {
        const what = path[i++];
        if (what === 0) { x = sx = path[i++]; y = sy = path[i++]; }
        else if (what === 1) { const nx = path[i++], ny = path[i++]; edge(x, y, nx, ny); x = nx; y = ny; }
        else if (what === 2) { x = path[i + 4]; y = path[i + 5]; i += 6; }
        else if (what === 3) { x = path[i + 2]; y = path[i + 3]; i += 4; }
        else if (what === 4) { edge(x, y, sx, sy); x = sx; y = sy; }
        else break;
      }
    }
  });
  return { rules, starts, blanks };
}

/** The tables a PDF tells of itself (Word, Excel and browsers write them in for screen readers), with the text of each cell on this page. */
function toldTables(tree: TreeNode | null, texts: ReadonlyMap<string, PdfText[]>): PdfTreeTable[] {
  const tables: PdfTreeTable[] = [];
  const within = (node: TreeNode, found: PdfText[]): PdfText[] => { if (node.type === "content" && node.id) found.push(...texts.get(node.id) ?? []); node.children?.forEach((child) => within(child, found)); return found; };
  const holds = (node: TreeNode): boolean => Boolean(node.children?.some((child) => child.role === "Table" || holds(child)));
  const rowsOf = (node: TreeNode, rows: TreeNode[]) => { for (const child of node.children ?? []) if (child.role === "TR") rows.push(child); else if (child.role !== "Table") rowsOf(child, rows); return rows; };
  const walk = (node: TreeNode) => {
    // A table around others only sets them side by side.
    if (node.role === "Table" && !holds(node)) {
      const rows = rowsOf(node, []), filled: PdfTreeTable["rows"] = [];
      rows.forEach((row, place) => {
        const cells = (row.children ?? []).filter((cell) => cell.role === "TD" || cell.role === "TH").map((cell): PdfCell => within(cell, []));
        if (cells.some((cell) => cell.length)) filled.push({ place, cells });
      });
      tables.push({ size: rows.length, rows: filled });
    } else node.children?.forEach(walk);
  };
  if (tree) walk(tree);
  return tables;
}

/** Turned text (a page set sideways without saying so) laid flat, and what stands across the rest (a watermark) left out. */
function laidFlat(texts: (PdfText & { turn: number })[], rules: PdfRule[], width: number, height: number, starts: { x: number; y: number }[] = []): PdfPage {
  const letters = [0, 0, 0, 0];
  for (const text of texts) if (text.turn >= 0) letters[text.turn] += text.text.length;
  const turn = letters.indexOf(Math.max(...letters)), tall = turn % 2 === 1;
  const turned = (x: number, y: number): [number, number] => turn === 0 ? [x, y] : turn === 1 ? [y, width - x] : turn === 2 ? [width - x, height - y] : [height - y, x];
  for (const start of starts) [start.x, start.y] = turned(start.x, start.y);
  return {
    width: tall ? height : width, height: tall ? width : height,
    // Only its place changes, so that the cells told by the tree keep the same pieces.
    texts: texts.filter((text) => text.turn === turn).map((text) => { const [x, y] = turned(text.x, text.y); return Object.assign(text, { x, y }); }),
    rules: turn === 0 ? rules : rules.map(({ flat, at: place, from, to }) => {
      const a = flat ? turned(from, place) : turned(place, from), b = flat ? turned(to, place) : turned(place, to);
      return Math.abs(a[1] - b[1]) < 1 ? { flat: true, at: a[1], from: Math.min(a[0], b[0]), to: Math.max(a[0], b[0]) } : { flat: false, at: a[0], from: Math.min(a[1], b[1]), to: Math.max(a[1], b[1]) };
    }),
    told: [],
  };
}

interface ReadPage { page: PdfPage; starts: Drawn["starts"]; blanks: boolean; }
async function readPage(lib: Library, page: Page, tree: boolean): Promise<ReadPage> {
  const view = page.getViewport({ scale: 1 }), matrix = view.transform as Matrix, content = await page.getTextContent({ includeMarkedContent: true });
  const texts: (PdfText & { turn: number })[] = [], byMark = new Map<string, PdfText[]>(), marks: (string | null)[] = [];
  for (const item of content.items) {
    if (!("str" in item)) {
      if (item.type === "endMarkedContent") marks.pop(); else marks.push(item.id ?? null);
      continue;
    }
    if (!item.str.trim()) continue;
    const place = times(matrix, item.transform), size = Math.hypot(place[2], place[3]) || item.height || 8, angle = Math.atan2(place[1], place[0]) / (Math.PI / 2), turn = Math.round(angle);
    const text = { text: item.str, x: place[4], y: place[5], width: item.width, size, turn: Math.abs(angle - turn) > 0.05 ? -1 : (turn + 4) % 4 };
    texts.push(text);
    const mark = marks.filter((id) => id !== null).at(-1);
    if (mark) { const held = byMark.get(mark); if (held) held.push(text); else byMark.set(mark, [text]); }
  }
  if (!texts.length) return { page: { width: view.width, height: view.height, texts: [], rules: [], told: [] }, starts: [], blanks: false };
  const told = tree && byMark.size ? toldTables(await page.getStructTree() as TreeNode | null, byMark) : [];
  if (told.some((table) => table.rows.length > 1)) return { page: { ...laidFlat(texts, [], view.width, view.height), told }, starts: [], blanks: false };
  const { rules, starts, blanks } = drawnOn(lib, await page.getOperatorList() as { fnArray: number[]; argsArray: unknown[] }, matrix);
  return { page: laidFlat(texts, rules, view.width, view.height, starts), starts, blanks };
}

/** What is asked of each page's own telling of its tables: a long document tells all of them again with every page. */
const TOLD_PAGES = 80;

/** The pages of a PDF: what is written on them and where, and the lines drawn. */
export async function pdfPages(file: File, signal?: AbortSignal): Promise<PdfPage[]> {
  const lib = await pdfLibrary(), task = lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()), verbosity: 0, disableFontFace: true, useSystemFonts: false, useWorkerFetch: false, BinaryDataFactory: Letters } as Parameters<Library["getDocument"]>[0]);
  const stop = () => { void task.destroy(); };
  signal?.addEventListener("abort", stop, { once: true });
  try {
    const document = await task.promise, read: ReadPage[] = [];
    for (let number = 1; number <= document.numPages; number++) {
      const page = await document.getPage(number);
      read.push(await readPage(lib, page, document.numPages <= TOLD_PAGES));
      page.cleanup();
      signal?.throwIfAborted();
    }
    if (!read.some(({ page }) => page.texts.length)) throw new Error(SCAN);
    const blanks = read.some((page) => page.blanks);
    return read.map(({ page, starts }) => blanks && starts.length ? { ...page, texts: partedAt(page.texts, starts) } : page);
  } catch (cause) {
    signal?.throwIfAborted();
    const name = cause instanceof Error ? cause.name : "";
    throw name === "PasswordException" ? new Error(LOCKED) : /^(InvalidPDF|MissingPDF|Format|XRef\w*|UnknownError)/.test(name) ? new Error(DAMAGED) : cause;
  } finally {
    signal?.removeEventListener("abort", stop);
    await task.destroy().catch(() => undefined);
  }
}

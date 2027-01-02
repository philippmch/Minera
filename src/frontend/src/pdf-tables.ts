// Round LM-C369: the rows and columns of a PDF.
//
// pdf-read.ts tells what is written where and which lines are drawn. A table is told by the file itself (Word, Excel
// and browsers do), by the lines around its cells, or by nothing but the blanks that run down the page between its
// columns. A cell may take several lines, a page repeats the header, and a sheet wider than the paper goes on on pages
// of its own; what comes out is the sheet the PDF was printed from.
import { looksLikeDate } from "./csv-column-guess";
import type { WorkbookSheet } from "./xlsx-table";

/** A piece of text: where it begins, the line it stands on (from the top of the page down), how wide and how high it is. */
export interface PdfText { text: string; x: number; y: number; width: number; size: number; /** Pieces written one below the other share it: they are the lines of one cell. */ cell?: number; /** Begun at a place of its own, however close to the last. */ own?: boolean; }
/** A line drawn across (`flat`) or down the page. */
export interface PdfRule { flat: boolean; at: number; from: number; to: number; }
export type PdfCell = PdfText[];
/** A table the file tells of itself: how many rows it has on all pages, and those with text on this one. */
export interface PdfTreeTable { size: number; rows: { place: number; cells: PdfCell[] }[]; }
export interface PdfPage { width: number; height: number; texts: PdfText[]; rules: PdfRule[]; told: PdfTreeTable[]; }

interface Line { y: number; size: number; pieces: PdfText[]; }
interface Row { y: number; page: number; cells: string[]; /** Its number in the table the file tells of. */ place?: number; }
interface Part { page: number; top: number; columns: number; rows: Row[]; /** What stands above it on the page. */ title: string; told?: { table: number; size: number }; /** Parts found to have the same columns. */ group?: number; /** The lines between it and what is above it, without those every page has. */ above?: Line[]; headed?: boolean; }

const end = (text: PdfText) => text.x + text.width;

/** How wide a letter is beside the others, near enough for any typeface that is not a typewriter's. */
const letterWidth = (letter: string): number => /[\s.,:;'|!iljItf()[\]/\\-]/.test(letter) ? 0.31 : /[mwMW@%]/.test(letter) ? 0.86 : /\p{Lu}/u.test(letter) ? 0.68 : /\d/.test(letter) ? 0.556 : 0.52;

/** A piece cut in two at the blank closest to `x`; null where there is none near. */
function cutNear(piece: PdfText, x: number, reach = 2): [PdfText, PdfText] | null {
  const letters = [...piece.text], sum = letters.reduce((total, letter) => total + letterWidth(letter), 0), scale = piece.width / (sum || 1);
  let passed = 0, best: { index: number; from: number; to: number; off: number } | null = null;
  letters.forEach((letter, index) => {
    const from = piece.x + passed * scale, to = from + letterWidth(letter) * scale;
    if (/\s/.test(letter) && index > 0 && index < letters.length - 1) { const off = Math.abs((from + to) / 2 - x); if (!best || off < best.off) best = { index, from, to, off }; }
    passed += letterWidth(letter);
  });
  const found = best as { index: number; from: number; to: number; off: number } | null;
  if (!found || found.off > piece.size * reach) return null;
  return [{ ...piece, text: letters.slice(0, found.index).join("").trimEnd(), width: found.from - piece.x }, { ...piece, text: letters.slice(found.index + 1).join("").trimStart(), x: found.to, width: end(piece) - found.to }];
}

/** Pieces parted again where the file began to write anew: pdf.js puts two cells close to each other together. */
export function partedAt(texts: readonly PdfText[], starts: readonly { x: number; y: number }[]): PdfText[] {
  const byLine = new Map<number, number[]>();
  for (const { x, y } of starts) { const line = Math.round(y), held = byLine.get(line); if (held) held.push(x); else byLine.set(line, [x]); }
  return texts.flatMap((text) => {
    const line = Math.round(text.y), near = [...new Set([line - 1, line, line + 1].flatMap((place) => byLine.get(place) ?? []))], parts = [near.some((x) => Math.abs(x - text.x) < 0.6) ? { ...text, own: true } : text];
    const within = near.filter((x) => x > text.x + text.size * 0.3 && x < end(text) - text.size * 0.1).sort((a, b) => a - b);
    for (const x of within) { const last = parts.at(-1)!, halves = cutNear(last, x, 1); if (halves?.every((half) => half.text)) parts.splice(-1, 1, { ...halves[0], width: Math.min(halves[0].width, x - halves[0].x) }, { ...halves[1], x, width: end(last) - x, own: true }); }
    return parts;
  });
}

/**
 * Which pieces, in the order the file writes them, are the lines of one cell: each begins, is centred or ends where the
 * last did, a line below it. How far apart lines are is told by what is most common in the file: the next row may be as close.
 */
function withCells(pages: readonly (readonly PdfText[])[]): PdfText[][] {
  interface Begun { x: number; cell: number; }
  const walk = (texts: readonly PdfText[], apart: (lines: number) => boolean): PdfText[] => {
    let cell = 0, begun: Begun[] = [], stop = 0, y = 0;
    return texts.map((text) => {
      const beside = begun.length > 0 && Math.abs(text.y - y) < text.size * 0.2 && text.x - stop > -text.size * 0.5 && text.x - stop < text.size * 1.5;
      if (beside) {
        // Words of a line set to both edges stand far apart, and may as well be the next column.
        if (text.x - stop >= text.size * 0.55 || text.own) begun.push({ x: text.x, cell: ++cell });
        stop = end(text);
        return { ...text, cell: begun.at(-1)!.cell };
      }
      const last = begun.at(-1), down = (text.y - y) / text.size;
      let on: Begun | undefined;
      if (last && down > 0.8 && down < 2.6) {
        on = begun.find((other) => Math.abs(other.x - text.x) < 1) ?? (Math.abs(end(text) - stop) < 1 || Math.abs(text.x + end(text) - last.x - stop) < 2 ? last : undefined);
        if (on && !apart(down)) on = undefined;
      }
      begun = [{ x: text.x, cell: on?.cell ?? ++cell }];
      stop = end(text);
      y = text.y;
      return { ...text, cell: begun[0].cell };
    });
  };
  const counts = new Map<number, number>();
  for (const texts of pages) walk(texts, (lines) => { const step = Math.round(lines * 20); counts.set(step, (counts.get(step) ?? 0) + 1); return true; });
  const usual = [...counts].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? 0;
  return pages.map((texts) => {
    const told = walk(texts, (lines) => Math.abs(lines * 20 - usual) < 1.3), heights = new Map<number, Set<number>>();
    for (const { cell, y } of told) { const held = heights.get(cell!); if (held) held.add(Math.round(y)); else heights.set(cell!, new Set([Math.round(y)])); }
    // A list written column by column is no cell.
    return told.map(({ cell, ...text }) => heights.get(cell!)!.size > 14 ? text : { ...text, cell });
  });
}

/** What a page's text says line by line. A typewriter's columns are blanks within one piece. */
function linesOf(texts: readonly PdfText[]): Line[] {
  const lines: Line[] = [];
  for (const text of [...texts].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const line = lines.at(-1);
    if (line && text.y - line.y < Math.min(line.size, text.size) * 0.35) line.pieces.push(text);
    else lines.push({ y: text.y, size: text.size, pieces: [text] });
  }
  for (const line of lines) {
    const pieces: PdfText[] = [];
    for (const text of line.pieces.sort((a, b) => a.x - b.x)) {
      const last = pieces.at(-1), gap = last ? text.x - end(last) : Infinity;
      // Drawn twice, a little apart, to look bold.
      if (last && last.text === text.text && Math.abs(text.x - last.x) < text.size * 0.2) continue;
      if (last && !text.own && gap < text.size * 0.3 && gap > -text.size * 0.5) { last.text += (gap > text.size * 0.12 && !/\s$/.test(last.text) ? " " : "") + text.text; last.width = end(text) - last.x; }
      else pieces.push({ ...text });
    }
    line.pieces = pieces.filter((piece) => piece.text.trim());
  }
  return lines.filter((line) => line.pieces.length);
}

/** The lines of a cell put together: a word or a number cut at the end of a line is whole again. */
export function joinedLines(lines: readonly string[]): string {
  return lines.map((line) => line.trim()).filter(Boolean).reduce((text, line) => {
    if (!text) return line;
    // "2025-01-" and "07 06:46", "INV-" and "4711", "Lieferanten-" and "rechnung" are one; "North -" and "South" are two.
    if (/[\p{L}\d][-/]$/u.test(text) && /^[\p{Ll}\d]/u.test(line)) return /\p{Ll}-$/u.test(text) && /^\p{Ll}/u.test(line) ? text.slice(0, -1) + line : text + line;
    if (/\d$/.test(text) && /^[\d:T]/.test(line) && !looksLikeDate(text) && looksLikeDate(text + line) && !looksLikeDate(`${text} ${line}`)) return text + line;
    return `${text} ${line}`;
  }, "");
}

const cellText = (texts: readonly PdfText[]): string => {
  const lines = linesOf(texts);
  return joinedLines(lines.map((line) => line.pieces.map((piece) => piece.text.trim()).join(" ")));
};

/**
 * Where columns part: what no piece, or next to none, runs across while pieces stand on both sides in the same line. A
 * column with few values is one of its own, though those stand where the others leave blank.
 */
export function columnCuts(all: readonly Line[]): number[] {
  // A title over some of the rows stands alone in its line, and keeps to no column.
  const wide = all.filter((line) => line.pieces.length > 1);
  if (!wide.length) return [];
  const margin = Math.min(...wide.map((line) => line.pieces[0].x)) + 2, lines = all.filter((line) => line.pieces.length > 1 || line.pieces[0].x > margin);
  const spare = lines.length < 12 ? 0 : Math.max(1, Math.floor(lines.length * 0.04));
  const marks: { x: number; add: number }[] = [];
  for (const { pieces } of lines) for (const piece of pieces) marks.push({ x: piece.x, add: 1 }, { x: Math.max(piece.x + piece.width / 2, end(piece) - piece.size * 0.12), add: -1 });
  marks.sort((a, b) => a.x - b.x || b.add - a.add);
  const gaps: { from: number; to: number }[] = [], held: { from: number; over: number }[] = [];
  let over = 0, open: number | null = null;
  for (const { x, add } of marks) {
    over += add;
    held.push({ from: x, over });
    if (over <= spare) open ??= x;
    else if (open !== null) { if (x - open > 0.2) gaps.push({ from: open, to: x }); open = null; }
  }
  // Where a long name or a value reaches over, the widest place the fewest of them cross.
  const clearest = (from: number, to: number): number => {
    let best = { over: Infinity, wide: 0, at: (from + to) / 2 };
    held.forEach((piece, index) => { const start = Math.max(from, piece.from), stop = Math.min(to, held[index + 1]?.from ?? to), wide = stop - start; if (wide > 0.15 && (piece.over < best.over || piece.over === best.over && wide > best.wide)) best = { over: piece.over, wide, at: (start + stop) / 2 }; });
    return best.at;
  };
  const left = marks[0].x, right = marks.at(-1)!.x, cuts: number[] = [];
  for (const gap of gaps) {
    if (gap.from <= left + 0.5 && gap.to <= left + 1 || gap.from >= right) continue;
    // What lies within the gap as a whole is a column of few values.
    const inner: { from: number; to: number; count: number }[] = [];
    if (spare) for (const { pieces } of lines) for (const [index, piece] of pieces.entries()) if (piece.x >= gap.from - 0.5 && end(piece) <= gap.to + 0.5) {
      // The rest of a name whose words stand apart is none.
      if (index && !piece.own && piece.x - end(pieces[index - 1]) < piece.size * 0.8) continue;
      const beside = inner.find((other) => piece.x <= other.to && end(piece) >= other.from);
      if (beside) { beside.from = Math.min(beside.from, piece.x); beside.to = Math.max(beside.to, end(piece)); beside.count++; } else inner.push({ from: piece.x, to: end(piece), count: 1 });
    }
    inner.sort((a, b) => a.from - b.from);
    let from = gap.from;
    for (const next of [...inner.filter(({ count }) => count > 1), { from: gap.to, to: gap.to }]) { if (next.from - from > 0.2) cuts.push(clearest(from, next.from)); from = Math.max(from, next.to); }
  }
  return cuts.filter((cut) => cut > left && cut < right && wide.some(({ pieces }) => pieces.some((piece, index) => index > 0 && end(pieces[index - 1]) <= cut + 0.5 && piece.x >= cut - 0.5)));
}

/** The pieces of a line in the columns between the cuts; one that runs across a cut is parted at its blank. */
function inColumns(pieces: readonly PdfText[], cuts: readonly number[]): PdfText[][] {
  const columns: PdfText[][] = Array.from({ length: cuts.length + 1 }, () => []), waiting = [...pieces];
  while (waiting.length) {
    const piece = waiting.shift()!, crossed = pieces.length === 1 ? -1 : cuts.findIndex((cut) => piece.x < cut - piece.size * 0.3 && end(piece) > cut + piece.size * 0.3);
    const halves = crossed < 0 ? null : cutNear(piece, cuts[crossed]);
    if (halves && halves.every((half) => half.text)) { columnFor(halves[0]).push(halves[0]); waiting.unshift(halves[1]); continue; }
    columnFor(piece).push(piece);
  }
  function columnFor(piece: PdfText): PdfText[] {
    // Where it has no blank it belongs where most of it is.
    let best = 0, most = -Infinity;
    for (let index = 0; index <= cuts.length; index++) { const held = Math.min(end(piece), cuts[index] ?? Infinity) - Math.max(piece.x, cuts[index - 1] ?? -Infinity); if (held > most + 0.01) { most = held; best = index; } }
    return columns[best];
  }
  return columns;
}

interface Laid { y: number; size: number; page: number; cells: PdfText[][]; }

/** A cell of several lines, told by the order they were written in. */
const cellKey = (line: Laid, piece: PdfText): number | null => piece.cell === undefined ? null : line.page * 1e6 + piece.cell;

/** How well the lines are put together as rows: for each column, how many rows have one line in it, or one cell as a whole. */
function rowsTell(blocks: readonly Laid[][], columns: number): number {
  let told = 0;
  const parts = new Map<number, number>();
  for (const block of blocks) { const own = new Set<number>(); for (const line of block) for (const cell of line.cells) for (const piece of cell) { const key = cellKey(line, piece); if (key !== null) own.add(key); } for (const key of own) parts.set(key, (parts.get(key) ?? 0) + 1); }
  for (let column = 0; column < columns; column++) {
    let one = 0;
    for (const block of blocks) {
      const held = new Set<number | null>();
      let filled = 0, torn = false;
      for (const line of block) if (line.cells[column].length) { filled++; for (const piece of line.cells[column]) { const key = cellKey(line, piece); held.add(key); if (key !== null && parts.get(key)! > 1) torn = true; } }
      if (!torn && (filled === 1 || held.size === 1 && !held.has(null))) one++;
    }
    told += one / blocks.length;
  }
  return told;
}

/** Lines of a table put together as its rows: each by itself, by the blank between them, by what begins a row, or by lines drawn. */
function rowBlocks(lines: readonly Laid[], columns: number, bands: ((line: Laid) => number) | null): Laid[][] {
  // "Order no.: 4711" alone over the rows of a case.
  const titled = (line: Laid) => line.cells.every((cell, column) => column === 0 ? cell.length === 1 && /^[^:]{2,40}:\s+\S/.test(cell[0].text) : !cell.length);
  const by = (starts: (line: Laid, before: Laid) => boolean): Laid[][] => {
    const blocks: Laid[][] = [];
    lines.forEach((line, index) => { if (!index || line.page !== lines[index - 1].page || titled(line) || titled(lines[index - 1]) || starts(line, lines[index - 1])) blocks.push([line]); else blocks.at(-1)!.push(line); });
    return blocks;
  };
  const single = by(() => true);
  let best = single, score = rowsTell(single, columns);
  const tried = (blocks: Laid[][], more: number) => { const told = rowsTell(blocks, columns); if (told > score + more) { best = blocks; score = told; } };
  if (bands) {
    const drawn = by((line, before) => bands(line) !== bands(before));
    if (rowsTell(drawn, columns) > columns * 0.45) return drawn;
  }
  if (!lines.some((line) => line.cells.some((cell) => !cell.length))) return best;
  // A cell of several lines holds the lines beside them together.
  const last = new Map<number, number>();
  lines.forEach((line, index) => line.cells.forEach((cell) => cell.forEach((piece) => { const key = cellKey(line, piece); if (key !== null) last.set(key, index); })));
  let until = 0;
  const reaches = lines.map((line, index) => { const held = index > 0 && index <= until; for (const cell of line.cells) for (const piece of cell) { const key = cellKey(line, piece); if (key !== null) until = Math.max(until, last.get(key)!); } return held; });
  const places = new Map(lines.map((line, index) => [line, index]));
  tried(by((line) => !reaches[places.get(line)!]), 0.02);
  const gaps = lines.flatMap((line, index) => index && line.page === lines[index - 1].page ? [(line.y - lines[index - 1].y) / line.size] : []).sort((a, b) => a - b);
  // Where the blanks between lines part into smaller and larger ones.
  const limits: number[] = [];
  for (let index = 1; index < gaps.length; index++) if (gaps[index] > gaps[index - 1] + 0.12 && gaps[index] < 6) limits.push((gaps[index] + gaps[index - 1]) / 2);
  for (const limit of limits.slice(0, 24)) tried(by((line, before) => (line.y - before.y) / line.size > limit), 0.05);
  if (lines[0].cells[0].length) tried(by((line) => line.cells[0].length > 0), 0.3);
  return best;
}

/** Within `bands`, which of them a height lies in. */
const bandOf = (flats: readonly number[], y: number): number => { let low = 0, high = flats.length; while (low < high) { const middle = (low + high) >> 1; if (flats[middle] < y) low = middle + 1; else high = middle; } return low; };

/** Places that are one line drawn twice, or the two edges of a thick one, as one. */
function oneLine(places: readonly number[], near: number): number[] {
  const found: number[] = [];
  let sum = 0, count = 0, last = -Infinity;
  for (const place of [...places].sort((a, b) => a - b)) {
    if (place - last > near) { if (count) found.push(sum / count); sum = 0; count = 0; }
    sum += place; count++; last = place;
  }
  if (count) found.push(sum / count);
  return found;
}

interface Grid { top: number; bottom: number; cuts: number[]; flats: number[]; rules: PdfRule[]; }

/** The tables a page draws lines around: bands one below the other with two lines down the page or more across each. */
function gridsOf(page: PdfPage): Grid[] {
  const down = page.rules.filter((rule) => !rule.flat && rule.to - rule.from > 4), across = page.rules.filter((rule) => rule.flat && rule.to - rule.from > 4);
  if (down.length < 3 || across.length < 2) return [];
  const heights = oneLine(across.map((rule) => rule.at), 2.2), places = oneLine(down.map((rule) => rule.at), 2.2), grids: Grid[] = [];
  let open: Grid | null = null;
  for (let index = 1; index < heights.length; index++) {
    const top = heights[index - 1], bottom = heights[index], middle = (top + bottom) / 2;
    const crossing = bottom - top < 4 ? [] : places.filter((place) => down.some((rule) => Math.abs(rule.at - place) < 2.3 && rule.from <= middle && rule.to >= middle));
    if (crossing.length < 3) { if (bottom - top >= 4) open = null; else if (open) { open.flats.push(bottom); open.bottom = bottom; } continue; }
    const near = (place: number) => open!.cuts.some((cut) => Math.abs(cut - place) < 2.5);
    // Another table begins where the lines stand elsewhere.
    if (open && crossing.filter(near).length < Math.min(crossing.length, open.cuts.length) * 0.6) open = null;
    if (!open) { open = { top, bottom, cuts: [...crossing], flats: [top, bottom], rules: across }; grids.push(open); }
    else { open.cuts = oneLine([...open.cuts, ...crossing], 2.5); open.bottom = bottom; open.flats.push(bottom); }
  }
  return grids;
}

/** The same, as far as they hold the page's rows: where only every other row is shaded, the lines are not those of the table. */
function drawnTables(page: PdfPage, lines: readonly Line[]): Grid[] {
  const grids = gridsOf(page), several = lines.filter((line) => line.pieces.length > 2), within = (line: Line, grid: Grid) => line.y > grid.top && line.y - line.size * 0.3 < grid.bottom;
  const between = several.filter((line) => grids.length > 1 && line.y > grids[0].top && line.y < grids.at(-1)!.bottom && !grids.some((grid) => within(line, grid)));
  if (between.length > several.length * 0.15) return [];
  // The names of the columns above the first line drawn.
  for (const grid of grids) {
    const over = several.filter((line) => line.y <= grid.top && grid.top - line.y < line.size * 1.5).at(-1);
    if (over && over.pieces.length >= (grid.cuts.length - 1) * 0.6 && !grids.some((other) => within(over, other))) { grid.top = over.y - over.size * 1.1; grid.flats.unshift(grid.top); }
  }
  return grids;
}

const rowText = (block: readonly Laid[], column: number): string => joinedLines(block.map((line) => line.cells[column].map((piece) => piece.text.trim()).join(" ")));

/** The rows of one drawn table. A cell that reaches over several rows is written in the first of them. */
function gridPart(grid: Grid, lines: readonly Line[], page: number): { rows: Row[]; columns: number } {
  const cuts = grid.cuts.slice(1, -1), columns = cuts.length + 1, edges = grid.cuts;
  const laid = lines.map((line): Laid => ({ y: line.y, size: line.size, page, cells: inColumns(line.pieces, cuts) }));
  const band = (line: Laid) => bandOf(grid.flats, line.y - line.size * 0.3);
  const closed = (flat: number, column: number) => { const middle = (edges[column] + edges[column + 1]) / 2; return grid.rules.some((rule) => Math.abs(rule.at - flat) < 2.3 && rule.from <= middle && rule.to >= middle); };
  for (const line of laid) line.cells.forEach((cell, column) => {
    let index = band(line);
    const own = index;
    while (index > 1 && cell.length && !closed(grid.flats[index - 1], column)) index--;
    if (index === own) return;
    const above = laid.find((other) => band(other) === index && other !== line);
    if (above) { above.cells[column].push(...cell); line.cells[column] = []; }
  });
  const blocks = rowBlocks(laid.filter((line) => line.cells.some((cell) => cell.length)), columns, band);
  return { columns, rows: blocks.map((block) => ({ y: block[0].y, page, cells: Array.from({ length: columns }, (_, column) => rowText(block, column)) })) };
}

/** What a table is called: the closest line above it that is neither a date, an address nor the number of the page. */
const titleOver = (lines: readonly Line[], top: number): string => lines.filter((line) => line.y < top && line.pieces.length === 1).map(plain).filter((text) => /\p{L}{3}/u.test(text) && !/^\d|:\/\/|^(?:page|seite|p[aá]g)/i.test(text)).at(-1) ?? "";
const plain = (line: Line) => line.pieces.map((piece) => piece.text.trim()).join(" ");

/**
 * What every page says again above and below the list: the firm, the day it was printed, the number of the page. Above, the
 * first page keeps it, as the names of the columns are among it.
 */
function withoutPageMarks(pages: Line[][]): { rest: Line[][]; bare: Line[][] } {
  const held = pages.filter((lines) => lines.length);
  if (held.length < 2) { const rest = pages.map((lines) => { const last = lines.at(-1); return last && /^\W*(?:\p{L}{2,9}\.?\s*)?\d{1,4}\s*(?:\p{L}{1,4}|\/)\s*\d{1,4}\W*$/u.test(plain(last)) && /[/a-z]/i.test(plain(last)) && !looksLikeDate(plain(last)) ? lines.slice(0, -1) : lines; }); return { rest, bare: rest }; }
  // One number in it goes up with each page; the rest stays.
  const shape = (lines: readonly Line[], index: number, page: number) => { const text = plain(lines[index]); return [text, ...[...text.matchAll(/\d+/g)].map((match) => `${text.slice(0, match.index)}#${Number(match[0]) - page}${text.slice(match.index + match[0].length)}`)]; };
  const again = (from: (lines: readonly Line[], index: number) => number) => {
    let count = 0;
    for (; count < 8; count++) {
      const seen = new Map<string, number>();
      pages.forEach((lines, page) => { if (count < lines.length) for (const text of new Set(shape(lines, from(lines, count), page))) seen.set(text, (seen.get(text) ?? 0) + 1); });
      if (Math.max(0, ...seen.values()) < Math.max(2, held.length * 0.6)) break;
      const said = [...seen].filter(([, times]) => times >= Math.max(2, held.length * 0.6)).map(([text]) => text);
      repeated.push(new Set(said));
    }
  };
  let repeated: Set<string>[] = [];
  again((_, index) => index);
  const above = repeated;
  repeated = [];
  again((lines, index) => lines.length - 1 - index);
  const below = repeated;
  const first = pages.findIndex((lines) => lines.length), bare: Line[][] = [];
  const rest = pages.map((lines, page) => {
    let from = 0, to = lines.length;
    while (to > 0 && below[lines.length - to] && shape(lines, to - 1, page).some((text) => below[lines.length - to].has(text))) to--;
    while (from < to && above[from] && shape(lines, from, page).some((text) => above[from].has(text))) from++;
    bare.push(lines.slice(from, to));
    // "Claims of March ... Page 1 of 3" is no name of a column: its number goes up with the pages.
    return page > first ? bare[page] : lines.slice(0, to).filter((line, index) => index >= from || above[index].has(plain(line)));
  });
  return { rest, bare };
}

/** Lines of a page that may be a table without lines drawn: from the first with several pieces to the last, parted where a paragraph runs across. */
function stretchesOf(lines: readonly Line[], width: number): Line[][] {
  const found: Line[][] = [];
  let open: Line[] = [];
  const close = () => {
    const several = open.flatMap((line, index) => line.pieces.length > 1 ? [index] : []);
    if (several.length) {
      let first = several[0], last = several.at(-1)!;
      const left = Math.min(...open.filter((line) => line.pieces.length > 1).map((line) => line.pieces[0].x)) + 12;
      // A cell's other lines, above and below the row they belong to.
      const near = (one: Line | undefined, other: Line) => Boolean(one && Math.abs(one.size - other.size) < 1 && one.pieces[0].x > left && Math.abs(one.y - other.y) < one.size * 2.1);
      while (near(open[last + 1], open[last])) last++;
      // "Order 4711" above its steps, where others like it follow: that is no title.
      const again = (over: Line | undefined) => Boolean(over && open.slice(first + 1, last).some((line) => line.pieces.length === 1 && Math.abs(line.pieces[0].x - over.pieces[0].x) < 1 && plain(line).split(" ")[0] === plain(over).split(" ")[0]));
      while (again(open[first - 1])) first--;
      // Its rows may begin on the next page.
      while (open[last + 1] && again(open[last + 1])) last++;
      while (near(open[first - 1], open[first])) first--;
      found.push(open.slice(first, last + 1));
    }
    open = [];
  };
  for (const line of lines) {
    const last = open.at(-1), across = line.pieces.length === 1 && line.pieces[0].width > width * 0.5;
    if (across || last && line.y - last.y > Math.max(line.size * 7, 60)) close();
    if (!across) open.push(line);
  }
  close();
  return found;
}

interface Stretch { page: number; lines: Line[]; title: string; flats: number[]; }

/** Whether the columns of one stretch hold the lines of another as well. */
function sameColumns(one: readonly Line[], mine: readonly number[], other: readonly Line[]): boolean {
  const fits = (cuts: readonly number[], lines: readonly Line[]) => {
    const pieces = lines.flatMap((line) => line.pieces), crossed = pieces.filter((piece) => cuts.some((cut) => piece.x < cut - 1 && end(piece) > cut + 1)).length;
    const left = Math.min(...pieces.map((piece) => piece.x)), right = Math.max(...pieces.map(end));
    return crossed <= Math.max(pieces.length > 40 ? 1 : 0, pieces.length * 0.03) && cuts.filter((cut) => cut <= left || cut >= right).length <= cuts.length * 0.34;
  };
  const theirs = columnCuts(other);
  return fits(mine, other) && (other.filter((line) => line.pieces.length > 2).length < 15 || fits(theirs, one.slice(-80)) && Math.abs(mine.length - theirs.length) <= Math.max(1, mine.length * 0.34));
}

/** The tables without lines drawn around their cells, each over all the pages it goes on. */
function blankParts(stretches: readonly Stretch[]): Part[] {
  const tables: Stretch[][] = [];
  // Where the columns of the table so far part is asked again once it is half as long again, not with each of hundreds of pages.
  let lines: Line[] = [], cuts: number[] = [], asked = 0;
  for (const stretch of stretches) {
    if (lines.length > asked * 1.5) { cuts = columnCuts(lines); asked = lines.length; }
    if (tables.length && sameColumns(lines, cuts, stretch.lines)) { tables.at(-1)!.push(stretch); lines.push(...stretch.lines); }
    else { tables.push([stretch]); lines = [...stretch.lines]; asked = 0; }
  }
  const made: Set<string>[] = [];
  // The pages right of others, where a sheet is wider than the paper, have their rows at the same heights.
  const heights = (rows: readonly { page: number; y: number }[], near: readonly number[]) => { const pages = [...new Set(rows.map((row) => row.page))]; return rows.map((row) => near.map((off) => `${pages.indexOf(row.page)}|${Math.round(row.y / 2) + off}`)); };
  return tables.flatMap((table, group): Part[] => {
    const all = table.flatMap((part) => part.lines), cuts = columnCuts(all), columns = cuts.length + 1;
    if (columns < 2 || all.length < 2) return [];
    const flats = new Map(table.map((part) => [part, part.flats])), owner = new Map<Laid, Stretch>();
    const laid = table.flatMap((part) => part.lines.map((line): Laid => { const made = { y: line.y, size: line.size, page: part.page, cells: inColumns(line.pieces, cuts) }; owner.set(made, part); return made; }));
    const ruled = table.every((part) => part.flats.length > part.lines.length / 8 && part.flats.length > 2);
    const told = heights(laid, [0, -1, 1]), besides = laid.length > 8 && made.some((rows) => told.filter((places) => places.some((place) => rows.has(place))).length > told.length * 0.98);
    const blocks = besides ? laid.map((line) => [line]) : rowBlocks(laid, columns, ruled ? (line) => { const part = owner.get(line)!; return table.indexOf(part) * 1e6 + bandOf(flats.get(part)!, line.y - line.size * 0.3); } : null);
    made.push(new Set(heights(blocks.map((block) => block[0]), [0]).flat()));
    const held = new Map<Stretch, Laid[][]>();
    for (const block of blocks) { const part = owner.get(block[0])!, own = held.get(part); if (own) own.push(block); else held.set(part, [block]); }
    return table.map((part): Part => ({
      page: part.page, top: part.lines[0].y, columns, title: part.title, group,
      rows: (held.get(part) ?? []).map((block) => ({ y: block[0].y, page: part.page, cells: Array.from({ length: columns }, (_, column) => rowText(block, column)) })),
    }));
  });
}

interface Told { page: number; index: number; table: PdfTreeTable; }
/** The tables the file tells of. Browsers leave out a cell without text, so the others are put in their columns by where they stand. */
function toldParts(told: readonly Told[], read: readonly Line[][]): Part[] {
  const groups = new Map<string, Told[]>();
  for (const one of told) { const key = `${one.index}|${one.table.size}`, held = groups.get(key); if (held) held.push(one); else groups.set(key, [one]); }
  return [...groups.values()].flatMap((group): Part[] => {
    const all = group.flatMap(({ table }) => table.rows), most = Math.max(...all.map((row) => row.cells.length));
    const spread = (cells: readonly PdfCell[]): PdfText[] => cells.filter((cell) => cell.length).map((cell) => { const x = Math.min(...cell.map((text) => text.x)); return { text: "", x, y: 0, size: cell[0].size, width: Math.max(...cell.map(end)) - x }; });
    const cuts = all.every((row) => row.cells.length === most) ? [] : columnCuts(all.map((row) => ({ y: 0, size: 8, pieces: spread(row.cells) })));
    const columns = cuts.length + 1 >= most ? cuts.length + 1 : most;
    const placed = (cells: readonly PdfCell[]): string[] => {
      if (cuts.length + 1 < most) return Array.from({ length: columns }, (_, column) => cellText(cells[column] ?? []));
      const row = Array.from({ length: columns }, () => "");
      for (const cell of cells) if (cell.length) { const [{ x, width }] = spread([cell]), column = cuts.filter((cut) => cut < x + width / 2).length; row[column] = [row[column], cellText(cell)].filter(Boolean).join(" "); }
      return row;
    };
    return group.map(({ page, index, table }): Part => {
      const rows = table.rows.map((row): Row => ({ place: row.place, page, y: Math.min(...row.cells.flat().map((text) => text.y)), cells: placed(row.cells) })), top = Math.min(...rows.map((row) => row.y));
      return { page, top, columns, rows, title: titleOver(read[page], top - 4), told: { table: index, size: table.size } };
    });
  });
}

const same = (one: Row | undefined, other: Row | undefined): boolean => Boolean(one && other && one.cells.length === other.cells.length && one.cells.every((cell, index) => cell.replace(/\s/g, "") === other.cells[index].replace(/\s/g, "")));
const isHeads = (row: Row): boolean => row.cells.filter(Boolean).length > Math.max(1, row.cells.length * 0.7) && !row.cells.some((cell) => looksLikeDate(cell) || /^[-+]?[\d.,]+$/.test(cell));

/** "Order no.: 4711" over the steps of an order, where the next page or table says it of another: those lines of `part`. */
function headedBy(part: Part, others: readonly Part[]): Line[] {
  const label = (line: Line) => { const text = plain(line); return /^[^:]{2,40}(?=:)/.exec(text)?.[0] ?? text.split(" ")[0]; };
  return (part.above ?? []).filter((line) => line.pieces.length <= part.columns && others.some((other) => other !== part && other.above?.some((over) => label(over) === label(line) && plain(over) !== plain(line))));
}
/** Each of several pages or tables with a case of its own, its lines above the header again, as such a sheet would hold them. */
function headedApart(parts: readonly Part[]): Part[] {
  const first = parts[0], alike = parts.filter((part) => same(part.rows[0], first?.rows[0]));
  if (alike.length < 2 || !first || !isHeads(first.rows[0])) return [...parts];
  const headed = alike.map((part) => headedBy(part, alike));
  if (headed.filter((lines) => lines.length).length < alike.length * 0.8) return [...parts];
  return parts.map((part) => {
    const lines = headed[alike.indexOf(part)];
    if (!lines?.length) return part;
    return { ...part, headed: true, rows: [...lines.map((line): Row => ({ y: line.y, page: part.page, cells: Array.from({ length: part.columns }, (_, column) => line.pieces[column]?.text.trim() ?? "") })), ...part.rows] };
  });
}

interface Table { columns: number; title: string; parts: Part[]; rows: Row[]; }

/** Parts on following pages as one table: the header stays once, and a row cut by the end of a page is whole again. */
function onePerTable(parts: readonly Part[]): Table[] {
  const tables: Table[] = [];
  for (const part of parts) {
    const table = tables.at(-1), told = table?.parts.at(-1)?.told;
    let rows = part.rows;
    const first = rows[0], heads = table?.rows[0];
    const again = same(first, heads), goesOn = table && table.columns === part.columns && (part.headed || (part.told && told ? part.told.size === told.size && part.told.table === told.table || again : again || part.group !== undefined && part.group === table.parts.at(-1)!.group || !isHeads(first) || !isHeads(heads!)));
    if (!table || !goesOn) { tables.push({ columns: part.columns, title: part.title, parts: [part], rows: [...rows] }); continue; }
    if (part.headed) { table.parts.push(part); table.rows.push(...rows); continue; }
    while (rows.length && table.rows.slice(0, 3).some((row, index) => index === part.rows.length - rows.length && same(row, rows[0]))) rows = rows.slice(1);
    const last = table.rows.at(-1)!, next = rows[0];
    if (next) {
      const few = next.cells.filter(Boolean).length <= part.columns / 2, filled = (column: number) => table.rows.filter((row) => row.cells[column]).length / table.rows.length;
      const cut = next.place !== undefined ? next.place === last.place : table.rows.length > 8 && few && next.cells.some((cell, column) => !cell && filled(column) > 0.97);
      if (cut) { last.cells = last.cells.map((cell, column) => cell === next.cells[column] ? cell : joinedLines([cell, next.cells[column]])); rows = rows.slice(1); }
    }
    table.parts.push(part);
    table.rows.push(...rows);
  }
  return tables;
}

/** The firm and the time a list is of stand over its header, farther from it than its rows from each other: they are no rows of it. */
function withoutLinesOver(table: Table): void {
  const pitch = table.rows.flatMap((row, index) => index && row.page === table.rows[index - 1].page ? [row.y - table.rows[index - 1].y] : []).sort((a, b) => a - b), usual = pitch[pitch.length >> 1];
  if (!usual || table.rows.length < 6) return;
  const filled = (row: Row) => row.cells.filter(Boolean).length, word = (row: Row) => (row.cells.find(Boolean) ?? "").split(" ")[0];
  for (let index = Math.min(5, table.rows.length - 2); index > 0; index--)
    if (isHeads(table.rows[index]) && table.rows[index].y - table.rows[index - 1].y > usual * 1.25 && table.rows.slice(0, index).every((row) => filled(row) <= table.columns * 0.6 && !table.rows.slice(index).some((other) => filled(other) <= table.columns * 0.6 && word(other) === word(row)))) { table.rows.splice(0, index); return; }
}

/** Excel puts the columns that do not fit the paper on pages of their own, after all rows of the first: put beside them again. */
function besideAgain(tables: readonly Table[]): Table[] {
  const joined: Table[] = [];
  for (const table of tables) {
    const before = joined.at(-1), pages = (of: Table) => new Set(of.rows.map((row) => row.page)).size;
    const pairs = before && before.columns > 1 && !table.parts.some((part) => before.parts.some((other) => other.page === part.page)) && pages(before) === pages(table) ? rowsBeside(before, table) : null;
    if (!pairs || !before) { joined.push(table); continue; }
    before.rows = pairs;
    before.columns += table.columns;
  }
  return joined.filter((table) => table.columns > 1);
}
function rowsBeside(before: Table, after: Table): Row[] | null {
  const pagesOf = (table: Table) => [...new Set(table.rows.map((row) => row.page))], mine = pagesOf(before), theirs = pagesOf(after);
  const held = new Map<string, Row>();
  for (const row of after.rows) held.set(`${theirs.indexOf(row.page)}|${Math.round(row.y / 2)}`, row);
  let met = 0;
  const rows = before.rows.map((row) => {
    const place = Math.round(row.y / 2), page = mine.indexOf(row.page), other = [0, 1, -1].map((off) => held.get(`${page}|${place + off}`)).find(Boolean);
    if (other) met++;
    return { ...row, cells: [...row.cells, ...(other?.cells ?? Array.from({ length: after.columns }, () => ""))] };
  });
  return met >= after.rows.length * 0.98 && met >= 3 ? rows : null;
}

/** The tables of a PDF as the sheets of a workbook, and its lines for a document that holds none. */
export function pdfSheets(pages: readonly PdfPage[]): { sheets: WorkbookSheet[]; lines: string[] } {
  const parts: Part[] = [], read = withCells(pages.map((page) => page.texts)).map(linesOf), { rest, bare } = withoutPageMarks(read), stretches: Stretch[] = [], told: Told[] = [];
  pages.forEach((page, number) => {
    const own = page.told.filter((table) => table.rows.length && Math.max(...table.rows.map((row) => row.cells.length)) > 1);
    if (own.length) { own.forEach((table, index) => told.push({ page: number, index: page.told.length === 1 ? 0 : index, table })); return; }
    const grids = drawnTables(page, read[number]), inGrid = (line: Line) => grids.find((grid) => line.y > grid.top && line.y - line.size * 0.3 < grid.bottom);
    for (const grid of grids) {
      const own = read[number].filter((line) => inGrid(line) === grid).map((line) => ({ ...line, pieces: line.pieces.filter((piece) => end(piece) > grid.cuts[0] && piece.x < grid.cuts.at(-1)!) })).filter((line) => line.pieces.length);
      const { rows, columns } = gridPart(grid, own, number);
      if (rows.length) parts.push({ page: number, top: grid.top, columns, rows, title: titleOver(read[number], grid.top) });
    }
    const flats = oneLine(page.rules.filter((rule) => rule.flat && rule.to - rule.from > page.width * 0.3).map((rule) => rule.at), 2.2);
    for (const stretch of stretchesOf(rest[number].filter((line) => !inGrid(line)), page.width)) {
      const top = stretch[0].y - stretch[0].size, bottom = stretch.at(-1)!.y + stretch.at(-1)!.size;
      stretches.push({ lines: stretch, title: titleOver(read[number], stretch[0].y - 1), page: number, flats: flats.filter((flat) => flat > top && flat < bottom) });
    }
  });
  parts.push(...blankParts(stretches), ...toldParts(told, read));
  // The last column of a wide sheet may have a page to itself.
  const filled = new Set(parts.map((part) => part.page));
  bare.forEach((lines, page) => { if (!filled.has(page) && lines.length > 2 && lines.every((line) => line.pieces.length === 1)) parts.push({ page, top: lines[0].y, columns: 1, title: "", rows: lines.map((line) => ({ y: line.y, page, cells: [plain(line)] })) }); });
  parts.sort((a, b) => a.page - b.page || a.top - b.top);
  parts.forEach((part, index) => {
    const before = parts[index - 1], from = before?.page === part.page ? Math.max(...before.rows.map((row) => row.y)) + 1 : -Infinity;
    const over = before && before.page === part.page - 1 ? bare[before.page].filter((line) => line.y > Math.max(...before.rows.map((row) => row.y)) + line.size * 1.2) : [];
    part.above = [...over, ...bare[part.page]].filter((line, place) => place < over.length || line.y > from && line.y < (part.rows[0]?.y ?? 0) - 1 && !/^(?:https?:|\d)/.test(plain(line)));
  });
  const tables = besideAgain(onePerTable(headedApart(parts.filter((part) => part.rows.length)))), taken = new Map<string, number>();
  for (const table of tables) withoutLinesOver(table);
  const sheets = tables.filter((table) => table.rows.length > 1).map((table, index): WorkbookSheet => {
    const own = table.title.length <= 60 ? table.title.replace(/[\s:]+$/, "") : "", named = own || (tables.length > 1 ? `Table ${index + 1}` : "Table"), times = (taken.get(named) ?? 0) + 1;
    taken.set(named, times);
    return { name: times > 1 ? `${named} (${times})` : named, hidden: false, rows: table.rows.map((row) => row.cells).filter((cells) => cells.some((cell) => /[^\s=_.-]/.test(cell))) };
  });
  return { sheets, lines: rest.flatMap((lines) => lines.map(plain)) };
}

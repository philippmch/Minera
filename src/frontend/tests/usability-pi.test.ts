// Round PI: a large file's letters are looked at by the helpers, and it is sent as a slice of itself.
import { afterEach, describe, expect, it } from "vitest";
import { PIECE_BYTES } from "../src/file-text";
import { utf8TableFile } from "../src/opened-log-file";
import { helperAnswers } from "../src/table-jobs";
import { useHelpers, type HelperThread } from "../src/table-work";
import { uploadPart } from "../src/upload-part";
import { utf8Look } from "../src/utf8-look";
import { wholly } from "../src/slices";
import { likeOnesSlices } from "../src/work-list";

const bytes = (text: string) => new TextEncoder().encode(text);
const latin = (text: string) => Uint8Array.from(text, (letter) => letter.charCodeAt(0));

let asked = 0;
/** A worker as the browser's: it reads files by itself (FileReaderSync), and answers later and out of order. The pieces of `files` are known by their size. */
function helper(whole: Uint8Array, reads = true): () => HelperThread {
  return () => {
    let over = false;
    const thread: HelperThread = {
      onmessage: null, onerror: null, onmessageerror: null,
      terminate() { over = true; },
      postMessage(message) {
        asked++;
        const scope = globalThis as unknown as { FileReaderSync?: unknown };
        if (reads) scope.FileReaderSync = class { readAsArrayBuffer(part: { at: [number, number] }) { return whole.slice(...part.at).buffer; } };
        try { answers(message as never); } finally { delete scope.FileReaderSync; }
      },
    };
    const answers = helperAnswers((answer) => { setTimeout(() => { if (!over) thread.onmessage?.({ data: answer } as MessageEvent); }, asked % 3 * 4); });
    return thread;
  };
}
/** A file whose slices know their place, for the synchronous reader above. */
function logFile(content: Uint8Array, name = "log.xes"): File {
  const file = new File([content as BlobPart], name), slice = file.slice.bind(file);
  file.slice = (from = 0, to = file.size, type) => Object.assign(slice(from, to, type), { at: [from, to] });
  return file;
}
afterEach(() => { useHelpers(null); asked = 0; });

const filler = (size: number) => new Uint8Array(size).fill(97);
/** `text` put into the letters of a long file, at a place. */
const written = (size: number, ...parts: Array<[number, Uint8Array]>) => { const all = filler(size); for (const [at, part] of parts) all.set(part, at); return all; };

describe("the letters of a large file (round PI)", () => {
  it("tells ASCII, other letters and bytes that are no UTF-8", () => {
    expect(utf8Look(bytes("abc"), 3, false)).toBe("plain");
    expect(utf8Look(bytes("aäc"), 4, false)).toBe("foreign");
    expect(utf8Look(latin("aäc"), 3, false)).toBe("broken");
    expect(utf8Look(new Uint8Array(0), 4, false)).toBe("plain");
  });

  it("leaves a character that is cut to the piece it begins in", () => {
    for (const letter of ["ä", "€", "😀"]) {
      const text = bytes(`abcd${letter}efgh`), size = bytes(letter).length;
      for (let cut = 5; cut < 4 + size; cut++) {
        expect(utf8Look(text.subarray(0, cut + 3), cut, false)).toBe("foreign");
        expect(utf8Look(text.subarray(cut), 99, true)).toBe("plain");
      }
    }
    // One that never ends is not left to anybody.
    expect(utf8Look(latin("abc\xe2\x82"), 5, false)).toBe("broken");
    expect(utf8Look(latin("abc\xe2\x82efg"), 4, false)).toBe("broken");
  });

  const SIZE = 3 * PIECE_BYTES + 1000;
  const cases: Array<[string, Uint8Array]> = [
    ["plain", filler(SIZE)],
    ["with umlauts, one of them cut", written(SIZE, [PIECE_BYTES - 1, bytes("ä")], [2 * PIECE_BYTES + 5, bytes("Prüfung")])],
    ["with an old encoding in its last piece", written(SIZE, [3 * PIECE_BYTES + 20, latin(" Prüfung über Gebühr für Müller ")])],
  ];
  it.each(cases)("a long log %s is what it is without helpers", async (_, content) => {
    const alone = await utf8TableFile(logFile(content));
    useHelpers(helper(content), 4, 0);
    const file = logFile(content), found = await utf8TableFile(file);
    expect(asked).toBeGreaterThan(2);
    expect(found === file).toBe(alone.size === file.size);
    expect(await found.text() === await alone.text()).toBe(true);
  }, 60_000);

  it("is looked at by the page where the helpers cannot read it", async () => {
    const content = cases[2][1];
    useHelpers(helper(content, false), 4, 0);
    expect((await (await utf8TableFile(logFile(content))).text()).includes("Prüfung über Gebühr für Müller")).toBe(true);
  }, 60_000);
});

describe("the file as it is sent (round PI)", () => {
  it("is all of it with its type, and a small one itself", async () => {
    const small = new File(["a,b\n"], "small.csv", { type: "text/csv" }), large = new File([filler(1 << 20) as BlobPart, "end"], "large.csv", { type: "text/csv" });
    expect(uploadPart(small)).toBe(small);
    const part = uploadPart(large);
    expect(part).not.toBe(large);
    expect(part.type).toBe("text/csv");
    expect(await part.text() === await large.text()).toBe(true);
    const form = new FormData();
    form.append("log", part, large.name);
    expect((form.get("log") as File).name).toBe("large.csv");
  });
});

describe("what cases like another one came to (round PI)", () => {
  const draws = (seed: number) => (below: number) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >> 8) % below; };
  type Counts = Array<[number, number]>;
  /** By the amount from which on cases go otherwise, each possible one tried by itself. */
  function plainly(last: Float64Array, cases: number[], outcomes: number[]): (index: number) => Counts {
    const counted = (places: number[]) => { const counts = new Map<number, number>(); for (const at of places) counts.set(outcomes[at], (counts.get(outcomes[at]) ?? 0) + 1); return counts; };
    const known = cases.map((_, at) => at).filter((at) => !Number.isNaN(last[cases[at]])).sort((a, b) => last[cases[a]] - last[cases[b]]), every = counted(cases.map((_, at) => at));
    const often = [...counted(known)].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([outcome]) => outcome), most = Math.max(...every.values());
    const top = (places: number[]) => { const counts = counted(places); return Math.max(0, ...often.map((outcome) => counts.get(outcome) ?? 0)); };
    let best = most + 0.03 * cases.length, cut = 0;
    for (let place = 10; place <= known.length - 10; place++) {
      if (last[cases[known[place]]] === last[cases[known[place - 1]]]) continue;
      const right = top(known.slice(0, place)) + top(known.slice(place)) + (cases.length - known.length) * most / cases.length;
      if (right > best) { best = right; cut = place; }
    }
    if (!cut) return () => [...every];
    const under = [...counted(known.slice(0, cut))], from = [...counted(known.slice(cut))], split = last[cases[known[cut]]];
    return (index) => Number.isNaN(last[index]) ? [...every] : last[index] >= split ? from : under;
  }

  it("goes by the same amount, and names the same counts in the same order, as one by one", () => {
    let parted = 0;
    for (let seed = 1; seed <= 24; seed++) {
      const roll = draws(seed), size = 60 + roll(500), kinds = 2 + roll(9), limit = roll(1000);
      const amount = [() => roll(1000), () => roll(100_000) / 100, () => roll(1000) - 500, () => roll(20)][seed % 4];
      const last = Float64Array.from({ length: size }, () => roll(12) ? amount() : NaN), cases = Array.from({ length: size + roll(size) }, () => roll(size));
      const outcomes = cases.map((index) => roll(4) ? Number(last[index] >= limit / (seed % 4 === 3 ? 50 : 1) - (seed % 4 === 2 ? 500 : 0)) : 100 + roll(kinds));
      const table = { columns: [], people: null, amounts: { columns: [{ last, likely: "amount" }] } } as unknown as Parameters<typeof likeOnesSlices>[0];
      const like = wholly(likeOnesSlices(table, cases, outcomes)), wanted = plainly(last, cases, outcomes);
      for (let index = 0; index < size; index++) expect([...like(index)]).toEqual(wanted(index));
      if (new Set(Array.from(last, (_, index) => JSON.stringify(wanted(index)))).size > 1) parted++;
    }
    expect(parted).toBeGreaterThan(12);
  });
});

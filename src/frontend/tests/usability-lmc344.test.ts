// Round LM-C344: numbers read at single steps: from which one on it takes longer there, another step comes next, or the case ends otherwise later on.
import { describe, expect, it, vi } from "vitest";
import { attributeBreakdowns, attributeBreakdownSlices } from "../src/attribute-breakdown";
import { filteredFileOf, type FilteredFile } from "../src/filtered-files";
import { plainText } from "../src/log-parts";
import type { CombinedCause } from "../src/combined-causes";
import { extraTimeKey, extraTimeWords, type ExtraTimes } from "../src/extra-time";
import { longerWaitSlices, readNumberSlices } from "../src/log-findings";
import { farSlowSentence, mostSlowWords, reasonWords } from "../src/slow-where";
import { nextLimitTold, readingLimitWords, readingWaitSentence, readingWaitTable, withoutNumberCauses, withoutReadNumbers, type ReadingWait } from "../src/reading-waits";
import { readsNumbers } from "../src/readings";
import { inShort, reportSections, type ReportFindings } from "../src/report";
import { reportFindingSlices, reportTables } from "../src/report-findings";
import { wholly } from "../src/slices";
import { openableLogFile } from "../src/opened-log-file";
import { withXesPart, xesPart } from "../src/xes-part";
import { CompactCases } from "../src/mine-traces";
import type { MineraExport, Trace } from "../src/types";

const HOUR = 3_600_000, START = Date.UTC(2025, 0, 6, 8), iso = (time: number) => new Date(time).toISOString();
/** Numbers from 0 to 1 that look drawn, the same each time. */
const draws = (seed: number) => () => { seed = seed + 0x6d2b79f5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const names = ["Received", "Checked", "Packed", "Sent", "Sent back"];

interface Plan { /** The hours before "Checked", before "Packed", and of "Checked" itself, by the number read at "Checked". */ before?: (own: number) => number; after?: (own: number) => number; work?: (own: number) => number; /** How often "Sent back" comes right after "Checked", or at the end. */ next?: (own: number) => number; end?: (own: number) => number; key?: string; /** Whether all steps of a case have the same number. */ same?: boolean; }
function log(low: number, high: number, { before = () => 25, after = () => 25, work, next = () => 0.09, end = () => 0, key = "Gauge", same = false }: Plan, size = 600, seed = 5): Trace[] {
  const draw = draws(seed);
  return Array.from({ length: size }, (_, id) => {
    let time = START + id * 5 * HOUR;
    const number = () => Math.round(low + (high - low) * draw()), first = number(), own = same ? first : number(), later = (hours: number) => time += hours * (0.6 + 0.8 * draw()) * HOUR;
    const event = (activity: number, hours: number, takes = 0) => { const begun = later(hours), ended = takes ? later(takes) : begun; return { activity, timestamp: iso(ended), attributes: { [key]: String(activity === 1 || same ? own : number()), ...(work ? { start_timestamp: iso(begun) } : {}) } }; };
    const events = [event(0, 1, work && 1), event(1, before(own), work?.(own))];
    if (draw() < next(own)) events.push(event(4, 10, work && 1));
    events.push(event(2, after(own), work && 1), event(3, 25, work && 1));
    if (draw() < end(own)) events.push(event(4, 10, work && 1));
    return { case_id: `C${id}`, attributes: {}, events } as unknown as Trace;
  });
}
function findings(traces: readonly Trace[]): ReportFindings {
  const variants = new Map<string, number>();
  for (const { events } of traces) { const path = events.map(({ activity }) => activity).join(); variants.set(path, (variants.get(path) ?? 0) + 1); }
  const data = { dataset: "x.csv", trace_count: traces.length, event_count: traces.reduce((sum, { events }) => sum + events.length, 0), edges: [], performance: { edges: [] }, resources: { resources: [] }, traces,
    activities: names.map((name, step) => ({ name, count: traces.length, start_count: step ? 0 : traces.length, end_count: step === 3 ? traces.length : 0, rework_cases: 0 })), variants: [...variants].sort((a, b) => b[1] - a[1]).map(([path, count]) => ({ count, activities: path.split(",").map(Number) })) } as unknown as MineraExport;
  return wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never)) as ReportFindings;
}
const short = (f: ReportFindings) => inShort(f).shown.map(({ text }) => plainText(text));
const differences = (f: ReportFindings) => reportSections(f).filter(({ id }) => id === "differences").flatMap(({ blocks }) => blocks).flatMap((block) => block.kind === "list" ? block.items.map((item) => typeof item === "string" ? item : plainText(item)) : []);
const limitOf = (line: string | undefined) => Number(/ of ([\d,]+) or more/u.exec(line ?? "")?.[1].replace(/,/g, ""));

describe("round LM-C344: a number read at a step from which on it takes longer there", () => {
  it("is told of the wait after it, once, with the cases it is about", () => {
    const f = findings(log(10, 90, { after: (own) => own >= 60 ? 90 : 25 })), lines = short(f).filter((line) => line.includes("Gauge"));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^From “Checked” with Gauge of \d+ or more to “Packed” it typically takes 3\.\d days, otherwise 1(\.\d)? days?\.$/u);
    expect(Math.abs(limitOf(lines[0]) - 60)).toBeLessThanOrEqual(1);
    const [found] = f.readingWaits!, item = inShort(f).shown.find(({ text }) => plainText(text) === lines[0])!;
    expect(found).toMatchObject({ way: "after", step: 1, other: 2, above: true });
    expect(item.cases?.count).toBe(found.ids.length);
    for (const index of found.ids) expect(Number(f.data.traces![index].events.find(({ activity }) => activity === 1)!.attributes!.Gauge)).toBeGreaterThanOrEqual(found.from);
    expect(differences(f)).toContain(lines[0]);
  });
  it("is told of the wait before it, and of a low number too", () => {
    expect(short(findings(log(10, 90, { before: (own) => own < 40 ? 90 : 25 }))).filter((line) => line.includes("Gauge"))).toEqual([expect.stringMatching(/^From “Received” to “Checked” with Gauge under (39|40|41) it typically takes 3\.\d days, otherwise 1(\.\d)? days?\.$/u)]);
  });
  it("is told of the step itself", () => {
    const f = findings(log(10, 90, { work: (own) => own >= 60 ? 30 : 8 }));
    expect(f.readingWaits![0]).toMatchObject({ way: "work", step: 1, other: null });
    expect(short(f)).toContainEqual(expect.stringMatching(/^“Checked” with Gauge of \d+ or more typically takes 1\.\d days, otherwise \d(\.\d)? hours\.$/u));
  });
  it("takes the place of each of a few numbers by itself", () => {
    const f = findings(log(1, 12, { after: (own) => own >= 8 ? 90 : 25 }));
    expect(short(f).filter((line) => line.includes("Gauge"))).toEqual([expect.stringContaining("with Gauge of 8 or more to “Packed”")]);
    expect(differences(f).filter((line) => /Gauge “\d+”/u.test(line))).toEqual([]);
  });
  it("is told of a number that is another one each time", () => {
    expect(short(findings(log(1000, 200_000, { after: (own) => own >= 120_000 ? 90 : 25, key: "Mileage" })))).toContainEqual(expect.stringMatching(/with Mileage of 1[12]\d,\d{3} or more to “Packed”/u));
  });
  it("is not told where the time grows evenly, by luck, of a number that says the time, or one that numbers things", () => {
    expect(findings(log(10, 90, { after: (own) => own })).readingWaits).toEqual([]);
    for (let seed = 20; seed < 28; seed++) expect(findings(log(10, 90, {}, 300, seed)).readingWaits).toEqual([]);
    for (const key of ["Attempt", "Row number", "Remaining", "Elapsed minutes"]) expect(findings(log(10, 90, { after: (own) => own >= 60 ? 90 : 25, key })).readingWaits).toEqual([]);
  });
  it("says a range, a low number and doing it again in words, and stands in the workbook", () => {
    const item: ReadingWait = { key: "Temp", from: 2, until: 8, above: true, way: "after", step: 1, other: 1, times: 40, median: 7200, others: 90, othersMedian: 3600, lost: 1, ids: new Int32Array(0) }, hours = (seconds: number) => `${seconds / 3600} h`, said = (part: Partial<ReadingWait>) => plainText(readingWaitSentence({ ...item, ...part }, names, hours));
    expect(readingLimitWords(item)).toBe("Temp of 2 to under 8");
    expect(said({})).toBe("From “Checked” with Temp of 2 to under 8 to doing it again it typically takes 2 h, otherwise 1 h.");
    expect(said({ way: "before" })).toBe("From “Checked” to doing it again with Temp of 2 to under 8 it typically takes 2 h, otherwise 1 h.");
    expect(said({ until: undefined, above: false, way: "work", other: null })).toBe("“Checked” with Temp under 2 typically takes 2 h, otherwise 1 h.");
    expect([...readingWaitTable([item, { ...item, way: "work", other: null }], names).rows]).toEqual([["Temp of 2 to under 8", "Checked", "from there to “Checked”", 40, 2, 90, 1], ["Temp of 2 to under 8", "Checked", "the step itself", 40, 2, 90, 1]]);
    const f = findings(log(10, 90, { after: (own) => own >= 60 ? 90 : 25 }));
    expect(reportTables({ data: f.data, traces: f.data.traces!, working: { on: false, text: "" }, map: null, mapNote: null } as never, f, new Set(["differences"])).map(({ name }) => name)).toContain("Longer from a number on");
  });
});

describe("round LM-C344: small differences and big logs", () => {
  it("is not told where the others take nearly as long, or go the same way nearly as often", () => {
    expect(findings(log(10, 90, { after: (own) => own >= 60 ? 100 : 75 }, 1500)).readingWaits).toEqual([]);
    expect(findings(log(1, 12, { next: (own) => own >= 8 ? 0.45 : 0.28 }, 2000)).said?.filter(({ next, keep }) => next && keep?.row.band)).toEqual([]);
  });
  it("is asked of a mileage in a log whose numbers are too many to be numbered", () => {
    const steps = 4, cases = 5000, draw = draws(3), reader = new CompactCases(steps, { events: steps * cases, cases }, true);
    const lines = Array.from({ length: cases }, (_, id) => JSON.stringify({ case_id: `C${id}`, events: Array.from({ length: steps }, (_, at) => [at, iso(START + (id * 5 + at) * HOUR), null, null, 0, String(Math.floor(2_000_000 * draw())), String(7_000_000 + (id * steps + at) * 3 % 60_000)]) }));
    reader.add(`{"family":"ANALYSIS_TRACES","source_id":"7","run_id":"0123456789abcdef","trace_count":${cases},"event_count":${steps * cases},"shape":"compact","traces":[\n${[JSON.stringify({ columns: [["Odometer", "Serial"]] }), ...lines].join(",\n")}\n]}`);
    expect(reader.end()).toBe(true);
    reader.keep();
    const found = wholly(attributeBreakdownSlices(reader.traces!));
    expect(found.find(({ key }) => key === "Odometer")?.values).toHaveLength(5);
    expect(found.find(({ key }) => key === "Serial")?.values ?? []).toEqual([]);
  });
});

describe("round LM-C344: a number read at a step from which on cases go on otherwise", () => {
  it("is told of what comes next where each of a few numbers has too few times", () => {
    const f = findings(log(1, 12, { next: (own) => own >= 8 ? 0.4 : 0.08 })), lines = short(f).filter((line) => line.includes("Gauge"));
    expect(lines).toEqual([expect.stringMatching(/^After “Checked” with Gauge of 8 or more, “Sent back” comes next in \d\d% of the times, after the others in \d+%\.$/u)]);
    const said = f.said!.find(({ next, key }) => next && key === "Gauge")!;
    expect(said.keep).toMatchObject({ level: "event", row: { band: { from: 8, max: 12 } } });
  });
  it("is told of a mileage read at each step", () => {
    expect(short(findings(log(1000, 200_000, { next: (own) => own >= 120_000 ? 0.45 : 0.08, key: "Odometer" })))).toContainEqual(expect.stringMatching(/^After “Checked” with Odometer of 1[012]\d,\d{3} or more, “Sent back” comes next/u));
  });
  it("is not told of attempts, nor by luck", () => {
    expect(findings(log(1, 12, { next: (own) => own >= 8 ? 0.4 : 0.08, key: "Attempt" })).said?.filter(({ keep }) => keep?.row.band)).toEqual([]);
    for (let seed = 40; seed < 48; seed++) expect(findings(log(1, 12, { next: () => 0.2 }, 300, seed)).said?.filter(({ next }) => next)).toEqual([]);
  });
  it("is told of what comes of the case steps later", () => {
    const f = findings(log(70, 97, { next: () => 0, end: (own) => own < 80 ? 0.38 : 0.07 }));
    expect(f.readings).toHaveLength(1);
    expect(f.readings![0]).toMatchObject({ at: 1, above: false, step: 4 });
    expect(short(f)).toContainEqual(expect.stringMatching(/^\d\d% of the cases with Gauge under (79|80|81) at “Checked” go on to “Sent back”, \d+% of the others\.$/u));
  });
  it("is asked only of numbers that say how much", () => {
    const [entry] = attributeBreakdowns(log(1000, 200_000, { key: "Income" })), [ids] = attributeBreakdowns(log(1000, 200_000, { key: "Serial" }));
    expect(entry.values.length).toBeGreaterThan(1);
    expect(ids.values).toEqual([]);
    expect(readsNumbers(entry)).toBe(true);
  });
});

describe("round LM-C344: an XES download says which part of which log it holds", () => {
  const part: FilteredFile = { file: "orders - filtered", of: "Aufträge <2025>.csv", filters: ["only cases with Größe “M -- L” & more"], cases: 12, allCases: 80 }, xes = '<?xml version="1.0" encoding="UTF-8"?>\n<log xes.version="1.0"><trace/></log>\n';
  const gzip = async (text: string) => new Response(new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"))).blob(), gunzip = async (blob: Blob) => new Response(blob.stream().pipeThrough(new DecompressionStream("gzip"))).text();
  it("in a comment every reader passes over", async () => {
    const made = await withXesPart(new Blob([xes], { type: "text/xml" }), part), text = await made.text();
    expect(text).toMatch(/^<\?xml version="1\.0" encoding="UTF-8"\?>\n<!-- minera:part [\x20-\x7e]* -->\n<log/u);
    expect(text.slice(text.indexOf("<!--") + 4, text.indexOf(" -->"))).not.toMatch(/--|[<>&]/u);
    expect(text.replace(/\n<!-- .* -->/u, "")).toBe(xes);
    expect(made.type).toBe("text/xml");
    expect(await xesPart(made)).toEqual(part);
  });
  it("in the first bytes of a compressed one, whose text stays as it was", async () => {
    const zipped = await gzip(xes), bytes = new Uint8Array(await zipped.arrayBuffer()), named = bytes.slice();
    named[3] = 8;
    for (const file of [zipped, new Blob([named.slice(0, 10), "orders.xes\0", named.slice(10)])]) {
      const made = await withXesPart(file, part);
      expect(await xesPart(made)).toEqual(part);
      expect(await gunzip(made)).toBe(xes);
      expect(await withXesPart(made, part)).toBe(made);
    }
  });
  it("is left as it is for a whole log, and nothing is read from other files", async () => {
    const whole = new Blob([xes]);
    expect(await withXesPart(whole, null)).toBe(whole);
    const bare = new Blob(["<log/>"]);
    expect(await withXesPart(bare, part)).toBe(bare);
    for (const other of [whole, bare, await gzip(xes), new Blob([]), new Blob(['<?xml version="1.0"?>\n<!-- minera:part {broken -->\n<log/>']), new Blob(['<?xml version="1.0"?>\n<!-- made by hand -->\n<log/>'])]) expect(await xesPart(other)).toBeNull();
  });
  it("is told in a browser that never saw it, whatever the file is called by now", async () => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => void store.set(key, value), removeItem: (key: string) => void store.delete(key) });
    const file = new File([await withXesPart(new Blob([xes]), part)], "from Ana (2).xes");
    expect(await openableLogFile(file)).toBe(file);
    expect(filteredFileOf("from Ana (2).xes", 12)).toEqual({ ...part, file: "from Ana" });
    expect(filteredFileOf("from Ana (2).xes", 13)).toBeNull();
    vi.unstubAllGlobals();
  });
});

describe("round LM-C344: Cases by attribute has the numbers read at a step as the report has them", () => {
  const asked = (traces: Trace[]) => { const activities = [...names]; return { traces, activities, breakdowns: attributeBreakdowns(traces) }; };
  it("from which number on, and none of them by itself beside it", () => {
    const own = asked(log(1, 12, { after: (gauge) => gauge >= 8 ? 90 : 25 })), found = wholly(readNumberSlices(own)), waits = wholly(longerWaitSlices(own)), keys = new Set(found.waits.map(({ key }) => key));
    expect(found.waits[0]).toMatchObject({ key: "Gauge", from: 8, way: "after" });
    expect(waits.some(({ key, row }) => key === "Gauge" && !row.band)).toBe(true);
    expect(withoutReadNumbers(waits, keys).filter(({ key, row }) => key === "Gauge" && !row.band)).toEqual([]);
    expect(withoutReadNumbers(waits, new Set())).toEqual(waits);
  });
  it("of what comes next too, of that step alone", () => {
    const said = findings(log(1, 12, { next: (own) => own >= 8 ? 0.4 : 0.08 })).said!, told = nextLimitTold(said, names);
    expect([told("Gauge"), told("Gauge", 4), told("Gauge", 0), told("Other", 4)]).toEqual([true, true, false, false]);
    const cause = (words: string, step = 4, key = "Gauge") => ({ causes: [{ kind: "on", words, key }], comes: { step } }) as unknown as CombinedCause;
    expect(withoutNumberCauses([cause("“11”"), cause("“Tuesday”"), cause("“11”", 0), cause("“11”", 4, "Other")], told)).toHaveLength(3);
  });
});

describe("round LM-C344: a step that itself takes long is not told as a wait", () => {
  /** Printed one after the other, each a little after it was sent; one in nine is far larger. `known`: the start of the printing stands in the log. */
  const prints = (known: boolean, waits = false): Trace[] => { const draw = draws(9); return Array.from({ length: 400 }, (_, id) => {
    const large = id % 9 === 0, sent = START + id * 2 * HOUR, begun = sent + (waits && large ? 40 : 0.3 + 0.2 * draw()) * HOUR, printed = begun + (!waits && large ? 40 + 4 * draw() : 3 + 2 * draw()) * HOUR;
    const event = (activity: number, from: number, to: number) => ({ activity, timestamp: iso(to), attributes: { Size: large ? "XL" : "M", ...(known ? { start_timestamp: iso(from) } : {}) } });
    return { case_id: `P${id}`, attributes: { Size: large ? "XL" : "M" }, events: [event(0, sent - HOUR / 10, sent), event(1, begun, printed), event(2, printed + HOUR / 2, printed + HOUR)] } as unknown as Trace;
  }); };
  const slow = (traces: Trace[]) => { const f = findings(traces); return { f, reason: f.slowCases!.reasons[0], words: mostSlowWords(f.slowCases!, names, (seconds) => `${Math.round(seconds / 3600)} h`, "") }; };
  it("of the slowest cases", () => {
    const { reason, words, f } = slow(prints(true));
    expect(reason).toMatchObject({ kind: "wait", work: true, step: 1 });
    expect(words).toMatch(/lost most of that time at “Checked” itself, which typically took 4\d h there instead of 4 h\.$/u);
    expect(reasonWords(reason, names)).toBe("“Checked” itself took long");
    expect(farSlowSentence(f.slowCases!, null, names, () => "1 h").map((run) => typeof run === "string" ? run : run.b).join("")).toContain("took long at “Checked” itself");
  });
  it("but where they waited for it, or no start is known, as before", () => {
    for (const traces of [prints(false), prints(true, true)]) {
      const { reason, words } = slow(traces);
      expect(reason).toMatchObject({ kind: "wait", step: 1 });
      expect("work" in reason).toBe(false);
      expect(words).toContain("waiting for “Checked”");
    }
  });
  it("of what the longer cases with a value lose their time on", () => {
    const told = (traces: Trace[]) => { const f = findings(traces); return [...f.extraTimes?.values() ?? []].filter(({ kind }) => kind === "until"); };
    expect(told(prints(true))).toEqual([expect.objectContaining({ work: true, step: 1 })]);
    for (const traces of [prints(false), prints(true, true)]) for (const own of told(traces)) expect("work" in own).toBe(false);
    const item = { key: "Size", value: "XL", median: 2, othersMedian: 1 } as never, times = new Map([[extraTimeKey(item), { kind: "until", work: true, step: 1, mean: 9, othersMean: 4, often: false }]]) as ExtraTimes;
    expect(extraTimeWords(times, item, names, (seconds) => `${seconds} s`)).toBe(" Most of that is “Checked” itself: 9 s on average, the others 4 s.");
  });
});

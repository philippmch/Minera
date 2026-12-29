// Round LM-C273: rows of what is still to come, cases that are overdue as the log ends, which of a filter's cases are in time,
// a value with short cases that still run, and the end that sets cases far apart.
import { describe, expect, it } from "vitest";
import { fileWithoutRowsAhead, rowsAhead } from "../src/csv-rows-ahead";
import { keepEveryEvent, stepsReadTogether } from "../src/csv-step-marks";
import { casesOfLogSlices } from "../src/flat-cases";
import { endsInShort, strongInShort, type EndBoard } from "../src/how-they-end";
import { plainText } from "../src/log-parts";
import { readyTableAhead } from "../src/readied-table";
import { reportSections, type ReportSection } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import type { MineraExport, Trace } from "../src/types";

/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2025, 0, 6);
const iso = (time: number) => new Date(time).toISOString();

interface Step { step: number; at: number; from?: number; who?: string; more?: Record<string, string> }
const trace = (id: number, steps: readonly Step[], attributes: Record<string, string> = {}) => ({ case_id: `C${id}`, attributes: {}, events: [...steps].sort((a, b) => a.at - b.at).map(({ step, at, from, who, more }) => ({
  activity: step, resource: who ?? null, timestamp: iso(at), attributes: { ...attributes, ...more, ...(from === undefined ? {} : { start_timestamp: iso(from) }) },
})) }) as unknown as Trace;

/** What is found out about a log, `whole` the one it was filtered from. */
function foundIn(names: readonly string[], traces: readonly Trace[], whole?: readonly Trace[]) {
  const counts = names.map(() => [0, 0, 0]), edges = new Map<string, { source: number; target: number; count: number }>(), variants = new Map<string, { count: number; activities: number[] }>();
  for (const { events } of traces) {
    const steps = events.map(({ activity }) => activity as unknown as number), key = steps.join();
    steps.forEach((step, at) => {
      counts[step][0]++; if (!at) counts[step][1]++; if (at === steps.length - 1) { counts[step][2]++; return; }
      const way = `${step},${steps[at + 1]}`, edge = edges.get(way);
      if (edge) edge.count++; else edges.set(way, { source: step, target: steps[at + 1], count: 1 });
    });
    const variant = variants.get(key);
    if (variant) variant.count++; else variants.set(key, { count: 1, activities: steps });
  }
  const data = { dataset: "log", activities: names.map((name, at) => ({ name, count: counts[at][0], start_count: counts[at][1], end_count: counts[at][2] })), edges: [...edges.values()], trace_count: traces.length, event_count: traces.reduce((all, { events }) => all + events.length, 0), variants: [...variants.values()].sort((a, b) => b.count - a.count), resources: { resources: [] } } as unknown as MineraExport;
  return wholly(reportFindingSlices({ data, traces, whole: whole && wholly(casesOfLogSlices(whole, names)), working: { on: false, text: "" }, map: null, mapNote: null } as never));
}
const linesOf = (sections: readonly ReportSection[]) => [...new Set(sections.flatMap(({ blocks }) => blocks.flatMap((block) => block.kind === "list" ? block.items.map((item) => plainText(item)) : [])))];
/** All lines the report has of a log, each once. */
const report = (names: readonly string[], traces: readonly Trace[], whole?: readonly Trace[]) => linesOf(reportSections(foundIn(names, traces, whole)));

const NOW = Date.UTC(2026, 5, 1), COURT_END = START + 300 * DAY;
interface Row { id: string; step: string; at: number }
/** A court's cases until COURT_END; `planned`: with the hearings already fixed for the ones that are open. */
function court(planned: boolean, end = COURT_END): Row[] {
  const draw = dice(23), rows: Row[] = [];
  for (let id = 0; id < 900; id++) {
    let at = START + 290 * draw() * DAY;
    for (const [step, days] of [["Issued", 0], ["Served", 9], ["Defence", 20], ["Hearing", 50], ["Judgment", 14], ["Order sent", 5]] as const) {
      at += days * (0.4 + 1.2 * draw()) * DAY;
      if (at <= end || step === "Hearing" && planned) rows.push({ id: `CV${id}`, step, at });
      if (at > end) break;
    }
  }
  return rows;
}
const dated = (rows: readonly Row[]) => { const names = [...new Set(rows.map(({ step }) => step))], ids = [...new Set(rows.map(({ id }) => id))], places = new Map(ids.map((id, at) => [id, at])); return { names, cases: rows.map(({ id }) => places.get(id)!), steps: rows.map(({ step }) => names.indexOf(step)), times: rows.map(({ at }) => at) }; };
const tableOf = (rows: readonly Row[]) => new File([`Case,Entry,When\n${rows.map(({ id, step, at }) => `${id},${step},${iso(at).slice(0, 16).replace("T", " ")}\n`).join("")}`], "court.csv");
const COLUMNS = { id: "Case", step: "Entry", time: "When" };

describe("round LM-C273: rows of what is still to come", () => {
  it("knows them by the day all else ends", () => {
    const stop = rowsAhead(dated(court(true)), NOW);
    expect(stop?.today).toBeUndefined();
    expect(Math.abs(stop!.at - COURT_END)).toBeLessThan(DAY);
  });
  it("leaves a log alone that ends as a whole, files put together, and one whose cases all go on to their end", () => {
    expect(rowsAhead(dated(court(false)), NOW)).toBeNull();
    expect(rowsAhead(dated(court(true)), NOW, true)).toBeNull();
    expect(rowsAhead(dated(court(false, Infinity)), NOW)).toBeNull();
    // Payments that come long after all else end their cases, before that day as after it.
    const rows = court(false).flatMap((row) => row.step === "Order sent" ? [row, { ...row, step: "Paid", at: row.at + 60 * DAY }] : [row]);
    expect(rowsAhead(dated(rows), NOW)).toBeNull();
  });
  it("takes what lies after today for ahead, unless the whole log does", () => {
    const rows = court(false, Infinity), last = Math.max(...rows.map(({ at }) => at));
    expect(rowsAhead(dated(rows), last - 40 * DAY)).toEqual({ at: last - 39 * DAY, today: true });
    expect(rowsAhead(dated(rows), START - 400 * DAY)).toBeNull();
  });
  it("writes the table without them and says so", async () => {
    const rows = court(true), file = tableOf(rows), ahead = rows.filter(({ at }) => at > COURT_END).length, out = (await fileWithoutRowsAhead(file, ",", COLUMNS, file, false, NOW))!;
    expect((await out.text()).trim().split("\n")).toHaveLength(rows.length - ahead + 1);
    const said = stepsReadTogether(out)!;
    expect(said.text).toContain(`${ahead} rows of “Hearing” lie after`);
    expect(said.back).toBe("Read them as steps");
    expect(await fileWithoutRowsAhead(tableOf(court(false)), ",", COLUMNS, file, false, NOW)).toBeNull();
  });
  it("is part of opening a table, but not once every row is asked for", async () => {
    const rows = court(true), text = await tableOf(rows).text(), roles = { caseColumn: "Case", activityColumn: "Entry", timestampColumn: "When" };
    const opened = (file: File) => readyTableAhead({ file, picked: file, header: "Case,Entry,When", sample: text, truncated: false, delimiter: ",", joinSteps: true, options: { delimiter: ",", ...roles }, miningOptions: roles } as unknown as Parameters<typeof readyTableAhead>[0], () => true);
    const lines = async (file: File) => (await file.text()).trim().split("\n").length - 1;
    expect(await lines((await opened(tableOf(rows)))!.file)).toBe(rows.filter(({ at }) => at <= COURT_END).length);
    expect(await lines((await opened(keepEveryEvent(tableOf(rows))))!.file)).toBe(rows.length);
  });
});

const GRANT = ["Submitted", "Panel", "Decided"], GRANT_END = START + 300 * DAY;
/** Applications with a day to be decided by; those of "Arts" wait longest. */
const grants = (() => { const draw = dice(41); return Array.from({ length: 1200 }, (_, id) => {
  const at = START + 298 * draw() * DAY, arts = draw() < 0.2, panel = at + 20 * draw() * DAY, decided = panel + (arts ? 50 : 20) * (0.6 + 0.8 * draw()) * DAY;
  return trace(id, [{ step: 0, at }, { step: 1, at: panel }, { step: 2, at: decided }].filter((step) => step.at < GRANT_END), { "Decision due": iso(Math.floor(at / DAY + 50) * DAY).slice(0, 10), Panel: arts ? "Arts" : draw() < 0.5 ? "Science" : "Health" });
}); })();
const overdue = grants.filter(({ events }) => events.length < 3 && Date.parse(String(events[0].attributes!["Decision due"])) < GRANT_END - DAY);

describe("round LM-C273: what is overdue as the log ends", () => {
  it("says how many cases, for how long and whose", () => {
    const lines = report(GRANT, grants), line = lines.find((own) => own.includes("overdue as the log ends"))!;
    expect(overdue.length).toBeGreaterThan(5);
    const told = Number(/^(\d+) cases/.exec(line)![1]);
    // Those silent for far longer than others ever were are told as stopped.
    const stopped = Number(/(\d+) cases? \(.*?\) stops? at a step/.exec(lines.join("\n"))?.[1] ?? 0);
    expect(told).toBeGreaterThan(5);
    expect(told).toBeLessThanOrEqual(overdue.length + 1);
    expect(told + stopped).toBeGreaterThanOrEqual(overdue.length - 1);
    expect(line).toMatch(/“Decision due” has passed .*days ago\. .* of them are cases with Panel “Arts”\.$/);
    expect(lines.some((own) => new RegExp(`by their Decision due; .* and ${told} of them `).test(own))).toBe(true);
  });
  it("is silent where all are in time or hardly any are over", () => {
    expect(report(GRANT, grants.filter((own) => !overdue.includes(own))).some((line) => line.includes("overdue"))).toBe(false);
    expect(report(GRANT, grants.map((own) => ({ ...own, events: own.events.slice(0, 2) }))).some((line) => line.includes("overdue"))).toBe(false);
  });
  it("judges the cases a filter keeps by the whole log", () => {
    expect(report(GRANT, overdue, grants).join("\n")).not.toMatch(/% of the cases finish by their Decision due/);
  });
});

describe("round LM-C273: the end that sets cases far apart", () => {
  const value = (words: string, over: number, cases: number[]) => ({ column: "Mileage", name: words, words: `cases with Mileage ${words}`, over, cases, apart: [0, 1], others: { over: 1000, cases: [930, 70] } });
  const board = (refused: number) => ({ ends: [{ id: "a", name: "Credited", step: 5 }, { id: "b", name: "Collected", step: 4, after: 2 }], all: { name: "All cases", over: 2000, cases: [2000 - 70 - refused, 70 + refused] }, running: 0, periods: [], changes: [], values: [value("of 100,000 or more", 1000, [1000 - refused, refused]), value("under 100,000", 1000, [930, 70])], told: [[0, 1]], together: [], tooLong: null }) as unknown as EndBoard;
  const names = ["Received", "Approved", "Refused", "Repaired", "Collected", "Credited"];
  it("says which step led to it", () => {
    expect(endsInShort(board(470), names).map((line) => plainText(line))[1]).toBe("47% of the cases with Mileage of 100,000 or more end with “Collected” after “Refused”, 7% of the others.");
  });
  it("is one of the first lines only where it tells much", () => {
    expect(strongInShort(board(470))).toEqual([false, true]);
    expect(strongInShort(board(200))).toEqual([false, false]);
  });
});

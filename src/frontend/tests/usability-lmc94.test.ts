// Round LM-C94: a log's cases split at their pauses from the open log, a table's and an XES log's.
import { describe, expect, it, vi } from "vitest";

import { analysisBlob, readAnalysisFile, type Analysis } from "../src/analysis-file";
import { stepsReadTogether } from "../src/csv-step-marks";
import { EACH_DAY, guessedVisits } from "../src/csv-visits";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { burstSlices, casesKeptWhole, keepCasesWhole, pauseCounts, xesWithPauses } from "../src/log-pauses";
import { wholly } from "../src/slices";
import type { Trace } from "../src/types";

const DAY = 86_400_000, MINUTE = 60_000, START = Date.UTC(2025, 2, 3, 8);
const iso = (at: number) => new Date(at).toISOString().replace(".000Z", "+00:00");
interface Event { at: number; step: string }
/** Two users, a visit a day for `days` days, the steps two minutes apart. */
const visits = (days: number, steps = ["home", "search", "product", "cart"]): [string, Event[]][] => ["ann", "bob"].map((user, u) => [user, Array.from({ length: days }, (_, day) =>
  steps.map((step, i) => ({ at: START + day * DAY + u * 7 * MINUTE + i * 2 * MINUTE, step }))).flat()]);
const STEPS = ["home", "search", "product", "cart", "open", "wait", "close"];
const traces = (cases: readonly [string, Event[]][]) => cases.map(([case_id, events]) => ({ case_id, events: events.map(({ at, step }) => ({ activity: STEPS.indexOf(step), timestamp: iso(at) })) })) as unknown as Trace[];
const xes = (cases: readonly [string, Event[]][], more = "") => new File([`<log xes.version="1.0"><string key="concept:name" value="my log"/>\n${cases.map(([name, events]) => `<trace>\n<string key="concept:name" value="${name}"/><string key="region" value="N"/>\n${
  events.map(({ at, step }) => `<event><string key="concept:name" value="${step}"/><date key="time:timestamp" value="${iso(at)}"/></event>`).join("\n")}\n${more}</trace>`).join("\n")}\n</log>`], "log.xes");
const names = (text: string) => [...text.matchAll(/<trace\b[^>]*>\s*<string key="concept:name" value="([^"]*)"/g)].map((match) => match[1]);

describe("round LM-C94: a log whose cases are people who come back", () => {
  it("is told by bursts that begin and end as the cases do", () => {
    const found = wholly(burstSlices(traces(visits(12)), null));
    expect(found).toMatchObject({ pause: 30, bursts: 24, whole: 2 });
    expect(found!.cases.get(30)).toBe(24);
    expect(found!.cases.get(EACH_DAY)).toBe(24);
    expect(found!.cases.get(2 * 1440)).toBe(2);
  });

  it("is no log of tickets that rest and go on where they were", () => {
    const tickets = Array.from({ length: 10 }, (_, i): [string, Event[]] => [`T-${i}`, [{ at: START + i * DAY, step: "open" }, ...Array.from({ length: 5 }, (_, day) => ["search", "wait"].map((step, j) => ({ at: START + (i + day + 1) * DAY + j * MINUTE, step }))).flat(), { at: START + (i + 9) * DAY, step: "close" }]]);
    expect(wholly(burstSlices(traces(tickets), null))).toBeNull();
  });

  it("is left alone once the person says so", () => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => { store.set(key, value); }, removeItem: (key: string) => { store.delete(key); } });
    expect(casesKeptWhole("a.csv")).toBe(false);
    keepCasesWhole("a.csv");
    expect([casesKeptWhole("a.csv"), casesKeptWhole("b.csv")]).toEqual([true, false]);
    vi.unstubAllGlobals();
  });
});

describe("round LM-C94: another pause from the open log", () => {
  it("counts the cases of a log already split, put together again", () => {
    const split = visits(12).flatMap(([user, events]) => Array.from({ length: 12 }, (_, day): [string, Event[]] => { const own = events.slice(day * 4, day * 4 + 4); return [`${user} ${iso(own[0].at).slice(0, 16).replace("T", " ")}`, own]; }));
    const counts = wholly(pauseCounts(traces(split), null, true));
    expect(counts.whole).toBe(2);
    expect([30, 1440, EACH_DAY].map((pause) => counts.cases.get(pause))).toEqual([24, 2, 24]);
    // Of the table as a whole, the cases are named by their start alone.
    expect(wholly(pauseCounts(traces([["2025-03-03", visits(1)[0][1]], ["2025-03-04", visits(2)[0][1].slice(4)]]), null, true)).whole).toBe(1);
  });
});

describe("round LM-C94: an XES log split at its pauses", () => {
  it("has a trace for each burst, with the attributes of its case, and all its events", async () => {
    const file = xes(visits(3)), log = await xesWithPauses(file, 30, null, file), text = await log.text();
    expect(names(text)).toEqual(["ann 2025-03-03 08:00", "ann 2025-03-04 08:00", "ann 2025-03-05 08:00", "bob 2025-03-03 08:07", "bob 2025-03-04 08:07", "bob 2025-03-05 08:07"]);
    expect(text.match(/<event>/g)).toHaveLength(24);
    expect(text.match(/key="region"/g)).toHaveLength(6);
    expect(text).toContain('value="my log"');
    expect(stepsReadTogether(log)).toMatchObject({ apart: file, pause: 30, text: "A new case starts after 30 minutes without an event: the 2 cases of the file are read as 6." });
  });

  it("counts days on the log's clock and pauses from a step's end", async () => {
    const event = (step: string, end: string, start?: string) => `<event>${start ? `<date key="start_timestamp" value="${start}"/>` : ""}<string key="concept:name" value="${step}"/><date key="time:timestamp" value="${end}"/></event>`;
    const file = new File([`<log><trace>${event("late", "2025-01-01T23:30:00-05:00")}${event("later", "2025-01-02T00:30:00-05:00")}<event><string key="concept:name" value="untimed"/></event></trace></log>`], "log.xes");
    const text = await (await xesWithPauses(file, EACH_DAY, null, file)).text();
    expect(names(text)).toEqual(["trace 1 2025-01-01", "trace 1 2025-01-02"]);
    expect(text.indexOf("untimed")).toBeGreaterThan(text.indexOf("trace 1 2025-01-02"));
    const long = new File([`<log><trace><string key="concept:name" value="m"/>${event("a", "2025-01-01T08:00:00Z")}${event("b", "2025-01-01T12:00:00Z", "2025-01-01T08:10:00Z")}</trace></log>`], "log.xes");
    expect(names(await (await xesWithPauses(long, 30, { kind: "column", key: "start_timestamp", dayFirst: false }, long)).text())).toHaveLength(1);
    expect(names(await (await xesWithPauses(long, 30, null, long)).text())).toHaveLength(2);
  });

  it("keeps its pause in a saved analysis", async () => {
    const file = xes(visits(3)), log = await xesWithPauses(file, 30, null, file), read = stepsReadTogether(log)!;
    const saved = await analysisBlob({ file: log, dataset: "log", filters: null, route: null, targets: [], workingHours: null, compare: null, report: null, apart: { file: read.apart, text: read.text, back: read.back, pause: read.pause } } as unknown as Analysis);
    const again = await readAnalysisFile(new File([saved], "a.zip"));
    expect(again?.apart).toMatchObject({ pause: 30, back: "Keep the cases of the file" });
  });
});

describe("round LM-C94: who did the steps of a machine's log", () => {
  it("is the machine", async () => {
    const rows = [1, 2, 3, 4, 5].flatMap((machine) => visits(6)[0][1].map(({ at, step }) => [iso(at + machine * MINUTE).slice(0, 19).replace("T", " "), `Press ${machine}`, step])), columns = ["Zeit", "Maschine", "Meldung"];
    const guess = await guessedVisits(new File([[columns, ...rows].map((row) => row.join(",")).join("\n")], "a.csv"), ",", columns, rows, guessedCsvRoles(columns, rows), { time: "Zeit" }, guessedCsvRoles);
    expect(guess).toMatchObject({ of: "Maschine", pause: 30, roles: { caseColumn: "Maschine", resourceColumn: "Maschine", activityColumn: "Meldung" } });
  });
});

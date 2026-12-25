// Round LM-C186: a step's start and end whatever the two columns are called.
import { describe, expect, it } from "vitest";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { COMBINED_TIMESTAMP, splitDateTimeColumns } from "../src/csv-date-time";
import { endsOpen, fileWithOpenEnds, openEndsText } from "../src/csv-open-ends";
import { startTitle } from "../src/csv-step-spans";
import { plainText } from "../src/log-parts";
import { readiedTable } from "../src/readied-table";
import { inShort } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import { findStartSource, sampleStartColumn, startNamed } from "../src/step-durations";
import type { MineraExport, Trace } from "../src/types";

const STEPS = ["Emergency", "Surgery", "Recovery", "Ward", "Rehab"];
const randomly = (seed: number) => () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const written = (minutes: number) => new Date(Date.UTC(2026, 2, 1) + minutes * 60_000).toISOString().slice(0, 16).replace("T", " ");

/** Stays of 60 cases as rows of case, step, when it began, when it was over; `second` makes something else of the second time. */
function stays(second: (from: number, to: number, next: () => number) => number = (_from, to) => to): string[][] {
  const next = randomly(7), rows: string[][] = [];
  for (let index = 0; index < 60; index++) {
    let at = next() * 60 * 24 * 200;
    for (let step = 0, count = 3 + Math.floor(next() * 3); step < count; step++) {
      const to = at + 20 + next() * 900;
      rows.push([`K${1000 + index * 3}`, STEPS[step]!, written(at), written(second(at, to, next)), "ABC"[index % 3]!]);
      at = to + (next() < 0.3 ? 0 : next() * 300);
    }
  }
  return rows.sort((a, b) => a[2]! < b[2]! ? -1 : 1);
}
const read = (from: string, to: string, rows: string[][]) => {
  const names = ["Case", "Unit", from, to, "Group"], roles = guessedCsvRoles(names, rows);
  return { roles, time: roles.timestampColumn, start: sampleStartColumn(names, rows, roles.timestampColumn, roles.caseColumn) };
};

describe("round LM-C186: a table with a start and an end for each step", () => {
  it.each([["Aufnahme", "Entlassung"], ["Entrada", "Salida"], ["Arrivée", "Départ"], ["Indlagt", "Udskrevet"], ["Przyjęcie", "Wypis"], ["Giriş", "Çıkış"], ["Начало", "Конец"], ["開始", "終了"], ["Entered", "Left"], ["Received", "Released"]])(
    "reads “%s” and “%s” as one step's start and end by their names", (from, to) => {
      expect(startNamed(from)).toBe(true);
      expect(startNamed(to)).toBe(false);
      const found = read(from, to, stays());
      expect([found.time, found.start, found.roles.caseColumn, found.roles.activityColumn]).toEqual([to, from, "Case", "Unit"]);
      const swapped = stays().map(([id, step, start, end, group]) => [id!, step!, end!, start!, group!]);
      expect(read(to, from, swapped)).toMatchObject({ time: to, start: from });
    });

  it("reads them by their times where the names say nothing", () => {
    for (const [from, to] of [["Got it", "Passed on"], ["T1", "T2"], ["Heat on", "Heat off"], ["Loaded", "Unloaded"]] as const) {
      expect(startNamed(from)).toBe(false);
      expect(read(from, to, stays())).toMatchObject({ time: to, start: from });
    }
  });

  it("leaves a time that is not the step's end alone", () => {
    // When the row was written, a time some days off, the next row's time, and a second time that lies past the next step.
    expect(read("Happened", "Recorded at", stays((from) => from + 3)).start).toBeNull();
    expect(read("Happened", "Due", stays((from) => from + 9000)).start).toBeNull();
    expect(read("Happened", "Next step at", stays()).start).toBeNull();
    expect(read("Happened", "Answer by", stays((from, _to, next) => from + next() * 6000)).start).toBeNull();
    // A date that is the case's own.
    const own = new Map<string, string>(), rows = stays().map(([id, step, start, , group]) => { if (!own.has(id!)) own.set(id!, start!); return [id!, step!, own.get(id!)!, start!, group!]; });
    expect(read("Ankunft", "Gemacht", rows).start).toBeNull();
  });

  it("does so where date and time of day stand in columns of their own", () => {
    const apart = stays().map(([id, step, from, to, group]) => [id!, step!, ...from!.split(" "), ...to!.split(" "), group!]);
    for (const [from, to] of [["Arrival", "Departure"], ["Aufnahme", "Entlassung"], ["Opened", "Closed"], ["Loaded", "Unloaded"]] as const) {
      const names = ["Case", "Unit", `${from} date`, `${from} time`, `${to} date`, `${to} time`, "Group"], split = splitDateTimeColumns(names, apart);
      expect(split).toMatchObject({ date: `${to} date`, time: `${to} time`, start: { date: `${from} date`, time: `${from} time` } });
      expect(startNamed(split!.start!.name)).toBe(true);
      expect(guessedCsvRoles(names, apart)).toMatchObject({ caseColumn: "Case", activityColumn: "Unit", timestampColumn: COMBINED_TIMESTAMP });
    }
  });

  it("gives a start told by its times a name the opened log finds it by", () => {
    const title = startTitle("Got it", ["Case", "Got it", "Passed on"]);
    expect(title).toBe("Got it (start)");
    expect(startTitle("Got it", ["Got it", "Got it (start)"])).toBe("Got it (start 2)");
    const traces = [...new Set(stays().map(([id]) => id!))].map((id) => ({ case_id: id, attributes: {}, events: stays().filter((row) => row[0] === id).map(([, step, from, to]) => ({ activity: STEPS.indexOf(step!), timestamp: `${to!.replace(" ", "T")}:00Z`, attributes: { [title]: from! } })) })) as unknown as Trace[];
    expect(findStartSource(traces)).toEqual({ kind: "column", key: title, dayFirst: false });
  });
});

describe("round LM-C186: steps that still run when the file was made", () => {
  // 1,500 stays sorted by time; the last twelve patients are still there.
  const next = randomly(3), rows = Array.from({ length: 1500 }, (_, index) => { const from = index * 97, to = from + 60 + next() * 2000; return [`F${1000 + Math.floor(index / 3)}`, STEPS[index % 3]!, written(from), index >= 1488 ? "" : written(to), "Remarks, with a comma"]; });
  const text = `Fallnummer;Station;Aufnahme;Entlassung;Notiz\n${rows.map((row) => row.join(";")).join("\n")}\n`, file = new File([text], "stays.csv", { type: "text/csv" });

  it("finds them far below the first rows and puts them at their start", async () => {
    expect(await endsOpen(file, ";", "Aufnahme", "Entlassung")).toBe(true);
    expect(await endsOpen(new File([text.replace(/;;/g, ";2026-07-01 08:00;")], "all.csv"), ";", "Aufnahme", "Entlassung")).toBe(false);
    const table = await readiedTable({ file, picked: file, options: { caseColumn: "Fallnummer", activityColumn: "Station", timestampColumn: "Entlassung", delimiter: ";" }, miningOptions: undefined, header: text.slice(0, text.indexOf("\n")), sample: text.slice(0, 1 << 16), delimiter: ";", joinSteps: true });
    const lines = (await table!.file.text()).trim().split("\n");
    expect(lines).toHaveLength(1501);
    expect(lines.at(-1)).toBe(`F1499;${STEPS[2]};;${rows[1499]![2]};Remarks, with a comma`);
    expect(openEndsText(table!.file)).toContain("12 steps have no “Entlassung”");
  });

  it("leaves the other rows as they are written", async () => {
    const quoted = 'id,start,end,note\n1,2026-01-01,2026-01-02,"a ""b"", c"\n2,2026-01-03,,"d, e"\n3,,,x\n';
    expect(await (await fileWithOpenEnds(new File([quoted], "a.csv"), ",", "start", "end")).text()).toBe('id,start,end,note\n1,2026-01-01,2026-01-02,"a ""b"", c"\n3,,,x\n2,,2026-01-03,"d, e"\n');
  });
});

/** A log of cases, each `[step, when it began, when it was over]` in hours. */
function log(names: readonly string[], cases: { attributes?: Record<string, string>; steps: [number, number, number][] }[]) {
  const HOUR = 3_600_000, START = Date.UTC(2026, 0, 5), at = (hours: number) => new Date(START + hours * HOUR).toISOString();
  const traces = cases.map(({ attributes = {}, steps }, index) => ({ case_id: `C${index}`, attributes, events: steps.map(([activity, from, to]) => ({ activity, timestamp: at(to), attributes: from === to ? {} : { Aufnahme: at(from) } })) })) as unknown as Trace[];
  const paths = traces.map(({ events }) => events.map(({ activity }) => activity)), variants = new Map<string, number>();
  for (const path of paths) variants.set(path.join(), (variants.get(path.join()) ?? 0) + 1);
  const data = {
    dataset: "log.csv", trace_count: traces.length, event_count: paths.flat().length, edges: [], performance: { edges: [] }, resources: { resources: [] }, traces,
    activities: names.map((name, step) => ({ name, count: paths.flat().filter((own) => own === step).length, start_count: paths.filter((path) => path[0] === step).length, end_count: paths.filter((path) => path[path.length - 1] === step).length, rework_cases: 0 })),
    variants: [...variants].sort((a, b) => b[1] - a[1]).map(([key, count]) => ({ activities: key.split(",").map(Number), count })),
  } as unknown as MineraExport;
  return inShort(wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null }))).shown.map(({ text }) => plainText(text));
}

describe("round LM-C186: what is told first", () => {
  it("says where cases stay, not the half hour between two stays", () => {
    const next = randomly(5), stay = (wait: number) => Array.from({ length: 200 }, (_, index) => { const at = index * 9, long = 40 + next() * 60; return { steps: [[0, at, at + 4], [1, at + 4 + wait, at + 4 + wait + long]] as [number, number, number][] }; });
    const lines = log(["Emergency", "Cardiology"], stay(0.5));
    expect(lines.some((line) => line.startsWith("Cases spend most time in “Cardiology”: typically"))).toBe(true);
    expect(lines.join()).not.toContain("time spent waiting");
    expect(log(["Emergency", "Cardiology"], stay(60)).join()).toContain("Cases spend most time between “Emergency” and “Cardiology”");
  });

  it("does not call cases of a single step quicker", () => {
    const next = randomly(9), cases = Array.from({ length: 1000 }, (_, index) => {
      const referral = index % 8 === 0, steps: [number, number, number][] = [];
      let at = index * 6;
      const go = (step: number) => { steps.push([step, at, at]); at += 40 + next() * 120; };
      // Rejected at once, after the call, after the interview, or hired.
      if (next() < (referral ? 0.25 : 0.6)) go(0);
      else { go(1); if (next() < 0.4) go(0); else { go(2); if (next() < 0.5) go(0); else { go(3); go(4); } } }
      return { attributes: { Source: referral ? "Referral" : ["Job board", "Agency", "Careers page"][index % 3]! }, steps };
    });
    const lines = log(["Rejected", "Phone screen", "Interview", "Offer", "Hired"], cases).join("\n");
    expect(lines).not.toMatch(/take longer|0 seconds/);
    expect(lines).toContain("Referral");
  });
});

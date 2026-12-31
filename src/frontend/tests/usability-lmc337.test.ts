// Round LM-C337: what eight exports not looked at before showed: a Lambda's log, parcels over hubs, an equipment register, a battery factory's stations, a clinic's appointments.
import { describe, expect, it } from "vitest";
import { csvHeaderLine } from "../src/app-logic";
import { brokenOverTimeSlices, brokenSince, sinceShares } from "../src/broken-rules";
import { MET, MISSED } from "../src/case-target";
import { caseBeginnings, codeGroup, codeGroupsText, fileWithCodeGroups } from "../src/code-groups";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { guessCsvRoles, momentBeside } from "../src/csv-column-guess";
import { fileWithJsonCells } from "../src/csv-json-cells";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { logCasesSlices } from "../src/over-time";
import { fileWithoutPlatformLines, keepPlatformLines, platformColumn, platformLinesText } from "../src/platform-lines";
import { readiedTable } from "../src/readied-table";
import { inShort } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import { sampleStartColumn, startNamed } from "../src/step-durations";
import type { Trace } from "../src/types";
/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR, MONDAY = Date.UTC(2025, 0, 6);
const stamp = (time: number) => new Date(time).toISOString().slice(0, 16).replace("T", " ");

describe("round LM-C337: what AWS Lambda writes between a function's messages", () => {
  const STEPS = ["Order accepted", "Stock reserved", "Invoice created"], quoted = (text: string) => `"${text.replaceAll('"', '""')}"`;
  const run = (id: number, step: number) => { const at = stamp(MONDAY + id * HOUR + step * 7 * MINUTE), request = `${String(id * 3 + step).padStart(8, "0")}-6822-4a1b-9c2d-60b241999b55`;
    return [`START RequestId: ${request} Version: $LATEST`, JSON.stringify({ level: "INFO", message: STEPS[step], orderId: `SO-${1000 + id}` }), `END RequestId: ${request}`, `REPORT RequestId: ${request}\tDuration: 61.80 ms`].map((line) => `${at},${quoted(line)},s${id % 4}`); };
  const text = `@timestamp,@message,@logStream\n${Array.from({ length: 40 }, (_, id) => STEPS.flatMap((_, step) => run(id, step))).flat().join("\n")}\n`;
  it("is left out, and the messages are read as the records they are", async () => {
    const read = (await fileWithoutPlatformLines(new File([text], "logs.csv"), text, false))!, left = await read.text();
    expect(left.trim().split("\n")).toHaveLength(121);
    expect(left).not.toContain("RequestId: ");
    expect(platformLinesText(read)).toContain("The lines AWS Lambda writes itself");
    const later = new File(["x"], "x.csv"); keepPlatformLines(read, later);
    expect(platformLinesText(later)).toBe(platformLinesText(read));
    const lines = (await (await fileWithJsonCells(read, left, false))!.text()).trim().split("\n").map((row) => row.split(","));
    expect(guessCsvRoles(lines[0], lines.slice(1))).toMatchObject({ caseColumn: "orderId", activityColumn: "message" });
    expect(await fileWithoutPlatformLines(read, left, false)).toBeNull();
  });
  it("is known in each of its forms, and only between others", () => {
    const lines = ["INIT_START Runtime Version: nodejs:22.v3", "XRAY TraceId: 1-5759e988", "EXTENSION\tName: agent", '{"time":"2025-01-06T00:00:00Z","type":"platform.start","record":{}}'];
    for (const line of lines) expect(platformColumn(["at", "message"], [["1", line], ["2", line], ["3", "Order accepted"]])).toBe(1);
    expect(platformColumn(["message"], [[lines[0]], [lines[1]]])).toBe(-1);
    expect(platformColumn(["message"], [["START of the shift"], ["END of the shift"], ["Order accepted"]])).toBe(-1);
  });
});

describe("round LM-C337: which column is what", () => {
  it("“Admin” is who did it, a “Service Area” is no team", () => {
    const rows = Array.from({ length: 90 }, (_, at) => [stamp(MONDAY + at * HOUR), ["Paula Lind", "Theo Brandt", "admin"][at * 7 % 3], ["create new", "checkout", "checkin from"][at % 3], `AS-${100 + Math.floor(at / 3)}`]);
    expect(guessCsvRoles(["Date", "Admin", "Action", "Item"], rows)).toMatchObject({ caseColumn: "Item", activityColumn: "Action", resourceColumn: "Admin" });
    const parcels = Array.from({ length: 90 }, (_, at) => [`90${1000 + Math.floor(at / 3)}`, ["Picked up", "Departed", "Delivered"][at % 3], ["MADRID", "LEIPZIG", "CAIRO"][at * 5 % 3], stamp(MONDAY + at * HOUR)]);
    expect(guessCsvRoles(["AWB", "Event", "Service Area", "At"], parcels)).toMatchObject({ caseColumn: "AWB", activityColumn: "Event" });
    expect(guessCsvRoles(["AWB", "Event", "Service Area", "At"], parcels).resourceColumn).toBeUndefined();
  });
  it("a piece is the case, not the line it is made on", () => {
    const names = ["row_id", "unit_sn", "recipe", "line_id", "operation", "equipment_id", "track_out_ts", "disposition", "operator_id"], OPS = ["Stacking", "Tab welding", "Fill", "Leak test"]
    // As they come off three lines at once, some of them back at a station once more.
    const history = (seed: number) => { const next = dice(seed); return Array.from({ length: 60 }, (_, unit) => {
      const line = 1 + Math.floor(next() * 3), recipe = ["NMC-81", "LFP-20"][Math.floor(next() * 2)]; let time = MONDAY + unit * HOUR;
      return (next() < 0.2 ? [0, 1, 2, 3, 3] : [0, 1, 2, 3]).map((op) => { time += (10 + 30 * next()) * MINUTE; return { time, cells: [`CELL${2_511_000_000 + unit * 13}`, recipe, `L${line}`, OPS[op], `${["STK", "WLD", "FIL", "LKT"][op]}-${line}`, String(Math.round(time)), op === 3 && next() < 0.2 ? "FAIL" : "PASS", `OP${11 + Math.floor(next() * 19)}`] }; });
    }).flat().sort((one, other) => one.time - other.time).slice(0, 200).map(({ cells }, at) => [String(5_510_000 + at), ...cells]); };
    for (const seed of [1, 22_222, 4_444_444]) expect(guessCsvRoles(names, history(seed))).toMatchObject({ caseColumn: "unit_sn", activityColumn: "operation" });
  });
  it("when a status was set is the time, not the day and hour the visit is booked for", () => {
    const names = ["Appt ID", "Appt Date", "Appt Time", "Status", "Changed At", "Changed By"], day = (time: number) => stamp(time).slice(0, 10);
    const rows = Array.from({ length: 120 }, (_, at) => { const visit = Math.floor(at / 3), booked = MONDAY + visit * DAY / 2 + 9 * HOUR; return [String(30_400 + visit), day(booked), stamp(booked).slice(11), ["Booked", "Arrived", "Completed"][at % 3], stamp(booked + [-5 * DAY, 4 * MINUTE, 40 * MINUTE][at % 3]), ["amy", "raj"][at % 2]]; });
    expect(guessedCsvRoles(names, rows)).toMatchObject({ caseColumn: "Appt ID", timestampColumn: "Changed At" });
    expect(momentBeside(names, rows, ["Appt Date", "Appt Time"], "Appt ID")).toBe("Changed At");
    // Where the two move on with the steps they are the time.
    const moving = rows.map((row, at) => [row[0], day(MONDAY + at * DAY), row[2], ...row.slice(3)]);
    expect(momentBeside(names, moving, ["Appt Date", "Appt Time"], "Appt ID")).toBeUndefined();
    expect(momentBeside(names, rows, ["Appt Date", "Appt Time"], undefined)).toBeUndefined();
    // What is planned is no moment either.
    expect(momentBeside(names.map((name) => name === "Changed At" ? "Planned Start" : name), rows, ["Appt Date", "Appt Time"], "Appt ID")).toBeUndefined();
  });
});

describe("round LM-C337: a step's start in milliseconds since 1970", () => {
  const names = ["unit_sn", "operation", "track_in_ts", "track_out_ts"];
  const rows = Array.from({ length: 160 }, (_, at) => { const unit = Math.floor(at / 4), from = MONDAY + unit * 5 * HOUR + at % 4 * HOUR; return [`CELL${2_511_000_000 + unit * 13}`, ["Stacking", "Fill", "Leak test", "Aging"][at % 4], String(from), String(from + (10 + at % 7) * MINUTE)]; });
  it("is found beside its end", () => {
    expect(startNamed("track_in_ts")).toBe(true);
    expect(startNamed("margin_ts")).toBe(false);
    expect(sampleStartColumn(names, rows, "track_out_ts", "unit_sn")).toBe("track_in_ts");
  });
  it("is read as its end is", async () => {
    const text = [names, ...rows].map((row) => row.join(",")).join("\n") + "\n", file = new File([text], "unit_history.csv"), options = { miningInputFormat: "csv", caseColumn: "unit_sn", activityColumn: "operation", timestampColumn: "track_out_ts" } as never;
    const read = (await readiedTable({ file, picked: file, options, miningOptions: options, header: csvHeaderLine(text)!, sample: text, delimiter: ",", joinSteps: true }))!;
    const [header, first] = (await read.file.text()).split("\n").map((line) => line.split(","));
    expect(header).toEqual(names);
    expect(first.slice(2).map((cell) => cell.slice(0, 16).replace("T", " "))).toEqual(["2025-01-06 00:00", "2025-01-06 00:10"]);
  });
});

describe("round LM-C337: what stands behind the number of a case", () => {
  const MODELS = ["ThinkPad X1", "MacBook Air", "Surface Pro"];
  const table = (idOf: (at: number) => string): [string[], string[][]] => [["Date", "Action", "Item"], Array.from({ length: 60 }, (_, at) => ["create new", "checkout", "checkin from"].map((step, n) => [stamp(MONDAY + (at * 5 + n) * HOUR), step, idOf(at)])).flat()];
  const groupOf = (idOf: (at: number) => string) => { const found = caseBeginnings(...table(idOf)); return found && [0, 1, 2].map((at) => codeGroup(idOf(at), found)); };
  it("is a column of its own", async () => {
    for (const idOf of [(at: number) => `(AS-${30_100 + at}) ${MODELS[at % 3]}`, (at: number) => `INV-${2200 + at} ${MODELS[at % 3]}`, (at: number) => `${4700 + at} - ${MODELS[at % 3]}`]) expect(groupOf(idOf)).toEqual(MODELS);
    const text = (() => { const [names, rows] = table((at) => `(AS-${30_100 + at}) ${MODELS[at % 3]}`); return [names, ...rows].map((row) => row.join(",")).join("\n") + "\n"; })();
    const read = (await fileWithCodeGroups(new File([text], "activity-report.csv"), text, false))!;
    expect((await read.text()).split("\n")[0]).toBe("Date,Action,Item,Item group");
    expect((await read.text()).split("\n")[1]).toMatch(/,ThinkPad X1$/);
    expect(codeGroupsText(read)).toBe("“Item group” is added: what stands behind each number.");
  });
  it("is none where each has its own, or nothing but a number", () => {
    expect(groupOf((at) => `(AS-${30_100 + at}) Laptop of person ${String.fromCharCode(65 + at % 26)}${String.fromCharCode(65 + Math.floor(at / 26))}`)).toBeNull();
    expect(groupOf((at) => `AS-${30_100 + at}`)).toBeNull();
    expect(groupOf((at) => `(AS-${30_100 + at}) ThinkPad X1`)).toBeNull();
  });
  it("is found by the case the first rows show, also where a serial number beside it is as good a one", () => {
    const [names, rows] = table((at) => `(AS-${30_100 + at}) ${MODELS[at % 3]}`), first = rows.slice(0, 60);
    expect(caseBeginnings(names, rows, first)?.at).toBe(2);
    expect(caseBeginnings(names, rows, first.map((row) => [row[0], row[1], ""]))).toBeNull();
  });
});

const short = (traces: Trace[], names: string[]) => {
  const paths = new Map<string, number>(); for (const { events } of traces) { const way = events.map(({ activity }) => activity).join(); paths.set(way, (paths.get(way) ?? 0) + 1); }
  const all = traces.flatMap(({ events }) => events);
  const data = { dataset: "log", activities: names.map((name, at) => ({ name, count: all.filter(({ activity }) => activity as unknown as number === at).length, start_count: 1, end_count: 1 })), edges: [], trace_count: traces.length, event_count: all.length, variants: [...paths].map(([way, count]) => ({ count, activities: way.split(",").map(Number) })), resources: { resources: [] } };
  return inShort(wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never))).shown.map(({ text }) => plainText(text as never));
};

describe("round LM-C337: a place that keeps what passes through it", () => {
  const NAMES = ["Picked up", "Departed", "Arrived", "Customs started", "Customs completed", "Delivered"], HUBS = ["LEIPZIG", "BERGAMO", "MIDLANDS", "BILLUND", "VITORIA", "OSTRAVA"], TO = ["ISTANBUL", "CAIRO", "DUBAI"];
  const parcels = (customs: number, hub = 19, second = 4) => { const next = dice(11), about = (hours: number) => hours * HOUR * (0.75 + 0.5 * next()); return Array.from({ length: 720 }, (_, id) => {
    let at = MONDAY + id * 3.7 * HOUR; const to = TO[Math.floor(next() * 3)], by = HUBS[Math.floor(next() * 6)], events: unknown[] = [];
    const step = (activity: number, hours: number, place: string) => { at += about(hours); events.push({ activity, resource: null, timestamp: new Date(Math.round(at / MINUTE) * MINUTE).toISOString(), attributes: { Location: place, Destination: to } }); };
    step(0, 0.1, "MADRID"); step(1, 5, "MADRID"); step(2, 3, by); step(1, by === "LEIPZIG" ? hub : by === "MIDLANDS" ? second : 4, by); step(2, 5, to); step(3, 1, to); step(4, to === "ISTANBUL" ? customs : 6, to); step(5, 5, to);
    return { case_id: `P-${id}`, attributes: {}, events } as unknown as Trace; }); };
  /** The place stands on both rows. */
  const KEEPS = /^From “Arrived”(?: with Location “LEIPZIG” to “Departed”| to “Departed” with Location “LEIPZIG”) it takes 1[89] hours on average, with others 4(?:\.\d)? hours\./;
  it("is told by the one wait it is", () => {
    const [line] = short(parcels(6), NAMES).filter((text) => text.includes("LEIPZIG"));
    expect(line).toMatch(KEEPS);
  });
  it("is told, too, where the cases that wait elsewhere are told first", () => {
    const lines = short(parcels(41), NAMES);
    expect(lines.some((text) => /ISTANBUL/.test(text))).toBe(true);
    expect(lines.filter((text) => KEEPS.test(text))).toHaveLength(1);
  });
  it("is told with the second place that keeps them, by the same wait", () => {
    const [line] = short(parcels(6, 19, 14), NAMES).filter((text) => text.includes("LEIPZIG"));
    expect(line).toMatch(/ With Location “MIDLANDS” it is 1[345] hours\./);
  });
  it("is not where it keeps nothing", () => expect(short(parcels(41, 4), NAMES).some((text) => /LEIPZIG/.test(text))).toBe(false));
});

describe("round LM-C337: since when, without the cases older than the log's own time", () => {
  /** Visits booked some days ahead, in the list if they were on the first day or later: of those booked before it has the ones booked long ahead. */
  const visits = () => { const next = dice(5), first = MONDAY + 30 * DAY; return Array.from({ length: 1600 }, (_, id) => {
    const booked = MONDAY + id * HOUR, ahead = next() < 0.15 ? 25 + next() * 10 : 1 + next() * 6, visit = booked + ahead * DAY;
    return { visit, long: ahead > 20, trace: { case_id: `V-${id}`, attributes: {}, events: [booked, visit, visit + HOUR].map((at, activity) => ({ activity, resource: null, timestamp: new Date(at).toISOString(), attributes: {} })) } as unknown as Trace }; }).filter(({ visit }) => visit >= first); };
  it("nothing is told of a list chosen by a later step", () => {
    const listed = visits(), { table } = wholly(logCasesSlices(listed.map(({ trace }) => trace), ["Booked", "Arrived", "Completed"])), met = Uint8Array.from(listed, ({ long }) => long ? MISSED : MET);
    const over = wholly(brokenOverTimeSlices({ met } as never, table, UTC_CLOCK))!, count = (periods: readonly { cases: number }[]) => periods.reduce((sum, { cases }) => sum + cases, 0);
    expect(count(over.periods)).toBe(listed.length);
    expect(count(over.own!)).toBeLessThan(listed.length - 8);
    expect(brokenSince(over.periods)).not.toBeNull();
    expect(over.since).toBeNull();
    expect(sinceShares(over)).toBeNull();
    expect(wholly(brokenOverTimeSlices({ met } as never, table, UTC_CLOCK))!.periods).toEqual(over.periods);
  });
  it("the shares told are those of the log's own time", () => {
    const period = (cases: number, broken: number) => ({ name: "", from: "", cases, broken });
    expect(sinceShares({ periods: [period(100, 50), period(100, 60)], own: [period(100, 10), period(100, 60)], since: 1 })).toMatchObject({ more: true, before: "10%", after: "60%" });
  });
});

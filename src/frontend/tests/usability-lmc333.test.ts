// Round LM-C333: what nine exports not looked at before showed: a theatre's register, a hand-kept audit table of a warehouse's jobs, a Polish shop's order
// log, parcels of two countries, a task queue's worker log, an estate agent's listings, a town's complaints and a machine shop's route cards.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { calendarSeconds } from "../src/calendar-seconds";
import { guessCsvRoles } from "../src/csv-column-guess";
import { milestoneColumns, milestonePlan, withMilestoneSteps } from "../src/csv-milestones";
import { ranBeside } from "../src/csv-run-states";
import { fileWithStepTexts, stepTexts } from "../src/csv-step-texts";
import { placesInTexts } from "../src/csv-text-places";
import { fileWithWrittenChanges } from "../src/csv-written-changes";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { numberStandOutSlices } from "../src/numbers-by-value";
import { logCasesSlices } from "../src/over-time";
import { programLogFile } from "../src/program-log";
import { readyTableAhead } from "../src/readied-table";
import { inShort, type SummaryItem } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import { statesOfRuns } from "../src/step-lifecycle";
import type { Trace } from "../src/types";
import { oddLines, type OddCases } from "../src/usual-lines";
import { weekTimeSlices } from "../src/week-times";
/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR, MONDAY = Date.UTC(2025, 0, 6);
const iso = (time: number) => new Date(time).toISOString().slice(0, 19).replace("T", " ");

interface Step { step: number; at: number; own?: Record<string, string> }
const trace = (id: number, steps: readonly Step[], attributes: Record<string, string> = {}) => ({ case_id: `C${id}`, attributes: {}, events: steps.map(({ step, at, own }) => ({ activity: step, resource: null, timestamp: new Date(at).toISOString(), attributes: { ...attributes, ...own } })) }) as unknown as Trace;

/** What is found out about a log. */
function foundIn(names: readonly string[], traces: readonly Trace[]) {
  const counts = names.map(() => [0, 0, 0]), edges = new Map<string, { source: number; target: number; count: number }>(), variants = new Map<string, { count: number; activities: number[] }>(), people = new Map<string, number>();
  for (const { events } of traces) {
    const steps = events.map(({ activity }) => activity as unknown as number), key = steps.join();
    for (const { resource } of events) if (resource) people.set(resource, (people.get(resource) ?? 0) + 1);
    steps.forEach((step, at) => {
      counts[step][0]++; if (!at) counts[step][1]++; if (at === steps.length - 1) { counts[step][2]++; return; }
      const way = `${step},${steps[at + 1]}`, edge = edges.get(way);
      if (edge) edge.count++; else edges.set(way, { source: step, target: steps[at + 1], count: 1 });
    });
    const variant = variants.get(key);
    if (variant) variant.count++; else variants.set(key, { count: 1, activities: steps });
  }
  const data = { dataset: "log", activities: names.map((name, at) => ({ name, count: counts[at][0], start_count: counts[at][1], end_count: counts[at][2] })), edges: [...edges.values()], trace_count: traces.length, event_count: traces.reduce((all, { events }) => all + events.length, 0),
    variants: [...variants.values()].sort((a, b) => b.count - a.count), resources: { resources: [...people].map(([name, event_count]) => ({ name, event_count })) } };
  return wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never));
}
const shortLines = (names: readonly string[], traces: readonly Trace[]) => inShort(foundIn(names, traces)).shown.map(({ text }) => plainText(text as never));


const table = (names: readonly string[], cells: readonly (readonly string[])[], name = "table.csv") => new File([[names, ...cells].map((row) => row.join(",")).join("\n") + "\n"], name, { type: "text/csv" });
const lines = async (file: File) => (await file.text()).trim().split("\n");

describe("round LM-C333: a table that says of each job that it started and how it ended", () => {
  const NAMES = ["log_id", "batch_id", "job_name", "status", "log_time", "server_name"], JOBS = ["EXTRACT_CRM", "EXTRACT_ERP", "LOAD_SALES"];
  /** Twelve nights of three jobs, the first of which fails in every fourth night and is run again. */
  const runs = (fails: (night: number) => boolean) => Array.from({ length: 12 }, (_, night) => (fails(night) ? [JOBS[0], ...JOBS] : JOBS).flatMap((job, turn) => ["STARTED", fails(night) && !turn ? "FAILED" : "COMPLETED"].map((state, end) => ["", `2025${100 + night}`, job, state, iso(MONDAY + night * DAY + turn * HOUR + end * 10 * MINUTE), `ETL0${night % 3}`]))).flat().map((row, place) => [String(place + 1), ...row.slice(1)]);
  const rows = runs((night) => night % 4 === 3);
  const open = (names: string[], cells: string[][], picked = table(names, cells)) => readyTableAhead({ file: picked, picked, header: names.join(","), sample: [names, ...cells].map((row) => row.join(",")).join("\n"), delimiter: ",", joinSteps: true, options: { caseColumn: "batch_id", activityColumn: "job_name", timestampColumn: "log_time", lifecycleColumn: "status" } } as unknown as Parameters<typeof readyTableAhead>[0], () => true);

  it("has the jobs as its steps, and not “STARTED” and “COMPLETED”", () => {
    expect(guessCsvRoles(NAMES, rows)).toMatchObject({ caseColumn: "batch_id", activityColumn: "job_name", timestampColumn: "log_time" });
    const guessed = (name: string, cells: readonly string[][] = rows, names = NAMES.map((own) => own === "job_name" ? name : own)) => ranBeside(names, cells, 3, 1);
    for (const name of ["job_name", "JobName", "Task", "etl_step", "Étape", "process name"]) expect([name, guessed(name)]).toEqual([name, name]);
    expect(guessed("server_group")).toBeUndefined();
    // One job a case, a row for each job alone, a state no run has, or a row without its job.
    expect(guessed("job_name", rows.filter((row) => row[2] === JOBS[1]))).toBeUndefined();
    expect(guessed("job_name", rows.filter((row) => row[3] === "COMPLETED"))).toBeUndefined();
    expect(guessed("job_name", rows.map((row, place) => place === 5 ? [...row.slice(0, 3), "Escalated", ...row.slice(4)] : row))).toBeUndefined();
    expect(guessed("job_name", rows.map((row, place) => place === 5 ? [...row.slice(0, 2), "", ...row.slice(3)] : row))).toBeUndefined();
  });
  it("keeps how each ended, also where the first to fail comes far down", async () => {
    const late = runs((night) => night === 11), read = (await open(NAMES, late))!, [header, first, ...rest] = await lines(read.file);
    expect(header).toBe(`${NAMES.join(",")},start_timestamp`);
    expect(first).toBe(`2,2025100,EXTRACT_CRM,COMPLETED,${iso(MONDAY + 10 * MINUTE)},ETL00,${iso(MONDAY)}`);
    expect(rest.filter((line) => line.includes(",FAILED,"))).toHaveLength(1);
    expect(rest).toHaveLength(12 * 3);
    expect(read.options.lifecycleColumn).toBeUndefined();
  });
  it("only where some word is no lifecycle's own", () => {
    expect(statesOfRuns(["STARTED", "COMPLETED", "FAILED"])).toBe(true);
    for (const words of [["STARTED", "COMPLETED"], ["FAILED", "COMPLETED"], ["STARTED", "COMPLETED", "FAILED", "Escalated"]]) expect([words, statesOfRuns(words)]).toEqual([words, false]);
  });
});

describe("round LM-C333: steps that name where they lead", () => {
  const PLACES = ["Lyon", "Marseille", "Lille", "Nantes"], NAMES = ["Colis", "Date", "Événement", "Lieu"];
  const parcels = (goes: (id: number) => string, texts = (to: string) => ["Colis pris en charge", `Colis expédié de Roissy vers ${to}`, `Colis arrivé à l’agence de ${to}`, "Colis livré"]) =>
    Array.from({ length: 40 }, (_, id) => texts(goes(id)).map((text, turn) => [`XY${1000 + id}FR`, iso(MONDAY + id * HOUR + turn * DAY), text, turn > 1 ? goes(id) : "Roissy"])).flat();
  const read = (rows: string[][], names = NAMES) => placesInTexts(new Set(rows.map((row) => row[2])), names, rows, { id: 0, step: 2 });
  it("are one step for all places, which stand in a column of their own", async () => {
    const file = table(NAMES, parcels((id) => PLACES[id % 4])), sample = await file.text(), written = (await fileWithStepTexts(file, sample, false))!;
    expect(stepTexts(written)).toMatchObject({ column: "Événement (step)", named: "Événement (place)" });
    const [header, , sent] = await lines(written);
    expect(header).toBe("Colis,Date,Événement,Événement (step),Événement (place),Lieu");
    expect(sent.split(",").slice(-3)).toEqual(["Colis expédié de Roissy", "Lyon", "Roissy"]);
    // The app reads it once more after the date is joined: not a second time.
    expect(await fileWithStepTexts(written, await written.text(), false)).toBeNull();
  });
  it("with the region they lie in", () => {
    const cities = ["São Paulo - SP", "Manaus - AM", "Belo Horizonte - MG", "Rio de Janeiro - RJ"], rows = parcels((id) => cities[id % 4], (to) => ["Objeto postado", `Objeto encaminhado de Unidade em Campinas - SP para Unidade em ${to}`, "Objeto entregue"]);
    expect(read(rows.map((row) => row[2] === "Objeto entregue" ? [...row.slice(0, 3), "CDD Manaus"] : row))).toBeNull();
    const units = rows.map((row, place) => row[2] === "Objeto entregue" ? [...row.slice(0, 3), `CDD ${cities[Math.floor(place / 3) % 4].slice(0, -5)}`] : row);
    expect(read(units, ["Objeto", "Data", "Situação", "Unidade"])?.get(rows[4][2])).toEqual(["Objeto encaminhado de Unidade em Campinas - SP para Unidade", "Manaus - AM"]);
  });
  it("not where nothing else names the places, they are results, or a case goes to several", () => {
    const alone = (id: number) => PLACES[id % 4], one = (to: string) => ["Colis pris en charge", `Colis expédié vers ${to}`, "Colis livré"];
    expect(read(parcels(alone, one))).not.toBeNull();
    expect(read(parcels(alone, one).map((row) => [...row.slice(0, 3), "Roissy"]))).toBeNull();
    expect(read(parcels(alone, one), ["Colis", "Date", "Événement", "Remarque"])).toBeNull();
    expect(read(parcels((id) => ["Approved", "Rejected", "Closed", "Paid"][id % 4], (to) => ["Ticket opened", `Moved to ${to}`, "Ticket read"]))).toBeNull();
    const rounds = Array.from({ length: 40 }, (_, id) => PLACES.map((place, turn) => [`XY${id}`, iso(MONDAY + turn * DAY), `Colis arrivé à ${place}`, place])).flat();
    expect(read(rounds)).toBeNull();
  });
});

describe("round LM-C333: a status that changes, in other languages", () => {
  const history = (change: (from: string, to: string) => string, opens: string, words = ["Nowe zamówienie", "Opłacone", "Wysłane"]) => Array.from({ length: 12 }, (_, id) => [opens, change(words[0], words[1]), change(words[1], words[2])].map((text, turn) => [`41${100 + id}`, iso(MONDAY + id * HOUR + turn * DAY), text])).flat();
  const states = async (rows: string[][]) => { const file = table(["Order", "Data", "Zdarzenie"], rows), written = await fileWithWrittenChanges(file, await file.text(), false); return written && (await lines(written)).slice(1, 4).map((line) => line.split(",").slice(-3).join("|")); };
  it("has the states as its steps, from the one it opens with on", async () => {
    expect(await states(history((from, to) => `Zmiana statusu z „${from}” na „${to}”`, "Zamówienie dodane ze statusem „Nowe zamówienie”"))).toEqual(["Status||Nowe zamówienie", "Status|Nowe zamówienie|Opłacone", "Status|Opłacone|Wysłane"]);
    expect((await states(history((from, to) => `Statut modifié de «${from}» à «${to}»`, "Commande créée", ["Payée", "Prête", "Expédiée"])))?.[2]).toBe("Status|Prête|Expédiée");
    expect((await states(history((from, to) => `Status geändert von ${from} auf ${to}`, "Bestellung angelegt", ["Neu", "Bezahlt", "Versandt"])))?.[1]).toBe("Status|Neu|Bezahlt");
  });
  it("and what names no state stays what it is", async () => {
    expect((await states(history((from, to) => `Zmiana statusu z „${from}” na „${to}”`, "Zadzwoniono w sprawie Nowe zamówienie")))?.[0].endsWith("||")).toBe(true);
  });
});

describe("round LM-C333: operations that were called off", () => {
  const NAMES = ["Op No", "Date", "Theatre", "Sent For", "In Theatre", "Left Recovery", "Status"];
  const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
  const rows = (word: string) => Array.from({ length: 80 }, (_, id) => { const from = 500 + id % 5 * 60, off = id % 8 === 3; return [`TH${100 + id}`, `${String(1 + Math.floor(id / 4)).padStart(2, "0")}/09/2025`, `Theatre ${id % 4}`, ...(off ? ["", "", ""] : [clock(from), clock(from + 20), clock(from + 90)]), off ? word : "Completed"]; });
  const cancelled = (cells: string[][]) => { const found = milestoneColumns(NAMES, cells)!, steps = found.dates.filter(({ step }) => step).map(({ name }) => name); return withMilestoneSteps([NAMES, ...cells].map((row) => row.join(",")).join("\n"), ",", milestonePlan(NAMES, found, steps)).split("\n").filter((line) => line.includes("TH103")); };
  it("stand on their day", () => {
    expect(milestoneColumns(NAMES, rows("Cancelled"))?.calledOff).toEqual({ flag: "Status", at: "Date", values: ["Cancelled"] });
    expect(cancelled(rows("Cancelled"))).toHaveLength(1);
    expect(cancelled(rows("Cancelled"))[0]).toContain("01/09/2025");
  });
  it("not those that say nothing of it", () => expect(milestoneColumns(NAMES, rows("Pending"))?.calledOff).toBeUndefined());
  it("say nothing of the hour, as their day has none", () => {
    const log = (at: (day: number, id: number) => number) => Array.from({ length: 400 }, (_, id) => { const day = MONDAY + Math.floor(id / 5) * DAY; return id % 8 === 3 ? trace(id, [{ step: 2, at: at(day, id) }]) : trace(id, [{ step: 0, at: day + (id % 40 ? 8 + id % 9 : 22) * HOUR }, { step: 1, at: day + (id % 40 ? 10 + id % 9 : 23) * HOUR + id % 7 * MINUTE }]); });
    const hours = (traces: Trace[]) => wholly(weekTimeSlices(wholly(logCasesSlices(traces, ["Sent for", "Left", "Cancelled"])), UTC_CLOCK, calendarSeconds)).filter(({ window }) => window.unit === "hour");
    expect(hours(log((day) => day))).toEqual([]);
    // Those called off at some minute of the night are.
    expect(hours(log((day, id) => day + (1 + id % 50) * MINUTE)).length).toBeGreaterThan(0);
  });
});

describe("round LM-C333: the log of a Celery worker", () => {
  const id = (at: number) => `5ccec58f-aa90-46f2-aa8e-${String(at).padStart(12, "0")}`, stamp = (at: number, second: number) => `2026-01-12 06:${String(at).padStart(2, "0")}:${String(second).padStart(2, "0")},027`;
  const text = Array.from({ length: 30 }, (_, at) => { const task = at % 2 ? "mail.deliver" : "reports.render_pdf", named = `${task}[${id(at)}]`; return [
    `[${stamp(at, 1)}: INFO/MainProcess] ${at === 0 ? `Received task: ${named}  ` : `Task ${named} received`}`,
    ...(at === 4 ? [`[${stamp(at, 2)}: INFO/ForkPoolWorker-3] ${named}: Charging card for order 4711`] : []),
    ...(at === 6 ? [`[${stamp(at, 3)}: INFO/ForkPoolWorker-3] Task ${named} retry: Retry in 60s: TimeoutError('no answer')`] : []),
    at === 8 ? `[${stamp(at, 9)}: ERROR/ForkPoolWorker-8] Task ${named} raised unexpected: ValueError('no address')\nTraceback (most recent call last):\n  File "x.py", line 3` : at === 10 ? `[${stamp(at, 9)}: INFO/MainProcess] Task ${named} revoked (expired)` : `[${stamp(at, 9)}: INFO/ForkPoolWorker-8] Task ${named} succeeded in ${(0.5 + at / 100).toFixed(2)}s: None`].join("\n"); }).join("\n");
  it("has what became of each task as its steps", async () => {
    const [header, ...rows] = await lines((await programLogFile(new File([text], "worker.log"), true))!), names = header.split(","), of = (at: number) => rows.filter((row) => row.startsWith(id(at))).map((row) => row.split(","));
    const value = (row: string[], name: string) => row[names.indexOf(name)];
    const steps = (at: number) => of(at).map((row) => value(row, "activity"));
    expect([steps(0), steps(1), steps(4), steps(6), steps(8), steps(10)]).toEqual([["Received", "Succeeded"], ["Received", "Succeeded"], ["Received", "Charging card", "Succeeded"], ["Received", "Retry", "Succeeded"], ["Received", "Failed"], ["Received", "Revoked"]]);
    expect([value(of(1)[1], "task"), value(of(1)[1], "worker"), value(of(1)[1], "seconds"), value(of(8)[1], "level")]).toEqual(["mail.deliver", "ForkPoolWorker-8", "0.51", "ERROR"]);
  });
});

describe("round LM-C333: “In short” says a thing once", () => {
  const NAMES = ["Listed", "Pending", "Back on market", "Closed"];
  /** Listings of four offices; a third of the first one's come back on the market, one in twenty of the others', and most of them go on from there. */
  const listings = () => { const next = dice(7); return Array.from({ length: 640 }, (_, id) => {
    const office = ["Harbor", "Summit", "Oak", "Lake"][id % 4], back = next() < (office === "Harbor" ? 0.3 : 0.04), at = MONDAY + id * 3 * HOUR, steps = [0, 1, ...(back ? [2, ...(next() < 0.9 ? [1] : [])] : []), 3];
    return trace(id, steps.map((step, turn) => ({ step, at: at + turn * 3 * DAY + next() * DAY })), { Office: office }); }); };
  it("not that a step is done again where the step is told that leads to it", () => {
    const found = shortLines(NAMES, listings());
    expect(found.filter((line) => line.includes("Harbor"))).toHaveLength(1);
    expect(found.find((line) => line.includes("Harbor"))).toContain("go through “Back on market”");
    expect(found.filter((line) => line.includes("more than once"))).toEqual([]);
  });
  it("but where other steps are done again it is told", () => {
    const next = dice(3), traces = listings().map((one, id) => id % 6 ? one : trace(id, [...one.events.map(({ activity, timestamp }) => ({ step: activity as unknown as number, at: Date.parse(timestamp!) })), { step: 3, at: MONDAY + id * 3 * HOUR + (20 + next()) * DAY }], one.events[0].attributes as Record<string, string>));
    expect(shortLines(NAMES, traces).some((line) => line.includes("do a step more than once"))).toBe(true);
  });
  it("nor of whom a wait is by one column and then by another", () => {
    const steps = ["Sent", "At depot", "Out", "Delivered"], next = dice(11), places = ["Lyon", "Marseille", "Lille", "Nantes", "Nice"];
    const traces = Array.from({ length: 500 }, (_, id) => { const to = places[id % 5], at = MONDAY + id * HOUR, wait = (to === "Marseille" ? 5 : 1) * (0.8 + 0.4 * next()) * DAY, depot = at + (0.8 + 0.4 * next()) * DAY;
      return trace(id, [{ step: 0, at, own: { Lieu: "Roissy" } }, { step: 1, at: depot, own: { Lieu: to } }, { step: 2, at: depot + wait, own: { Lieu: to } }, { step: 3, at: depot + wait + (4 + next()) * HOUR, own: { Lieu: to } }], { Destination: to }); });
    expect(shortLines(steps, traces).filter((line) => line.includes("Marseille"))).toEqual([expect.stringMatching(/^Cases with Destination “Marseille” take longer.*Most of that is the wait from “At depot” to “Out”/u)]);
  });

  const line = (text: string): SummaryItem => ({ at: { view: "log" }, text: [text] });
  const odd = (cases: number[]): OddCases => ({ kind: "way", cases, of: 40, often: { label: "Kind", value: "Parking", broken: 8, of: 10, others: { broken: 2, of: 30 } }, over: null }) as unknown as OddCases;
  it("nor that cases go another way than usual where they are those that end otherwise", () => {
    const names = ["Filed", "Answered", "Turned down"], traces = Array.from({ length: 40 }, (_, id) => trace(id, [{ step: 0, at: MONDAY }, { step: id < 10 ? 2 : 1, at: MONDAY + DAY }])), told = [line("32% of the cases with Office “Traffic” end with “Turned down”, 4% of the others.")], places = (count: number) => Array.from({ length: count }, (_, at) => at);
    expect(oddLines([odd(places(10))], told, { traces, names })).toEqual([]);
    expect(oddLines([odd(places(20))], told, { traces, names })).toHaveLength(1);
    expect(oddLines([odd(places(5))], told, { traces, names })).toHaveLength(1);
    expect(oddLines([odd(places(10))], [line("Cases with Office “Traffic” take longer.")], { traces, names })).toHaveLength(1);
  });
});

describe("round LM-C333: a number that is lower beside one machine alone", () => {
  const cards = (scrap: (machine: string) => number) => { const next = dice(5); return Array.from({ length: 240 }, (_, id) => trace(id, [0, 1].map((step) => { const machine = step ? `Lathe ${id % 2}` : ["CNC-07", "CNC-08", "CNC-09"][id % 3]; return { step, at: MONDAY + id * HOUR + step * HOUR, own: { Machine: machine, Scrap: String(Math.round(scrap(machine) + 2 * next())) } }; }))); };
  const told = (traces: Trace[]) => wholly(numberStandOutSlices(traces, attributeBreakdowns(traces), ["Milling", "Turning"])).filter(({ name, label }) => name === "Scrap" && label.startsWith("Machine")).map(({ label, figure, othersFigure }) => `${label} ${figure > othersFigure ? "higher" : "lower"}`);
  it("is that machine's, and not that of the others", () => expect(told(cards((machine) => machine === "CNC-07" ? 7 : machine === "CNC-08" ? 0.8 : 1))).toEqual(["Machine “CNC-07” higher"]));
  it("both are told where both are apart", () => expect(told(cards((machine) => machine === "CNC-07" ? 14 : machine === "CNC-08" ? 0 : 5))).toEqual(expect.arrayContaining(["Machine “CNC-07” higher", "Machine “CNC-08” lower"])));
});

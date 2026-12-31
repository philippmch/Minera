// Round LM-C332: what eight exports not looked at before showed: a data platform's runs, a document workflow, a labelling tool's tasks, care visits,
// requisitions, time entries, a post office's parcels and a study's sites.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { countsOn } from "../src/counts-on";
import { guessCsvRoles } from "../src/csv-column-guess";
import { areDatedNotes, datedNotes, notesNameSteps } from "../src/csv-notes";
import { rowsUnderHeader } from "../src/csv-preamble";
import { runState, runStatesOf } from "../src/csv-run-states";
import { stepsReadTogether } from "../src/csv-step-marks";
import { jsonFeed } from "../src/json-feeds";
import { ownValueSlices } from "../src/log-findings";
import { readyTableAhead } from "../src/readied-table";
import { withoutNextOfCases, type SaidOutcome } from "../src/said-outcomes";
import { wholly } from "../src/slices";
import type { Trace } from "../src/types";
/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const MINUTE = 60_000, HOUR = 60 * MINUTE, MONDAY = Date.UTC(2025, 0, 6);
const iso = (time: number) => new Date(time).toISOString().slice(0, 19).replace("T", " ");

describe("round LM-C332: a title over a header of two rows", () => {
  const TOP = ["Site", "Country", "Contract", "", "Ethics", "", "Comments"], NAMES = ["", "", "Planned", "Actual", "Planned", "Actual", ""];
  const SITES = [["IT1", "Italy", "2025-01-01", "2025-01-02", "2025-02-02", "2025-02-02", ""], ["DE2", "Germany", "2025-01-01", "", "2025-02-02", "", "Budget"], ["ES3", "Spain", "2025-01-01", "2025-01-02", "2025-02-02", "", ""]];
  const READ = ["Site", "Country", "Contract Planned", "Contract Actual", "Ethics Planned", "Ethics Actual", "Comments"];
  it("is the header, with an empty row between them or none", () => {
    for (const above of [[["Study ABC-301"]], [["Study ABC-301"], []], [["Study ABC-301"], ["As of", "9 January"], []]]) expect(rowsUnderHeader([...above, TOP, NAMES, ...SITES])).toEqual([READ, ...SITES]);
  });
  it("not where what stands above fills the row, or the names say no more by their titles", () => {
    expect(rowsUnderHeader([["a", "b", "c", "d", "e", "", ""], TOP, NAMES, ...SITES])?.[0]).not.toEqual(READ);
    const rows = [["Study"], ["Site", "", "Work", "", ""], ["No", "Name", "Begun", "Done", "By"], ["1", "A", "2025-01-01", "2025-01-02", "Ana"], ["2", "B", "2025-01-01", "2025-01-02", "Ben"]];
    expect(rowsUnderHeader(rows)?.[0]).toEqual(rows[2]);
  });
});

describe("round LM-C332: a post office's parcels", () => {
  /** Where each kind of row is from and what it says; then the first rows of the file: which parcel (they are numbered here) and which kind. */
  const KINDS = [
    ["AGF Campinas", "SP", "Objeto postado"],
    ["UT Campinas", "SP", "Objeto encaminhado de Unidade de Tratamento em Campinas - SP para Unidade de Tratamento em Manaus - AM"],
    ["UT Campinas", "SP", "Objeto encaminhado de Unidade de Tratamento em Campinas - SP para Unidade de Tratamento em São Paulo - SP"],
    ["UT Campinas", "SP", "Objeto encaminhado de Unidade de Tratamento em Campinas - SP para Unidade de Tratamento em Rio de Janeiro - RJ"],
    ["UT Campinas", "SP", "Objeto encaminhado de Unidade de Tratamento em Campinas - SP para Unidade de Tratamento em Belo Horizonte - MG"],
    ["CDD São Paulo", "SP", "Objeto saiu para entrega ao destinatário"],
    ["CDD São Paulo", "SP", "Objeto entregue ao destinatário"],
    ["CDD Rio de Janeiro", "RJ", "Objeto saiu para entrega ao destinatário"],
    ["CDD Belo Horizonte", "MG", "Objeto saiu para entrega ao destinatário"],
    ["CDD Rio de Janeiro", "RJ", "Objeto entregue ao destinatário"],
  ];
  const ROWS = "0a 1a 2a 3a 4a 5a 6a 7a 8a 0b 9a 1c 5b 3b 6d 7e 4d 9b 8b 10a 11a 12a 13a 14a 15a 16a 17a 18a 19a 20a 21a 22a 23a 24a 25a 26a 27a 28a 29a 30a 31a 32a 2d 33a 34a 10c 23b 35a 17c 18b 25b 15c 27e 13c 21c 16b 12b 26d 14c 32e 22e 19b 11c 30b 20c 1f 28d 24b 31b 29e 1g 35b 36a 37a 38a 39a 40a 41a 42a 43a 44a 45a 46a 47a 48a 49a 50a 51a 52a 53a 54a 55a 56a 57a 34d 58a 59a 60a 33b 40d 43c 61a 37e 44d 62a 47d 41e 38b 49c 4h 56d 55e 36e 50b 7i 57c 42e 48c 59d 4j".split(" ");
  const parcels = (number: (at: number) => string) => ROWS.map((row, place) => { const parcel = parseInt(row, 10), [office, state, said] = KINDS[row.charCodeAt(row.length - 1) - 97]; return [number(parcel), parcel % 3 ? "PAC" : "SEDEX", office, state, said, iso(MONDAY + place * HOUR)]; });
  const NAMES = ["Objeto", "Serviço", "Unidade", "UF", "Situação", "Time"];
  it("are told by their numbers, whatever the column is called", () => {
    expect(guessCsvRoles(NAMES, parcels((at) => `QB${100_000_000 + at * 7_919}BR`)).caseColumn).toBe("Objeto");
    expect(guessCsvRoles(["Item", ...NAMES.slice(1)], parcels((at) => `RR ${100 + at} 456 785 DE`)).caseColumn).toBe("Item");
  });
});

describe("round LM-C332: Label Studio's tasks", () => {
  const review = (at: string, accepted: boolean) => ({ id: 1, created_at: at, accepted, created_by: { id: 3, email: "lead@label.example" } });
  const task = (id: number, annotations: unknown[]) => ({ id, annotations, data: { image: `/data/${id}.jpg`, source: "web" }, created_at: "2026-01-05T07:00:00Z", project: 4 });
  const TASKS = [
    task(1, [{ completed_by: { id: 14, email: "ann@label.example" }, result: [{ value: { choices: ["Dog", "Cat"] } }, { value: { rectanglelabels: ["Cat"], x: 3 } }], was_cancelled: false, created_at: "2026-01-05T08:02:00Z", lead_time: 90.5, reviews: [review("2026-01-05T09:00:00Z", false)] }, { completed_by: 11, result: [], created_at: "2026-01-05T10:00:00Z", lead_time: 30, reviews: [review("2026-01-05T11:00:00Z", true)] }]),
    task(2, [{ completed_by: 11, result: [], was_cancelled: true, created_at: "2026-01-05T08:00:00Z", lead_time: 5 }]), task(3, []),
  ];
  it("are cases of when they came in, who worked on them for how long and what the reviewer said", () => {
    const feed = jsonFeed(TASKS)!;
    expect(feed.records.filter(({ case_id }) => case_id === "1").map(({ activity, resource }) => [activity, resource])).toEqual([["Task created", undefined], ["Annotated", "ann@label.example"], ["Review: rejected", "lead@label.example"], ["Annotated", "11"], ["Review: accepted", "lead@label.example"]]);
    expect(feed.records.find(({ activity }) => activity === "Annotated")).toMatchObject({ start_timestamp: "2026-01-05T08:00:29.500Z", timestamp: "2026-01-05T08:02:00Z", answer: "Cat, Dog", source: "web" });
    expect(feed.records.filter(({ case_id }) => case_id !== "1").map(({ case_id, activity }) => [case_id, activity])).toEqual([["2", "Task created"], ["3", "Task created"], ["2", "Skipped"]]);
    expect(feed.text).toBe("Read as Label Studio's export: a case is a task (3 of them), its steps are when it came in, each annotation with the time spent on it, and each review.");
  });
  it("and other lists with annotations are not", () => {
    expect(jsonFeed(TASKS.map(({ data: _, ...other }) => other))).toBeNull();
    expect(jsonFeed(TASKS.map((one) => ({ ...one, annotations: [{ created_at: "2026-01-05T08:00:00Z", note: "x" }] })))).toBeNull();
  });
});

describe("round LM-C332: the one of a few places where it takes longer", () => {
  /** Orders picked in a zone, begun some minutes after they came in, then packed; the zones take turns as often as they are named. */
  const orders = (zones: readonly string[], wait: (zone: string) => number, count = 600) => { const next = dice(77); return Array.from({ length: count }, (_, id) => {
    const zone = zones[Math.floor(next() * zones.length)], came = MONDAY + id * 9 * MINUTE, pick = came + wait(zone) * (0.6 + next() * 0.8) * MINUTE, pack = pick + (10 + next() * 5) * MINUTE;
    const step = (activity: number, time: number, attributes = {}) => ({ activity, timestamp: new Date(time).toISOString(), resource: "", attributes });
    return { case_id: `c${id}`, attributes: {}, events: [step(0, came), step(1, pick, { Zone: zone }), step(2, pack, { Zone: "PACK" })] };
  }) as unknown as Trace[]; };
  const told = (traces: Trace[]) => wholly(ownValueSlices({ traces, activities: ["Created", "Pick", "Pack"], breakdowns: attributeBreakdowns(traces) })).map(({ value, found }) => [value, found.mean > found.others]);
  it("is told, and not the others beside it, for all that they have most of the orders", () => {
    expect(told(orders(["A", "B", "B", "MEZZ"], (zone) => zone === "MEZZ" ? 74 : 11))).toEqual([["MEZZ", true]]);
  });
  it("of two the one that is rarer", () => {
    expect(told(orders(["A", "A", "A", "MEZZ"], (zone) => zone === "MEZZ" ? 74 : 11))).toEqual([["MEZZ", true]]);
    expect(told(orders(["A", "A", "A", "FAST"], (zone) => zone === "FAST" ? 11 : 74))).toEqual([["FAST", false]]);
  });
});

describe("round LM-C332: the same times told by two columns", () => {
  const NAMES = ["Out for delivery", "Not at home", "Delivered"];
  const next = { label: "Unit “CDD Rio”", key: "Unit", column: "", value: "Not at home", on: "Out for delivery", next: true, cases: 270, held: 63, others: 540, othersHeld: 30 } as unknown as SaidOutcome;
  const state = (held: number, step = 0, comes = 1) => [{ causes: [{ kind: "on", key: "State", words: "“RJ”", step }], comes: { step: comes, held, cases: 210 } }] as never;
  it("are told once", () => expect(withoutNextOfCases([next], state(63), NAMES)).toEqual([]));
  it("others are told as well", () => {
    for (const other of [state(40), state(63, 2), state(63, 0, 2)]) expect(withoutNextOfCases([next], other, NAMES)).toEqual([next]);
    const seldom = { ...next, held: 63, cases: 2700 } as SaidOutcome;
    expect(withoutNextOfCases([seldom], state(63), NAMES)).toEqual([seldom]);
  });
});

describe("round LM-C332: approvals kept in one cell", () => {
  const said = (cell: string) => datedNotes(cell).map(({ text, who }) => [text, who]);
  it("say what was done and by whom", () => {
    expect(said("Submitted by Ana Ruiz on 10/01/25 08:35 AM\nApproved by IT Security on 10/08/25 09:14 AM\nOrdered by Procurement on 10/09/25 09:14 AM")).toEqual([["Submitted", "Ana Ruiz"], ["Approved", "IT Security"], ["Ordered", "Procurement"]]);
    expect(said("03.03.2025: Freigegeben von Müller, Jens\n05.03.2025: Bezahlt")).toEqual([["Freigegeben", "Müller, Jens"], ["Bezahlt", ""]]);
    // Who wrote the note stays its author.
    expect(said("03.03.2025 (JM): Escalated by Finance\n05.03.2025 (KL): Paid")).toEqual([["Escalated by Finance", "JM"], ["Paid", "KL"]]);
  });
  it("so that the steps are few though everybody hands in their own", () => {
    const cells = Array.from({ length: 40 }, (_, at) => `Submitted by Person ${String.fromCharCode(65 + at % 26)}${"abcdefgh"[at % 8]} on 2025-03-03 10:00\nApproved by Finance on 2025-03-04 10:00`);
    expect([areDatedNotes(cells), notesNameSteps(cells)]).toEqual([true, true]);
  });
  it("not how it was sent, nor what a longer remark says", () => {
    expect(said("Sent by Post on 03/03/2025\nPaid on 05/03/2025")).toEqual([["Sent by Post", ""], ["Paid", ""]]);
    expect(said("12/03/2025: called the customer back and it was handled by Anna")).toEqual([["called the customer back and it was handled by Anna", ""]]);
  });
});

describe("round LM-C332: a second try", () => {
  // Forty cases of one row, four of two: the number of the try is 0 and then 1.
  const codes = Array.from({ length: 44 }, (_, id) => id < 40 ? [1] : [1, 2]).flat(), starts = Array.from({ length: 45 }, (_, id) => id <= 40 ? id : 40 + 2 * (id - 40));
  it("is how far a case got, by the column's name", () => {
    for (const name of ["RetryNo", "Retry Number", "tries", "Wiederholung"]) expect([name, countsOn(codes, starts, ["0", "1"], name)]).toEqual([name, true]);
    for (const name of ["Support level", "Country", "Entry"]) expect([name, countsOn(codes, starts, ["0", "1"], name)]).toEqual([name, false]);
  });
});

describe("round LM-C332: a run written down once for each state it is in", () => {
  const NAMES = ["Run", "Task", "Attempt Key", "Logged", "State", "Runtime"], COLUMNS = { id: "Run", step: "Task", time: "Logged" };
  const at = (minute: number) => iso(MONDAY + minute * MINUTE);
  /** Ten runs of Extract and Load; Load of every other one fails and is queued again. */
  const rows = Array.from({ length: 10 }, (_, run) => (["Extract", "Load", ...(run % 2 ? ["Load"] : [])]).flatMap((task, turn) =>
    ["Queued", "InProgress", turn === 1 && run % 2 ? "Failed" : "Succeeded"].map((state, place) => [`r${run}`, task, `k${run}-${turn}`, at(run * 1000 + turn * 100 + [0, 9, 13][place]), state, task === "Load" ? "onprem" : "cloud"]))).flat();
  const table = (names: string[], cells: string[][]) => new File([[names, ...cells].map((row) => row.join(",")).join("\n") + "\n"], "runs.csv", { type: "text/csv" });
  const open = (names: string[], cells: string[][], picked = table(names, cells), joinSteps = true) => readyTableAhead({ file: picked, picked, header: names.join(","), sample: [names, ...cells].map((row) => row.join(",")).join("\n"), delimiter: ",", joinSteps, options: { caseColumn: "Run", activityColumn: "Task", timestampColumn: "Logged" } } as unknown as Parameters<typeof readyTableAhead>[0], () => true);
  const lines = async (file: File) => (await file.text()).trim().split("\n");

  it("is one step at its end, with its start and how it ended", async () => {
    const read = (await open(NAMES, rows))!, text = await lines(read.file);
    expect(text).toHaveLength(26);
    expect(text[0]).toBe("Run,Task,Attempt Key,Logged,State,Runtime,start_timestamp,waiting since");
    expect(text.slice(1).filter((line) => line.startsWith("r1,"))).toEqual([
      `r1,Extract,k1-0,${at(1013)},Succeeded,cloud,${at(1009)},${at(1000)}`,
      `r1,Load,k1-1,${at(1113)},Failed,onprem,${at(1109)},${at(1100)}`,
      `r1,Load,k1-2,${at(1213)},Succeeded,onprem,${at(1209)},${at(1200)}`]);
    expect(stepsReadTogether(read.file)?.text).toBe("This table has a row for each state of a step (“Queued”, “InProgress”, “Succeeded” and “Failed”). They are read together: a step is one event at its end, with when it started beside it, and “State” says how it ended.");
    expect((await open(NAMES, rows, undefined, false))!.file.size).toBe(table(NAMES, rows).size);
  });
  it("by the run's own name where two of one step run at once, by their order where nothing names it", () => {
    expect(runStatesOf(NAMES, rows, COLUMNS)).toEqual({ state: "State", run: "Attempt Key" });
    const without = (cells: string[][]) => cells.map((row) => row.filter((_, column) => column !== 2));
    expect(runStatesOf(without([NAMES])[0], without(rows), COLUMNS)).toEqual({ state: "State" });
    // Neither a number for each row nor a name of the task, which is queued again, names a run.
    expect(runStatesOf(["Row", "Key", ...NAMES], rows.map((row, place) => [String(place), `${row[0]}-${row[1]}`, ...row]), COLUMNS)).toEqual({ state: "State", run: "Attempt Key" });
  });
  it("leaves a run that is not over yet at its start", async () => {
    const text = await lines((await open(NAMES, [...rows, ["r10", "Load", "k10", at(10_000), "Queued", ""], ["r10", "Load", "k10", at(10_007), "InProgress", ""]]))!.file);
    expect(text[0].endsWith(",waiting since")).toBe(true);
    expect(text.at(-1)).toBe(`r10,Load,k10,${at(10_007)},InProgress,,,${at(10_000)}`);
  });
  it("is seen where most of the first rows are still waiting", () => {
    const waiting = Array.from({ length: 150 }, (_, run) => [`w${run}`, "Load", `w${run}`, at(run), "Queued", ""]);
    expect(runStatesOf(NAMES, [...waiting, ...rows.slice(0, 30)], COLUMNS)).toEqual({ state: "State", run: "Attempt Key" });
  });
  it("keeps apart what runs at the same time", async () => {
    const both = Array.from({ length: 6 }, (_, run) => [["a", 0, "Queued"], ["b", 0, "Queued"], ["b", 1, "InProgress"], ["a", 2, "InProgress"], ["a", 5, "Failed"], ["b", 9, "Succeeded"], ["c", 10, "InProgress"], ["c", 11, "Succeeded"]].map(([key, minute, state]) => [`r${run}`, key === "c" ? "End" : "Copy", `${run}${key}`, at(run * 100 + (minute as number)), state as string, ""])).flat();
    const text = await lines((await open(NAMES, both))!.file);
    expect(text.slice(1, 4)).toEqual([`r0,Copy,0a,${at(5)},Failed,,${at(2)},${at(0)}`, `r0,Copy,0b,${at(9)},Succeeded,,${at(1)},${at(0)}`, `r0,End,0c,${at(11)},Succeeded,,${at(10)},`]);
  });
  it("adds no second start where the table has one", async () => {
    const names = [...NAMES, "Start", "End"], cells = rows.map((row, place) => [...row, place % 3 ? rows[place - place % 3 + 1][3] : "", place % 3 === 2 ? row[3] : ""]);
    const [header, first] = await lines((await open(names, cells))!.file);
    expect(header).toBe("Run,Task,Attempt Key,Logged,State,Runtime,Start,End,waiting since");
    expect(first).toBe(`r0,Extract,k0-0,${at(13)},Succeeded,cloud,${at(9)},${at(13)},${at(0)}`);
  });
  it("not where a state is no run's, each step has one row, or the states are the steps", async () => {
    const said = (change: (row: string[], place: number) => string[]) => runStatesOf(NAMES, rows.map(change), COLUMNS);
    expect(said((row, place) => place === 4 ? [...row.slice(0, 4), "Escalated", ""] : row)).toBeNull();
    expect(runStatesOf(NAMES, rows.filter((_, place) => place % 3 === 2), COLUMNS)).toBeNull();
    expect(runStatesOf(NAMES, rows.slice(0, 9), COLUMNS)).toBeNull();
    expect(said((row) => [row[0], "Status changed", ...row.slice(2)])).toBeNull();
    // A word that shows only further down, after the rows looked at.
    const names = NAMES, picked = table(names, [...rows, ["r99", "Load", "k99", at(99_999), "Escalated", ""]]);
    expect((await open(names, rows, picked))!.file).toBe(picked);
  });
  it("reads the words of several systems", () => {
    expect(["IN_PROGRESS", "timed-out", "TimedOut", "Läuft", "Annulé", "en cours", "running"].map(runState)).toEqual(["start", "complete", "complete", "start", "complete", "start", "start"]);
    expect(["Open", "Approved", "", "Closed"].map(runState)).toEqual([null, null, null, null]);
  });
});

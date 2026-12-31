// Round LM-C329: eight exports of programs not looked at before: a charging network's messages, a learning platform's statements, a chip factory's lots,
// a Brazilian office's files, a landlord's repairs, an airport's bags, an engineering change's tasks and a CRM's deals.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { calendarSeconds } from "../src/calendar-seconds";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { namesHomes, statusOfStep } from "../src/csv-column-guess";
import { stepDurationColumns } from "../src/csv-step-duration";
import { fileWithStepTexts } from "../src/csv-step-texts";
import { writtenChanges } from "../src/csv-written-changes";
import { farAheadSlices } from "../src/far-ahead";
import { casesOfLogSlices } from "../src/flat-cases";
import { openableLogFile } from "../src/opened-log-file";
import { outcomeStandOutSlices } from "../src/outcomes";
import { logCasesSlices } from "../src/over-time";
import { ownStandOutSlices } from "../src/own-standouts";
import { wholly } from "../src/slices";
import { saysStayLength } from "../src/step-lengths";
import { stepOutcomeSlices } from "../src/step-outcomes";
import type { Trace } from "../src/types";

const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2026, 0, 5, 8), iso = (time: number) => new Date(time).toISOString();
const rowsOf = (count: number, row: (at: number) => string[]) => Array.from({ length: count }, (_, at) => row(at));
type Step = readonly [step: number, after: number, attributes?: Record<string, string>];
const trace = (id: number, steps: readonly Step[], attributes: Record<string, string> = {}): Trace => { let time = START + id * 5 * HOUR; return { case_id: `c${id}`, attributes, events: steps.map(([activity, after, own]) => ({ activity, timestamp: iso(time += after * HOUR), resource: null, attributes: own ?? {} })) } as unknown as Trace; };

describe("round LM-C329: a charging station's messages", () => {
  const NAMES = ["timestamp", "sessionId", "direction", "action", "status"], WAY = [["StatusNotification", "Preparing"], ["Authorize", ""], ["StartTransaction", ""], ["StatusNotification", "Charging"], ["StopTransaction", ""], ["StatusNotification", "Available"]];
  const rows = rowsOf(120, (at) => [iso(START + at * 60_000), `s${Math.floor(at / 6)}`, "CP->CS", ...WAY[at % 6]]);
  it("which way a message went is no change of anything", () => {
    expect(writtenChanges(NAMES, rows)).toBeNull();
    const changed = rows.map((row, at) => [...row.slice(0, 2), ["New->Open", "Open->Done"][at % 2], ...row.slice(3)]);
    expect(writtenChanges(["timestamp", "sessionId", "Changes", "action", "status"], changed)).not.toBeNull();
  });
  it("the one message that tells a status is told apart by it", () => expect(statusOfStep(NAMES, rows, "action")).toBe("status"));
  it("not where other steps have one too, or it has only one", () => {
    expect(statusOfStep(NAMES, rows.map((row) => [...row.slice(0, 4), row[4] || "Accepted"]), "action")).toBeNull();
    expect(statusOfStep(NAMES, rows.map((row) => [...row.slice(0, 4), row[4] && "Available"]), "action")).toBeNull();
  });
  it("two messages may tell one, but not all of them", () => {
    const firmware = rows.map((row, at) => at % 12 === 1 ? [...row.slice(0, 3), "FirmwareStatusNotification", "Installed"] : row);
    expect(statusOfStep(NAMES, firmware, "action")).toBe("status");
    expect(statusOfStep(NAMES, rows.map((row, at) => [...row.slice(0, 3), ["Status sent", "Status read", "Status kept"][at % 3], ["Open", "Closed"][at % 2]]), "action")).toBeNull();
  });
  it("nor where no step is said to tell one, or hardly any of its rows does", () => {
    expect(statusOfStep(NAMES, rows.map((row) => [...row.slice(0, 3), row[3].replace("StatusNotification", "Heartbeat"), row[4]]), "action")).toBeNull();
    expect(statusOfStep(NAMES, rows.map((row, at) => [...row.slice(0, 4), at % 12 ? row[4] : ""]), "action")).toBeNull();
    expect(statusOfStep(NAMES, rows, undefined)).toBeNull();
  });
  it("one model's stations fail more often, though the session's stop has a reason of its own for that", () => {
    const STEPS = ["Preparing", "Start", "Faulted", "Stop", "Available"];
    const log = (early: boolean) => Array.from({ length: 600 }, (_, id) => { const bad = id % 3 === 0 && id % 5 === 0 || id % 60 === 1, reason = { reason: bad ? "EVDisconnected" : id % 2 ? "Local" : "Remote" }; return trace(id, id % 13 === 5 ? [[0, 0], [4, 0.1]] : [[0, 0, early ? reason : {}], [1, 0.1], ...(bad ? [[2, 0.2] as const] : []), [3, 0.5, reason], [4, 0.1]], { model: ["Gen1", "Gen2", "DC"][id % 3] }); });
    const told = (traces: Trace[]) => wholly(outcomeStandOutSlices(traces, wholly(logCasesSlices(traces, STEPS, null)), attributeBreakdowns(traces))).map(({ label, step }) => [label, STEPS[step]]);
    expect(told(log(false))).toEqual([["model “Gen1”", "Faulted"]]);
    // Known from the start on, it says what is laid out for a session.
    expect(told(log(true))).toEqual([]);
  });
});

describe("round LM-C329: a learning platform's statements", () => {
  const statement = (id: number, verb: string, object: string, more: Record<string, unknown> = {}, context: Record<string, unknown> = {}) => ({ id: `st-${id}-${verb}-${object}`, actor: { objectType: "Agent", name: `Learner ${id}`, account: { homePage: "https://lms.example", name: `u${id}` } }, verb: { id: `http://adlnet.gov/expapi/verbs/${verb}`, display: { "de-DE": "x", "en-US": verb } },
    object: { id: `https://lms.example/xapi/${object}`, definition: { name: { "en-US": object }, type: "http://adlnet.gov/expapi/activities/module" } }, context: { registration: `reg-${id}`, platform: "Web", contextActivities: { grouping: [{ id: "https://lms.example/c/1", definition: { name: { en: "Safety basics" } } }] }, ...context }, timestamp: iso(START + id * HOUR), stored: iso(START + id * HOUR + 2000), ...more });
  const read = async (...statements: object[]) => { const log = await openableLogFile(new File([JSON.stringify({ statements, more: "" })], "xapi.json")), [head, ...rows] = (await log.text()).trim().split("\n").map((row) => row.split(",")); return rows.map((row) => Object.fromEntries(head.map((name, at) => [name, row[at]]))); };
  it("a case is a registration, a step what was done with what", async () => {
    const rows = await read(statement(1, "launched", "Module 1"), statement(1, "passed", "Quiz", { result: { score: { scaled: 0.8 } } }), statement(2, "launched", "Module 1"));
    expect(rows.map(({ case_id, activity }) => [case_id, activity])).toEqual([["reg-1", "Launched Module 1"], ["reg-1", "Passed Quiz"], ["reg-2", "Launched Module 1"]]);
    expect(rows[1]).toMatchObject({ learner: "Learner 1", course: "Safety basics", platform: "Web", score: "0.8", timestamp: iso(START + HOUR) });
  });
  it("without one, what a learner did in a course", async () => {
    const none = { registration: undefined };
    expect((await read(statement(1, "launched", "Module 1", {}, none), statement(1, "passed", "Quiz", {}, none))).map(({ case_id }) => case_id)).toEqual(["u1 · Safety basics", "u1 · Safety basics"]);
  });
  it("what was taken back is no step", async () => expect((await read(statement(1, "launched", "Module 1"), statement(1, "voided", "Quiz"), statement(1, "passed", "Quiz"))).map(({ activity }) => activity)).toEqual(["Launched Module 1", "Passed Quiz"]));
  it("of a hundred things done, the step says of what kind they are", async () => {
    const rows = await read(...Array.from({ length: 100 }, (_, at) => statement(at % 9, "answered", `Question ${at}`)));
    expect(new Set(rows.map(({ activity }) => activity))).toEqual(new Set(["Answered module"]));
    expect(new Set(rows.map(({ about }) => about)).size).toBe(100);
  });
});

describe("round LM-C329: a chip factory's lots", () => {
  const OPS = ["Clean Pre-Gate", "Oxidation", "Litho Gate", "Etch Gate", "CMP Oxide"], NAMES = ["LOT_ID", "PRODUCT", "OPER_DESC", "EQP_ID", "TRACK_IN_TIME"];
  const rows = (names: number) => rowsOf(200, (at) => [`N${25900 + Math.floor(at / 8)}.1`, `PX${at % 3}`, OPS[at % 5], `EQ-${at * 7 % names}`, iso(START + at * HOUR).slice(0, 19)]);
  it("go through operations, on machines that are no cases", () => { for (const machines of [12, 30, 45]) expect(guessedCsvRoles(NAMES, rows(machines)), String(machines)).toMatchObject({ caseColumn: "LOT_ID", activityColumn: "OPER_DESC" }); });
  it("so they do in the factory's own layout, the operation by its description", () => {
    // 27 lots begun, 30 machines: as many of one as of the other.
    const names = ["LOT_ID", "PRODUCT", "OWNER", "PRIORITY", "OPER_NO", "OPER_DESC", "EQP_ID", "RECIPE", "QTY_IN", "TRACK_IN_TIME", "TRACK_OUT_TIME", "USER_ID"], kinds = ["WET", "FURN", "SCAN", "ETCH", "INSP", "IMPL", "CVD", "CMP", "PVD", "TEST"];
    const desc = ["Clean Pre-Gate", "Oxidation", "Litho Gate", "Etch Gate", "Inspect Gate", "Implant", "Dep Oxide", "CMP Oxide", "Metal 1 Dep", "E-Test"];
    const table = Array.from({ length: 34 }, (_, lot) => desc.map((name, step) => ({ time: START + lot * 7 * HOUR + step * 6 * HOUR, row: [`N${25900 + lot}.1`, `PX${lot % 3}`, "PROD", String(lot % 2 ? 3 : 1), `1${step}00.010`, name, `${kinds[step]}-0${1 + (lot * 3 + step * lot) % 3}`, `RCP_${kinds[step]}_1${step}00`, "25", iso(START + lot * 7 * HOUR + step * 6 * HOUR).slice(0, 19), iso(START + lot * 7 * HOUR + step * 6 * HOUR + 2 * HOUR).slice(0, 19), `OP${100 + (lot * 7 + step) % 31}`] }))).flat().sort((a, b) => a.time - b.time).slice(0, 200).map(({ row }) => row);
    expect(guessedCsvRoles(names, table)).toMatchObject({ caseColumn: "LOT_ID", activityColumn: "OPER_DESC" });
    // A short extract: three lots, each machine once or twice.
    expect(guessedCsvRoles(names, table.slice(0, 20))).toMatchObject({ caseColumn: "LOT_ID", activityColumn: "OPER_DESC" });
  });
  it("a machine's own history is one of machines", () => expect(guessedCsvRoles(["EQP_ID", "EVENT", "TIME"], rows(12).map((row) => [row[3], row[2], row[4]])).caseColumn).toBe("EQP_ID"));
});

describe("round LM-C329: a Brazilian office's files", () => {
  const table = (name: string) => ["Processo,Data/Hora," + name, ...rowsOf(120, (at) => [`53100.${1000 + Math.floor(at / 3)}/2025`, `${String(1 + at % 28).padStart(2, "0")}/03/2025 10:${String(at % 60).padStart(2, "0")}`, [`Assinado Documento ${1_625_738 + at * 13} (Requerimento)`, "Processo recebido na unidade", "Deferido"][at % 3]]).map((row) => row.join(","))].join("\n");
  it("numbers in the texts make no step of each", async () => { for (const name of ["Descrição", "Andamento", "Opis zdarzenia", "Beskrivning"]) expect(await (await fileWithStepTexts(new File([table(name)], "sei.csv"), table(name), false))?.text(), name).toContain("Assinado Documento … (Requerimento)"); });
  it("where every file is decided is no reason for it", () => {
    const STEPS = ["Received", "Opinion", "Granted", "Refused"];
    const log = (all: boolean) => Array.from({ length: 400 }, (_, id): Trace => { const unit = { Unit: ["Legal", "Technical"][id % 2] }, last = { Unit: "Board" }, rounds = Array.from({ length: 1 + (id >> 1) % 3 }, (): Step[] => [[0, 5, unit], [1, 20, unit]]).flat(), board = all || id % 4 < 3; return trace(id, [...rounds, [0, 5, board ? last : unit], [board && id % 5 ? 2 : 3, 30, board ? last : unit]]); });
    const told = (traces: Trace[]) => wholly(stepOutcomeSlices(traces, wholly(casesOfLogSlices(traces, STEPS)), attributeBreakdowns(traces))).filter(({ next }) => next).map(({ label, value }) => [label, value]);
    expect(told(log(true))).toEqual([]);
    expect(told(log(false))).toContainEqual(["Unit “Board”", "Granted"]);
  });
});

describe("round LM-C329: a landlord's repairs", () => {
  it("a flat is nobody who works on them", () => {
    const rows = (unit: (at: number) => string) => rowsOf(60, (at) => [unit(at)]);
    for (const name of ["Unit", "Apartment", "Unit No.", "Wohnung"]) expect(namesHomes([name], rows((at) => `${1 + at % 4}${"ABC"[at % 3]}`), name), name).toBe(true);
    expect(namesHomes(["Room"], rows((at) => String(101 + at)), "Room")).toBe(true);
    expect(namesHomes(["Unit"], rows((at) => ["ICU", "Radiology", "Ward 3"][at % 3]), "Unit")).toBe(false);
    expect(namesHomes(["Team"], rows((at) => `${at % 4}A`), "Team")).toBe(false);
    expect(namesHomes(["Unit"], rows(() => "1A"), undefined)).toBe(false);
    const orders = (unit: (at: number) => string) => guessedCsvRoles(["Work Order Number", "Unit", "Activity", "Date"], rowsOf(120, (at) => [`W${1000 + Math.floor(at / 3)}`, unit(at), ["Created", "Work Done", "Completed"][at % 3], iso(START + at * HOUR).slice(0, 19)])).resourceColumn;
    expect(orders((at) => ["ICU", "Radiology", "Surgery"][at % 3 + (at % 7 ? 0 : -at % 3)])).toBe("Unit");
    expect(orders((at) => `${1 + at % 4}${"ABC"[at % 7 % 3]}`)).toBeUndefined();
  });
  it("a start planned anew once an estimate was asked for is no reason for it", () => {
    const STEPS = ["Created", "Estimate Requested", "Work Done"];
    const log = (name: string, always: boolean | "asked" | "late") => Array.from({ length: 500 }, (_, id) => { const asked = id % 3 === 0, late = always === true ? asked : always === "asked" ? asked || id % 5 === 1 : always === "late" ? asked && id % 4 > 0 : asked && id % 4 > 0 || id % 5 === 1; return trace(id, [[0, 0], ...(asked ? [[1, 20] as const] : []), [2, 90]], { [name]: iso(START + id * 5 * HOUR + (late ? 9 + id % 4 : 1 + id % 3) * DAY).slice(0, 10) }); });
    const told = (traces: Trace[]) => { return wholly(farAheadSlices(wholly(logCasesSlices(traces, STEPS, null)), [])).map(({ step }) => step === null ? "" : STEPS[step]); };
    expect(told(log("Scheduled Start", true))).toEqual([]);
    for (const some of [false, "asked", "late"] as const) expect(told(log("Scheduled Start", some)), String(some)).toEqual(["Estimate Requested"]);
  });
});

describe("round LM-C329: an airport's bags", () => {
  const STEPS = ["Accepted", "Screened", "Sorted"];
  it("one wait between two readers is told once", () => {
    const log = Array.from({ length: 600 }, (_, id) => { const again = id % 3 === 0, other = !again && id % 7 === 0; return trace(id, [[0, 0, { Location: `D${id % 9}` }], [1, 0.3 + id % 5 / 50, { Location: again ? "L1" : `S${id % 4}` }], ...(again ? [[1, 0.02 + id % 4 / 500, { Location: "L2" }] as const] : other ? [[1, 0.4 + id % 5 / 50, { Location: `S${id % 4}` }] as const] : []), [2, 0.2 + id % 6 / 60, { Location: `H${id % 5}` }]]); });
    const found = wholly(ownStandOutSlices(wholly(casesOfLogSlices(log, STEPS)), log, attributeBreakdowns(log), calendarSeconds));
    expect(found.filter(({ found: { at } }) => at && at.from === 1 && at.to === 1)).toHaveLength(1);
  });
});

describe("round LM-C329: two readers as slow as each other", () => {
  it("are both told", () => {
    const log = Array.from({ length: 900 }, (_, id) => { const reader = `R${id % 9}`, slow = id % 9 < 2; return trace(id, [[0, 0, { Location: `D${id % 4}` }], [1, 0.3 + id % 5 / 50, { Location: reader }], [2, (slow ? 0.6 : 0.2) + (id * 7 % 11) / 200]]); });
    const found = wholly(ownStandOutSlices(wholly(casesOfLogSlices(log, ["Accepted", "Screened", "Sorted"])), log, attributeBreakdowns(log), calendarSeconds));
    expect(found.map(({ value }) => value).sort()).toEqual(["R0", "R1"]);
  });
});

describe("round LM-C329: a CRM's deals", () => {
  const STAGES = 5, stay = (id: number, step: number) => 2 + (id * 7 + step * 3) % 11;
  const deals = (days: (id: number, step: number) => number) => Array.from({ length: 80 }, (_, id) => trace(id, Array.from({ length: STAGES }, (_, step): Step => [step, step ? stay(id, step - 1) * 24 + (id + step) % 9 : 0, step < STAGES - 1 ? { "Stage Duration (Calendar Days)": String(days(id, step)) } : {}])));
  it("how long a deal stayed at each stage says again what the times say", () => {
    expect(saysStayLength(deals(stay), "Stage Duration (Calendar Days)")).toBe(true);
    expect(saysStayLength(deals((id, step) => 1 + (id * 5 + step) % 13), "Stage Duration (Calendar Days)")).toBe(false);
    expect(attributeBreakdowns(deals(stay)).find(({ key }) => key.startsWith("Stage Duration"))?.restates).toBe("duration");
    // "1" on every row fits stays of a few hours, and says nothing of them.
    const short = Array.from({ length: 80 }, (_, id) => trace(id, [0, 1, 2, 3].map((step): Step => [step, step ? 5 + (id + step) % 9 : 0, { "Days in stage": "1" }])));
    expect(saysStayLength(short, "Days in stage")).toBe(false);
  });
  const NAMES = ["Deal Id", "Stage", "Stage Duration (Calendar Days)", "Modified Time"];
  const rows = (days: (id: number, step: number) => string, clock = true) => Array.from({ length: 40 }, (_, id) => { let time = START + id * 5 * HOUR; return Array.from({ length: STAGES }, (_, step) => { const own = [`D${id}`, `Stage ${step}`, step < STAGES - 1 ? days(id, step) : "", clock ? iso(time).slice(0, 16).replace("T", " ") : iso(time).slice(0, 10)]; time += stay(id, step) * DAY + (id + step) % 9 * HOUR; return own; }); }).flat();
  const picked = (table: string[][]) => stepDurationColumns(NAMES, table, "Modified Time", "Deal Id").filter((column) => column.picked).map(({ name }) => name);
  it("so it is not read as how long each step took", () => expect(picked(rows((id, step) => String(stay(id, step))))).toEqual([]));
  it("days of work, or of parts of a day, are", () => {
    expect(picked(rows((id, step) => String(1 + (id + step) % 2)))).toEqual(["Stage Duration (Calendar Days)"]);
    expect(picked(rows((id, step) => String(stay(id, step) + 0.5)))).toEqual(["Stage Duration (Calendar Days)"]);
  });
});

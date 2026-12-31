// Round LM-C342: a number from which on cases go otherwise where few lie beyond it, and a status that stands for a whole row of dates.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns, type DurationStandOut } from "../src/attribute-breakdown";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { changeLogColumns } from "../src/csv-activity-join";
import { dateStepColumns } from "../src/csv-milestones";
import { plannedColumnName } from "../src/csv-column-guess";
import { extraTimeKey, extraTimeSlices, extraTimeWords } from "../src/extra-time";
import { logCasesSlices } from "../src/over-time";
import { calendarSeconds } from "../src/calendar-seconds";
import { wholly } from "../src/slices";
import { stepLimitSlices } from "../src/step-limits";
import { stepOutcomeSlices } from "../src/step-outcomes";
import { plainText } from "../src/log-parts";
import { inShort } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import type { MineraExport, Trace } from "../src/types";

const HOUR = 3_600_000, START = Date.UTC(2025, 0, 6, 8), iso = (time: number) => new Date(time).toISOString();
/** Numbers from 0 to 1 that look drawn, the same each time. */
const draws = (seed: number) => () => { seed = seed + 0x6d2b79f5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };

describe("round LM-C342: few cases beyond a number", () => {
  /** 610 loans, 45 of them with a score under 640; so many of these and of the others are denied. */
  const loans = (low: number, others: number) => {
    const draw = draws(5), scores = Array.from({ length: 610 }, (_, id) => id < 45 ? 560 + Math.floor(draw() * 80) : 640 + Math.floor(draw() * 180));
    return scores.map((score, id) => {
      const denied = id < 45 ? id < low : (id - 45) * 7 % 565 < others, at = START + (id * 7 % 610) * 9 * HOUR;
      return { case_id: String(id), attributes: { "Credit Score": String(score) }, events: [0, 1, denied ? 3 : 2].map((activity, step) => ({ activity, timestamp: iso(at + step * (20 + draw() * 9) * HOUR) })) };
    }) as unknown as Trace[];
  };
  const jump = (traces: Trace[]) => wholly(stepLimitSlices(traces, { key: "Credit Score", level: "case" })).jump;
  it("are told by it where luck cannot be why", () => { expect(jump(loans(17, 38))).toBe(640); });
  it("are not where it may be", () => { for (const low of [10, 11, 12, 13]) expect([low, jump(loans(low, 38))]).toEqual([low, null]); });
});

describe("round LM-C342: a status that stands for all steps of a row", () => {
  const names = ["Login", "Started", "Reviewed"];
  /** Samples whose tests are done again, more often those for nitrate; `each`: whether a step has a status of its own. */
  const samples = (each: boolean) => {
    const draw = draws(9);
    return Array.from({ length: 600 }, (_, id) => {
      const test = ["Nitrate", "pH", "TOC"][id % 3], runs = draw() < (test === "Nitrate" ? 0.3 : 0.04) ? ["R", "A"] : ["A"]; let time = START + id * 5 * HOUR;
      return { case_id: `S${id}`, attributes: {}, events: runs.flatMap((status) => names.map((_, activity) => ({ activity, timestamp: iso(time += (1 + draw()) * HOUR), resource: null, attributes: { TEST: test, STATUS: each && activity !== 1 ? "A" : status } }))) };
    }) as unknown as Trace[];
  };
  const told = (traces: Trace[]) => wholly(stepOutcomeSlices(traces, { names }, attributeBreakdowns(traces))).filter(({ column }) => column === "STATUS");
  it("is not what came of any of them", () => { expect(told(samples(false))).toEqual([]); });
  it("is where it is the step's own", () => { expect(told(samples(true))[0]).toMatchObject({ step: 1, key: "TEST", value: "R" }); });
});

describe("round LM-C342: where the time goes that some cases take longer", () => {
  const names = ["Received", "Checked", "Confirmed", "Assessed", "Offered", "Paid", "Expert asked", "Expert answered"], hours = [0, 30, 22, 50, 26, 40, 60, 90];
  const lyon = { key: "Branch", level: "case" as const, value: "Lyon", cases: 150, median: 10 * 86400, othersMedian: 7 * 86400, row: { value: "Lyon", count: 150, share: 1 / 3 } } as unknown as DurationStandOut;
  /** Claims of three branches; how many times as long each step of Lyon's takes, and the steps that most of its claims take besides. */
  const found = (times: readonly number[], besides: readonly number[] = [], item = lyon, open = false) => {
    const draw = draws(3), traces = Array.from({ length: 450 }, (_, id) => {
      const branch = ["Lyon", "Lille", "Paris"][id % 3], own = branch === "Lyon"; let time = START + id * 6 * HOUR;
      const way = [0, 1, 2, ...(own ? id % 30 > 0 : id % 25 === 1) ? besides : [], 3, 4, 5];
      return { case_id: String(id), attributes: { Branch: branch }, events: way.map((activity) => ({ activity, timestamp: iso(time += hours[activity] * (own ? times[activity] ?? 1 : 1) * (0.6 + 0.8 * draw()) * HOUR), resource: null, attributes: {} })) };
    }) as unknown as Trace[];
    const cases = wholly(logCasesSlices(traces, names));
    return wholly(extraTimeSlices(traces, open ? { ...cases, running: cases.running.map(() => 1) as typeof cases.running } : cases, calendarSeconds, [item]));
  };
  const words = (all: ReturnType<typeof found>, item = lyon) => extraTimeWords(all, item, names, (seconds) => `${Math.round(seconds / 3600)} h`), even = [1, 1, 1, 1, 1, 1];
  it("is told where every step takes longer", () => {
    const all = found([1, 1.5, 1.5, 1.5, 1.5, 1.5]);
    expect(all.get(extraTimeKey(lyon))).toMatchObject({ kind: "every", apart: 5, waits: 5, from: 2, to: 3 });
    expect(words(all)).toMatch(/^ No single step is why: all 5 waits on their way are longer, most of all from “Confirmed” to “Assessed” \(\d+ h, the others \d+ h\)\.$/);
    expect(words(all, { ...lyon, value: "Lille" })).toBe("");
  });
  it("also where one step of five is as quick as elsewhere", () => { expect(found([1, 1.5, 1, 1.5, 1.5, 1.5]).get(extraTimeKey(lyon))).toMatchObject({ kind: "every", apart: 4, waits: 5 }); });
  it("is told where it is the time until one step", () => {
    const all = found([1, 1, 1, 3, 1, 1]);
    expect(all.get(extraTimeKey(lyon))).toMatchObject({ kind: "until", step: 3 });
    expect(words(all)).toMatch(/^ Most of that is the time until “Assessed”: 1[45]\d h on average, the others (4|5)\d h\.$/);
  });
  it("is told where it is a step the others do not go through", () => {
    expect(found(even, [7]).get(extraTimeKey(lyon))).toMatchObject({ kind: "through", steps: [{ step: 7, held: 135, othersHeld: 12 }], cases: 150, others: 300 });
    expect(words(found(even, [7]))).toBe(" Most of that is “Expert answered”: 90% of them go through it, 4% of the others.");
  });
  it("is told of two steps where neither alone is most of it", () => {
    expect(words(found([1, 1, 1, 1.6, 1, 1, 1, 0.6], [6, 7]))).toBe(" Most of that is “Expert asked” and “Expert answered”: 90% of them go through these, 4% of the others.");
  });
  it("is told of a step that only a third of them go through, where few others do", () => {
    const draw = draws(8), traces = Array.from({ length: 900 }, (_, id) => {
      const own = id % 3 === 0, asked = own ? id % 9 === 0 : id % 20 === 1; let time = START + id * 6 * HOUR;
      return { case_id: String(id), attributes: { Branch: own ? "Lyon" : "Lille" }, events: (asked ? [0, 1, 7, 5] : [0, 1, 5]).map((activity) => ({ activity, timestamp: iso(time += (activity === 7 ? 200 : 20) * (0.6 + 0.8 * draw()) * HOUR), resource: null, attributes: {} })) };
    }) as unknown as Trace[], all = wholly(extraTimeSlices(traces, wholly(logCasesSlices(traces, names)), calendarSeconds, [{ ...lyon, median: 3 * 86400, othersMedian: 86400 }]));
    expect(words(all)).toBe(" Most of that is “Expert answered”: 33% of them go through it, 5% of the others.");
  });
  it("is told as all waits together of a step that comes again and again", () => {
    const draw = draws(8), traces = Array.from({ length: 450 }, (_, id) => {
      const own = id % 3 === 0; let time = START + id * 6 * HOUR;
      return { case_id: String(id), attributes: { Branch: own ? "Lyon" : "Lille" }, events: [0, 1, 3, 3, 3, 5].map((activity) => ({ activity, timestamp: iso(time += (activity === 3 && own ? 90 : 20) * (0.6 + 0.8 * draw()) * HOUR), resource: null, attributes: {} })) };
    }) as unknown as Trace[], all = wholly(extraTimeSlices(traces, wholly(logCasesSlices(traces, names)), calendarSeconds, [lyon]));
    expect(words(all)).toMatch(/^ Most of that is all their waits for “Assessed” together: 2\d\d h on average, the others [56]\d h\.$/);
  });
  it("is told of the cases that come to the step, not of an average over all", () => {
    const draw = draws(8), traces = Array.from({ length: 450 }, (_, id) => {
      const own = id % 3 === 0; let time = START + id * 6 * HOUR;
      return { case_id: String(id), attributes: { Branch: own ? "Lyon" : "Lille" }, events: (id % 2 ? [0, 1, 3, 5] : [0, 1, 5]).map((activity) => ({ activity, timestamp: iso(time += (activity === 3 && own ? 400 : 20) * (0.6 + 0.8 * draw()) * HOUR), resource: null, attributes: {} })) };
    }) as unknown as Trace[], all = wholly(extraTimeSlices(traces, wholly(logCasesSlices(traces, names)), calendarSeconds, [lyon]));
    expect(words(all)).toMatch(/^ Most of that is the time until “Assessed”: (39|40|41)\d h on average, the others (19|20|21) h\.$/);
  });
  it("is said on the page after how much longer they take", () => {
    const draw = draws(4), steps = ["Received", "Checked", "Paid", "Expert answered"], traces = Array.from({ length: 450 }, (_, id) => {
      const own = id % 3 === 0; let time = START + id * 6 * HOUR;
      return { case_id: String(id), attributes: { Branch: own ? "Lyon" : "Lille" }, events: (own ? [0, 1, 3, 2] : [0, 1, 2]).map((activity) => ({ activity, timestamp: iso(time += (activity === 3 ? 90 : 20) * (0.6 + 0.8 * draw()) * HOUR), attributes: {} })) };
    }) as unknown as Trace[];
    const data = { dataset: "log.csv", trace_count: 450, event_count: 1500, edges: [], performance: { edges: [] }, resources: { resources: [] }, traces, activities: steps.map((name, step) => ({ name, count: step === 3 ? 150 : 450, start_count: step ? 0 : 450, end_count: step === 2 ? 450 : 0, rework_cases: 0 })), variants: [{ activities: [0, 1, 2], count: 300 }, { activities: [0, 1, 3, 2], count: 150 }] } as unknown as MineraExport;
    const lines = inShort(wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null }))).shown.map(({ text }) => plainText(text));
    expect(lines.find((line) => line.includes("take longer"))).toMatch(/^Cases with Branch “Lyon” take longer: typically .* Most of that is “Expert answered”: 100% of them go through it, none of the others\.$/);
  });
  it("is told of the shorter cases by the steps that are left out", () => {
    const lille = { ...lyon, value: "Lille", row: { ...lyon.row, value: "Lille" }, median: 7 * 86400, othersMedian: 9 * 86400 } as DurationStandOut;
    expect(words(found(even, [6, 7], lille), lille)).toMatch(/^ Most of that is “Expert answered”: \d+% of them go through it, \d+% of the others\.$/);
  });
  it("is not where nothing is behind it, only some waits are longer or cases still run", () => {
    expect(found(even).size).toBe(0);
    expect(found([1, 1.6, 1, 1.6, 1, 1.6]).size).toBe(0);
    expect(found([1, 1.5, 1.5, 1.5, 1.5, 1.5], [], { ...lyon, median: 60 * 86400 }).size).toBe(0);
    expect(found([1, 1.5, 1.5, 1.5, 1.5, 1.5], [], lyon, true).size).toBe(0);
  });
});

describe("round LM-C342: columns of programs not tried before", () => {
  /** 40 cases that go through the steps, one row each, sorted by time as a program writes them. */
  const rows = (steps: readonly string[], row: (id: number, step: number, time: number, at: number) => string[]) =>
    Array.from({ length: 40 }, (_, id) => steps.map((_, step) => ({ id, step, time: START + (id * 5 + step * 17) * HOUR }))).flat().sort((a, b) => a.time - b.time).map(({ id, step, time }, at) => row(id, step, time, at));
  it("a Protheus history goes by the order's number, not by its customer", () => {
    const steps = ["Digitado", "Liberado", "Separado", "Faturado", "Expedido"], names = ["Filial", "Num. Pedido", "Cod. Status", "Desc. Status", "Dt. Ocorr.", "Usuário", "Cliente"];
    expect(guessedCsvRoles(names, rows(steps, (id, step, time) => ["01", String(48200 + id).padStart(6, "0"), String(step + 1), steps[step], iso(time).slice(0, 19).replace("T", " "), ["ana.lima", "joao.reis"][(id + step) % 2], `C${100 + id * 61 % 800}`])))
      .toMatchObject({ caseColumn: "Num. Pedido", activityColumn: "Desc. Status" });
  });
  it("a changed field called key is no case", () => {
    const steps = ["CONFIRMED", "REOPENED", "RESOLVED", "CLOSED"], names = ["issue", "user", "creationDate", "key", "oldValue", "newValue"], table = rows(steps, (id, step, time) => [`AY${1000 + id * 37}x`, ["akent", "rsolis"][(id + step) % 2], iso(time), step === 1 ? "assignee" : "status", "OPEN", steps[step]]);
    expect(guessedCsvRoles(names, table)).toMatchObject({ caseColumn: "issue" });
    expect(changeLogColumns(names, table)).toMatchObject({ field: "key", value: "newValue" });
    expect(changeLogColumns(names, table.map((row, at) => row.map((cell, index) => index === 3 ? `K-${at}` : cell)))).toBeNull();
  });
  it("a label tells the step where the status is Closed on nearly every row", () => {
    const steps = ["Review Request", "Check Budget", "Approve", "Notify Requester"], names = ["Id", "Process_Id", "Label", "Created", "Closed", "User_Id", "Status"];
    const table = (status: (at: number, step: number) => string) => rows(steps, (id, step, time, at) => [String(33000 + at), String(880 + id), steps[step], iso(time), iso(time + HOUR), String(11 + (id + step) % 3), status(at, step)]);
    expect(guessedCsvRoles(names, table((at) => at % 50 === 49 ? "Active" : "Closed")).activityColumn).toBe("Label");
    expect(guessedCsvRoles(names, table((_, step) => ["New", "Open", "Granted", "Told"][step])).activityColumn).toBe("Status");
    expect(guessedCsvRoles(names, table((_, step) => step < 2 ? "Open" : "Decided")).activityColumn).toBe("Status");
  });
  it("a delivery that was asked for is no step", () => {
    const names = ["Order Number", "Restaurant", "Placement Time", "Assigned Time", "Pickup Time", "Delivery Time", "Requested Delivery Time"];
    const table = Array.from({ length: 60 }, (_, id) => [String(88100 + id), ["Noodle Bar", "Tacos Uno"][id % 2], ...[0, 0.1, 0.4, 0.7 + id % 5 / 20, 0.8].map((after) => iso(START + (id * 0.6 + after) * HOUR).slice(0, 16).replace("T", " "))]);
    expect(dateStepColumns(names, table)?.dates.filter(({ step }) => step).map(({ name }) => name)).toEqual(["Placement Time", "Assigned Time", "Pickup Time", "Delivery Time"]);
    expect(["Requested Ship Date", "Requested pickup", "Return requested", "Requested At", "Requested on"].map(plannedColumnName)).toEqual([true, true, false, false, false]);
  });
});

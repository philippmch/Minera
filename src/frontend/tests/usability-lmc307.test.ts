// Round LM-C307: a train's hundred days, events in lists within lists, rows that were called off, an office a month behind its plan, what only says again which step it was.
import { describe, expect, it } from "vitest";
import { saysStepBefore } from "../src/attribute-breakdown";
import { calledOffRowsText } from "../src/components/UntimedRowsNotice";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { csvHeaderNames, csvRecords } from "../src/app-logic";
import { guessedCaseBeside } from "../src/csv-case-join";
import { doerBeside, partOfStep, reasonOfStep } from "../src/csv-column-guess";
import { saysCalledOff } from "../src/csv-milestones";
import { jsonRecordsTable, jsonTableNote, jsonTableNoteText, nestedEventsPath } from "../src/json-table";
import { casesOfLogSlices } from "../src/flat-cases";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { numbersOfThings } from "../src/measures";
import { onPlanSentence, onPlanSlices, toldOnce, type OnPlan } from "../src/on-plan";
import { leftOutRows, overdueRows } from "../src/overdue-rows";
import { reportSections, type ReportSection } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import { stepValues } from "../src/step-values";
import { turnedDownSlices } from "../src/turned-down";
import type { Trace } from "../src/types";
import { withoutSaidOfDay } from "../src/week-times";
/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR, MONDAY = Date.UTC(2025, 0, 6);
const day = (time: number) => new Date(time).toISOString().slice(0, 10), clock = (time: number) => new Date(time).toISOString().slice(0, 19).replace("T", " ");

interface Step { step: number; at: number; who?: string; own?: Record<string, string> }
const trace = (id: number, steps: readonly Step[], attributes: Record<string, string> = {}) => ({ case_id: `C${id}`, attributes: {}, events: steps.map(({ step, at, who, own }) => ({ activity: step, resource: who ?? null, timestamp: new Date(at).toISOString(), attributes: { ...attributes, ...own } })) }) as unknown as Trace;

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
const linesOf = (sections: readonly ReportSection[]) => [...new Set(sections.flatMap(({ blocks }) => blocks.flatMap((block) => block.kind === "list" ? block.items.map((item) => plainText(item)) : block.kind === "text" ? [plainText(block.text)] : [])))];
const report = (names: readonly string[], traces: readonly Trace[]) => linesOf(reportSections(foundIn(names, traces)));

describe("round LM-C307: a train runs again on each of a quarter's days", () => {
  /** Six stops of 24 trains on so many days; `every`: how the column beside is called. */
  const runs = (days: number, beside = "Betriebstag") => [`${beside},Linie,Zugnummer,Betriebsstelle,Abfahrt Ist`, ...Array.from({ length: days }, (_, on) => Array.from({ length: 12 }, (_, train) => ["Köln", "Hagen", "Schwerte", "Unna"].map((stop, at) => `${day(MONDAY + on * DAY)},RE 7,${10_700 + train},${stop},${clock(MONDAY + on * DAY + (5 + train) * HOUR + at * 20 * MINUTE)}`))).flat(2)].join("\n");
  const besideOf = async (csv: string) => {
    const [head, ...rows] = csvRecords(csv, false, 201).map((record) => csvHeaderNames(record, ",")), roles = guessedCsvRoles(head, rows);
    return [roles.caseColumn, await guessedCaseBeside(new File([csv], "runs.csv"), ",", head, rows, roles, { time: roles.timestampColumn! })];
  };
  it("is a case of its own on each day, however many there are", async () => {
    expect(await besideOf(runs(20))).toEqual(["Zugnummer", "Betriebstag"]);
    expect(await besideOf(runs(100))).toEqual(["Zugnummer", "Betriebstag"]);
  });
});

describe("round LM-C307: events that stand in lists within lists", () => {
  const CALL = (id: number, transfer = false) => {
    const at = MONDAY + id * HOUR, time = (minutes: number) => new Date(at + minutes * MINUTE).toISOString(), segment = (type: string, from: number, to: number) => ({ segmentStart: time(from), segmentEnd: time(to), segmentType: type });
    const agent = (from: number) => ({ participantId: `a${id}-${from}`, purpose: "agent", userName: ["Ines", "Rui", "Tom"][(id + from) % 3], sessions: [{ sessionId: `s${id}-${from}`, segments: [segment("alert", from, from + 0.1), segment("interact", from + 0.1, from + 4)] }] });
    return { conversationId: `call-${id}`, conversationStart: time(0), direction: "inbound", participants: [{ participantId: `c${id}`, purpose: "customer", sessions: [{ sessionId: `t${id}`, segments: [segment("interact", 0, transfer ? 10 : 6)] }] }, agent(1), ...(transfer ? [agent(6)] : [])] };
  };
  const calls = Array.from({ length: 60 }, (_, id) => CALL(id, id % 4 === 0));
  const table = async (value: unknown) => { const csv = (await jsonRecordsTable(new File([JSON.stringify(value)], "calls.json")))!, [head, ...rows] = csvRecords(await csv.text(), false, 100_000).map((record) => csvHeaderNames(record, ",")); return { note: jsonTableNote(csv)!, head, rows }; };

  it("are the rows, with what holds them, also where one session is all there is", async () => {
    const { note, head, rows } = await table({ conversations: calls });
    expect(nestedEventsPath(calls as never)).toEqual(["participants", "sessions", "segments"]);
    expect(rows).toHaveLength(60 * 3 + 15 * 2);
    expect(head).toEqual(["conversationId", "conversationStart", "direction", "participantId", "purpose", "sessionId", "segmentStart", "segmentEnd", "segmentType", "userName"]);
    expect(rows[1]).toEqual(["call-0", "2025-01-06T00:00:00.000Z", "inbound", "a0-1", "agent", "s0-1", "2025-01-06T00:01:00.000Z", "2025-01-06T00:01:06.000Z", "alert", "Rui"]);
    expect(jsonTableNoteText(note)).toBe("Opened the 210 events nested under “participants.sessions.segments” in the 60 records under “conversations” of calls.json, each event with its record's fields.");
  });
  it("are of the call, and its customer's or its agent's", async () => {
    const { note, head, rows } = await table({ conversations: calls });
    expect(note.nested).toMatchObject({ of: "conversationId", between: ["participantId", "purpose", "userName", "sessionId"] });
    expect(partOfStep(head, rows, "segmentType", note.nested!.between)).toBe("purpose");
    // Said by the step alone, or where no list says it.
    expect(partOfStep(head, rows.filter((row) => row[8] === "alert" || row[4] === "customer"), "segmentType", note.nested!.between)).toBeNull();
    expect(partOfStep(head.map((name) => name === "segmentType" ? "action" : name), rows, "action", undefined)).toBeNull();
  });
  it("are found in JSON Lines too", async () => {
    const csv = (await jsonRecordsTable(new File([calls.map((call) => JSON.stringify(call)).join("\n")], "calls.jsonl")))!;
    expect((await csv.text()).trim().split("\n")).toHaveLength(211);
  });
  it("keeps the parcels of an order apart from those of an order with one", async () => {
    const order = (id: number) => ({ customerNo: `K${id % 7}`, id: `O${id}`, parcels: Array.from({ length: id % 20 ? 1 : 2 }, (_, parcel) => ({ id: `P${id}-${parcel}`, scans: ["Picked", "Sorted", "Delivered"].map((what, at) => ({ what, time: new Date(MONDAY + id * HOUR + at * DAY).toISOString() })) })) });
    const { note, head, rows } = await table(Array.from({ length: 100 }, (_, id) => order(id)));
    expect(note.nested).toMatchObject({ key: "parcels.scans", of: "case:id" });
    expect(rows).toHaveLength(315);
    expect(head).toEqual(["customerNo", "case:id", "id", "what", "time"]);
    // One parcel each: its scans are the order's, as before.
    const { note: alone } = await table(Array.from({ length: 50 }, (_, id) => order(id * 20 + 1)));
    expect(alone.nested?.key).toBe("scans");
  });
});

describe("round LM-C307: rows without a time that were called off", () => {
  const roles = { caseColumn: "Zug", activityColumn: "Halt", timestampColumn: "Abfahrt Ist" }, end = MONDAY + 100 * DAY;
  const file = (off: string, said: (id: number) => string) => new File([`Zug,Halt,Abfahrt Soll,Abfahrt Ist,${off}\n`, ...Array.from({ length: 60 }, (_, id) => ["Hagen", "Unna"].map((stop, at) => { const time = clock(MONDAY + id * DAY + at * HOUR), left = at && id % 5 === 0; return `Z${id},${stop},${time},${left ? "" : time},${left ? said(id) : "nein"}\n`; }).join(""))], "zug.csv");
  it("are neither overdue nor to be corrected", async () => {
    const stops = file("Ausfall", () => "ja");
    expect(await overdueRows(stops, ",", roles, UTC_CLOCK, end)).toBeNull();
    const left = await leftOutRows(stops, ",", roles, UTC_CLOCK);
    expect(left).toMatchObject({ off: { label: "Ausfall", value: "ja", rows: 12 }, undone: [] });
    expect(calledOffRowsText(left!.off!, 12)).toBe(" They were called off: their “Ausfall” is “ja”. There is nothing to correct in the file.");
  });
  it("are told apart from those nobody did", async () => {
    const some = file("Status", (id) => id % 10 ? "Cancelled" : "delayed"), left = await leftOutRows(some, ",", roles, UTC_CLOCK);
    expect(left?.undone).toHaveLength(6);
    expect((await overdueRows(some, ",", roles, UTC_CLOCK, end))?.tasks).toBe(6);
    expect(calledOffRowsText(left!.off!, 12)).toBe(" 6 of them were called off: “Status” is “Cancelled”.");
    expect((await leftOutRows(file("Verspätet", () => "ja"), ",", roles, UTC_CLOCK))?.off).toBeUndefined();
  });
  it("goes by the column's name for a yes, and by the word itself", () => {
    expect([["Ausfall", "ja"], ["Cancelled", "1"], ["Status", "entfallen"], ["Remark", "supprimé"]].map(([name, cell]) => saysCalledOff(name, cell))).toEqual([true, true, true, true]);
    expect([["Ausfall", "nein"], ["Cancelled", ""], ["Late", "ja"], ["Status", "Delayed"]].map(([name, cell]) => saysCalledOff(name, cell))).toEqual([false, false, false, false]);
  });
});

describe("round LM-C307: a status read with its reason", () => {
  const head = ["uetr", "status", "reason", "from_bic", "agent", "time"];
  const rows = (reason: (at: number) => string) => Array.from({ length: 40 }, (_, id) => ["RCVD", "ACSP", "ACSP", "ACSP", "ACCC"].map((status, at) => [`P${id}`, status, status === "ACSP" ? reason(at) : "", ["AAAADEFF", "BBBBFRPP", "CCCCGB2L"][at % 3], ["AAAADEFF", "DDDDUS33"][id % 2], clock(MONDAY + id * HOUR + at * MINUTE)])).flat();
  it("where the status alone says the same again and again", () => {
    expect(reasonOfStep(head, rows((at) => `G00${at}`), "status", "uetr")).toBe("reason");
    expect(reasonOfStep(head, rows(() => "G000"), "status", "uetr")).toBeNull();
    expect(reasonOfStep(head, rows((at) => `G00${at}`).filter((row) => row[1] !== "ACSP" || row[2] === "G001"), "status", "uetr")).toBeNull();
    expect(reasonOfStep(head.map((name) => name === "reason" ? "remark" : name), rows((at) => `G00${at}`), "status", "uetr")).toBeNull();
  });
  it("names the bank each message came from", () => {
    expect(doerBeside(head, rows((at) => `G00${at}`), { caseColumn: "uetr", activityColumn: "status", timestampColumn: "time", resourceColumn: "agent" })).toBe("from_bic");
  });
});

describe("round LM-C307: whose cases come far after their planned day", () => {
  const NAMES = ["Submitted", "Published", "Opened", "Awarded"];
  /** Tenders published some days after the planned one, those of the schools `far` days after it. */
  const tenders = (far: number) => { const next = dice(17); return Array.from({ length: 800 }, (_, id) => {
    const planned = MONDAY + Math.floor(id / 2) * DAY, office = ["Schools", "Roads", "Parks", "Fire"][Math.floor(next() * 4)], came = planned + ((office === "Schools" ? far : 3) + Math.floor(3 * next())) * DAY + 9 * HOUR;
    return trace(id, [{ step: 0, at: planned - 30 * DAY }, { step: 1, at: came }, { step: 2, at: came + (20 + 5 * next()) * DAY }, { step: 3, at: came + (40 + 9 * next()) * DAY }], { "Planned publication": day(planned), Office: office });
  }); };
  it("is told though nearly all come after it", () => {
    const lines = report(NAMES, tenders(28)).filter((line) => line.includes("after “Planned publication”"));
    expect(lines).toEqual(["“Published” typically comes 5 days after “Planned publication”. With Office “Schools” it is 29 days, with the others 4 days."]);
  });
  it("is told of the first step that is behind, not of those that follow it", () => {
    const next = dice(29), traces = Array.from({ length: 800 }, (_, id) => {
      const planned = MONDAY + Math.floor(id / 2) * DAY, office = ["Schools", "Roads", "Parks", "Fire"][Math.floor(next() * 4)], came = planned + ((office === "Schools" ? 28 : 3) + Math.floor(3 * next())) * DAY + 9 * HOUR;
      return trace(id, [{ step: 0, at: planned - 30 * DAY }, { step: 1, at: came }, { step: 2, at: came + 27 * DAY }, { step: 3, at: came + 50 * DAY }], { "Opened planned": day(planned + 24 * DAY), "Published planned": day(planned), Office: office });
    });
    expect(report(NAMES, traces).filter((line) => / it is \d+ days, with the others/.test(line))).toEqual([expect.stringMatching(/^“Published” typically comes 4 days after “Published planned”\. With Office “Schools” it is 29 days, with the others 4 days\.$/)]);
  });
  it("whichever planned day is read first", () => {
    const traces = tenders(28), all = wholly(casesOfLogSlices(traces, NAMES)), at = Float64Array.from(traces, (one) => Date.parse(String((one.events[0].attributes as Record<string, string>)["Planned publication"])));
    const dates = new Map([["event:Opened planned", { label: "Opened planned", days: true, at: at.map((time) => time + 20 * DAY) }], ["event:Published planned", { label: "Published planned", days: true, at }]]);
    const items = wholly(onPlanSlices({ ...all, dates } as never)).filter(({ far, label }) => far && label.endsWith(" planned"));
    expect(items.map(({ step, quiet }) => [NAMES[step], quiet])).toEqual([["Published", undefined], ["Opened", true]]);
  });
  it("says so where the others come before it", () => {
    const item = { label: "Award planned", step: 3, typical: 10 * 86_400, far: { label: "Kind", value: "Open", typical: 27 * 86_400, others: -2 * 86_400 } } as never;
    expect(plainText(onPlanSentence(item, NAMES))).toBe("“Awarded” typically comes 10 days after “Award planned”. With Kind “Open” it is 27 days, with the others 2 days before it.");
  });
  it("is not where all come alike", () => {
    expect(report(NAMES, tenders(3)).filter((line) => line.includes("after “Planned publication”"))).toEqual([]);
  });
});

describe("round LM-C307: a vendor late with all it does", () => {
  const NAMES = ["Translated", "Edited", "Laid out", "Checked"];
  /** Translations: who does the first two steps is late with `late` of each of them, whatever happened before. */
  const jobs = (late: readonly [number, number], few = false) => { const next = dice(41); return Array.from({ length: 1200 }, (_, id) => {
    const vendor = few && next() < 0.7 ? "Kovacs" : ["LinguaNord", "TransPro", "Kovacs"][Math.floor(next() * 3)], start = MONDAY + id * 7 * HOUR;
    return trace(id, NAMES.map((_name, step) => { const due = start + (step + 1) * 4 * DAY, isLate = step < 2 && next() < (vendor === "LinguaNord" ? late[step] : 0.06); return { step, at: due + (isLate ? 1.5 + next() : -0.4 * next()) * HOUR, own: { Due: clock(due) } }; }), { Vendor: vendor });
  }); };
  const plans = (late: readonly [number, number], few = false) => report(NAMES, jobs(late, few)).filter((line) => line.includes("later than “Due”"));
  it("is one line for the steps it is late with as often", () => {
    const lines = plans([0.45, 0.45]);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^“(Translated|Edited)” is more than .* later than “Due” in .* With Vendor “LinguaNord” that is 4\d%, with the others \d%\. So is “(Translated|Edited)”, about as often\.$/);
  });
  it("is told once of a step with two planned times", () => {
    const late = Int32Array.of(0, 1, 2), item = (label: string, step: number, more = {}) => ({ label, step, begun: true, cases: 4, late, often: null, own: true, ...more }) as unknown as OnPlan;
    const quiet = (...items: OnPlan[]) => toldOnce(items).map((one) => Boolean(one.quiet));
    expect(quiet(item("Ankunft Soll", 1), item("Abfahrt Soll", 1), item("Abfahrt Soll", 2))).toEqual([false, true, false]);
    const often = (value: string) => ({ often: { label: "Linie", value, late: 3, of: 4, lateOthers: 0, others: 4 } });
    expect(quiet(item("Ankunft Soll", 1, often("RE 7")), item("Abfahrt Soll", 1, often("RB 1")))).toEqual([false, false]);
    // Said of the stop before it already: "Then “Schwerte” mostly comes late too".
    expect(quiet(item("Abfahrt Soll", 1, { ...often("RE 7"), then: [2] }), item("Ankunft Soll", 2, often("RE 7")), item("Ankunft Soll", 3, often("RE 7")))).toEqual([false, true, false]);
  });
  it("and one for each where they are not alike", () => { expect(plans([0.75, 0.3])).toHaveLength(2); expect(plans([0.75, 0.5], true)).toHaveLength(2); });
});

describe("round LM-C307: what only says again which step it was", () => {
  const NAMES = ["Raised", "Assigned", "Reviewed", "Info requested", "Info received", "Closed"], STATUS = ["New", "Open", "In Review", "Pending", "In Review", "Closed"];
  /** Alerts with the status before and after each step; from June on information comes late in EMEA. */
  const alerts = () => { const next = dice(23); return Array.from({ length: 1500 }, (_, id) => {
    const start = MONDAY + id * 6 * HOUR, region = ["EMEA", "APAC", "Americas"][Math.floor(next() * 3)], asked = next() < 0.35, steps = asked ? [0, 1, 2, 3, 4, 5] : [0, 1, 2, 5], late = region === "EMEA" && id > 750 ? 12 : 3;
    let time = start;
    return trace(id, steps.map((step, at) => { time += step === 4 ? late * (0.8 + 0.4 * next()) * DAY : (0.5 + next()) * DAY; return { step, at: time, own: { "Previous Status": at ? STATUS[steps[at - 1]] : "", "New Status": STATUS[step] } }; }), { Region: region });
  }); };
  it("is no kind of case a change is told of", () => {
    const lines = report(NAMES, alerts());
    expect(lines.filter((line) => /^Since/.test(line) && /(Previous|New) Status/.test(line))).toEqual([]);
    expect(lines.some((line) => /^Since .*Region “EMEA” take .* longer/.test(line))).toBe(true);
    expect(saysStepBefore(alerts(), "Previous Status")).toBe(true);
  });
  it("nor is what only the cases that go through a step are given", () => {
    const next = dice(31), traces = Array.from({ length: 1500 }, (_, id) => {
      const start = MONDAY + id * 6 * HOUR, asked = next() < 0.35, late = id > 750 ? 12 : 3;
      let time = start;
      return trace(id, (asked ? [0, 1, 2, 3, 4, 5] : [0, 1, 2, 5]).map((step) => { time += step === 4 ? late * (0.8 + 0.4 * next()) * DAY : (0.5 + next()) * DAY; return { step, at: time, own: step === 3 ? { Waiting: "Documents" } as Record<string, string> : {} }; }), { Region: ["EMEA", "APAC"][id % 2] });
    }), lines = report(NAMES, traces).filter((line) => line.startsWith("Since"));
    expect(lines.some((line) => /Info re(quested|ceived)/.test(line))).toBe(true);
    expect(lines.filter((line) => line.includes("Waiting"))).toEqual([]);
  });
  it("needs each step to leave the same", () => {
    const next = dice(3), traces = alerts().map((one) => ({ ...one, events: one.events.map((event) => ({ ...event, attributes: { ...event.attributes, "Previous Status": ["Low", "High", "None"][Math.floor(next() * 3)] } })) })) as unknown as Trace[];
    expect(saysStepBefore(traces, "Previous Status")).toBe(false);
  });
  it("nor is a yes for those that went through a step", () => {
    const rides = Array.from({ length: 400 }, (_, id) => trace(id, id % 3 ? [{ step: 0, at: MONDAY }, { step: 1, at: MONDAY + HOUR }] : [{ step: 0, at: MONDAY }], { Held: id % 3 ? "Y" : "N", Night: id % 2 ? "Y" : "N" }));
    const asked = (key: string) => [...wholly(stepValues(rides, [{ value: "Y", cases: 266 }, { value: "N", cases: 134 }], ["Called", "To hospital"], (index) => (rides[index].events[0].attributes as Record<string, string>)[key]))];
    expect(asked("Held")).toEqual(["Y", "N"]);
    expect(asked("Night")).toEqual([]);
  });
});

describe("round LM-C307: small things", () => {
  it("takes a tender that was called off for over", () => {
    const tenders = (word: string) => Array.from({ length: 200 }, (_, id) => trace(id, id % 4 ? [{ step: 0, at: MONDAY }, { step: 1, at: MONDAY + DAY, own: { Status: "beauftragt" } }] : [{ step: 0, at: MONDAY, own: { Status: word } }]));
    expect([...wholly(turnedDownSlices(tenders("aufgehoben")))!].filter(Boolean)).toHaveLength(50);
    expect(wholly(turnedDownSlices(tenders("veröffentlicht")))).toBeNull();
  });
  it("knows a train's number, however few there are", () => {
    const numbers = Array.from({ length: 36 }, (_, at) => 32_400 + at);
    for (const name of ["Zugnummer", "Flight No", "trip_id", "Tournummer"]) expect(numbersOfThings(name, numbers), name).toBe(true);
    for (const name of ["Trip length", "Wagen"]) expect(numbersOfThings(name, numbers), name).toBe(false);
    expect(numbersOfThings("Zugnummer", [1, 2, 3])).toBe(false);
  });
  it("tells a queue that is slow on Mondays once", () => {
    const pair = { causes: [{ kind: "day", day: 1 }, { kind: "value", key: "Queue", words: "“Billing”" }], waits: { from: null, to: 2 } } as unknown as Parameters<typeof withoutSaidOfDay>[0][number];
    const week = (step: number, value = "Billing") => [{ kind: "work", window: { unit: "day", from: 1, length: 1 }, step, where: { label: "Queue", value } }] as unknown as Parameters<typeof withoutSaidOfDay>[1];
    expect(withoutSaidOfDay([pair], week(2))).toEqual([]);
    expect(withoutSaidOfDay([pair], week(1))).toEqual([pair]);
    expect(withoutSaidOfDay([pair], week(2, "Sales"))).toEqual([pair]);
  });
});

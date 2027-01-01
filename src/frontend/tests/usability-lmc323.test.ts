// Round LM-C323: seven exports of programs not looked at before: a yard's gate log, a nurse call system, reports of security flaws, a vet's appointments,
// a custody suite, loans month by month and approvals in Japanese.
import { describe, expect, it } from "vitest";
import { brokenMostOften } from "../src/broken-rules";
import { namingStep } from "../src/step-naming";
import { agreedName, arrivesWith, onQuarters } from "../src/agreed-times";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { caseAmountSlices } from "../src/case-amounts";
import { caseDateSlices } from "../src/case-dates";
import { caseColumnSlices, saysOutcome } from "../src/case-columns";
import { endGrouping, type Grouping } from "../src/case-groups";
import { codeWords } from "../src/code-words";
import { causeCasesWords, causeSentence, combinedCauseSlices, sameHours } from "../src/combined-causes";
import { milestoneColumns, namesOwnRows } from "../src/csv-milestones";
import { dayClocks } from "../src/csv-day-clocks";
import { comingsColumn } from "../src/csv-visits";
import { endBoardSentences, endBoardSlices } from "../src/how-they-end";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { onPlanSlices } from "../src/on-plan";
import { logCasesSlices } from "../src/over-time";
import { wholly } from "../src/slices";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import type { Trace } from "../src/types";

/** Numbers without an order, the same each time. */
const noise = (id: number, salt = 1) => { let x = Math.imul(id + 1, 0x9e3779b1) ^ Math.imul(salt, 0x85ebca6b); x = Math.imul(x ^ x >>> 15, 0x2c1b3c6d); x = Math.imul(x ^ x >>> 12, 0x297a2d39); return ((x ^ x >>> 15) >>> 0) / 4_294_967_296; };
const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR, START = Date.UTC(2026, 2, 2), iso = (time: number) => new Date(time).toISOString();
const written = (time: number) => iso(time).slice(0, 16).replace("T", " ");

const YARD = ["Vehicle Reg", "Carrier", "Appointment", "Gate In", "Called To Dock", "Loading End", "Gate Out"];
/** Lorries that come back every few days; one haulier's are an hour late every other time. `apart`: days between a lorry's visits. */
const visits = (count = 300, lorries = 30, came = (_: number) => true): string[][] => Array.from({ length: count }, (_, id) => {
  const booked = START + Math.floor(id / 20) * DAY + (6 + id % 12) * HOUR + (id % 2) * 30 * MINUTE, late = id % 4 === 0 && noise(id) < 0.5, gate = booked + (late ? 40 + 50 * noise(id, 2) : -3 - 30 * noise(id, 2)) * MINUTE;
  const times = [gate, gate + (12 + 31 * noise(id, 3)) * MINUTE, gate + (61 + 50 * noise(id, 4)) * MINUTE, gate + (120 + 17 * noise(id, 5)) * MINUTE].map(written);
  return [`GK${10 + id % lorries} ABC`, ["Norfrost", "Halden", "Eddy", "Baltic"][id % 4], written(booked), ...(came(id) ? times : times.map(() => ""))];
});

describe("round LM-C323: a yard's gate log", () => {
  it("has a visit on each row, however often a lorry comes back", () => {
    const rows = visits(), found = milestoneColumns(YARD, rows);
    expect(found?.caseColumn).toBe("Vehicle Reg");
    expect(namesOwnRows(YARD, rows, "Vehicle Reg", found!.dates, false)).toBe(true);
  });
  it("but not where the times of one lorry's rows run into each other", () => {
    const rows = visits(300, 30).map((row, id) => { const first = Math.floor(id / 10) * 10; return [`GK${10 + Math.floor(first / 10) % 30} ABC`, ...visits(300)[first].slice(1, 3), ...row.slice(3).map((_, at) => written(START + first * HOUR + (id - first) * 7 * MINUTE + at * 20 * MINUTE))]; });
    expect(namesOwnRows(YARD, rows, "Vehicle Reg", YARD.slice(3).map((name) => ({ name, step: true, filled: 300 })), false)).toBe(false);
  });
  it("keeps the appointment as what was agreed, not as a step", () => {
    const dates = milestoneColumns(YARD, visits())!.dates;
    expect(dates.find(({ name }) => name === "Appointment")).toMatchObject({ step: false, why: "plan" });
    expect(dates.filter(({ step }) => step).map(({ name }) => name)).toEqual(YARD.slice(3));
  });
  it("nor of one that has a number of its own", () => {
    const dates = milestoneColumns(["Visit ID", ...YARD.slice(1)], visits().map((row, id) => [`V-${1000 + id}`, ...row.slice(1)]))!.dates;
    expect(dates.find(({ name }) => name === "Appointment")).toMatchObject({ step: false, why: "plan" });
  });
  it("where many never came it stays the step it was, as their rows have nothing else", () => {
    const dates = milestoneColumns(["Visit ID", ...YARD.slice(1)], visits(300, 30, (id) => id % 5 !== 0).map((row, id) => [`V-${1000 + id}`, ...row.slice(1)]))!.dates;
    expect(dates.find(({ name }) => name === "Appointment")!.step).toBe(true);
  });
  it("nor where it is no time of the diary", () => {
    const odd = visits().map((row, id) => [`V-${1000 + id}`, row[1], written(Date.parse(`${row[2].replace(" ", "T")}Z`) + Math.floor(60 * noise(id, 7)) * MINUTE), ...row.slice(3)]);
    expect(milestoneColumns(["Visit ID", ...YARD.slice(1)], odd)!.dates.find(({ name }) => name === "Appointment")!.step).toBe(true);
  });
});

/** The gate log as the app has it: who came when, the appointment beside it. */
const gates = (): Trace[] => visits(400).map((row, id) => ({ case_id: `V${id}`, attributes: {}, events: row.slice(3).map((time, activity) => ({ activity, timestamp: `${time.replace(" ", "T")}:00Z`, resource: null, attributes: { Carrier: row[1], Appointment: row[2] } })) }) as unknown as Trace);

describe("round LM-C323: late for the appointment", () => {
  it("says by which step they arrive, how many are late and whose", () => {
    const names = YARD.slice(3), traces = gates(), { table } = wholly(logCasesSlices(traces, names, null)), [plan, ...more] = wholly(onPlanSlices(table));
    expect(more).toEqual([]);
    expect(names[plan.step]).toBe("Gate In");
    expect(plan.label).toBe("Appointment");
    expect(plan.often).toMatchObject({ label: "Carrier", value: "Norfrost" });
    expect(plan.late.length / plan.cases).toBeCloseTo(0.125, 1);
  });
  it("holds them to it too where most come late, but not where they start on the quarter hour themselves", () => {
    const agreed = (come: (id: number) => number) => {
      const booked = Array.from({ length: 200 }, (_, id) => START + id * 45 * MINUTE), firsts = booked.map((time, id) => time + come(id) * MINUTE);
      const traces = booked.map((time, id) => ({ case_id: `V${id}`, attributes: { Appointment: written(time) }, events: [{ activity: 0, timestamp: iso(firsts[id]), resource: null, attributes: {} }] })) as unknown as Trace[];
      return [...wholly(caseDateSlices(traces, UTC_CLOCK, firsts)).values()].map((date) => date.agreed ?? false);
    };
    expect(agreed((id) => 7 + id % 13)).toEqual([true]);
    expect(agreed(() => 15)).toEqual([]);
  });
  it("adds up what the lorries carry, not what they weigh empty", () => {
    const traces = Array.from({ length: 40 }, (_, id) => ({ case_id: `V${id}`, attributes: { "Tare Weight (kg)": String(8000 + 7 * id), "Gross Weight (kg)": String(21_000 + 131 * id) }, events: [{ activity: 0, timestamp: iso(START + id * HOUR), resource: null, attributes: {} }] })) as unknown as Trace[];
    expect(wholly(caseAmountSlices(traces)).columns[0].label).toContain("Gross");
  });
  it("knows what is agreed and what was done by the name, and who arrives", () => {
    for (const name of ["Appointment", "appt_time", "Dock Slot", "Zeitfenster", "Créneau", "BookedSlot", "Termin"]) expect(agreedName(name), name).toBe(true);
    for (const name of ["Appointment made", "Booked at", "Booking created", "Actual arrival", "Gate In", "Loading End", "Terminated"]) expect(agreedName(name), name).toBe(false);
    for (const name of ["Gate In", "Checked In", "arrived_at", "Ankunft"]) expect(arrivesWith(name), name).toBe(true);
    for (const name of ["Gate Out", "Loading End", "Checked Out", "Drives off"]) expect(arrivesWith(name), name).toBe(false);
  });
  it("days without a time are on no quarter of an hour", () => {
    expect(onQuarters(Array.from({ length: 10 }, (_, day) => START + day * DAY))).toBeNaN();
    expect(onQuarters([1, 2, 3, 4, 5, 6].map((hour) => START + hour * HOUR + 15 * MINUTE))).toBe(1);
    expect(onQuarters([START + HOUR])).toBeNaN();
  });
});

const CALLS = ["Call Placed", "Escalated", "Staff Arrived", "Call Cancelled"];
/** Calls all day long; `share`: how many are escalated in the unit North and the others, at night and by day. */
const calls = (share: (north: boolean, night: boolean) => number): Trace[] => Array.from({ length: 1600 }, (_, id) => {
  const at = START + id * 37 * MINUTE, hour = new Date(at).getUTCHours(), night = hour >= 22 || hour < 6, unit = Math.floor(4 * noise(id)), up = noise(id, 5) < share(unit === 0, night);
  const steps: [number, number][] = [[0, 0], ...(up ? [[1, 6]] as [number, number][] : []), [2, 9], [3, 14]];
  return { case_id: `C${id}`, attributes: {}, events: steps.map(([activity, minutes]) => ({ activity, timestamp: iso(at + minutes * MINUTE), resource: null, attributes: { Unit: ["5 North", "5 South", "6 North", "6 South"][unit] } })) } as unknown as Trace;
});
const causes = (traces: Trace[]) => wholly(combinedCauseSlices(traces, wholly(logCasesSlices(traces, CALLS, null)), attributeBreakdowns(traces, {}), UTC_CLOCK, calendarSeconds)).map((item) => plainText(causeSentence(item, CALLS, longDuration)));

describe("round LM-C323: what goes wrong with one kind of cases at some hours only", () => {
  it("is told of the two together, by the hour the cases start at", () => {
    expect(causes(calls((north, night) => north && night ? 0.8 : 0.04))[0]).toMatch(/^\d+% of the cases with Unit “5 North” that start between 22:00 and 6:00 go through “Escalated”/);
  });
  it("the day and the hour are said in one", () => {
    const item = { causes: [{ kind: "day", day: 1 }, { kind: "when", step: null, window: { unit: "hour", from: 8, length: 2 } }], comes: { step: 1, cases: 100, held: 42, others: 900, othersHeld: 27, alone: [{ cases: 200, held: 6 }, { cases: 100, held: 3 }] }, ids: new Int32Array(0) };
    expect(causeCasesWords(item as never, CALLS)).toBe("cases that start on a Monday between 8:00 and 10:00");
    expect(plainText(causeSentence(item as never, CALLS, longDuration))).toBe("42% of the cases that start on a Monday between 8:00 and 10:00 go through “Escalated”; 3% of the others that start on a Monday, 3% of the others that start between 8:00 and 10:00.");
  });
  it("once, by the start or by a step of about the same hours", () => {
    const pair = (step: number | null, from: number, unit = "5 North", comes = 1) => ({ causes: [{ kind: "value", key: "Unit", value: unit }, { kind: "when", step, window: { unit: "hour", from, length: 8 } }], comes: { step: comes } }) as never;
    expect(sameHours(pair(null, 22), pair(2, 23))).toBe(true);
    for (const [a, b] of [[pair(null, 22), pair(null, 22)], [pair(null, 22), pair(2, 8)], [pair(null, 22), pair(2, 23, "ICU")], [pair(null, 22), pair(2, 23, "5 North", 3)]]) expect(sameHours(a, b)).toBe(false);
  });
  it("not where the hour or the unit is enough", () => {
    expect(causes(calls((_, night) => night ? 0.5 : 0.04))).toEqual([]);
    expect(causes(calls((north) => north ? 0.5 : 0.04))).toEqual([]);
  });
});

describe("round LM-C323: what a report was closed as", () => {
  const NAMES = ["id", "title", "substate", "reported_at", "triaged_at", "closed_at"];
  const reports = (as: (id: number) => string, open = "triaged") => Array.from({ length: 200 }, (_, id) => { const at = START + id * 5 * HOUR; return [String(2_300_000 + 13 * id), `Flaw ${id}`, id < 190 ? as(id) : open, iso(at), iso(at + DAY), id < 190 ? iso(at + 3 * DAY) : ""]; });
  const closed = (rows: string[][]) => milestoneColumns(NAMES, rows)!.dates.find(({ name }) => name === "closed_at")!.outcome;
  it("names the last step, where it is one of several things", () => {
    expect(closed(reports((id) => ["resolved", "duplicate", "informative"][id % 3]))).toBe("substate");
  });
  it("not where nearly all are the same, or the open ones have it too", () => {
    expect(closed(reports((id) => id % 40 ? "resolved" : "duplicate"))).toBeUndefined();
    expect(closed(reports((id) => ["resolved", "duplicate", "informative"][id % 3], "duplicate"))).toBeUndefined();
  });
  it("is what came of the cases and no kind of them", () => expect(saysOutcome("substate")).toBe(true));
});

describe("round LM-C323: whose cases go another way, or end otherwise, said once", () => {
  it("a value that names a step of the log is no reason for going through it", () => {
    const names = namingStep(["Checked In", "No Show", "Closed: duplicate"]);
    expect(["No Show", "no_show", "Duplicate", "Rabbit"].map(names)).toEqual([true, true, true, false]);
    const STEPS = ["Checked In", "Seen", "No Show"], traces = Array.from({ length: 300 }, (_, id) => {
      const away = id % 10 === 0, time = iso(START + id * HOUR);
      return { case_id: `A${id}`, attributes: { Status: away ? "No Show" : "Completed", Species: away && id % 20 === 0 || id % 9 === 1 ? "Rabbit" : "Canine" }, events: (away ? [2] : [0, 1]).map((activity, at) => ({ activity, timestamp: iso(Date.parse(time) + at * MINUTE), attributes: {}, resource: null })) };
    }) as unknown as Trace[];
    const { table } = wholly(logCasesSlices(traces, STEPS, null)), met = Int8Array.from(traces, ({ events }) => events.length === 1 ? 0 : 1);
    const broken = traces.flatMap(({ events }, at) => events.length === 1 ? [at] : []), rule = { rule: { kind: "has", a: "Seen", b: "Seen" }, met, broken, kept: { met: 270, missed: 30 } } as never;
    expect(brokenMostOften(rule, traces, table)?.value).toBe("No Show");
    expect(brokenMostOften(rule, traces, table, namingStep(STEPS))?.value).toBe("Rabbit");
  });

  const SCOPES = ["api.shop", "app.shop", "www.shop", "pay.shop"], FLAWS = ["IDOR", "SSRF", "XSS", "CSRF"], ENDS = ["Reported", "Duplicate", "Informative", "Resolved"];
  const column = (label: string, values: readonly string[], of: (at: number) => number): Grouping => ({ id: `case:${label}`, label, column: true,
    groups: values.map((value, place) => ({ id: value, cases: 0, holds: (index) => of(index) === place, name: { short: value, words: `cases with ${label} “${value}”` } })), placesOf: (index, into) => into(of(index)) });
  const board = (titled: (at: number) => number) => {
    const scope = (at: number) => at % 4, flaw = (at: number) => Math.floor(at / 4) % 4;
    const traces = Array.from({ length: 2400 }, (_, at) => {
      const roll = noise(at), [twice, no] = scope(at) === 0 ? flaw(at) === 0 ? [0.55, 0.05] : [0.4, 0.2] : [0.12, 0.45];
      return { case_id: `R${at}`, attributes: {}, events: [0, roll < twice ? 1 : roll < twice + no ? 2 : 3].map((activity, place) => ({ activity, timestamp: iso(START + at * HOUR + place * DAY), attributes: {} })) };
    }) as unknown as Trace[];
    const { table } = wholly(logCasesSlices(traces, ENDS, null)), running = new Uint8Array(traces.length);
    return endBoardSentences(wholly(endBoardSlices(table, running, endGrouping(table, running)!, [column("scope", SCOPES, scope), column("title", SCOPES.flatMap((on) => FLAWS.map((what) => `${what} on ${on}`)), titled)], UTC_CLOCK, calendarSeconds)), ENDS).map(plainText);
  };
  it("not again of those that are some of the ones told", () => {
    const said = board((at) => at % 4 * 4 + Math.floor(at / 4) % 4);
    expect(said.some((line) => line.includes("scope “api.shop”"))).toBe(true);
    expect(said.filter((line) => line.includes("title"))).toEqual([]);
  });
});

describe("round LM-C323: a lender's file of loans, a row a month", () => {
  const NAMES = ["Loan Identifier", "Monthly Reporting Period", "Seller Name", "Remaining Months to Legal Maturity", "Property State", "Current Loan Delinquency Status"];
  const rows = (status: (loan: number, month: number) => string) => Array.from({ length: 480 }, (_, at) => { const loan = Math.floor(at / 24), month = at % 24; return [String(100_000_000 + 7_919 * loan), iso(Date.UTC(2023, month, 1)).slice(0, 10), ["Other", "Rocket"][loan % 2], String(359 - month), ["NY", "CA", "FL"][loan % 3], status(loan, month)]; });
  const usual = rows((loan, month) => loan === 3 && month > 20 ? `0${month - 20}` : "00");
  const roles = { caseColumn: NAMES[0], activityColumn: NAMES[5], timestampColumn: NAMES[1] };
  it("is read by the loan though nearly all are paid", () => expect(comingsColumn(NAMES, usual, roles)).toBeUndefined());
  it("where each number stands for an event of its own, it is not the case", () => {
    expect(comingsColumn(NAMES, usual.map((row, at) => [...row.slice(0, 5), `Kind ${Math.floor(at / 24)}`]), roles)).not.toBeUndefined();
  });
  it("counts the months left and reads no time of day from them", () => {
    const names = ["Loan", "Date", "Remaining Months to Legal Maturity"], cells = usual.map((row) => [row[0], row[1], row[3]]);
    expect(dayClocks(names, cells)).toBeNull();
    expect(dayClocks(["Loan", "Date", "Time"], cells)).not.toBeNull();
  });
  it("says in words how far a loan is behind", () => {
    const found = codeWords(NAMES, usual)!;
    expect([NAMES[found.at], found.named.slice(0, 3)]).toEqual([NAMES[5], [["00", "Paid up to date"], ["01", "30 days behind"], ["02", "60 days behind"]]]);
  });
  it("and the code beside the words tells no cases apart", () => {
    const traces = (code: (step: number, id: number) => string) => Array.from({ length: 200 }, (_, id) => ({ case_id: `L${id}`, attributes: {}, events: [0, id % 3, 0, id % 25 ? 0 : 3].map((activity, at) => ({ activity, timestamp: iso(START + (id + at * 31) * DAY), resource: null, attributes: { Status: code(activity, id) } })) })) as unknown as Trace[];
    const tells = (log: Trace[]) => wholly(caseColumnSlices(log)).get("event:Status")!.tells;
    expect(tells(traces((step) => `0${step}`))).toBe(false);
    expect(tells(traces((_, id) => `0${id % 2}`))).toBe(true);
  });
});

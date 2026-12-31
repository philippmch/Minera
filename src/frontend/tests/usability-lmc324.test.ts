// Round LM-C324: eight exports of programs not looked at before: subscriptions month by month, absentee ballots, permits for street works, requests for
// information, a scanner's weekly list of flaws, a carrier's tracking events, Spanish case files and a call centre's leads.
import { describe, expect, it } from "vitest";
import { csvHeaderLine } from "../src/app-logic";
import { attributeBreakdowns, deadlineName } from "../src/attribute-breakdown";
import { caseAmountSlices } from "../src/case-amounts";
import { causeSentence, combinedCauseSlices } from "../src/combined-causes";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { guessedCaseBeside } from "../src/csv-case-join";
import { guessCsvRoles, plannedColumnName } from "../src/csv-column-guess";
import { milestoneColumns, stepByColumns, stepNames } from "../src/csv-milestones";
import { stepOutcomes } from "../src/csv-step-outcomes";
import { stepsReadTogether } from "../src/csv-step-marks";
import { wholeOfTries } from "../src/csv-tries";
import { farAheadSentence, farAheadSlices } from "../src/far-ahead";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { logCasesSlices } from "../src/over-time";
import { readiedTable } from "../src/readied-table";
import { nextInNumber } from "../src/skipped-steps";
import { wholly } from "../src/slices";
import { SEEN_UNTIL } from "../src/step-durations";
import { stepResultSlices } from "../src/step-results";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import type { Trace } from "../src/types";

/** Numbers without an order, the same each time. */
const noise = (id: number, salt = 1) => { let x = Math.imul(id + 1, 0x9e3779b1) ^ Math.imul(salt, 0x85ebca6b); x = Math.imul(x ^ x >>> 15, 0x2c1b3c6d); x = Math.imul(x ^ x >>> 12, 0x297a2d39); return ((x ^ x >>> 15) >>> 0) / 4_294_967_296; };
const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2026, 0, 5), iso = (time: number) => new Date(time).toISOString(), day = (time: number) => iso(time).slice(0, 10);

const MONTHS = ["month", "customer_id", "subscription_status", "mrr_eur"];
/** What a warehouse writes down of 40 customers on the first of each month. */
const months = (status: (id: number, month: number) => string = (id, month) => month < 1 + id % 2 ? "trialing" : month > 6 + id % 9 ? "canceled" : id % 7 === 0 && month === 4 ? "past_due" : "active"): string[][] =>
  Array.from({ length: 12 }, (_, month) => Array.from({ length: 40 }, (_, id) => [day(Date.UTC(2025, month, 1)), `cus_${100 + id}`, status(id, month), String(29 + id)])).flat();
const opened = async (names: readonly string[], rows: readonly string[][], step = names[2]) => {
  const text = `${[names, ...rows].map((row) => row.join(",")).join("\n")}\n`, file = new File([text], "months.csv", { type: "text/csv" }), options = { caseColumn: names[1], activityColumn: step, timestampColumn: names[0], delimiter: "," };
  const table = await readiedTable({ file, picked: file, options, miningOptions: { ...options }, header: csvHeaderLine(text)!, sample: text, delimiter: ",", joinSteps: true });
  return { said: stepsReadTogether(table!.picked), rows: (await table!.file.text()).trim().split("\n") };
};

describe("round LM-C324: a state written down every month", () => {
  it("is read by what changes as the table opens, with the way back", async () => {
    const { said, rows } = await opened(MONTHS, months());
    expect(said?.text).toMatch(/“subscription_status” down every month; only the rows in which it changes are steps \(\d+ of 480\)\./);
    expect(said?.back).toBe("Read every row");
    expect(rows[0]).toBe(`${MONTHS.join(",")},${SEEN_UNTIL}`);
    expect(rows.filter((row) => row.includes("cus_101,")).map((row) => row.split(",")[2])).toEqual(["trialing", "active", "canceled"]);
  });
  it("also where the state stands in words beside its code", async () => expect((await opened(["month", "loan", "Delinquency Status (in words)", "balance"], months())).said?.text).toContain("down every month"));
  it("but what is no state was done again each month", async () => {
    const paid = months((id, month) => (id + month) % 11 ? "Paid" : "Missed");
    expect((await opened(["month", "customer_id", "action", "mrr_eur"], paid)).said).toBeFalsy();
  });
  it("nor what changes nearly each time, or comes when it does", async () => {
    expect((await opened(MONTHS, months((id, month) => `${"abcdefgh"[(id + month) % 8]} stage`))).said).toBeFalsy();
    expect((await opened(MONTHS, months((id, month) => ["trialing", "active", "paused"][Math.floor(0.7 * month + id) % 3]))).said).toBeFalsy();
    expect((await opened(MONTHS, months().map((row, at) => [iso(START + at * 7 * HOUR), ...row.slice(1)]))).said).toBeFalsy();
  });
  it("does not add a customer's monthly price up over its states", () => {
    const traces = (seen: boolean): Trace[] => Array.from({ length: 60 }, (_, id) => ({ case_id: `c${id}`, attributes: {}, events: ["trialing", "active", "canceled"].map((_, activity) => ({ activity, timestamp: iso(START + (id + 31 * activity) * DAY), resource: null, attributes: { mrr_eur: String([0, 49 + id, 99 + 2 * id][activity]), ...(seen && activity === 2 ? { [SEEN_UNTIL]: iso(START + 200 * DAY) } : {}) } })) })) as unknown as Trace[];
    const column = (seen: boolean) => wholly(caseAmountSlices(traces(seen), ["trialing", "active", "canceled"])).columns.find(({ label }) => /mrr/i.test(label));
    expect(column(true)?.running).toBe(true);
    expect(column(false)?.running).toBeUndefined();
  });
});

const PERMITS = ["event_reference", "event_type", "event_time", "object_reference", "work_reference_number", "promoter"];
/** Permits asked for; every fifth is refused and asked for again under the next number, `apart` days after it was refused. */
const permits = (apart = 2, every = 5) => Array.from({ length: 60 }, (_, id) => {
  const at = START + id * 5 * HOUR, work = `OP${19000 + id}`, row = (type: string, time: number, no: number) => ({ time, cells: [type, iso(time), `${work}-0${no}`, work, ["OPENREACH", "CITY FIBRE"][id % 2]] });
  const granted = (from: number, no: number) => [row("PERMIT_SUBMITTED", from, no), row("PERMIT_GRANTED", from + 2 * DAY, no), row("WORK_START", from + 9 * DAY, no), row("WORK_STOP", from + 12 * DAY, no)];
  return id % every ? granted(at, 1) : [row("PERMIT_SUBMITTED", at, 1), row("PERMIT_REFUSED", at + 2 * DAY, 1), ...granted(at + (2 + apart) * DAY, 2)];
}).flat().sort((a, b) => a.time - b.time).map(({ cells }, at) => [String(500_000 + at), ...cells]);

describe("round LM-C324: a permit refused and asked for again", () => {
  it("is one piece of work with the next one", () => {
    expect(wholeOfTries(PERMITS, permits(), "object_reference")).toBe("work_reference_number");
    expect(guessedCsvRoles(PERMITS, permits())).toMatchObject({ caseColumn: "work_reference_number", activityColumn: "event_type", timestampColumn: "event_time" });
  });
  it("but not where both go on side by side, as the lines of an order do", () => expect(wholeOfTries(PERMITS, permits(-1), "object_reference")).toBeUndefined());
  it("nor where most have several, or the number is no other's", () => {
    const lines = permits().map((row, at) => [...row.slice(0, 3), `${row[4]}-${1 + at % 9}`, ...row.slice(4)]);
    expect(wholeOfTries(PERMITS, lines, "object_reference")).toBeUndefined();
    expect(wholeOfTries(PERMITS, permits(2, 1), "object_reference")).toBeUndefined();
    expect(wholeOfTries(PERMITS, permits().map((row) => [...row.slice(0, 4), `W${row[4]}`, row[5]]), "object_reference")).toBeUndefined();
  });
  it("is held to its proposed end", () => {
    for (const name of ["proposed_end_date", "Proposed completion date", "Anticipated finish", "Projected close date"]) expect([name, plannedColumnName(name), deadlineName(name)]).toEqual([name, true, true]);
    expect(plannedColumnName("proposed_start_date")).toBe(true);
    for (const name of ["Proposed by", "Proposed on", "Proposal date"]) expect([name, plannedColumnName(name), deadlineName(name)]).toEqual([name, false, false]);
  });
});

const CALLS = ["Lead ID", "Campaign", "Call 1 Date", "Call 1 Result", "Call 1 Agent", "Call 2 Date", "Call 2 Result", "Call 2 Agent"];
describe("round LM-C324: a call centre's leads", () => {
  const rows = Array.from({ length: 80 }, (_, id) => { const at = START + id * 3 * HOUR, again = id % 2 === 0, who = ["Rosa", "Dario", "Mina"]; return [`L-${id}`, ["Solar", "Heat"][id % 2], iso(at), again ? "No answer" : "Booked", who[id % 3], ...(again ? [iso(at + 2 * DAY), id % 4 ? "Booked" : "No answer", who[(id + 1) % 3]] : ["", "", ""])]; });
  it("name who made each call", () => {
    const by = stepByColumns(CALLS, rows, ["Call 1 Date", "Call 2 Date"]);
    expect([...by]).toEqual(["Call 1 Agent", "Call 2 Agent"]);
  });
  it("and call the steps “Call 1” and “Call 2”", () => expect(stepNames(["Call 1 Date", "Call 2 Date"], [])).toEqual(["Call 1", "Call 2"]));
});

const BALLOTS = ["voter_reg_num", "county_desc", "ballot_req_dt", "ballot_send_dt", "ballot_rtn_dt", "ballot_rtn_status", "ballot_request_party"];
describe("round LM-C324: absentee ballots", () => {
  const rows = Array.from({ length: 120 }, (_, id) => { const at = START + Math.floor(id / 3) * DAY, back = id % 6 !== 0; return [String(4_000_000 + id * 37), ["WAKE", "ROBESON"][id % 2], day(at), day(at + 3 * DAY), back ? day(at + 14 * DAY) : "", back ? id % 5 ? "ACCEPTED" : "WITNESS INFO INCOMPLETE" : "", ["DEM", "REP", "UNA"][id % 3]]; });
  it("have a voter on each row and three steps in words", () => {
    const found = milestoneColumns(BALLOTS, rows);
    expect(found?.caseColumn).toBe("voter_reg_num");
    expect(stepNames(BALLOTS.slice(2, 5), [])).toEqual(["Ballot requested", "Ballot sent", "Ballot returned"]);
  });
  it("and what came of the ballot goes with its return", () => {
    const dates = milestoneColumns(BALLOTS, rows)!.dates.map(({ name, ...date }) => ({ name, ...date, outcome: undefined as string | undefined }));
    stepOutcomes(BALLOTS, rows, dates);
    expect(dates.find(({ name }) => name === "ballot_rtn_dt")?.outcome).toBe("ballot_rtn_status");
    const back = rows.filter((row) => row[5]), all = milestoneColumns(BALLOTS, back)!.dates.map(({ name, ...date }) => ({ name, ...date, outcome: undefined as string | undefined }));
    stepOutcomes(BALLOTS, back, all);
    expect(all.find(({ name }) => name === "ballot_rtn_dt")?.outcome).toBeUndefined();
    const always = rows.map((row) => row.map((cell, at) => at === 5 ? cell || "PENDING" : cell)), other = milestoneColumns(BALLOTS, always)!.dates.map(({ name, ...date }) => ({ name, ...date, outcome: undefined as string | undefined }));
    stepOutcomes(BALLOTS, always, other);
    expect(other.find(({ name }) => name === "ballot_rtn_dt")?.outcome).toBeUndefined();
  });
});

const FLAWS = ["Plugin ID", "Asset Name", "Severity", "Vulnerability State", "Scan Date"];
describe("round LM-C324: a scanner's weekly list", () => {
  const rows = (assets = 12) => Array.from({ length: 6 }, (_, week) => Array.from({ length: 4 * assets }, (_, id) => [String(150_000 + id % 4), `srv-${100 + Math.floor(id / 4)}`, ["High", "Medium"][id % 2], week === 0 ? "New" : week > 2 + id % 4 ? "Fixed" : "Active", day(START + week * 7 * DAY)])).flat();
  const beside = (of: string[][]) => guessedCaseBeside(new File([[FLAWS, ...of].map((row) => row.join(",")).join("\n")], "scan.csv"), ",", FLAWS, of, { caseColumn: "Plugin ID", activityColumn: "Vulnerability State" }, { time: "Scan Date" });
  it("follows each flaw on each machine", async () => expect(await beside(rows())).toBe("Asset Name"));
  it("but not where one machine is looked at", async () => expect(await beside(rows(1))).not.toBe("Asset Name"));
});

describe("round LM-C324: who and what", () => {
  it("takes the parcel for the case, not the machine it lies in", () => {
    const names = ["tracking_number", "status", "datetime", "target_machine_id"], rows = Array.from({ length: 80 }, (_, id) => ["created", "in_transit", "ready_to_pickup", "delivered"].map((step, at) => [`6200${1000 + id}`, step, iso(START + (id * 2 + at * 20 + noise(id, at) * 5) * HOUR), `KRA${String(id % 9).padStart(3, "0")}`])).flat();
    expect(guessedCsvRoles(names, rows)).toMatchObject({ caseColumn: "tracking_number", activityColumn: "status" });
  });
  it("takes the person for who did it, not the office", () => {
    const names = ["Nº Expediente", "Unidad gestora", "Trámite", "Fecha fin", "Responsable"], rows = Array.from({ length: 60 }, (_, id) => ["Registro de entrada", "Informe técnico", "Resolución"].map((step, at) => [`EXP/2025/${1000 + id}`, ["Urbanismo", "Licencias"][id % 2], step, iso(START + (id * 9 + at * 90) * HOUR), ["M. Ruiz", "J. Vidal", "A. Pons", "L. Mora"][(id + at) % 4]])).flat();
    expect(guessCsvRoles(names, rows).resourceColumn).toBe("Responsable");
  });
});

/** Leads called up to three times, Solar's seldom answering; "Call 3 Agent" is there for those called a third time. */
const LEADS = ["Created", "Call 1: No answer", "Call 1: Booked", "Call 1: Not interested", "Call 2: No answer", "Call 2: Booked", "Call 2: Not interested", "Call 3: Booked", "Call 3: Not interested", "Call 1: Callback requested", "Call 2: Callback requested"];
const leads = (): Trace[] => Array.from({ length: 900 }, (_, id) => {
  const solar = id % 3 === 0, away = (turn: number) => noise(id, turn) < (solar ? 0.7 : 0.35), told = (turn: number) => noise(id, 10 + turn) < 0.4 ? 1 : 2, who = (turn: number) => ["Rosa", "Dario", "Mina", "Chidi"][Math.floor(4 * noise(id, 20 + turn))];
  const steps = [0], agents: Record<string, string> = { "Call 1 Agent": who(1) };
  // Who answers may ask to be called back.
  const back = (turn: number) => !away(turn) && noise(id, 40 + turn) < 0.2;
  steps.push(away(1) ? 1 : back(1) ? 9 : 1 + told(1));
  if ((away(1) || back(1)) && noise(id, 5) < 0.9) {
    agents["Call 2 Agent"] = who(2); steps.push(away(2) ? 4 : back(2) ? 10 : 4 + told(2));
    if ((away(2) || back(2)) && noise(id, 6) < 0.9) { agents["Call 3 Agent"] = who(3); steps.push(6 + told(3)); }
  }
  return { case_id: `L${id}`, attributes: { Campaign: solar ? "Solar" : "Heat pump", ...agents }, events: steps.map((activity, at) => ({ activity, timestamp: iso(START + (id * 0.05 + at * (1 + noise(id, 30 + at))) * DAY), resource: null, attributes: {} })) };
}) as unknown as Trace[];
describe("round LM-C324: what says itself", () => {
  it("does not tell that who is called a third time had not answered the second", () => {
    const traces = leads(), table = wholly(logCasesSlices(traces, LEADS, null)), lines = wholly(combinedCauseSlices(traces, table, attributeBreakdowns(traces, {}), UTC_CLOCK, calendarSeconds)).map((item) => plainText(causeSentence(item, LEADS, longDuration)));
    expect(lines.filter((line) => /filled in|and no Call|with no Call/.test(line))).toEqual([]);
  });
  it("nor that a second call follows on a first", () => {
    for (const [one, next, is] of [["Call 1: No answer", "Call 2: Booked", true], ["Call 1: No answer", "Call 3: Booked", false], ["Call 2", "Call 1", false], ["Call 1", "Visit 2", false], ["1st line", "2nd line", false], ["Call", "Call 2", false]] as const) expect([one, next, nextInNumber(one, next)]).toEqual([one, next, is]);
  });
  it("nor that a refusal is refused", () => {
    const STEPS = ["Submitted", "Granted", "Refused", "Alteration submitted", "Alteration granted"], traces = (mixed: boolean) => Array.from({ length: 200 }, (_, id) => ({ case_id: `P${id}`, attributes: {}, events: (id % 6 ? id % 4 ? [0, 1] : [0, 1, 3, 4] : [0, 2]).map((activity, at) => ({ activity, timestamp: iso(START + (id + at) * DAY), resource: null, attributes: { status: activity === 0 || activity === 3 ? "submitted" : activity === 4 ? "granted" : activity === 1 ? mixed && id % 9 === 1 ? "refused" : "granted" : "refused" } })) })) as unknown as Trace[];
    const results = (mixed: boolean) => { const of = traces(mixed); return wholly(stepResultSlices(of, STEPS.length, attributeBreakdowns(of, {}))); };
    expect(results(false)).toBeNull();
    expect(results(true)?.bad.length).toBeGreaterThan(30);
  });
  it("nor that whose question is open longer has a later due date", () => {
    // Due four weeks after it came in; asked back, twenty days later or, one in five times, only a few.
    const STEPS = ["Received", "Clarification sought", "Responded"], far = (short: number) => { const traces = Array.from({ length: 600 }, (_, id) => { const asked = noise(id) < 0.15, few = asked && noise(id, 2) < short, at = START + id * 0.4 * DAY; return { case_id: `F${id}`, attributes: { "Due date": day(at + (few ? 29 : asked ? 45 : 28) * DAY) }, events: (asked ? [0, 1, 2] : [0, 2]).map((activity, place) => ({ activity, timestamp: iso(at + place * 7 * DAY), resource: null, attributes: {} })) }; }) as unknown as Trace[];
      return wholly(farAheadSlices(wholly(logCasesSlices(traces, STEPS, null)), [])).map((item) => plainText(farAheadSentence(item, STEPS))); };
    expect(far(0.2)).toEqual([]);
    expect(far(0.6).length).toBeGreaterThan(0);
  });
});

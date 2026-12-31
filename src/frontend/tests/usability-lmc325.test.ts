// Round LM-C325: eight exports of programs not looked at before: who signs a document, dialysis sessions past midnight, grants and their reviewers, a course's
// submissions, an online shop's deliveries, SAP's maintenance orders, a yard's dock doors and NetSuite's system notes.
import { describe, expect, it } from "vitest";
import { carriedOverSlices } from "../src/carried-over";
import { caseSpanSlices } from "../src/case-groups";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { guessCsvRoles } from "../src/csv-column-guess";
import { fileWithMilestoneSteps, milestoneColumns, milestonePlan, stepByColumns, stepNameOf, stepNames, type MilestoneDate } from "../src/csv-milestones";
import { signerRoles } from "../src/csv-signers";
import { stepOutcomes } from "../src/csv-step-outcomes";
import { stepPairs } from "../src/csv-step-pairs";
import { fileWithStepTexts } from "../src/csv-step-texts";
import { casesOfLogSlices, type FlatCases } from "../src/flat-cases";
import { plainText } from "../src/log-parts";
import { onPlanSlices } from "../src/on-plan";
import { goesWithSentence, oneWaySlices } from "../src/one-way";
import { logCasesSlices } from "../src/over-time";
import { wholly } from "../src/slices";
import { calendarSeconds } from "../src/timing-overview";
import type { Trace } from "../src/types";

/** Numbers without an order, the same each time. */
const noise = (id: number, salt = 1) => { let x = Math.imul(id + 1, 0x9e3779b1) ^ Math.imul(salt, 0x85ebca6b); x = Math.imul(x ^ x >>> 15, 0x2c1b3c6d); x = Math.imul(x ^ x >>> 12, 0x297a2d39); return ((x ^ x >>> 15) >>> 0) / 4_294_967_296; };
const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2026, 0, 5), iso = (time: number) => new Date(time).toISOString(), day = (time: number) => iso(time).slice(0, 10);
const two = (value: number) => String(value).padStart(2, "0"), text = (names: readonly string[], rows: readonly string[][]) => `${[names, ...rows].map((row) => row.join(",")).join("\n")}\n`;

const ENVELOPES = ["Envelope ID", "Envelope Subject", "Sender Name", "Routing Order", "Recipient Name", "Recipient Role", "Sent On", "Signed On"];
const envelopes = Array.from({ length: 40 }, (_, id) => ["Customer", "Legal counsel", "Managing director"].map((role, at) =>
  [`env-${1000 + id}`, `${["NDA", "Lease"][id % 2]} ${id}`, ["Omar Said", "Eva Lund"][id % 2], String(at + 1), `${role} ${id % 4}`, role, iso(START + (id * 9 + at * 30) * HOUR), iso(START + (id * 9 + at * 30 + 20) * HOUR)])).flat();

describe("round LM-C325: who signs a document", () => {
  const roles = { caseColumn: "Envelope ID", activityColumn: "Recipient Role", timestampColumn: "Signed On", resourceColumn: "Recipient Name" };
  it("each does their part, by when they signed", () => {
    expect(signerRoles(ENVELOPES, envelopes)).toEqual(roles);
    expect(guessedCsvRoles(ENVELOPES, envelopes)).toMatchObject(roles);
  });
  it("and the envelope's subject is not read as the step", async () => {
    const all = text(ENVELOPES, envelopes);
    expect(await fileWithStepTexts(new File([all], "Envelope Recipient Report.csv"), all, false)).toBeNull();
  });
  it("only where a document comes again for another part, and was sent and signed", () => {
    expect(signerRoles(ENVELOPES, envelopes.map((row, at) => [`env-${at}`, ...row.slice(1)]))).toBeNull();
    expect(signerRoles(ENVELOPES, envelopes.map((row) => [...row.slice(0, 5), "Customer", ...row.slice(6)]))).toBeNull();
    expect(signerRoles(ENVELOPES.map((name) => name === "Sent On" ? "Printed On" : name), envelopes)).toBeNull();
  });
});

const GRANT = ["Application No", "Submitted", "Reviewer 1", "Reviewer 1 Assigned", "Reviewer 1 Returned", "Reviewer 1 Score", "Reviewer 2", "Reviewer 2 Assigned", "Reviewer 2 Returned", "Reviewer 2 Score", "Decision Sent", "Outcome"];
const grants = Array.from({ length: 40 }, (_, id) => { const at = START + id * DAY, on = (days: number) => day(at + days * DAY); return [`GR-${100 + id}`, on(0), ["Haas", "Vos"][id % 2], on(6), on(20 + id % 5), String(id % 10), ["Li", "Abara", "Haas"][id % 3], on(7), on(18 + id % 7), String(id % 7), on(40), ["Awarded", "Declined", "Ineligible"][id % 3]]; });

describe("round LM-C325: grants and their reviewers", () => {
  const steps = ["Submitted", "Reviewer 1 Assigned", "Reviewer 1 Returned", "Reviewer 2 Assigned", "Reviewer 2 Returned", "Decision Sent"];
  it("reads a review from when it was asked for to when it came back, by the reviewer", () => {
    expect(stepPairs(steps)).toEqual([{ name: "Reviewer 1", start: "Reviewer 1 Assigned", end: "Reviewer 1 Returned" }, { name: "Reviewer 2", start: "Reviewer 2 Assigned", end: "Reviewer 2 Returned" }]);
    expect(stepByColumns(GRANT, grants, steps)).toEqual([null, "Reviewer 1", "Reviewer 1", "Reviewer 2", "Reviewer 2", null]);
  });
  it("read apart, the reviewer returned it and somebody else assigned it; the score is nobody", () =>
    expect(stepByColumns(GRANT, grants, steps, [], [])).toEqual([null, null, "Reviewer 1", null, "Reviewer 2", null]));
  it("but an invoice sent and received, or a sample, are two steps", () => {
    expect(stepPairs(["Created", "Invoice sent", "Invoice received", "Paid"])).toEqual([]);
    expect(stepPairs(["Created", "Sample 1 sent", "Sample 1 received", "Reported"])).toEqual([]);
  });
  it("says the outcome with the day the decision was sent", () => {
    const dates = (names: readonly string[]): MilestoneDate[] => names.map((name) => ({ name, filled: 40, step: true })), own = dates(steps);
    stepOutcomes(GRANT, grants, own);
    expect(own.at(-1)).toMatchObject({ name: "Decision Sent", outcome: "Outcome" });
    const numbers = dates(steps);
    stepOutcomes(GRANT, grants.map((row, id) => [...row.slice(0, -1), String(id % 3)]), numbers);
    expect(numbers.some((date) => "outcome" in date)).toBe(false);
  });
});

it("round LM-C325: a grader graded what is graded, and not the student", () => {
  const names = ["submission_id", "user_id", "submitted_at", "graded_at", "grader_id"], rows = Array.from({ length: 30 }, (_, id) => [String(id), String(700 + id % 9), iso(START + id * HOUR), iso(START + (id + 50) * HOUR), String(80 + id % 3)]);
  expect(stepByColumns(names, rows, ["submitted_at", "graded_at"])[1]).toBe("grader_id");
});

it("round LM-C325: a dock's door did nothing, and in Dutch somebody did", () => {
  const rows = Array.from({ length: 40 }, (_, at) => [`T${at >> 2}`, ["Gate in", "Docked", "Unloaded", "Gate out"][at % 4], iso(START + at * HOUR), `D${at % 5}`]);
  expect(guessCsvRoles(["Visit", "Event", "Time", "Dock Door"], rows).resourceColumn).toBeFalsy();
  expect(guessCsvRoles(["Visit", "Event", "Time", "Gewijzigd door"], rows).resourceColumn).toBe("Gewijzigd door");
});

it("round LM-C325: a date's step is not called by the table it is from", () => {
  expect(stepNameOf("order date (DateOrders)")).toBe(stepNameOf("order date"));
  expect(stepNames(["order date (DateOrders)", "shipping date (DateOrders)"]).join()).not.toContain("DateOrders");
});

const SESSIONS = ["Session ID", "Session Date", "Arrived", "Connected", "Disconnected", "Left"];
/** Sessions of 90 days, 12 a day, the last of each day over after midnight; `first`: which number of the dates comes first. */
const sessions = (first: "day" | "month") => Array.from({ length: 1080 }, (_, id) => {
  const at = new Date(Date.UTC(2026, 2, 2 + Math.floor(id / 12))), [d, m] = [two(at.getUTCDate()), two(at.getUTCMonth() + 1)], begun = id % 12 === 11 ? 19 * 60 : 420 + (id % 12) * 20, clock = (minutes: number) => `${two(Math.floor(minutes / 60) % 24)}:${two(minutes % 60)}`;
  return [`S${1000 + id}`, `${first === "day" ? `${d}/${m}` : `${m}/${d}`}/2026`, clock(begun), clock(begun + 25), clock(begun + 270), clock(begun + 310)];
});
describe("round LM-C325: sessions that end after midnight", () => {
  /** How long the longest case takes (hours), read from the steps as they are written. */
  const longest = async (rows: string[][]) => {
    const sample = rows.slice(0, 100), found = milestoneColumns(SESSIONS, sample)!, plan = milestonePlan(SESSIONS, found, found.dates.filter(({ step }) => step).map(({ name }) => name));
    const lines = (await (await fileWithMilestoneSteps(new File([text(SESSIONS, rows)], "sessions.csv"), ",", plan)).text()).trim().split("\n").map((line) => line.split(",")), at = lines[0].indexOf(plan.timeName), of = lines[0].indexOf("Session ID");
    const cases = new Map<string, number[]>();
    for (const line of lines.slice(1)) { const [, a, b, c, h, min] = /(\d+)[/-](\d+)[/-](\d+)[T ](\d+):(\d+)/.exec(line[at])!.map(Number); cases.set(line[of], [...cases.get(line[of]) ?? [], (a > 31 ? Date.UTC(a, b - 1, c, h, min) : Date.UTC(c, rows[500][1].startsWith("04") || rows[0][1].startsWith("03") ? a - 1 : b - 1, rows[0][1].startsWith("03") ? b : a, h, min)) / HOUR]); }
    return Math.max(...[...cases.values()].map((times) => Math.max(...times) - Math.min(...times)));
  };
  it("left the next day, though the first rows' dates could be read either way", async () => expect(await longest(sessions("day"))).toBeLessThan(6));
  it("also where the month comes first", async () => expect(await longest(sessions("month"))).toBeLessThan(6));
});

/** Cases of two steps with columns. */
const trace = (id: number, times: readonly number[], attributes: Record<string, string>): Trace => ({ case_id: `c${id}`, attributes: {}, events: times.map((time, activity) => ({ activity, timestamp: iso(time), resource: null, attributes })) }) as unknown as Trace;

describe("round LM-C325: deliveries that come late", () => {
  const NAMES = ["Ordered", "Shipped"], MODES = ["Standard", "Second Class", "First Class", "Same Day"];
  const told = (words: readonly [string, string] = ["Late delivery", "Shipping on time"], often: (mode: string) => number = (mode) => mode === "First Class" ? 0.95 : 0.5) => {
    const traces = Array.from({ length: 800 }, (_, id) => { const mode = MODES[id % 4], at = START + id * HOUR, late = noise(id) < often(mode); return trace(id, [at, at + DAY * (mode === "Standard" ? 5 : 1 + id % 3)], { "Shipping Mode": mode, "Delivery Status": late ? words[0] : words[1] }); });
    return (wholly(oneWaySlices(wholly(logCasesSlices(traces, NAMES, null)), calendarSeconds))?.with ?? []).map((item) => plainText(goesWithSentence(item)));
  };
  it("are told of who they come late with, not the other way round", () => {
    const lines = told();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^9\d% of the cases with Shipping Mode “First Class” have Delivery Status “Late delivery”, [45]\d% of the others\.$/);
  });
  it("and what is not late is not asked", () => expect(told(["Not late", "Fine"]).join()).not.toContain("have Delivery Status"));
  it("nor is coming in time what makes an order go the quick way", () => {
    const seldom = (mode: string) => mode === "Same Day" ? 0.1 : 0.7;
    expect(told(undefined, seldom)).toEqual([]);
    expect(told(["Refused", "Accepted"], seldom)[0]).toMatch(/cases with Delivery Status “Accepted” have Shipping Mode “Same Day”/);
  });
});

describe("round LM-C325: orders planned from one day to another", () => {
  const NAMES = ["Released", "Started", "Finished"];
  const plans = (late: (id: number) => boolean) => {
    const traces = Array.from({ length: 400 }, (_, id) => {
      const from = START + id * 6 * HOUR - (id * 6 % 24) * HOUR, length = 4 + id % 2, begun = from + (id % 5 ? 0 : DAY), done = from + (length + (late(id) ? 5 : [-1, 0, 0, -1][id % 4])) * DAY;
      return trace(id, [from - (3 + Math.floor(8 * noise(id, 3))) * DAY, begun, done], { "Eckstarttermin": day(from), "Eckendtermin": day(from + length * DAY), Auftragsart: ["PM01", "PM01", "PM02"][id % 3] });
    });
    return wholly(onPlanSlices(wholly(casesOfLogSlices(traces, NAMES)))).map(({ label, step, often }) => [label, NAMES[step], often?.value]);
  };
  it("are held at both ends, each to its own step", () => {
    const found = plans((id) => id % 3 === 2 && noise(id) < 0.5);
    expect(found).toContainEqual(["Eckendtermin", "Finished", "PM02"]);
    expect(found.find(([label]) => label === "Eckstarttermin")?.[1]).toBe("Started");
  });
});

describe("round LM-C325: a wave is not what was open before", () => {
  const found = (first: number) => {
    const cases: number[][] = [];
    // `first` begin in the five days before anything ends, then two a day.
    for (let id = 0; id < first; id++) { const at = START + 5 * DAY * noise(id); cases.push([at, START + (5 + 6 * noise(id, 2)) * DAY]); }
    for (let id = 0; id < 400; id++) { const at = START + (5 + id / 8) * DAY; cases.push([at, at + (1 + 3 * noise(id, 3)) * DAY]); }
    const table = { names: ["Submitted", "Graded"], ids: cases.map((_, id) => `c${id}`), offsets: Int32Array.from({ length: cases.length + 1 }, (_, id) => 2 * id), steps: Int32Array.from({ length: 2 * cases.length }, (_, at) => at % 2), ends: Float64Array.from(cases.flat()), starts: null } as FlatCases;
    return wholly(carriedOverSlices(wholly(caseSpanSlices(table, (from, to) => (to - from) / 1000)), table));
  };
  it("a class that hands in its first essay in one week is no carried-over work", () => expect(found(220)).toBeNull());
});

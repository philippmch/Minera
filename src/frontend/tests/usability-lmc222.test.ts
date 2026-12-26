// Round LM-C222: cases that two columns name together, one process in several languages, firms that are nobody's name, and
// three lines that said nothing: luck among few cases, one wait told of two steps, and a status that only means "not over yet".
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { calendarSeconds } from "../src/calendar-seconds";
import { OtherWordsNote } from "../src/components/StepRenameFields";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { csvHeaderNames, csvRecords } from "../src/app-logic";
import { caseReadFrom, fileWithJoinedCase, guessedCaseBeside, joinedCaseName } from "../src/csv-case-join";
import { guessCsvRoles, personNamed } from "../src/csv-column-guess";
import { casesOfLogSlices } from "../src/flat-cases";
import { UTC_CLOCK } from "../src/log-clock";
import { casePeriodSlices, type LogPart } from "../src/log-parts";
import { otherWordsSlices } from "../src/other-words";
import { logCasesSlices } from "../src/over-time";
import { resourceWaitSlices } from "../src/resource-waits";
import { kindChangeSlices } from "../src/share-changes";
import { wholly } from "../src/slices";
import type { Trace } from "../src/types";
import { timeChangeSlices } from "../src/value-changes";

/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const HOUR = 3_600_000, START = Date.UTC(2026, 0, 5, 8);
const iso = (time: number) => new Date(time).toISOString(), clock = (time: number) => iso(time).slice(0, 19).replace("T", " ");

/** The table's column that names its cases together with the one guessed, if any. */
async function besideOf(csv: string): Promise<{ of?: string; beside: string | null }> {
  const [head, ...rows] = csvRecords(csv, false, 201).map((record) => csvHeaderNames(record, ",")), roles = guessedCsvRoles(head, rows);
  return { of: roles.caseColumn, beside: await guessedCaseBeside(new File([csv], "log.csv"), ",", head, rows, roles, { time: roles.timestampColumn! }) };
}
const table = (head: string, rows: readonly { time: number; cells: (time: string) => string }[]) => `${head}\n${[...rows].sort((a, b) => a.time - b.time).map(({ time, cells }) => cells(clock(time))).join("\n")}\n`;

describe("a case named by several columns", () => {
  it("is written into a column of its own, quotes, rows cut short and rows without a case included", async () => {
    const { file, column } = await fileWithJoinedCase(new File(['site,no,step,note\n"Bern, West",1,Open,a\nLyon,2,Open\n,3,Open,b\n'], "t.csv"), ",", ["site", "no"]);
    expect(column).toBe("site + no");
    expect(csvRecords(await file.text(), false, 9).map((record) => csvHeaderNames(record, ",").at(-1))).toEqual(["site + no", "Bern, West · 1", "Lyon · 2", ""]);
    expect(csvRecords(await file.text(), false, 9).map((record) => csvHeaderNames(record, ",").length)).toEqual([5, 5, 5, 5]);
  });
  it("has a name no other column has", () => {
    expect(joinedCaseName(["a", "b", "A + B"], ["a", "b"])).toBe("a + b (2)");
    expect(caseReadFrom({ roles: { caseColumn: "site" }, caseWith: ["year", "no"] })).toBe("site + year + no");
    expect(caseReadFrom({ roles: { caseColumn: "site" } })).toBe("site");
  });

  it("is found for a charging point with two connectors", async () => {
    const roll = dice(222), way = ["Preparing", "Charging", "SuspendedEV", "Finishing", "Available"], rows = Array.from({ length: 20 }, (_, point) => [1, 2].flatMap((connector) => {
      let time = START + 9 * HOUR * roll();
      return Array.from({ length: 15 }, () => way.map((step) => { const at = time; time += (0.2 + 2 * roll()) * HOUR; return { time: at, cells: (when: string) => `CP-${100 + point},${connector},${step},${when},NoError` }; })).flat();
    })).flat();
    expect(await besideOf(table("charge_point_id,connector_id,status,timestamp,error_code", rows))).toEqual({ of: "charge_point_id", beside: "connector_id" });
  });
  it("is found where each site numbers its tickets from 1", async () => {
    const roll = dice(7), rows = ["Bern", "Lyon", "Turin"].flatMap((site) => Array.from({ length: 60 }, (_, no) => ["Opened", "Assigned", "Solved", "Closed"].map((step, at) => ({ time: START + (no * 5 + at * 9 + 3 * roll()) * HOUR, cells: (when: string) => `${site},${no + 1},${step},${when}` }))).flat());
    expect(await besideOf(table("site,ticket_id,step,time", rows))).toEqual({ of: "ticket_id", beside: "site" });
  });
  it("is not looked for in an order's items, or in who did a step", async () => {
    const roll = dice(9), rows = Array.from({ length: 80 }, (_, no) => ["Created", "Picked", "Packed", "Shipped"].flatMap((step, at) => (step === "Picked" ? [10, 20, 30] : [10]).map((item) => ({ time: START + (no * 5 + at * 9 + item / 100 + 3 * roll()) * HOUR, cells: (when: string) => `O-${1000 + no},${item},${step},${when},${["Ada", "Ben", "Cleo"][Math.floor(3 * roll())]},${no % 2 ? "Bern" : "Lyon"}` })))).flat();
    expect(await besideOf(table("order_id,item,step,time,clerk,site", rows))).toEqual({ of: "order_id", beside: null });
  });
});

describe("a firm that runs a network", () => {
  it("is nobody who did a step", () => {
    expect(["DONOR_OPERATOR", "Recipient operator", "Tour Operator", "charge_point_operator"].filter(personNamed)).toEqual([]);
    expect(["Operator", "Machine operator", "operator_name"].filter((name) => !personNamed(name))).toEqual([]);
  });
  it("leaves the place to the group the task went to", () => {
    const names = ["ORDER_ID", "TASK_NAME", "END_DATE", "DONOR_OPERATOR", "ASSIGNED_GROUP"], rows = Array.from({ length: 60 }, (_, at) => [`P${at >> 2}`, ["Validate", "Reserve", "Port", "Notify"][at % 4], clock(START + at * HOUR), ["Telco A", "Telco B"][(at >> 2) % 2], ["Front Office", "NP Team", "Network"][at % 3]]);
    expect(guessCsvRoles(names, rows).resourceColumn).toBe("ASSIGNED_GROUP");
  });
});

const NAMES = ["Eröffnet", "Zugewiesen", "Gelöst", "Geschlossen", "Ouvert", "Attribué", "Résolu", "Clôturé", "Rückfrage", "Question"];
/** Tickets of two offices, each in its own language; every fourth has a question asked. */
const offices = (own: (index: number) => readonly number[]): Trace[] => Array.from({ length: 200 }, (_, index) => ({ case_id: `T${index}`, attributes: { Office: index % 2 ? "Lausanne" : "Zürich", Desk: `${index % 2 ? "L" : "Z"}${index % 6}`, Priority: String(index % 3) }, events: own(index).map((activity, at) => ({ activity, timestamp: iso(START + (index + at * 7) * HOUR), attributes: {} })) }) as unknown as Trace);
describe("the same steps in other words", () => {
  const wordsOf = (traces: Trace[]) => wholly(otherWordsSlices(wholly(casesOfLogSlices(traces, NAMES))));
  const each = (index: number) => { const from = index % 2 ? 4 : 0, asked = index % 8 < 2 ? [index % 2 ? 9 : 8] : []; return [from, from + 1, ...asked, from + 2, from + 3]; };
  it("are told place by place, with the column that parts them", () => {
    const found = wordsOf(offices(each))!;
    expect(found.column).toBe("Office");
    expect(found.groups.map(({ values, cases }) => [...values, cases])).toEqual([["Zürich", 100], ["Lausanne", 100]]);
    expect(found.steps.map((same) => same.map((step) => NAMES[step]))).toEqual([["Eröffnet", "Ouvert"], ["Zugewiesen", "Attribué"], ["Gelöst", "Résolu"], ["Geschlossen", "Clôturé"], ["Rückfrage", "Question"]]);
    const html = renderToStaticMarkup(createElement(OtherWordsNote, { found, names: NAMES, counts: new Map(), onMerge: () => undefined })).replace(/<[^>]+>/g, "");
    expect(html).toContain("The cases of each “Office” have names of their own for their steps, and go the same way: “Eröffnet” = “Ouvert”; “Zugewiesen” = “Attribué”");
  });
  it("are not two processes of another length, or cases that share a step", () => {
    expect(wordsOf(offices((index) => index % 2 ? [4, 5, 6, 7, 9] : [0, 1, 2, 3]))).toBeNull();
    expect(wordsOf(offices((index) => index % 2 ? [0, 5, 6, 7] : [0, 1, 2, 3]))).toBeNull();
    expect(wordsOf(offices(() => [0, 1, 2, 3]))).toBeNull();
  });
});

describe("what a status says of the latest cases", () => {
  const STEPS = ["Published", "Assessed", "Awarded"];
  /** Tenders over a year; those of the last weeks are not decided yet, which the column says of them. */
  const tenders = (label: string): Trace[] => { const roll = dice(31), end = START + 365 * 24 * HOUR; return Array.from({ length: 900 }, (_, index) => {
    const begin = START + index * 9.7 * HOUR, times = [begin, begin + (20 + 10 * roll()) * 24 * HOUR, begin + (50 + 20 * roll()) * 24 * HOUR].filter((time) => time < end), open = times.length < 3;
    return { case_id: `E${index}`, attributes: { [label]: open ? "En trámite" : "Adjudicado" }, events: times.map((time, activity) => ({ activity, timestamp: iso(time), attributes: {} })) } as unknown as Trace;
  }); };
  const changes = (label: string) => {
    const traces = tenders(label), cases = wholly(logCasesSlices(traces, STEPS)), when = wholly(casePeriodSlices(cases.table, UTC_CLOCK, calendarSeconds))!;
    const parts = ["En trámite", "Adjudicado"].map((value) => ({ by: `case:${label}`, group: { id: value }, cases: Int32Array.from(traces.flatMap(({ attributes }, index) => (attributes as Record<string, string>)[label] === value ? [index] : [])) }) as unknown as LogPart);
    return wholly(kindChangeSlices(cases, parts, when)).length;
  };
  it("is no change, whereas another column's new value is one", () => {
    expect(changes("Estado")).toBe(0);
    expect(changes("Canal")).toBeGreaterThan(0);
  });
});

describe("one wait at two steps", () => {
  const STEPS = ["Received", "Reviewed", "Info requested", "Decided"];
  /** Ada's reviews take five days, everybody else's one; the letter goes out with the review, or `later` hours after it. */
  const requests = (later: () => number): Trace[] => { const roll = dice(17); return Array.from({ length: 600 }, (_, index) => {
    const who = ["Ada", "Ben", "Cleo", "Dan"][Math.floor(4 * roll())], received = START + index * 3 * HOUR, reviewed = received + (who === "Ada" ? 120 : 24) * (0.7 + 0.6 * roll()) * HOUR, asked = reviewed + later() * (who === "Ada" ? 5 : 1) * HOUR;
    return { case_id: `R${index}`, attributes: {}, events: [[0, received, "Portal"], ...(index % 4 === 0 ? [[2, asked, who], [1, reviewed, who]].sort((a, b) => Number(a[1]) - Number(b[1])) : [[1, reviewed, who]]), [3, asked + 24 * (0.7 + 0.6 * roll()) * HOUR, "Eve"]].map(([activity, time, resource]) => ({ activity, timestamp: iso(time as number), resource, attributes: {} })) } as unknown as Trace;
  }); };
  const slow = (traces: Trace[]) => wholly(resourceWaitSlices(wholly(logCasesSlices(traces, STEPS)), calendarSeconds))!.slow.map(({ step, people }) => `${STEPS[step]}: ${people.map(({ name }) => name).join(", ")}`).filter((line, at, all) => all.indexOf(line) === at).sort();
  it("is told once where both are written down at the same moment", () => { expect(slow(requests(() => 0))).toHaveLength(1); });
  it("and of each where the second comes after a wait of its own", () => { const roll = dice(5); expect(slow(requests(() => 24 * (0.7 + 0.6 * roll())))).toEqual(["Info requested: ada", "Reviewed: ada"]); });
});

describe("a change among few cases", () => {
  /** 700 cases over a year of which 90 are of one kind, whose waits scatter widely; from June on they may wait longer. */
  const told = (seed: number, longer: number) => {
    const roll = dice(seed), traces = Array.from({ length: 700 }, (_, index) => { const begin = START + index * 12 * HOUR, kind = roll() < 0.13, wait = 30 * Math.exp(1.1 * (roll() + roll() + roll() - 1.5) * 2) * (kind && index > 330 ? longer : 1); return { case_id: `F${index}`, attributes: { Kind: kind ? "Rare" : "Usual" }, events: [0, 1].map((activity) => ({ activity, timestamp: iso(begin + activity * wait * HOUR), attributes: {} })) } as unknown as Trace; });
    const cases = wholly(logCasesSlices(traces, ["Asked", "Given"])), when = wholly(casePeriodSlices(cases.table, UTC_CLOCK, calendarSeconds))!, rare = Int32Array.from(traces.flatMap(({ attributes }, index) => (attributes as Record<string, string>).Kind === "Rare" ? [index] : []));
    return wholly(timeChangeSlices(cases, [{ group: { id: "rare" }, cases: rare } as unknown as LogPart], when, calendarSeconds)).some(({ group }) => Boolean(group));
  };
  it("is told where it is one, and hardly ever by luck", () => {
    expect([1, 2, 3, 4, 5].filter((seed) => told(seed * 977, 4)).length).toBeGreaterThanOrEqual(4);
    expect(Array.from({ length: 60 }, (_, at) => told(at * 131 + 7, 1)).filter(Boolean).length).toBeLessThanOrEqual(1);
  });
});

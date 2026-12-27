// Round OQ: thousands of different steps, a bank's accounts, a course's log, GitHub's events of months, steps that are waits.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns, durationStandOuts, stepStandOuts } from "../src/attribute-breakdown";
import { expandCompactAnalysis } from "../src/compact-analysis";
import { guessCsvRoles } from "../src/csv-column-guess";
import { rowsToGuessBy } from "../src/csv-guess-rows";
import { casesOfLogSlices } from "../src/flat-cases";
import { groupOverview, overviewTables } from "../src/group-overview";
import { jsonRecordsTable, jsonTableNote, jsonTableNoteText } from "../src/json-table";
import { nativeCell, parseNativeJson } from "../src/native-json";
import { passedOnSlices } from "../src/owner-cases";
import { caseWaitPieces } from "../src/resource-waits";
import { wholly } from "../src/slices";
import { calendarSeconds } from "../src/timing-overview";
import type { Trace } from "../src/types";
import { isWaitingStep, stepShareHeader, waitSteps } from "../src/waiting-steps";

const MINUTE = 60_000, DAY = 86_400_000, START = Date.UTC(2024, 0, 1);

describe("lists of a log with thousands of steps, written by columns", () => {
  it("are read back as rows with their records", () => {
    const value = parseNativeJson(`{"edges": {"rows": 2, "columns": {"source": [0, 1], "target": [1, 2], "count": {"runs": [5, 2]}}},
      "variants": {"rows": 2, "columns": {"activities": [[0, 1], []], "count": [3, 1], "duration.count": [3, 0], "duration.mean": [1.5, null]}},
      "performance": {"case_duration": {"count": 4}, "edges": {"rows": 2, "columns": {"source": [0, 1], "target": [1, 2], "stats.count": {"runs": [9007199254740993, 2]}, "stats.max": [7, 8]}}}}`) as Record<string, any>;
    expandCompactAnalysis(value);
    expect(value.edges).toEqual([{ source: 0, target: 1, count: 5 }, { source: 1, target: 2, count: 5 }]);
    expect(value.variants).toEqual([{ activities: [0, 1], count: 3, duration: { count: 3, mean: 1.5 } }, { activities: [], count: 1, duration: { count: 0, mean: null } }]);
    expect(value.performance.edges.map(({ source, target, stats }: any) => [source, target, stats.max])).toEqual([[0, 1, 7], [1, 2, 8]]);
    expect(nativeCell(value.performance.edges[1].stats, "count")).toBe("9007199254740993");
  });
});

describe("groups of cases compared over tens of thousands of ways", () => {
  it("look at the times that differ most, and find the same", () => {
    // 6,000 steps of a few cases each, and one way all cases take that lasts longer in the second group.
    const names = ["Start", "End", ...Array.from({ length: 6000 }, (_, at) => `Page ${at}`)];
    const traces = Array.from({ length: 6000 }, (_, at): Trace => {
      const begin = START + at * MINUTE, late = at % 2 ? 90 : 10;
      return { case_id: `c${at}`, events: [[0, 0], [1, late], [2 + at, late + 1], [2 + (at * 7 + 1) % 6000, late + 2]].map(([activity, minute]) => ({ activity, timestamp: new Date(begin + minute * MINUTE).toISOString() })) } as unknown as Trace;
    });
    const found = groupOverview(wholly(casesOfLogSlices(traces, names)), ["even", "odd"].map((name, id) => ({ id: name, cases: 3000, name: { short: name, words: name }, holds: (index: number) => index % 2 === id })), calendarSeconds)!;
    expect(found.rows.map(({ mean }) => mean)).toEqual([92 * 60, 12 * 60]);
    expect([...found.times, ...found.waits].length).toBeLessThanOrEqual(5000);
    const slower = [...found.times, ...found.waits].findIndex(({ from, to }) => from === 0 && to === 1);
    expect(found.rows[0].gaps[slower]).toBe(80 * 60);
    expect(overviewTables(found, "Half")).not.toEqual([]);
  });
});

describe("a bank's movements, sorted by day", () => {
  const names = ["Account", "Booking date", "Value date", "Transaction type", "Amount"], rows: string[][] = [];
  const day = (at: number) => `${String(1 + at % 28).padStart(2, "0")}.${String(1 + Math.floor(at / 28)).padStart(2, "0")}.2024`;
  for (let at = 0; at < 120; at++) for (let account = 0; account < 300; account++) if ((account * 7 + at) % 3 === 0) rows.push([`DE84083794900${1000 + account}`, day(at), day(at + account % 3), ["Card payment", "Transfer in", "Direct debit"][(at + account) % 3], `${at},50`]);
  it("happened on the booking date, which changes within an account", async () => {
    const file = new File([[names, ...rows].map((row) => row.join(";")).join("\n")], "bank.csv"), looked = await rowsToGuessBy(file, names, rows.slice(0, 200), ";");
    expect(looked.length).toBeGreaterThan(200);
    expect(guessCsvRoles(names, looked)).toMatchObject({ caseColumn: "Account", activityColumn: "Transaction type", timestampColumn: "Booking date" });
  });
  it("are not told to take longer for the months they reach into", () => {
    const traces = Array.from({ length: 400 }, (_, at): Trace => {
      const days = at % 4 ? 200 + at % 40 : 20 + at % 9, open = START + (at % 4 ? 0 : 180) * DAY;
      return { case_id: `a${at}`, events: Array.from({ length: Math.floor(days / 10) }, (_, step) => { const when = open + step * 10 * DAY; return { activity: step % 2, timestamp: new Date(when).toISOString(), attributes: { "Value date": new Date(when + step % 3 * 2 * DAY).toISOString().slice(0, 10) } }; }) } as unknown as Trace;
    });
    expect(durationStandOuts(traces, attributeBreakdowns(traces), ["Card payment", "Transfer in"]).filter(({ key }) => key === "Value date")).toEqual([]);
  });
});

describe("a step nearly every case takes several times", () => {
  const accounts = (once: number) => Array.from({ length: 2000 }, (_, at): Trace => {
    const steps = at < once ? [0, 1] : [0, 1, 1, 0], length = at < once ? 5 + at % 3 : 30 + at % 9;
    return { case_id: `a${at}`, events: steps.map((activity, place) => ({ activity, timestamp: new Date(START + (at + place * length) * DAY).toISOString() })) } as unknown as Trace;
  });
  it("is told of only where some cases take it once", () => {
    expect(stepStandOuts(accounts(30), ["Card payment", "Transfer in"]).filter(({ kind }) => kind === "again")).toEqual([]);
    expect(stepStandOuts(accounts(400), ["Card payment", "Transfer in"]).some(({ kind }) => kind === "again")).toBe(true);
  });
});

describe("a course's log", () => {
  const names = ["Time", "User full name", "Affected user", "Event context", "Component", "Event name", "Description", "Origin", "IP address"];
  const rows = (address: (user: number, at: number) => string) => Array.from({ length: 200 }, (_, at) => {
    const user = at * 7 % 23, event = ["Course viewed", "Course module viewed", "Quiz attempt started", "Discussion viewed"][at * 5 % 4];
    return [`${1 + at % 28}/01/24, ${String(8 + at % 12).padStart(2, "0")}:${String(at % 60).padStart(2, "0")}`, `${["Ann", "Bob", "Cem", "Dora", "Eve"][user % 5]} ${["Adams", "Brown", "Clark", "Davis", "Evans"][Math.floor(user / 5)]}`, "-", "Course: Statistics", "System", event, `The user with id '${user}' did '${event}' with id '${at}'.`, "web", address(user, at)];
  });
  it("tells of its students, not of the addresses they came from", () => {
    for (const address of [(user: number) => `10.1.${user}.7`, (user: number, at: number) => `2001:db8::${user}:${at % 2}`]) {
      const guess = guessCsvRoles(names, rows(address));
      expect(guess).toMatchObject({ caseColumn: "User full name", activityColumn: "Event name", timestampColumn: "Time" });
      expect(guess.resourceColumn).not.toBe("User full name");
    }
  });
});

describe("GitHub's events collected over months", () => {
  const events = (count: number) => Array.from({ length: count }, (_, at) => ({ id: String(at), type: "IssuesEvent", actor: { id: 1, login: `dev${at % 3}` }, repo: { id: 5, name: "acme/app" }, created_at: new Date(START + at * MINUTE).toISOString(), payload: { action: at % 2 ? "closed" : "opened", issue: { number: 1 + (at >> 1), title: "x" } } }));
  const read = async (count: number) => jsonTableNoteText(jsonTableNote((await jsonRecordsTable(new File([events(count).map((event) => JSON.stringify(event)).join("\n")], "events.jsonl")))!)!);
  it("are not said to be the latest 300", async () => {
    expect(await read(40)).toContain("only its latest 300 events");
    const many = await read(400);
    expect(many).toContain("Read as GitHub's activity");
    expect(many).not.toContain("300");
  });
});

describe("steps that are waits by their name", () => {
  it("are told from work", () => {
    for (const name of ["Waiting", "Waiting for doctor", "WAITING_FOR_BED", "Wait time", "On hold", "Hold", "In queue", "Queued", "Warten auf Arzt", "Wartezeit", "En attente", "Attente d'un lit", "En espera", "In attesa", "Wachten op arts", "Awaiting approval"]) expect([name, isWaitingStep(name)]).toEqual([name, true]);
    for (const name of ["Wait list updated", "Put on hold", "Hold meeting", "Call", "Ward stay", "Queue manager informed", "Holding company check", "Waitlisted", "Warenausgang"]) expect([name, isWaitingStep(name)]).toEqual([name, false]);
    expect(waitSteps(["Call", "Hold"])).toEqual(Uint8Array.of(0, 1));
    expect(waitSteps(["Call", "Talk"])).toBeNull();
    expect(stepShareHeader([{ activity: "Call" }])).toBe("Share of all work");
    expect(stepShareHeader([{ activity: "Call" }, { activity: "Waiting" }])).toBe("Share of the steps' time");
  });
  const NAMES = ["Menu", "Waiting", "Call", "Transfer"];
  const call = (id: number, steps: readonly [number, number, string?][]): Trace => { let at = START + id * DAY; return { case_id: `c${id}`, events: steps.map(([activity, minutes, resource]) => { const start = new Date(at).toISOString(); at += minutes * MINUTE; return { activity, attributes: { start_timestamp: start }, timestamp: new Date(at).toISOString(), ...(resource ? { resource } : {}) }; }) } as unknown as Trace; };
  const calls = [call(0, [[0, 1], [1, 5], [2, 4, "ann"], [3, 1], [1, 2], [2, 3, "bob"]]), call(1, [[0, 1], [1, 5], [2, 4, "ann"], [1, 1], [2, 3, "bob"], [1, 1], [2, 3, "ann"]])];
  it("are waited in, from their start to their end", () => {
    const table = wholly(casesOfLogSlices(calls, NAMES)), found: [string, number, number][] = [];
    expect(table.starts).not.toBeNull();
    wholly(caseWaitPieces(table, new Uint8Array(2), calendarSeconds, (at, seconds, waited) => { found.push([table.names[table.steps[at]], seconds / 60, waited / 60]); }));
    expect(found.slice(0, 6)).toEqual([["Menu", 1, NaN], ["Waiting", 5, 5], ["Call", 4, 0], ["Transfer", 1, 0], ["Waiting", 2, 2], ["Call", 3, 0]]);
  });
  it("and calls go on over them from one person to the next", () => {
    expect(wholly(passedOnSlices(calls))).toEqual([{ from: "ann", to: "bob", count: 2 }, { from: "bob", to: "ann", count: 1 }]);
  });
});

// Round LM-C219: lists called by their titles, day sheets, and what else a walk through six new files showed.
import { describe, expect, it } from "vitest";
import { guessedCsvRoles, whoDidTheRest } from "../src/components/CsvColumnPicker";
import { compareSlices, comparisonSentences } from "../src/compare";
import { measuresOnly } from "../src/csv-each-row";
import { milestoneColumns, namesOwnRows } from "../src/csv-milestones";
import { longestWaitedSentence, type ResourceWaits } from "../src/resource-waits";
import { inShort, reportSections } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import { casesOfLogSlices } from "../src/flat-cases";
import { shareText } from "../src/share-words";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import type { MineraExport, Trace } from "../src/types";

const HOUR = 3_600_000, START = Date.UTC(2026, 0, 5, 8);
const at = (hours: number) => new Date(START + hours * HOUR).toISOString().slice(0, 19).replace("T", " ");
const table = (size: number, row: (index: number) => (string | number)[]) => Array.from({ length: size }, (_, index) => row(index).map(String));

describe("a list whose rows have a title", () => {
  const names = ["Type", "Request title", "Asked by", "Requested on", "Picked up on", "Signed on"];
  const titled = (titles: number) => table(80, (index) => [["NDA", "Lease"][index % 2], `Contract with Lumo phase ${index % titles}`, ["Mia", "Tom"][index % 2], at(index * 9), at(index * 9 + 30), at(index * 9 + 90)]);
  it("goes by it, though some titles come twice and have numbers in them", () => {
    expect(milestoneColumns(names, titled(70))).toMatchObject({ caseColumn: "Request title" });
    expect(namesOwnRows(names, titled(70), "Request title", [{ name: "Requested on", step: true }, { name: "Signed on", step: true }], false)).toBe(true);
  });
  it("does not where a few titles stand on all rows, or where it is somebody's job", () => {
    expect(milestoneColumns(names, titled(9))).toBeNull();
    expect(milestoneColumns(names.map((name) => name === "Request title" ? "Job title" : name), titled(70))).toBeNull();
  });
});

describe("a day sheet", () => {
  const names = ["Date", "Patient", "Visit type", "Vet", "Arrived", "In room", "Seen", "Left", "Bill"];
  const clock = (minutes: number) => `${String(8 + Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
  const sheet = (patients: number) => table(120, (index) => { const from = index % 12 * 40; return [at(Math.floor(index / 12) * 24).slice(0, 10), `Pet ${String.fromCharCode(65 + index * 7 % patients % 26)}${String.fromCharCode(97 + Math.floor(index * 7 % patients / 26))}`, ["Check-up", "Dental"][index % 2], ["Dr. Lind", "Dr. Ramos"][index % 2], clock(from), clock(from + 9), clock(from + 21), clock(from + 30), `£${(20 + index * 1.37).toFixed(2)}`]; });
  it("is not kept by what each visit cost", () => {
    expect(measuresOnly(names, sheet(60), "Bill")).toBe(true);
    expect(milestoneColumns(names, sheet(60))).toMatchObject({ caseColumn: "Patient", caseDay: "Date" });
  });
  it("has a case on each row where the names come again on one day", () => {
    expect(milestoneColumns(names, sheet(5))).toMatchObject({ caseColumn: null, likely: true, eachRow: true });
  });
  it("still knows an amount from a number", () => {
    expect(measuresOnly(["Bill"], [["100234"], ["100235"]], "Bill")).toBe(false);
    expect(measuresOnly(["Betrag"], [["1.250,00 €"], ["80 €"]], "Betrag")).toBe(true);
  });
});

describe("who did the steps of a list", () => {
  const names = ["Title", "Requested by", "Requested on", "Lawyer", "Picked up on", "Signed on"];
  const rows = table(60, (index) => [`Matter ${index}`, ["Mia", "Tom", "Ada"][index % 3], at(index * 9), ["Omar Haddad", "Julia Brandt"][index % 2], at(index * 9 + 30), at(index * 9 + 90)]);
  const dates = ["Requested on", "Picked up on", "Signed on"].map((name) => ({ name, filled: 60, step: true }));
  it("is the lawyer, not who asked for it", () => {
    expect(whoDidTheRest(names, rows, { caseColumn: "Title", dates }, "Requested by")).toBe("Lawyer");
    expect(whoDidTheRest(names, rows, { caseColumn: "Title", dates }, "Lawyer")).toBe("Lawyer");
  });
  it("is nobody where only who asked is known", () => {
    const without = names.map((name) => name === "Lawyer" ? "Office" : name);
    expect(whoDidTheRest(without, rows, { caseColumn: "Title", dates }, "Requested by")).toBeUndefined();
  });
});

describe("events a service sends", () => {
  const names = ["id", "type", "created", "data.object.id", "data.object.status"];
  const sent = (events: readonly (readonly [string, string])[]) => table(120, (index) => { const step = index % 3, one = Math.floor(index / 3), [type, status] = events[step === 2 && one % 2 ? 3 : step]; return [`evt_${index}q`, type, at(one * 5 + step), `in_${one}k`, status]; });
  it("are the steps where the status stays the same through some of them", () => {
    expect(guessedCsvRoles(names, sent([["invoice.created", "draft"], ["invoice.finalized", "open"], ["invoice.payment_failed", "open"], ["invoice.paid", "paid"]]))).toMatchObject({ caseColumn: "data.object.id", activityColumn: "type" });
  });
  it("are not where the status says how it ended", () => {
    expect(guessedCsvRoles(names, sent([["dispute.created", "needs_response"], ["dispute.updated", "under_review"], ["dispute.closed", "won"], ["dispute.closed", "lost"]]))).toMatchObject({ activityColumn: "data.object.status" });
  });
});

describe("tickets that are closed by themselves after three days", () => {
  const NAMES = ["Created", "Assigned", "Resolved", "Reopened", "Closed"], AGENTS = ["Ana", "Ben", "Cleo", "Dan", "Eva", "Finn"];
  const chance = (index: number, seed: number) => { const value = Math.sin(index * 12.9898 + seed * 78.233) * 43758.5453; return value - Math.floor(value); };
  /** `more`: from half of the time on tickets are reopened again and again, each time after as long as before. */
  const log = ({ slowQueue = false, slowAgent = false, more = false }): string[] => {
    const traces = Array.from({ length: 1500 }, (_, index) => {
      const queue = ["SAP", "Network", "Email", "Access", "Print"][Math.floor(chance(index, 1) * 5)], agent = AGENTS[Math.floor(chance(index, 2) * 6)], events: Trace["events"] = [];
      let hours = index * 5;
      const step = (activity: number, resource: string, wait: number) => { hours += wait * (0.5 + chance(index, 3 + events.length)); events.push({ activity, resource, timestamp: new Date(START + hours * HOUR).toISOString(), attributes: { queue } } as unknown as Trace["events"][number]); };
      step(0, "portal", 0); step(1, "Desk", slowQueue && queue === "SAP" ? 7.5 : 2.5); step(2, agent, slowAgent && agent === "Cleo" ? 9 : 4);
      const often = chance(index, 40) < 0.4 ? more && index >= 750 ? 3 : 1 : 0;
      for (let time = 0; time < often; time++) { step(3, "portal", 16); step(2, agent, 4); }
      hours += 72; step(4, "system", 0);
      return { case_id: `T${index}`, attributes: {}, events } as unknown as Trace;
    });
    const paths = traces.map(({ events }) => events.map(({ activity }) => activity)), pairs = new Map<string, number[]>(), counts = new Map<string, number>();
    for (const path of paths) counts.set(path.join(), (counts.get(path.join()) ?? 0) + 1);
    for (const { events } of traces) events.forEach((event, place) => { if (place) { const key = `${events[place - 1].activity},${event.activity}`; pairs.set(key, [...pairs.get(key) ?? [], (Date.parse(event.timestamp!) - Date.parse(events[place - 1].timestamp!)) / 1000]); } });
    const data = {
      dataset: "tickets.csv", trace_count: traces.length, event_count: paths.flat().length, traces, edges: [], variants: [...counts].map(([path, count]) => ({ activities: path.split(",").map(Number), count })),
      activities: NAMES.map((name, step) => ({ name, count: paths.flat().filter((one) => one === step).length, start_count: paths.filter((path) => path[0] === step).length, end_count: paths.filter((path) => path.at(-1) === step).length, rework_cases: paths.filter((path) => path.filter((one) => one === step).length > 1).length })),
      resources: { resources: ["portal", "Desk", "system", ...AGENTS].map((name) => ({ name, event_count: traces.flatMap(({ events }) => events).filter(({ resource }) => resource === name).length })) },
      performance: { edges: [...pairs].map(([key, list]) => { const total = list.reduce((sum, value) => sum + value, 0); return { source: Number(key.split(",")[0]), target: Number(key.split(",")[1]), stats: { count: list.length, total, mean: total / list.length, median: list.sort((a, b) => a - b)[list.length >> 1] } }; }) },
    } as unknown as MineraExport;
    const found = wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as unknown as Parameters<typeof reportFindingSlices>[0]));
    const words = (part: unknown): string => Array.isArray(part) ? part.map(words).join("") : typeof part === "string" ? part : part && typeof part === "object" ? words((part as { b?: unknown; text?: unknown; items?: unknown }).b ?? (part as { text?: unknown }).text ?? (part as { items?: unknown }).items ?? "") : "";
    return [...inShort(found).shown.map(({ text }) => `short: ${words(text)}`), ...reportSections(found).flatMap(({ blocks }) => blocks.flatMap((block) => block.kind === "list" ? block.items.map(words) : [words(block)]))];
  };
  it("still have a queue that waits long for somebody told first", () => {
    expect(log({ slowQueue: true }).some((line) => line.startsWith("short: ") && line.includes("queue “SAP”") && line.includes("“Assigned”"))).toBe(true);
    expect(log({}).some((line) => line.startsWith("short: ") && line.includes("queue “"))).toBe(false);
  });
  it("and who takes twice as long", () => {
    expect(log({ slowAgent: true }).some((line) => line.includes("“Resolved” waits longer for Cleo"))).toBe(true);
  });
  it("wait no longer to be reopened when they are only reopened more often", () => {
    const lines = log({ more: true });
    expect(lines.some((line) => /typically spend .* between “Resolved” and “Reopened”/.test(line) && line.includes("Since"))).toBe(false);
    expect(lines.some((line) => line.startsWith("short: Since") && line.includes("more than once"))).toBe(true);
  });
});

describe("what the cases wait for", () => {
  it("is not said of people who share one step evenly", () => {
    const waits = (typical: readonly number[], shares: readonly number[]): ResourceWaits => ({ total: 100, nobody: 0, worked: 0, slow: [], next: [], of: new Map(["Ana", "Ben", "Cleo", "System"].map((name, at) => [name.toLowerCase(), { times: 9, sum: shares[at], typical: typical[at], steps: [{ step: at === 3 ? 1 : 0, times: 9, sum: shares[at], typical: typical[at] }] }])) });
    const said = (of: ResourceWaits) => longestWaitedSentence(of, ["Ana", "Ben", "Cleo", "System"], ["Picked up", "Billed"], String);
    expect(said(waits([8, 8, 7.5, 1], [30, 29, 28, 5]))).toBeNull();
    expect(said(waits([16, 8, 7.5, 1], [30, 29, 28, 5]))).not.toBeNull();
    expect(said(waits([8, 8, 7.5, 1], [50, 20, 18, 5]))).not.toBeNull();
  });
});

describe("two steps that belong together", () => {
  it("are one line on Compare though some cases are still between them", () => {
    const NAMES = ["Created", "Decided", "Measure assigned", "Measure completed", "Closed"];
    // Nearly all of the slow cases go through both; of the others a sixth of those assigned still wait.
    const traces = Array.from({ length: 800 }, (_, index) => {
      const slow = index % 4 === 0, both = slow ? index % 36 !== 0 : index % 6 === 1, waits = both && !slow && index % 7 === 0, path = both ? waits ? [0, 1, 2] : [0, 1, 2, 3, 4] : [0, 1, 4];
      return { case_id: `D${index}`, attributes: {}, events: path.map((activity, place) => ({ activity, timestamp: new Date(START + (index * 5 + place * (slow ? 90 : 20)) * HOUR).toISOString(), attributes: {} })) } as unknown as Trace;
    });
    const compared = wholly(compareSlices(wholly(casesOfLogSlices(traces, NAMES)), Uint8Array.from(traces, (_, index) => index % 4 === 0 ? 1 : 2), calendarSeconds))!;
    const lines = comparisonSentences(compared, [{ short: "Slow", words: "the slow cases" }, { short: "Others", words: "the other cases" }], { duration: longDuration, share: shareText }).map((line) => line.map((run) => typeof run === "string" ? run : run.b).join(""));
    expect(lines.filter((line) => line.includes("“Measure assigned”") && line.includes("go through"))).toEqual([expect.stringMatching(/“Measure assigned” and “Measure completed”/)]);
    expect(lines.some((line) => line.includes("go on to “Measure assigned”"))).toBe(false);
  });
});

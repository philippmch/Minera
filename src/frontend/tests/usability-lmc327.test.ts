// Round LM-C327: eight exports of programs not looked at before: a court's docket, an airport's milestones, sterile trays, a laboratory's slides, requests for
// records, a food platform's orders, an Italian register of tenders and laptops set up by themselves.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { numbersPieces } from "../src/case-pieces";
import { codeGroup, codeGroups } from "../src/code-groups";
import { stepNames } from "../src/csv-milestones";
import { statusName, statusNames, statusTimes, statusTimesText } from "../src/csv-status-times";
import { keepsOfKinds, type KindWays } from "../src/kind-ways";
import { plainText } from "../src/log-parts";
import { inShort, type ReportFindings } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { withoutCancelled, withoutNextOfCases, type SaidOutcome } from "../src/said-outcomes";
import { wholly } from "../src/slices";
import type { MineraExport, Trace } from "../src/types";

/** Numbers without an order, the same each time. */
const noise = (id: number, salt = 1) => { let x = Math.imul(id + 1, 0x9e3779b1) ^ Math.imul(salt, 0x85ebca6b); x = Math.imul(x ^ x >>> 15, 0x2c1b3c6d); x = Math.imul(x ^ x >>> 12, 0x297a2d39); return ((x ^ x >>> 15) >>> 0) / 4_294_967_296; };
const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR, START = Date.UTC(2026, 0, 5), iso = (time: number) => new Date(time).toISOString();
type Step = readonly [step: number, at: number, more?: Record<string, string>];
const trace = (id: number, steps: readonly Step[], attributes: Record<string, string> = {}): Trace => ({ case_id: `c${id}`, attributes: {}, events: steps.map(([activity, at, more]) => ({ activity, timestamp: iso(at), resource: null, attributes: { ...attributes, ...more } })) }) as unknown as Trace;
const findings = (traces: readonly Trace[], names: readonly string[]) => {
  const variants = new Map<string, number>();
  for (const { events } of traces) { const key = events.map(({ activity }) => activity).join(); variants.set(key, (variants.get(key) ?? 0) + 1); }
  const data = { dataset: "log", activities: names.map((name) => ({ name, count: 1, start_count: 0, end_count: 0 })), edges: [], trace_count: traces.length, event_count: traces.reduce((sum, { events }) => sum + events.length, 0),
    resources: { resources: [] }, variants: [...variants].sort((a, b) => b[1] - a[1]).map(([key, count]) => ({ count, activities: key.split(",").map(Number) })) } as unknown as MineraExport;
  return wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never));
};
const briefly = (found: ReportFindings) => inShort(found).shown.map((item) => plainText(item.text));


const SETUP = ["id", "deploymentStartDateTime", "deploymentEndDateTime", "devicePreparationDuration", "deviceSetupDuration", "accountSetupDuration", "deploymentTotalDuration"];
/** Laptops set up in three parts; `rest`: minutes in none of them. */
const setups = (rest = 0, more: (id: number) => string[] = () => []) => Array.from({ length: 40 }, (_, id) => {
  const parts = [2 + Math.floor(6 * noise(id, 1)), 10 + Math.floor(20 * noise(id, 2)), 5 + Math.floor(30 * noise(id, 3))], all = parts[0] + parts[1] + parts[2] + rest, start = START + id * HOUR, said = (minutes: number) => `PT${minutes}M0S`;
  return [`d-${1000 + id}`, iso(start), iso(start + all * MINUTE), ...parts.map(said), said(all), ...more(id)];
});
const stepsOf = (found: ReturnType<typeof statusTimes>) => found?.columns.filter(({ step }) => step).map(({ name }) => name);

describe("round LM-C327: how long each part took", () => {
  it("parts as long as the whole are its steps, not the whole", () => {
    const found = statusTimes(SETUP, setups())!;
    expect(stepsOf(found)).toEqual(SETUP.slice(3, 6));
    expect(found.dateColumn).toBe("deploymentStartDateTime");
    expect(found.fills).toBeDefined();
    expect(statusTimesText(found, SETUP.slice(3, 6), found.dateColumn!)).toContain("Together they are as long as");
  });
  it("of some of them alone that is not said", () => {
    const found = statusTimes(SETUP, setups())!;
    expect(statusTimesText(found, SETUP.slice(3, 5), found.dateColumn!)).not.toContain("Together they are as long as");
  });
  it("a machine's runs with their parts are steps of its orders", () => {
    const rows = setups(0, (id) => [`WO-${100 + Math.floor(id / 5)}`]);
    expect(statusTimes([...SETUP, "Work Order"], rows)?.fills).toBeUndefined();
  });
  it("lengths that leave much of the whole open are none", () => expect(statusTimes(SETUP, setups(25))?.fills).toBeUndefined());
  it("nor are they where a date between start and end says when a part began", () => {
    const rows = setups(0, (id) => [iso(START + id * HOUR + 12 * MINUTE)]);
    expect(statusTimes([...SETUP, "deviceSetupStartDateTime"], rows)?.fills).toBeUndefined();
  });
  it("nor of a handful of rows", () => expect(statusTimes(SETUP, setups().slice(0, 9))?.fills).toBeUndefined());
  it("the parts are named without what they all end with", () => {
    expect(statusNames(["devicePreparationDuration", "accountSetupDuration"])).toEqual(["Device preparation", "Account setup"]);
    expect(statusNames(["Talk Time (s)", "Hold Time (s)"])).toEqual(["Talk", "Hold"]);
    expect(statusName("Code Review (hours)")).toBe("Code Review");
  });
  it("one of them that does not end so keeps the names as they are", () => expect(statusNames(["Lead Time", "Review"])).toEqual(["Lead Time", "Review"]));
});

describe("round LM-C327: the word for a date ahead of each step", () => {
  it.each([
    [["timestamps.placed", "timestamps.pickedUp"], ["Placed", "Picked up"]],
    [["Data pubblicazione", "Data aggiudicazione"], ["Pubblicazione", "Aggiudicazione"]],
    [["Date dépôt", "Date enregistrement"], ["Dépôt", "Enregistrement"]],
    [["DATE_OUVERTURE", "DATE_CLOTURE"], ["Ouverture", "Cloture"]],
  ])("%j", (steps, named) => expect(stepNames(steps)).toEqual(named));
  it("is kept where one of them has none", () => expect(stepNames(["Data pubblicazione", "Aggiudicazione"])[0]).toBe("Data pubblicazione"));
  it("and in Polish, where the word behind it is no step's name", () => expect(stepNames(["Data wpływu", "Data decyzji"])).toEqual(["Data wpływu", "Data decyzji"]));
  it("and in what is done to data", () => expect(stepNames(["Data entry", "Data validation"])).toEqual(["Data entry", "Data validation"]));
});

describe("round LM-C327: places by their letter, flights by their airline", () => {
  const cut = (cell: string, kind: "place" | "flight") => codeGroup(cell, { kind, first: 0 });
  const column = (name: string, value: (id: number) => string) => codeGroups(["Case", name], Array.from({ length: 200 }, (_, id) => [`c${id}`, value(id)]));
  it("stands and bins", () => { expect(cut("C14", "place")).toBe("C…"); expect(cut("A-12-03", "place")).toBe("A…"); expect(cut("Gate", "place")).toBe(""); });
  it("flights", () => { expect(cut("LH 1234", "flight")).toBe("LH…"); expect(cut("U2 455", "flight")).toBe("U2…"); expect(cut("CARGO", "flight")).toBe(""); });
  it("a column of stands has groups", () => expect(column("Stand", (id) => `${"ABC"[id % 3]}${1 + id % 8}`).map(({ kind }) => kind)).toEqual(["place"]));
  it("so has one of a dozen, where other codes need more", () => expect(column("Stand", (id) => `${"ABC"[id % 3]}${1 + Math.floor(id / 3) % 4}`)).toHaveLength(1));
  it("of a few stands each is told by itself", () => expect(column("Stand", (id) => `${"AB"[id % 2]}${1 + id % 2}`)).toEqual([]));
  it("and other columns of such codes have none", () => expect(column("Reference", (id) => `${"ABC"[id % 3]}${1 + id % 8}`)).toEqual([]));
  it("nor stands that are numbers", () => expect(column("Stand", (id) => String(100 + id % 40))).toEqual([]));
});

describe("round LM-C327: the numbers of a case's parts", () => {
  /** Samples of one to three blocks, each cut and stained; `block`: what is written for the block `at`. */
  const samples = (block: (id: number, at: number) => string) => Array.from({ length: 60 }, (_, id) => trace(id, [[0, START + id * HOUR], ...Array.from({ length: 1 + id % 3 }, (_, at): Step[] => [[1, START + id * HOUR + (at + 1) * MINUTE, { BLOCK: block(id, at) }], [2, START + id * HOUR + (at + 10) * MINUTE, { BLOCK: block(id, at) }]]).flat().sort((a, b) => a[1] - b[1])]));
  it("a block's number is one", () => expect(numbersPieces(samples((_, at) => `A${at + 1}`), "BLOCK")).toBe(true));
  it("and is no cause, where one of them is cut again for one more slide, too", () => {
    const cut = Array.from({ length: 90 }, (_, id) => trace(id, [[0, START + id * HOUR] as Step, ...Array.from({ length: 1 + id % 3 }, (_, at) => [1, 2, 3, 4].map((step): Step => [step, START + (id + step * (1 + noise(id * 3 + at, step))) * HOUR, { BLOCK: `A${at + 1}` }])).flat(), ...(id % 4 ? [] : [2, 3].map((step): Step => [step, START + (id + 9 + step) * HOUR, { BLOCK: "A1" }]))].sort((a, b) => a[1] - b[1])));
    expect(attributeBreakdowns(cut).find(({ key }) => key === "BLOCK")?.restates).toBe("piece");
  });
  it("a machine by its number is none: each case begins at another", () => expect(numbersPieces(samples((id, at) => `M${1 + (id + at) % 4}`), "BLOCK")).toBe(false));
  it("nor is a machine all of a case's parts go through", () => expect(numbersPieces(samples(() => "M1"), "BLOCK")).toBe(false));
  it("nor a name", () => expect(numbersPieces(samples((_, at) => ["Skin", "Liver", "Bone"][at]), "BLOCK")).toBe(false));
  it("nor where one of them has a name", () => expect(numbersPieces(samples((_, at) => at === 2 ? "Rest" : `A${at + 1}`), "BLOCK")).toBe(false));
  it("nor stations each case comes back to again and again", () => {
    const back = Array.from({ length: 60 }, (_, id) => trace(id, [0, 1, 2, 3, 4, 5].flatMap((at): Step[] => [[1, START + (id + at) * HOUR, { STATION: String(1 + at % 2) }], [2, START + (id + at) * HOUR + MINUTE, { STATION: String(1 + at % 2) }]])));
    expect(numbersPieces(back, "STATION")).toBe(false);
  });
  it("nor a number that stands at one step alone", () => {
    const lines = Array.from({ length: 60 }, (_, id) => trace(id, [[0, START + id * HOUR], [1, START + id * HOUR + MINUTE, { LINE: "1" }], [1, START + id * HOUR + 2 * MINUTE, { LINE: "2" }]]));
    expect(numbersPieces(lines, "LINE")).toBe(false);
  });
});

describe("round LM-C327: one of several processes is kept from its line", () => {
  const KINDS = ["Request", "Approval", "Onboarding", "Recruiter Review"];
  const log = Array.from({ length: 200 }, (_, id) => trace(id, [[0, START + id * HOUR], [1, START + (id + 5) * HOUR], [id % 2 ? 2 : 3, START + (id + 20 + noise(id) * 9) * HOUR]], { Type: id % 2 ? "Hire" : "Requisition" }));
  it("a button for each, with all of its cases", () => {
    const item = inShort(findings(log, KINDS)).shown.find(({ text: said }) => plainText(said).includes("several processes"))!;
    expect(item.parts?.map(({ name, cases }) => [name, cases.count]).sort()).toEqual([["Hire", 100], ["Requisition", 100]]);
    expect(item.parts![0].cases.request(log)).toMatchObject({ key: "Type", keep: true, row: { value: item.parts![0].name } });
  });
  it("those not over yet are among them", () => {
    const ways: KindWays = { label: "Type", key: "Type", level: "case", kinds: [{ value: "Hire", cases: 40, steps: [2], held: 55 }, { value: "Raise", cases: 30, steps: [3] }] };
    expect(keepsOfKinds(ways, 200).map(({ cases }) => cases.count)).toEqual([55, 30]);
    expect(keepsOfKinds({ ...ways, key: undefined }, 200)).toEqual([]);
  });
  it("and a log of one process has no such line", () => expect(findings(log.map((one) => ({ ...one, events: one.events.slice(0, 2) })), KINDS).kindWays ?? null).toBeNull());
});

describe("round LM-C327: the same told once", () => {
  const failure = { label: "model “L5”", key: "model", column: "state", value: "failure", cases: 100, held: 28, others: 300, othersHeld: 6 } as SaidOutcome;
  const ends = (held: number, othersHeld: number) => ({ label: "model “L5”", key: "model", step: 2, cases: 100, held, others: 300, othersHeld });
  const left = (said: SaidOutcome, held: number, othersHeld: number) => withoutCancelled([ends(held, othersHeld)] as never, [said]).length;
  it("those that fail are the ones that do not come to the end", () => expect(left(failure, 72, 294)).toBe(0));
  it("not where of the others many more do not", () => expect(left(failure, 72, 240)).toBe(1));
  it("nor where so many of them come there though they fail", () => expect(left(failure, 60, 294)).toBe(1));
  it("nor where the value says no more than that something else came of them", () => expect(left({ ...failure, value: "Conservative" }, 72, 294)).toBe(1));
  it("a grant that was denied is told once", () => expect(left({ ...failure, value: "Denegada" }, 72, 294)).toBe(0));
  it("a tender nobody bid for says so by itself", () => expect(left({ ...failure, value: "Deserta" }, 72, 240)).toBe(0));
  it("“Stato” is a state of the case where one of them is “Deserta”, and a place elsewhere", () => {
    const tenders = (off: string, on: string) => findings(Array.from({ length: 300 }, (_, id) => { const none = noise(id, 3) < (id % 3 ? 0.05 : 0.4); return trace(id, [[0, START + id * DAY], [1, START + (id + 20 + noise(id) * 9) * DAY], [2, START + (id + 50 + noise(id, 2) * 9) * DAY]], { Settore: id % 3 ? "Verde" : "Lavori", Stato: none ? off : on }); }), ["Pubblicazione", "Apertura", "Chiusura"]);
    expect(briefly(tenders("Deserta", "Aggiudicata")).some((line) => /Settore “Lavori” have Stato “Deserta”/.test(line))).toBe(true);
    expect((tenders("Ohio", "Texas").said ?? []).some(({ column }) => column === "Stato")).toBe(false);
  });
  const next = { label: "Machine “WD3”", key: "Machine", column: "", value: "Rewash", on: "Unload", next: true, cases: 100, held: 24, others: 300, othersHeld: 9 } as unknown as SaidOutcome;
  const loaded = (held: number) => [{ causes: [{ kind: "on", key: "Machine", words: "“WD3”", step: 0 }], comes: { step: 2, held, cases: 100 } }] as never;
  it("what comes next after a machine is told of its loading already", () => expect(withoutNextOfCases([next], loaded(25), ["Load", "Unload", "Rewash"])).toEqual([]));
  it("but not where it is much more often", () => expect(withoutNextOfCases([next], loaded(12), ["Load", "Unload", "Rewash"])).toHaveLength(1));

  const NAMES = ["Received", "Assigned", "Records", "Closed"];
  /** Requests for records: complex ones often wait long, and expedited ones are never complex; `own`: normal ones that are not expedited wait long, too. */
  const requests = (own: number) => findings(Array.from({ length: 600 }, (_, id) => {
    const complex = id % 4 === 0, expedited = !complex && noise(id, 5) < 0.4, long = complex ? noise(id, 6) < 0.8 : !expedited && noise(id, 7) < own, start = START + id * HOUR;
    return trace(id, [[0, start], [1, start + (1 + noise(id)) * DAY], [2, start + (3 + (long ? 40 : 6) * (0.8 + 0.4 * noise(id, 2))) * DAY], [3, start + (5 + (long ? 40 : 6) * (0.8 + 0.4 * noise(id, 2)) + noise(id, 3)) * DAY]], { Track: complex ? "Complex" : "Simple", Expedited: expedited ? "Yes" : "No" });
  }), NAMES).longTails ?? [];
  it("the late cases of one value that are nearly all another's are the other's", () => expect(requests(0).some(({ key }) => key === "Expedited")).toBe(false));
  it("but not where nearly all cases have that one, late or not", () => {
    const tails = findings(Array.from({ length: 900 }, (_, id) => {
      const complex = id % 4 === 0, long = noise(id, 6) < (complex ? 0.3 : 0.01), start = START + id * HOUR, wait = (long ? 40 : 6) * (0.8 + 0.4 * noise(id, 2));
      return trace(id, [[0, start], [1, start + (1 + noise(id)) * DAY], [2, start + (3 + wait) * DAY], [3, start + (4 + wait + noise(id, 3)) * DAY]], { Track: complex ? "Complex" : "Simple", Region: id % 97 ? "North" : "South" });
    }), NAMES).longTails ?? [];
    expect(tails.map(({ label }) => label)).toContain("Track “Complex”");
  });
});

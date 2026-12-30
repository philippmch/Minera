// Round LM-C305: a State or Status that says what kind of case it is, waits before a step cases come back to, what more cases do told first, days something runs out on.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns, expiryName, waitStandOuts } from "../src/attribute-breakdown";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { guessCsvRoles } from "../src/csv-column-guess";
import { withoutNextOfPeople } from "../src/said-outcomes";
import { cameOfCases, saysOutcome } from "../src/case-columns";
import { holdsKinds, noteKinds, type KindEvidence } from "../src/kind-names";
import { plainText } from "../src/log-parts";
import { reportSections, type ReportSection } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import type { Trace } from "../src/types";
/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR, MONDAY = Date.UTC(2025, 0, 6);
const iso = (time: number) => new Date(time).toISOString();

interface Step { step: number; at: number; own?: Record<string, string> }
const trace = (id: number, steps: readonly Step[], attributes: Record<string, string> = {}) => ({ case_id: `C${id}`, attributes: {}, events: steps.map(({ step, at, own }) => ({ activity: step, resource: null, timestamp: iso(at), attributes: { ...attributes, ...own } })) }) as unknown as Trace;

/** What is found out about a log. */
function foundIn(names: readonly string[], traces: readonly Trace[]) {
  const counts = names.map(() => [0, 0, 0]), edges = new Map<string, { source: number; target: number; count: number }>(), variants = new Map<string, { count: number; activities: number[] }>();
  for (const { events } of traces) {
    const steps = events.map(({ activity }) => activity as unknown as number), key = steps.join();
    steps.forEach((step, at) => {
      counts[step][0]++; if (!at) counts[step][1]++; if (at === steps.length - 1) { counts[step][2]++; return; }
      const way = `${step},${steps[at + 1]}`, edge = edges.get(way);
      if (edge) edge.count++; else edges.set(way, { source: step, target: steps[at + 1], count: 1 });
    });
    const variant = variants.get(key);
    if (variant) variant.count++; else variants.set(key, { count: 1, activities: steps });
  }
  const data = { dataset: "log", activities: names.map((name, at) => ({ name, count: counts[at][0], start_count: counts[at][1], end_count: counts[at][2] })), edges: [...edges.values()], trace_count: traces.length, event_count: traces.reduce((all, { events }) => all + events.length, 0), variants: [...variants.values()].sort((a, b) => b.count - a.count) };
  return wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never));
}
const linesOf = (sections: readonly ReportSection[]) => [...new Set(sections.flatMap(({ blocks }) => blocks.flatMap((block) => block.kind === "list" ? block.items.map((item) => plainText(item)) : block.kind === "text" ? [plainText(block.text)] : [])))];
/** All lines the report has of a log, each once. */
const report = (names: readonly string[], traces: readonly Trace[]) => linesOf(reportSections(foundIn(names, traces)));

const column = (key: string, ...values: string[]) => ({ key, values: values.map((value) => ({ value, cases: 100 })) });
const told: KindEvidence = { howFar: false, newest: () => ({ count: 100, furthest: 0.03 }), widestStep: () => 0.2 };

describe("round LM-C305: a State or Status that says what kind of case it is", () => {
  const NAMES = ["Claim Filed", "Inspection", "Claim Approved", "Claim Denied", "Payment Issued"];
  /** Claims from five states, of which Florida's are denied more often; `statuses`: what else each has. */
  const claims = (statuses: Record<string, (id: number, denied: boolean) => string>, states = ["FL", "TX", "CA", "NY", "GA"], size = 2400) => {
    const next = dice(7);
    return Array.from({ length: size }, (_, id) => {
      const state = states[Math.floor(next() * 5)], start = MONDAY + id * 3 * HOUR, seen = start + (2 + 3 * next()) * DAY, denied = next() < (state === states[0] ? 0.32 : 0.08), decided = seen + (1 + 2 * next()) * DAY;
      const own = Object.fromEntries(Object.entries(statuses).map(([key, value]) => [key, value(id, denied)]));
      const steps = [{ step: 0, at: start }, { step: 1, at: seen }, { step: denied ? 3 : 2, at: decided }, ...denied ? [] : [{ step: 4, at: decided + DAY }]].filter(({ at }) => at < MONDAY + size * 3 * HOUR);
      return trace(id, steps, { State: state, ...own });
    });
  };
  it("names the state whose claims are denied", () => {
    expect(report(NAMES, claims({})).some((line) => /^3\d% of the cases with State “FL” end with “Claim Denied”, \d% of the others\.$/.test(line))).toBe(true);
  });
  it("names states written in full, and Brazil's", () => {
    for (const states of [["Florida", "Texas", "New York", "Ohio", "Georgia"], ["SP", "RJ", "MG", "RS", "BA"]])
      expect(report(NAMES, claims({}, states)).some((line) => line.includes(`cases with State “${states[0]}” end with “Claim Denied”`)), states[0]).toBe(true);
  });
  it("still takes a state that says how a claim stands for what came of it", () => {
    const traces = claims({}).map((one) => ({ ...one, events: one.events.map((event) => ({ ...event, attributes: { State: (one.events.at(-1)!.activity as unknown as number) === 3 ? "Denied" : one.events.length === 4 ? "Paid" : "Open" } })) })) as unknown as Trace[];
    const [state] = attributeBreakdowns(traces);
    expect([state.key, state.kinds, saysOutcome("State")]).toEqual(["State", undefined, true]);
  });
  it("reads a bare Status by its cases: what a case begins with, or what it ends with", () => {
    const kinds = (traces: readonly Trace[]) => attributeBreakdowns(traces).find(({ key }) => key === "Status")?.kinds;
    const user = (id: number) => ["Graduate", "Faculty", "Undergraduate"][(id * 7) % 3];
    expect(kinds(claims({ Status: user }))).toBe(true);
    expect(saysOutcome("Status")).toBe(false);
    // One that goes with how the cases end, and one the newest cases do not have yet.
    expect(kinds(claims({ Status: (_, denied) => denied ? "Rot" : "Blau" }))).toBeUndefined();
    expect(kinds(claims({ Status: (id) => id > 2280 ? "Neu" : user(id) }))).toBeUndefined();
    expect(saysOutcome("Status")).toBe(true);
  });
  it("knows whose status it is by the name, unless its values say how something stands", () => {
    expect(["Customer Status", "MaritalStatus", "employment_status", "Patron Status"].map((key) => holdsKinds(column(key, "A1", "B2"), { ...told, newest: () => ({ count: 0, furthest: 1 }) }))).toEqual([true, true, true, true]);
    expect([["Rejected", "Approved"], ["Open", "Closed"], ["In progress", "Gold"]].map((values) => holdsKinds(column("Customer Status", ...values), told))).toEqual([false, false, false]);
    expect(holdsKinds(column("Customer Status", "Gold", "Silver"), { ...told, howFar: true })).toBe(false);
    expect(holdsKinds(column("Order Status", "Gold", "Silver"), { ...told, newest: () => ({ count: 0, furthest: 1 }) })).toBe(false);
  });
  it("does not take OK for Oklahoma, nor an outcome for a kind", () => {
    const wrong = { ...told, newest: () => ({ count: 0, furthest: 1 }) };
    expect(holdsKinds({ key: "State", values: [{ value: "OK", cases: 950 }, { value: "NG", cases: 50 }] }, wrong)).toBe(false);
    expect(holdsKinds({ key: "State", values: [{ value: "OK", cases: 500 }, { value: "TX", cases: 450 }, { value: "Ontario?", cases: 50 }] }, wrong)).toBe(true);
    expect(holdsKinds(column("Outcome", "FL", "TX"), told)).toBe(false);
  });
  it("keeps to it for the few cases of a filter, until the column holds something else", () => {
    noteKinds(column("Status", "Graduate", "Faculty"), true);
    noteKinds(column("Status", "Faculty"), false);
    expect(cameOfCases({ key: "Status", cases: 10 }, 10)).toBe(false);
    noteKinds(column("Status", "Paid", "Faculty"), false);
    expect(cameOfCases({ key: "Status", cases: 10 }, 10)).toBe(true);
  });
});

describe("round LM-C305: waits before a step cases come back to", () => {
  const NAMES = ["New", "In Progress", "Parts Ordered", "Completed"];
  /** Requests that go back to "In Progress" once their parts are there, which takes `annex` days in one building. */
  const requests = (annex: number, others = 3, { size = 1200, spread = 0.6, part = 0.25 } = {}) => {
    const next = dice(11);
    return Array.from({ length: size }, (_, id) => {
      const building = next() < part ? "Annex" : ["Library", "Main Hall", "North Tower"][Math.floor(next() * 3)], start = MONDAY + id * 5 * HOUR, begun = start + (1 + next()) * DAY, steps = [{ step: 0, at: start }, { step: 1, at: begun }];
      let last = begun + (3 + 4 * next()) * HOUR;
      if (next() < 0.4) { steps.push({ step: 2, at: last }); last += (building === "Annex" ? annex : others) * (1 - spread / 2 + spread * next()) * DAY; steps.push({ step: 1, at: last }); last += (3 + 4 * next()) * HOUR; }
      return trace(id, [...steps, { step: 3, at: last }], { Building: building });
    });
  };
  const waits = (traces: readonly Trace[]) => waitStandOuts(traces, attributeBreakdowns(traces), NAMES);
  it("are told of the building whose parts take long", () => {
    const [first] = waits(requests(12));
    expect(first).toMatchObject({ key: "Building", value: "Annex", step: 1, neighbour: 2, direction: "before" });
    expect([first.median / 86_400, first.othersMedian / 86_400].map(Math.round)).toEqual([12, 3]);
    // Only those that come back to it have such a wait.
    expect(first.cases + first.others).toBe(requests(12).filter(({ events }) => events.length > 3).length);
    expect(report(NAMES, requests(12)).some((line) => /^Cases with Building “Annex” typically wait 1\d(\.\d)? days from “Parts Ordered” to “In Progress”, the others \d(\.\d)? days\.$/.test(line))).toBe(true);
  });
  it("are not told where they are about as long, or a little longer", () => {
    expect(waits(requests(3))).toEqual([]);
    expect(waits(requests(3.2))).toEqual([]);
    // Surely longer, but by a tenth: nobody would do anything about it. A quarter is.
    expect(waits(requests(3.3, 3, { spread: 0.1 }))).toEqual([]);
    expect(waits(requests(3.75, 3, { spread: 0.1 }))).toMatchObject([{ value: "Annex" }]);
  });
  it("are not told of a building that hardly any of them are from", () => {
    expect(waits(requests(6, 3, { size: 4800, part: 0.03 }))).toEqual([]);
    expect(waits(requests(6, 3, { size: 4800, part: 0.1 }))).toMatchObject([{ value: "Annex" }]);
  });
});

describe("round LM-C305: what more cases do is told in place of what fewer do", () => {
  const NAMES = ["Submitted", "Sent", "Cancelled", "Delivered"];
  it("says that more are cancelled, not that fewer are sent", () => {
    const next = dice(5), traces = Array.from({ length: 3000 }, (_, id) => {
      const start = MONDAY + id * 2.4 * HOUR, late = id >= 2000, article = next() < 0.4, cancelled = article && next() < (late ? 0.25 : 0.05), then = start + (4 + 9 * next()) * HOUR;
      return trace(id, cancelled ? [{ step: 0, at: start }, { step: 2, at: then }] : [{ step: 0, at: start }, { step: 1, at: then }, { step: 3, at: then + (1 + 2 * next()) * DAY }], { Type: article ? "Article" : "Loan" });
    });
    const since = report(NAMES, traces).filter((line) => line.startsWith("Since "));
    expect(since.length).toBeGreaterThan(0);
    expect(since[0]).toMatch(/^Since \w+ 2025 more of the cases with Type “Article” go through “Cancelled” \(2\d%, \d% before\)/);
  });
});

describe("round LM-C305: a day something runs out on", () => {
  const NAMES = ["Application", "Approval", "Funded"];
  /** Loans whose rate is locked for `days`, of which a broker's often come late. */
  const loans = (key: string, ahead: (id: number) => number) => {
    const next = dice(3);
    return Array.from({ length: 1500 }, (_, id) => {
      const start = MONDAY + id * 4 * HOUR, broker = next() < 0.4, end = start + (22 + 14 * next() + (broker && next() < 0.35 ? 25 : 0)) * DAY;
      return trace(id, [{ step: 0, at: start }, { step: 1, at: start + 12 * DAY }, { step: 2, at: end }], { Channel: broker ? "Broker" : "Retail", [key]: iso(start + ahead(id) * DAY).slice(0, 10) });
    });
  };
  const lines = (key: string, ahead: (id: number) => number) => report(NAMES, loans(key, ahead)).filter((line) => line.includes(`by their ${key}`));
  it("is one cases are to be over by", () => {
    const [line] = lines("Lock Expiration", () => 45);
    expect(line).toMatch(/^\d\d% of the cases finish by their Lock Expiration; \d+ are late.* With Channel “Broker” 3\d% are late/);
  });
  it("is none where it lies years ahead, or anywhere", () => {
    expect(lines("Card expiry", () => 900)).toEqual([]);
    expect(lines("Policy Expiration", (id) => 40 + (id * 37) % 330)).toEqual([]);
    expect(lines("Policy Expiration", (id) => 2 + (id * 37) % 110)).toEqual([]);
  });
  it("is known by its name in the languages exports come in", () => {
    expect(["Lock Expiration", "Offer expires", "ExpiryDate", "Gültig bis", "Ablaufdatum", "Fecha de caducidad", "Date d’expiration", "Valid to"].filter((name) => !expiryName(name))).toEqual([]);
    expect(["Expired", "Validated on", "Export date", "Expense date"].filter(expiryName)).toEqual([]);
  });
});

describe("round LM-C305: money is no case", () => {
  const rows = (money: (at: number) => string) => Array.from({ length: 60 }, (_, at) => [`IMP-2025-00${1400 + Math.floor(at / 4)}`, ["Richiesta ricevuta", "Appuntamento fissato", "Visita eseguita", "Referto pronto"][at % 4], `0${1 + at % 9}/03/2025 10:05`, "CUP", money(at)]);
  const NAMES = ["N. impegnativa", "Fase", "Data e ora", "Operatore", "Ticket"];
  it("whatever the column is called", () => {
    for (const money of ["€ 36,15", "36,15 €", "36.15 EUR", "EUR 1.036,15", "$25.00", "-€ 3,00"]) expect(guessCsvRoles(NAMES, rows((at) => at % 3 ? money : money.replace("3", "4").replace("5", "7"))).caseColumn, money).toBe("N. impegnativa");
    expect(guessedCsvRoles(NAMES, rows((at) => at % 3 ? "€ 36,15" : "€ 0"))).toMatchObject({ caseColumn: "N. impegnativa", activityColumn: "Fase", timestampColumn: "Data e ora" });
  });
  it("nor once its amounts are read as numbers, their currency in the name", () => {
    expect(guessCsvRoles([...NAMES.slice(0, 4), "Ticket (€)"], rows((at) => at % 3 ? "36.15" : "0")).caseColumn).toBe("N. impegnativa");
  });
  it("nor where no column is called for a case", () => {
    const table = rows((at) => `€ ${20 + Math.floor(at / 3)},15`).map((row) => [row[4], row[1], row[2], row[0].slice(-2) + "x"]);
    expect(guessCsvRoles(["Quota", "Fase", "Data e ora", "Rif"], table).caseColumn).toBe("Rif");
  });
  it("while a ticket's number is", () => {
    expect(guessCsvRoles(NAMES, rows((at) => `T-${100 + Math.floor(at / 4)}`)).caseColumn).toBe("Ticket");
    expect(guessCsvRoles(NAMES, rows((at) => String(100 + Math.floor(at / 4)))).caseColumn).toBe("Ticket");
  });
});

describe("round LM-C305: one who is told by name", () => {
  const NAMES = ["Assigned", "In Progress", "On Hold", "Completed"], PEOPLE = ["Halden Services", "Mira Costa", "Tobias Funk", "Ade Bello"];
  /** Requests of which those a firm works on wait more often. */
  const requests = (codeOf: (person: number, id: number) => string, column = "Changed By ID") => {
    const next = dice(23);
    return Array.from({ length: 1600 }, (_, id) => {
      const person = Math.floor(next() * 4), start = MONDAY + id * 4 * HOUR, own = { [column]: codeOf(person, id), Company: person ? "University" : "Halden Services" }, begun = start + (1 + next()) * DAY, steps: Step[] = [{ step: 0, at: start, own }, { step: 1, at: begun, own }];
      let last = begun + (3 + 4 * next()) * HOUR;
      if (next() < (person ? 0.08 : 0.4)) { steps.push({ step: 2, at: last, own }); last += (3 + 3 * next()) * DAY; }
      const one = trace(id, [...steps, { step: 3, at: last, own }]);
      return { ...one, events: one.events.map((event) => ({ ...event, resource: PEOPLE[person] })) } as unknown as Trace;
    });
  };
  it("is not named by the number a database has for them", () => {
    const code = (traces: readonly Trace[], column = "Changed By ID") => attributeBreakdowns(traces).find(({ key }) => key === column)?.restates;
    expect(code(requests((person) => String(person + 1)))).toBe("code");
    // A machine only one of them works on is no number of theirs.
    expect(code(requests((person) => `M${person + 1}`, "Machine"), "Machine")).toBeUndefined();
    // A desk that several sit at, and one of a few for whom they work.
    expect(code(requests((person) => String(1 + person % 2)))).toBeUndefined();
    expect(code(requests((person, id) => String(1 + person * 2 + id % 2)))).toBeUndefined();
  });
  it("is not told of again as the company of that name", () => {
    const lines = report(NAMES, requests((person) => String(person + 1))), after = lines.filter((line) => line.includes("comes next") && line.includes("Halden"));
    expect(after.some((line) => line.startsWith("After “In Progress” with Company"))).toBe(false);
  });
  it("but where the company goes by another name", () => {
    const said = { label: "Company “Halden Services”", on: "In Progress", value: "On Hold", next: true } as never, next = (name: string, more = {}) => ({ step: 1, then: 2, people: [{ name, times: 40, of: 100 }], others: { times: 8, of: 100 }, ...more });
    const left = (...items: ReturnType<typeof next>[]) => withoutNextOfPeople([said], items, NAMES).length;
    expect([left(next("halden services")), left(next("mira costa")), left(next("halden services", { then: 3 })), left(next("halden services", { less: true })), left()]).toEqual([0, 1, 1, 1, 1]);
  });
});

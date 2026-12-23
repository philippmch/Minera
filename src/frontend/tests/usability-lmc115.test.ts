// Round LM-C115: steps that change places, a system that takes over part of a step, cases that need no staff, ranges beside each other; who may be outside; two more exports.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns, waitStandOuts } from "../src/attribute-breakdown";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { UTC_CLOCK } from "../src/log-clock";
import { changeTables, logChangeSlices, shareChanges } from "../src/log-changes";
import { logCasesSlices, periodOverviewSlices } from "../src/over-time";
import { resourceWaitSlices } from "../src/resource-waits";
import { shareChangeCases, shareChangeSentence } from "../src/share-changes";
import { wholly } from "../src/slices";
import { aloneChangeSlices, outsideNamed, perhapsOutside, systemNamed, systemWorkSlices } from "../src/system-work";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import type { Trace } from "../src/types";
import { valueChangeSentence } from "../src/value-changes";

const words = (line: readonly (string | { b: string })[]) => line.map((run) => typeof run === "string" ? run : run.b).join("");
const HOUR = 3_600_000, DAY = 24 * HOUR;
type Step = readonly [activity: number, after: number, resource?: string];
const trace = (id: string, start: number, steps: readonly Step[], attributes: Record<string, unknown> = {}): Trace =>
  ({ case_id: id, attributes, events: steps.map(([activity, after, resource]) => ({ activity, timestamp: new Date(Date.UTC(2025, 0, 1) + start + after).toISOString(), ...(resource ? { resource } : {}), attributes: {} })) }) as unknown as Trace;
const rows = <T,>(count: number, of: (index: number) => T) => Array.from({ length: count }, (_, index) => of(index));
const random = (seed: number) => () => { seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648; return seed / 2_147_483_648; };
const changesOf = (traces: Trace[], names: string[], systems: string[] = []) => {
  const cases = wholly(logCasesSlices(traces, names)), work = systems.length ? wholly(systemWorkSlices(cases, systems, false, UTC_CLOCK, calendarSeconds)) : null, periods = wholly(periodOverviewSlices(cases, UTC_CLOCK, calendarSeconds));
  return { periods, changes: wholly(logChangeSlices(traces, cases, attributeBreakdowns(traces), UTC_CLOCK, calendarSeconds, [], [], null, periods, wholly(aloneChangeSlices(work, cases, UTC_CLOCK, calendarSeconds)))) };
};

describe("two steps that change places", () => {
  const names = ["Arrival", "Triage", "Seen by physician", "Blood tests ordered", "Blood results back", "Discharged"], june = 151 * DAY;
  // From June on the tests are ordered at triage; `turned`: by which cases.
  const visits = (turned: (index: number, start: number) => boolean) => { const next = random(5); return rows(1500, (index) => {
    const start = index * 0.24 * DAY, triage = (5 + 8 * next()) * 60_000, seen = triage + (40 + 60 * next()) * 60_000, tests = turned(index, start) ? triage + 3 * 60_000 : seen + 6 * 60_000, results = Math.max(seen, tests + (50 + 40 * next()) * 60_000) + 60_000;
    const steps: Step[] = [[0, 0], [1, triage], [2, seen], [3, tests], [4, results], [5, results + HOUR * (0.5 + next())]];
    return trace(`V${index}`, start, steps.sort((a, b) => a[1] - b[1]), { category: `C${index % 3}` });
  }); };
  it("is told once, of all cases", () => {
    const { changes } = changesOf(visits((_, start) => start >= june), names), [order] = changes.order!;
    expect(changes.order).toHaveLength(1);
    expect(words(shareChangeSentence(order, names, longDuration))).toBe("Since Jun 2025 “Blood tests ordered” comes before “Seen by physician” in all cases with both steps, in none before.");
    expect(shareChangeCases(order, names)).toBe("cases with “Blood tests ordered” before “Seen by physician” since Jun 2025");
    expect(order.behind).toHaveLength(order.held[1]);
    // The waits that are others for it are told of no kind of case by itself.
    expect(changes.times.filter(({ group }) => group)).toEqual([]);
    expect(shareChanges(changes)).toContain(order);
  });
  it("and by how many of them, where some still do it the other way round", () => {
    const next = random(9), { changes, periods } = changesOf(visits((_, start) => start >= june && next() < 0.8), names);
    expect(words(shareChangeSentence(changes.order![0], names))).toMatch(/^Since Jun 2025 “Blood tests ordered” comes before “Seen by physician” in (?:7\d|8\d)% of the cases with both steps, in none before\.$/);
    expect([...changeTables(periods, changes, names, longDuration)[0].rows].some(([, text]) => String(text).includes("comes before “Seen by physician”"))).toBe(true);
  });
  it("but not where they never had an order, nor by chance", () => {
    const next = random(21);
    expect(changesOf(visits(() => next() < 0.5), names).changes.order).toBeUndefined();
    expect(changesOf(visits(() => false), names).changes.order).toBeUndefined();
  });
});

describe("a system that takes over the small ones", () => {
  const names = ["Sent", "Approved", "Paid"], bot = "Rules engine", since = 181 * DAY;
  const next = random(3), traces = rows(1600, (index) => {
    const start = index * 0.22 * DAY, amount = 10 + Math.floor(990 * next()), robot = start >= since && amount < 350, approved = robot ? 60_000 : (2 + 2 * next()) * DAY;
    return trace(`R${index}`, start, [[0, 0, "Mail interface"], [1, approved, robot ? bot : ["Ann", "Bea", "Cem"][index % 3]], [2, approved + (1 + next()) * DAY, "Payment run"]], { Amount: String(amount) });
  }), { changes, periods } = changesOf(traces, names, [bot, "Mail interface", "Payment run"]);
  it("lets more cases through without a person, and that is what they are quicker for", () => {
    const { alone } = changes;
    expect(words(shareChangeSentence(alone!, names, longDuration))).toMatch(/^Since Jul 2025 3\d% of the cases go through without a person, none before\./);
    expect(shareChangeCases(alone!, names)).toBe("cases going through without a person since Jul 2025");
    expect(alone!.behind).toHaveLength(alone!.held[1]);
    expect([...changeTables(periods, changes, names, longDuration)[0].rows].some(([, text]) => /from more cases that go through without a person\./.test(String(text)))).toBe(true);
  });
  it("is one finding for the ranges beside each other", () => {
    const [time, ...more] = changes.times.filter(({ value, group }) => group && value.kind === "time" && value.to === 1);
    expect(more).toEqual([]);
    expect(time.group!.name.words).toMatch(/Amount.* in 1\d – [34]\d\d/);
    expect(words(valueChangeSentence(time, names, longDuration))).toMatch(/Since then “Rules engine” does (?:\d+%|over 99%) of “Approved” there, none before\./);
    // The others are those above both ranges, who wait as long as they did.
    expect(time.others![1]).toBeGreaterThan(0.9 * time.others![0]);
  });
  it("is not told where nothing changed", () => {
    const same = rows(800, (index) => trace(`S${index}`, index * 0.4 * DAY, [[0, 0, "Mail interface"], [1, HOUR, index % 4 ? "Ann" : bot], [2, 2 * HOUR, "Payment run"]]));
    expect(changesOf(same, names, [bot, "Mail interface", "Payment run"]).changes.alone).toBeUndefined();
  });
});

describe("what waits depend on", () => {
  it("leaves out the ranges that are slow only beside the two a robot approves", () => {
    const amount = (index: number) => 100 + (index * 37 % 400) * 5, quick = (value: number) => value < 500 || value >= 1300 && value < 1700;
    const claims = rows(1200, (index) => { const value = amount(index); return trace(`C${index}`, index * 0.5 * DAY, [[0, 0], [1, (quick(value) ? 0.2 : 10 + index * 7 % 80) * HOUR + index % 11 * 60_000], [2, 100 * HOUR]], { Amount: String(value) }); });
    const found = waitStandOuts(claims, attributeBreakdowns(claims), ["Claim", "Approved", "Paid"]).filter((item) => item.step === 1 && item.direction === "before");
    expect(found.length).toBeGreaterThan(0);
    expect(found.filter((item) => item.median > item.othersMedian).map((item) => item.label)).toEqual([]);
  });
});

describe("who is outside", () => {
  it("by what they are called", () => {
    for (const name of ["Perito externo", "External adjuster", "Externer Gutachter", "Asegurado", "Paciente"]) expect([name, outsideNamed(name)]).toEqual([name, true]);
    for (const name of ["External Relations", "External support team", "Externo", "Taller", "Mairie"]) expect([name, outsideNamed(name)]).toEqual([name, false]);
    for (const name of ["Motor de reglas", "Regelwerk", "Moteur de règles", "Business rules"]) expect([name, systemNamed(name)]).toEqual([name, true]);
    for (const name of ["Motor Sur", "Motor claims"]) expect([name, systemNamed(name)]).toEqual([name, false]);
  });
  const names = ["Request", "Visit", "Permit granted", "Installed", "Invoiced"], people = ["Mme Lacoste", "M. Barthe", "Équipe Nord", "Mairie", "Bureau"];
  const jobs = (permit: string) => rows(200, (index) => trace(`J${index}`, index * DAY, [[0, 0, "Bureau"], [1, 2 * DAY, "M. Barthe"], [2, 30 * DAY, permit], [3, 33 * DAY, index % 2 ? "Équipe Nord" : "M. Barthe"], [4, 34 * DAY, index % 2 ? "Mme Lacoste" : "Bureau"]]));
  const asked = (permit: string, marks = {}) => perhapsOutside(wholly(resourceWaitSlices(wholly(logCasesSlices(jobs(permit), names)), calendarSeconds))!, people, marks).map(({ name }) => name);
  it("is asked where cases wait long for someone who alone does a step", () => {
    expect(asked("Mairie")).toEqual(["Mairie"]);
    for (const own of ["Mme Lacoste", "Trésorerie", "Équipe Sud", "Porter team"]) expect([own, asked(own)]).toEqual([own, []]);
    expect(asked("Mairie", { mairie: false })).toEqual([]);
    expect(asked("Mairie", { mairie: "outside" })).toEqual([]);
  });
});

describe("exports", () => {
  const time = (index: number) => new Date(Date.UTC(2025, 8, 1, 8) + index * 420_000).toISOString().slice(0, 19).replace("T", " ");
  it("Shopware's history by the order rather than the state before", () => {
    const states = ["open", "in_progress", "completed", "cancelled"], hex = (value: number) => (value * 2_654_435_761 % 4_294_967_296).toString(16).padStart(8, "a").repeat(4);
    const table = rows(120, (index) => [hex(index + 1000), "order.state", hex(index % 40 + 1), states[Math.floor(index / 40)], states[Math.floor(index / 40) + 1], "process", time(index), index % 3 ? "admin" : "lager"]);
    expect(guessedCsvRoles(["id", "entity_name", "referenced_id", "from_state", "to_state", "transition_action_name", "created_at", "username"], table)).toMatchObject({ caseColumn: "referenced_id", activityColumn: "to_state", timestampColumn: "created_at", resourceColumn: "username" });
  });
  it("an audit whose action is always “MODIFY” by what its log says", () => {
    const states = ["Assigned", "In Progress", "Pending", "Resolved"];
    const table = rows(160, (index) => [`HPD${String(Math.floor(index / 4)).padStart(9, "0")}`, time(index), ["Eva Lind", "Dev Patel", "Ann Moe"][index % 3], "MODIFY", `Status: ${states[index % 4]}`]);
    expect(guessedCsvRoles(["Request ID", "Audit Date", "User", "Action", "Log"], table)).toMatchObject({ caseColumn: "Request ID", activityColumn: "Log" });
  });
  it("and who did it by the names Russian, Polish and vTiger's tables use", () => {
    const states = ["Open", "In Progress", "Closed"], table = rows(120, (index) => [`T-${Math.floor(index / 3) + 100}`, states[index % 3], time(index), ["Eva Lind", "Dev Patel", "Ann Moe"][index % 3 ? index % 2 : 2]]);
    for (const name of ["Кем изменено", "Referent", "Whodid"]) expect(guessedCsvRoles(["Record", "Postvalue", "Changedon", name], table)).toMatchObject({ caseColumn: "Record", activityColumn: "Postvalue", resourceColumn: name });
  });
});

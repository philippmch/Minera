// Round LM-C349: what the last case of the same customer, patient or machine was like: missed, turned down, done by whom. Told as a cause, and as a column.
import { guessCsvRoles } from "../src/csv-column-guess";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { addedColumnRows, columnSources, columnSteps, columnWords, withColumnChanged, type AddedColumn } from "../src/added-columns";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { besideColumn } from "../src/beside-column";
import { againSlices, earlierSlices, showCasesOf } from "../src/cases-again";
import { columnDraft, draftColumn, newColumnDraft, suggestedName } from "../src/column-drafts";
import { AddedColumnsContext, AsColumnButton } from "../src/components/AddedColumns";
import { AddColumnForm } from "../src/components/AddColumnForm";
import { lastWasSlices } from "../src/last-case";
import { plainText } from "../src/log-parts";
import { logCasesSlices } from "../src/over-time";
import { inShort, stepsNamed, type ReportFindings } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import { showTimeColumns, timeColumnsOf } from "../src/time-columns";
import { oddLines, type OddCases } from "../src/usual-lines";
import { besideWords, casesWith, type Beside } from "../src/two-numbers";
import type { Trace } from "../src/types";

const DAY = 86_400_000, START = Date.UTC(2025, 0, 6, 8);
const draws = (seed: number) => () => { seed = seed + 0x6d2b79f5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const names = ["Booked", "Reminded", "Seen", "Missed", "Called"];
const seconds = (from: number, to: number) => (to - from) / 1000;
/** How the last case of the same patient went (null: the first), and whose it is. */
interface Known { last: { missed: boolean; team: string } | null; who: number; draw: () => number }
/** `way`: how likely it is missed and somebody is called, and how many days from booking to the reminder. */
function log(way: (known: Known) => { missed?: number; called?: number; days?: number }, { who = 320, seed = 5, teams = ["Red", "Blue", "Green"], overlap = false, now }: { who?: number; seed?: number; teams?: string[]; overlap?: boolean; /** How likely somebody is called by the team of this case, which mostly is the last one's. */ now?: (team: string) => number } = {}): Trace[] {
  const draw = draws(seed), cases: { at: number; who: number; team: string; events: { activity: number; time: number }[] }[] = [];
  for (let one = 0; one < who; one++) {
    let at = START + 200 * DAY * draw(), last: Known["last"] = null;
    for (let many = 1 + Math.floor(4 * draw()); many > 0; many--) {
      const { missed = 0.1, called = 0.05, days = 1 } = way({ last, who: one, draw }), team: string = now && last && draw() < 0.75 ? last.team : teams[Math.floor(teams.length * draw())], miss = draw() < missed, reminded = at + days * DAY * (0.6 + 0.8 * draw());
      cases.push({ at, who: one, team, events: [{ activity: 0, time: at }, { activity: 1, time: reminded }, ...(draw() < (now ? now(team) : called) ? [{ activity: 4, time: reminded + 0.1 * DAY }] : []), { activity: miss ? 3 : 2, time: reminded + (overlap ? 40 : 1) * DAY }] });
      last = { missed: miss, team }; at += (12 + 30 * draw()) * DAY;
    }
  }
  return cases.sort((a, b) => a.at - b.at).map(({ events, who: one, team }, id) => ({ case_id: `C${id}`, attributes: {}, events: events.map(({ activity, time }) => ({ activity, timestamp: new Date(time).toISOString(), attributes: { Patient: `P${1000 + one}`, Team: team, Region: ["North", "South", "East", "West"][one % 4] } })) })) as never;
}
const table = (traces: readonly Trace[]) => wholly(logCasesSlices(traces, names));
const words = (beside: Beside) => `${casesWith(beside)}${besideWords(beside, names).join("")}`;
const again = (traces: Trace[]) => wholly(againSlices(traces, table(traces), attributeBreakdowns(traces), seconds));
const told = (traces: Trace[]) => { const { readings, waits } = again(traces); return [...readings.map(({ beside, step }) => `${words(beside)} > ${names[step]}`), ...waits.map(({ beside, step, other }) => `${words(beside)} ~ ${step === null ? "all" : `${names[step]} ${names[other!]}`}`)]; };
function short(traces: readonly Trace[]): string[] {
  const variants = new Map<string, number>();
  for (const { events } of traces) { const path = events.map(({ activity }) => activity).join(); variants.set(path, (variants.get(path) ?? 0) + 1); }
  const data = { dataset: "x.csv", trace_count: traces.length, event_count: 3 * traces.length, edges: [], performance: { edges: [] }, resources: { resources: [] }, traces,
    activities: names.map((name, step) => ({ name, count: traces.length, start_count: step ? 0 : traces.length, end_count: step === 2 || step === 3 ? traces.length / 2 : 0, rework_cases: 0 })), variants: [...variants].sort((a, b) => b[1] - a[1]).map(([path, count]) => ({ count, activities: path.split(",").map(Number) })) };
  return inShort(wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never)) as ReportFindings).shown.map(({ text }) => plainText(text));
}
const missedAgain = ({ last }: Known) => ({ missed: last?.missed ? 0.55 : 0.08 });
const LAST = "whose last one with the same Patient went through “Missed”";

afterEach(() => { showTimeColumns(undefined); showCasesOf(undefined, false); });

describe("round LM-C349: what the last case of the same patient was like", () => {
  it("is known as far as it had come when the next one began", () => {
    const event = (activity: number, day: number, Team = "") => ({ activity, timestamp: new Date(START + day * DAY).toISOString(), attributes: { Patient: "Ann", Team } });
    const pad = (from: number, activity: number, Team: string) => Array.from({ length: 30 }, (_, id) => ({ case_id: `p${activity}${id}`, attributes: {}, events: [0, activity].map((step) => ({ activity: step, timestamp: new Date(START + from * DAY).toISOString(), attributes: { Patient: `${activity}-${id}`, Team } })) }));
    const traces = [{ case_id: "a", attributes: {}, events: [event(0, 0, "Red"), event(3, 2), event(2, 9, "Blue")] }, { case_id: "b", attributes: {}, events: [event(0, 5), event(2, 6)] }, { case_id: "c", attributes: {}, events: [event(0, 7), event(2, 8)] }, ...pad(400, 3, "Red"), ...pad(500, 2, "Blue")] as never as Trace[];
    const own = table(traces).table, entry = { key: "Patient", level: "event" as const }, earlier = wholly(earlierSlices(traces, own, entry))!, { asked, was } = wholly(lastWasSlices(traces, own, earlier, entry, attributeBreakdowns(traces)));
    expect([0, 1, 2].map((index) => earlier.last[index])).toEqual([-1, 0, 1]);
    // Of the first one: missed on day 2 and still the Red team's on day 5; seen, by the Blue team, only on day 9.
    const so = (index: number) => asked.filter((_, bit) => was[index] & 1 << bit);
    expect(so(0)).toEqual([]);
    expect(so(1)).toEqual([{ step: "Missed" }, { column: "Team", value: "Red" }]);
    expect(so(2)).toEqual([{ step: "Seen" }]);
  });
  it("is told of where what comes of this one hangs on it, in short as well", () => {
    const traces = log(missedAgain);
    expect(told(traces)).toEqual([`${LAST} > Missed`]);
    const { readings: [{ cases, others, ids }] } = again(traces), line = short(traces).find((text) => text.includes("whose last one"))!;
    expect(cases + others).toBe(traces.length);
    for (const index of ids) expect(traces.slice(0, index).reverse().find(({ events }) => events[0].attributes!.Patient === traces[index].events[0].attributes!.Patient)!.events.some(({ activity }) => activity === 3)).toBe(true);
    expect(line).toMatch(/^[45]\d% of the cases whose last one with the same Patient went through “Missed” go on to “Missed”, \d+% of the others\.$/u);
  });
  it("may be who did it, or that it takes longer now", () => {
    expect(told(log(({ last }) => ({ called: last?.team === "Blue" ? 0.5 : 0.05 })))).toEqual(["whose last one with the same Patient had Team “Blue” > Called"]);
    // Of few cases, all of which take long: nearly half of the others lie above the middle as well.
    expect(told(log(({ last }) => ({ missed: 0.25, days: last?.missed ? 5 : 1.4 })))).toEqual([`${LAST} ~ Booked Reminded`]);
  });
  it("is not told of where nothing hangs on it", () => {
    for (let seed = 1; seed <= 40; seed++) expect(told(log(() => ({ missed: 0.25, called: 0.2 }), { seed, who: 200 }))).toEqual([]);
    // Nor where it is the patient's region: who is in the South was there the last time as well.
    const south = ({ who }: Known) => ({ missed: who % 4 === 1 ? 0.5 : 0.04 });
    for (let seed = 1; seed <= 6; seed++) expect(told(log(south, { seed }))).toEqual([]);
    expect(told(log(south).map((trace) => ({ ...trace, events: trace.events.map((event) => ({ ...event, attributes: { Patient: event.attributes!.Patient } })) })) as never)).toEqual([`${LAST} > Missed`]);
    // Nor where there are more regions than are asked of the last one.
    const offices = ({ who }: Known) => ({ missed: who % 16 < 4 ? 0.6 : 0.04 }), many = (traces: Trace[], own: (who: number) => string) => traces.map((trace) => ({ ...trace, events: trace.events.map((event) => ({ ...event, attributes: { Patient: event.attributes!.Patient, Office: own(Number(event.attributes!.Patient!.slice(1)) - 1000) } })) })) as never as Trace[];
    expect(told(many(log(offices), (who) => `Office ${who % 16}`))).toEqual([]);
    // Nor where it is the team of this case, which mostly is the one of the last.
    expect(told(log(() => ({}), { now: (team) => team === "Blue" ? 0.6 : 0.05 }))).toEqual([]);
    // Nor of what the last one came to only after this one had begun.
    expect(told(log(missedAgain, { overlap: true }))).toEqual([]);
  });
  it("is that of the whole log while a filter leaves some out", () => {
    const traces = log(missedAgain);
    showCasesOf("a", false);
    const whole = again(traces).readings[0];
    showCasesOf("a", true);
    const nth = wholly(earlierSlices(traces, table(traces).table, { key: "Patient", level: "event" }))!.nth, left = traces.filter((_, index) => nth[index] > 1);
    const { readings } = again(left);
    expect(readings.map(({ beside }) => words(beside))).toEqual([LAST]);
    expect([readings[0].cases, readings[0].held]).toEqual([whole.cases, whole.held]);
  });
});

describe("round LM-C349: the last one as a column", () => {
  const beside = (again: NonNullable<Beside["again"]>): Beside => ({ key: "Patient", by: "again", above: false, limit: 1, again }), keyOf = (key: string) => key === "Team" ? key : `case:${key}`;
  const missed = besideColumn(beside({ by: "step", step: "Missed" }), names, keyOf)!, team = besideColumn(beside({ by: "value", column: "Team", value: "Blue" }), names, keyOf)!;
  it("is offered beside what is told of it, and sent to the server", () => {
    expect([missed.name, team.name]).toEqual(["Missed last time (Patient)", "Team last time (Patient)"]);
    expect(addedColumnRows([missed, team])).toEqual([["column", "Missed last time (Patient)", "previous", "case:Patient", "step", "Missed"], ["column", "Team last time (Patient)", "previous", "case:Patient", "value", "Team"]]);
    expect(columnWords(missed)).toBe("Whether the last case with the same Patient had come to “Missed” when it began");
    expect(columnWords(team)).toBe("Team of the last case with the same Patient, as it was when it began");
    expect(columnWords({ ...team, key: "concept:name" })).toBe("The step the last case with the same Patient had come to when it began");
    expect([columnSteps(missed), columnSources(team), columnSources({ ...team, key: "concept:name" })]).toEqual([["Missed"], ["Team", "Patient"], ["Patient"]]);
    // Not where it is there already; any other column without terms is another one.
    const offered = (columns: AddedColumn[]) => renderToStaticMarkup(createElement(AddedColumnsContext.Provider, { value: { columns, busy: false, onForm: vi.fn(), onRemove: vi.fn() } }, createElement(AsColumnButton, { column: missed })));
    expect(offered([team, { name: "Late", kind: "rules", rules: [] }])).toContain("As a column…");
    expect(offered([{ ...missed, name: "Again" }])).toBe("");
  });
  it("follows a column it is worked out from, and goes with it", () => {
    const place: AddedColumn = { name: "Place", kind: "taken", key: "Region" }, own: AddedColumn = { name: "Last", kind: "previous", among: "case:Place", step: "Missed" }, filters = { addedColumns: [place, own] };
    expect(withColumnChanged(filters, "Place", { ...place, name: "Area" }).filters.addedColumns![1].among).toBe("case:Area");
    expect(withColumnChanged(filters, "Place", null)).toEqual({ filters: {}, also: 1 });
  });
  it("is asked for in the form, and opens there again as it was", () => {
    const schedule = {} as never, draft = { ...newColumnDraft("before", "Mine"), key: "Patient", before: "step" as const };
    expect(draftColumn(draft, schedule)).toEqual({ lacks: "pick the step" });
    expect(draftColumn({ ...draft, before: "value" }, schedule)).toEqual({ lacks: "pick what it had" });
    for (const own of [missed, team]) expect((draftColumn(columnDraft(own), schedule) as { column: AddedColumn }).column).toEqual(own);
    expect(suggestedName({ name: "", kind: "previous", among: "Patient", key: "concept:name" })).toBe("Last step last time (Patient)");
    const markup = renderToStaticMarkup(createElement(AddColumnForm, { suggested: missed, filters: {}, activities: names, attributes: [], caseAttributes: [], resources: [], stats: [], withStarts: async (filters: never) => filters, onDone: vi.fn(), onCancel: vi.fn() } as never));
    expect(markup).toContain("Whether the last one came to a step");
    expect(markup).toMatch(/<option value="Missed" selected="">/u);
  });
  it("says nothing by itself beside what is told of the patients", () => {
    const traces = log(missedAgain), { last } = wholly(earlierSlices(traces, table(traces).table, { key: "Patient", level: "event" }))!, own = { ...missed, among: "Patient" };
    const added = traces.map((trace, index) => ({ ...trace, attributes: last[index] < 0 ? {} : { [own.name]: traces[last[index]].events.some(({ activity }) => activity === 3) ? "Yes" : "No" } })) as never as Trace[], before = short(traces);
    expect(short(added.map((trace) => ({ ...trace }))).some((text) => text.includes("last time"))).toBe(true);
    showTimeColumns(timeColumnsOf([own]));
    expect(short(added.map((trace) => ({ ...trace })))).toEqual(before);
  });
});

describe("Round LM-C349: the unusual way beside what is told of the last case", () => {
  const way = (label: string) => [{ kind: "way", cases: [0, 1], of: 20, often: { label, value: "Yes", broken: 2, of: 4, others: { broken: 1, of: 16 } }, over: null }] as never as OddCases[];
  it("is not told of a column of the last case", () => {
    const missed: AddedColumn = { name: "Missed last time", kind: "previous", among: "Patient", step: "Missed" } as never;
    expect(oddLines(way("Region"), [])).toHaveLength(1);
    showTimeColumns(timeColumnsOf([missed]));
    expect(oddLines(way(missed.name), [])).toEqual([]);
  });
  it("counts a step that cases go on to as told", () => {
    expect([...stepsNamed([{ at: null, text: [{ b: "42% of the cases whose last one with the same Patient went through “Missed”" }, " go on to “Called”, 6% of the others."] }])]).toEqual(["Called"]);
  });
});

describe("Round LM-C349: a list of invoices by what was done to each", () => {
  const names = ["Rechnung", "Vorgang", "Zeitpunkt", "Debitor", "Betrag", "Sachbearbeiter"];
  const steps = ["Rechnung erstellt", "Rechnung versendet", "Zahlungserinnerung", "2. Mahnung", "Ausgeglichen"];
  // 60 invoices, a new one every other day, each third of them not paid in time; the rows by their time.
  const rows = (id: (n: number) => string) => Array.from({length: 60}, (_, n) => (n % 3 ? [0, 1, 4] : [0, 1, 2, 3, 4]).map((step, at) => ({day: n * 2 + at * 9, row: [id(n), steps[step]!, `${String(1 + (n * 2 + at * 9) % 28).padStart(2, "0")}.${String(1 + Math.floor((n * 2 + at * 9) / 28)).padStart(2, "0")}.2024 1${n % 9}:28`, `K10${300 + n * 7 % 47}`, `${100 + n},84`, ["Yildiz", "Meier", "Kowalski"][(n + at) % 3]!]})))
    .flat().sort((a, b) => a.day - b.day).map(({row}) => row);
  it("takes the invoice for the case and the Vorgang for the step", () => {
    expect(guessCsvRoles(names, rows(n => `RE-24${String(n).padStart(4, "0")}`))).toMatchObject({caseColumn: "Rechnung", activityColumn: "Vorgang", timestampColumn: "Zeitpunkt", resourceColumn: "Sachbearbeiter"});
  });
  it("does so beside a Rechnungsnummer too, where one step is the 2. Mahnung", () => {
    expect(guessCsvRoles(["Rechnungsnummer", ...names.slice(1)], rows(n => `${240000 + n}`))).toMatchObject({caseColumn: "Rechnungsnummer", activityColumn: "Vorgang"});
  });
  it("leaves a Vorgang that holds numbers the case", () => {
    const numbered = rows(n => `RE-24${String(n).padStart(4, "0")}`).map((row, n) => [row[0]!, `V-${1000 + Math.floor(n / 6)}`, ...row.slice(2)]);
    expect(guessCsvRoles(names, numbered).caseColumn).toBe("Vorgang");
  });
});

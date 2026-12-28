// Round LM-C255: a short outage told of the right cases and days, the one colleague a longer time comes from, who leaves out a step that
// only some cases need, a step that rests on Friday afternoons, whom days a wait comes from, and one finding said once.
import { describe, expect, it } from "vitest";
import { plainText } from "../src/log-parts";
import { logCasesSlices } from "../src/over-time";
import { inShort, reportSections } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { skippedStepSentence, skippedStepSlices } from "../src/skipped-steps";
import { wholly } from "../src/slices";
import type { MineraExport, Trace } from "../src/types";

/** The same numbers on every run. */
function drawn(seed: number): () => number {
  return () => { seed = (Math.imul(seed, 1_103_515_245) + 12_345) & 0x7fffffff; return seed / 0x80000000; };
}
const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2025, 0, 6);
const NAMES = ["Received", "Registered", "Credit checked", "Papers asked for", "Papers in", "Papers checked", "Valued", "Second opinion", "Offer sent", "Paid out"];
const CLERKS = ["Brandl", "Ott", "Reuter", "Simon"], BRANCHES = ["Bonn", "Aachen", "Essen", "Trier"];
const ALL = ["outage", "colleague", "opinion", "friday", "valuer", "broker"] as const;
type Fault = typeof ALL[number];

/** 2,400 loans in 300 days. By `faults`: the credit checks stand still for three days in May; Kaya, there since July, needs four days for the papers; Brandl leaves two in five second opinions out; what comes in after Friday noon is registered on Monday; Stein alone values in Bonn, on Wednesdays; one broker's papers are asked for up to three times. */
function loans(...faults: readonly Fault[]): Trace[] {
  const draw = drawn(2551), has = (fault: Fault) => faults.includes(fault), pick = <T,>(list: readonly T[]) => list[Math.floor(draw() * list.length)], spread = (hours: number) => hours * HOUR * (0.5 + 1.1 * draw());
  const weekday = (at: number) => (Math.floor((at - START) / DAY) + 7) % 7, hour = (at: number) => at % DAY / HOUR;
  /** The next time somebody is at work, between eight and five. */
  const working = (at: number, days = [0, 1, 2, 3, 4]) => { if (hour(at) >= 17) at = at - at % DAY + DAY + 8 * HOUR + draw() * HOUR; else if (hour(at) < 8) at = at - at % DAY + 8 * HOUR + draw() * HOUR; while (!days.includes(weekday(at))) at = at - at % DAY + DAY + 8 * HOUR + draw() * 3 * HOUR; return at; };
  return Array.from({ length: 2400 }, (_, index) => {
    let at = START + Math.floor(index / 8) * DAY + (8 + 10 * draw()) * HOUR;
    const branch = pick(BRANCHES), broker = pick(["Direct", "FinanzPlus", "Baufi"]), amount = 100_000 + 10_000 * Math.floor(40 * draw()), clerk = pick(has("colleague") && at >= Date.UTC(2025, 6, 1) ? [...CLERKS, "Kaya"] : CLERKS), events: unknown[] = [];
    const add = (step: number, resource: string) => events.push({ activity: step, timestamp: new Date(at).toISOString(), resource, attributes: { Branch: branch, Broker: broker, Amount: String(amount) } });
    add(0, "Portal");
    at = has("friday") && (weekday(at) === 4 && hour(at) >= 12 || weekday(at) > 4) ? at - at % DAY + (7 - weekday(at)) * DAY + 8 * HOUR + spread(2) : working(at + spread(1)); add(1, pick(["Kern", "Sauer"]));
    at += spread(0.3);
    if (has("outage") && at >= Date.UTC(2025, 4, 12, 9) && at < Date.UTC(2025, 4, 15, 7)) at = Date.UTC(2025, 4, 15, 7) + spread(1.5);
    add(2, "Bureau");
    for (let round = 0; round < (has("broker") && broker === "FinanzPlus" ? 3 : 1) && draw() < (has("broker") && broker === "FinanzPlus" ? 0.55 : 0.15); round++) { at = working(at + spread(6)); add(3, clerk); at += spread(60); add(4, "Portal"); }
    at = working(at + spread(clerk === "Kaya" ? 96 : 24)); add(5, clerk);
    const valuer = branch === "Bonn" && has("valuer") ? "Stein" : pick(["Vogel", "Lang"]); at = working(at + spread(40), valuer === "Stein" ? [2] : undefined); add(6, valuer);
    if (amount >= 400_000 && draw() > (has("opinion") && clerk === "Brandl" ? 0.4 : 0.04)) { at = working(at + spread(30)); add(7, pick(["Falk", "Maas"])); }
    at = working(at + spread(20)); add(8, clerk);
    at = working(at + spread(150)); add(9, "Core");
    return { case_id: `L${index}`, attributes: {}, events } as unknown as Trace;
  });
}
function linesOf(...faults: readonly Fault[]): { short: string[]; all: string[]; kept: Map<string, string[]> } {
  const traces = loans(...faults), variants = new Map<string, number>(), resources = new Map<string, number>();
  for (const { events } of traces) { const key = events.map(({ activity }) => activity).join(); variants.set(key, (variants.get(key) ?? 0) + 1); for (const { resource } of events) resources.set(resource!, (resources.get(resource!) ?? 0) + 1); }
  const data = { dataset: "log", activities: NAMES.map((name) => ({ name, count: 1, start_count: 0, end_count: 0 })), edges: [], trace_count: traces.length, event_count: traces.reduce((sum, { events }) => sum + events.length, 0),
    resources: { resources: [...resources].map(([name, event_count]) => ({ name, event_count })) }, variants: [...variants].sort((a, b) => b[1] - a[1]).map(([key, count]) => ({ count, activities: key.split(",").map(Number) })) } as unknown as MineraExport;
  const found = wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never));
  const all = reportSections(found).flatMap(({ blocks }) => blocks.flatMap((block) => block.kind === "text" ? [block.text] : block.kind === "list" ? block.items : []));
  const shown = inShort(found).shown.map(({ text, cases }) => [plainText(text as never), cases?.request(traces)?.row.picked?.ids ?? []] as const);
  return { short: shown.map(([text]) => text), kept: new Map(shown.map(([text, ids]) => [text, [...ids]])), all: all.map((text) => typeof text === "string" ? text : plainText(text as never)) };
}
const saying = (lines: readonly string[], ...words: string[]) => lines.filter((line) => words.every((word) => line.includes(word)));

describe("round LM-C255: what holds a bank's loans up", () => {
  const wrong = linesOf(...ALL), right = linesOf();
  it("tells an outage of three days of a step done many times a day, of all cases and not of one branch", () => {
    const said = saying(wrong.all, "“Credit checked” was not done between"); expect(new Set(said).size).toBe(1);
    expect(said[0]).toMatch(/^“Credit checked” was not done between 9 May and 15 May 2025: \d+ cases waited for it, typically 2\.\d days instead of \d+ minutes\./);
    expect(wrong.short[0]).toBe(said[0]);
  });
  it("tells a longer time with the one new colleague it comes from", () => {
    expect(saying(wrong.short, "Since Jul 2025")).toEqual([expect.stringMatching(/ That comes from Kaya, new to “Papers checked”: 5\.\d days there; with the others 1\.1 days, as before\.$/)]);
    // Round LM-C256: and theirs can be kept from there, those since then.
    const [line] = saying(wrong.short, "That comes from Kaya"), ids = new Set(wrong.kept.get(line)), theirs = loans(...ALL).filter(({ events }) => events.some(({ activity, resource }) => activity === 5 && resource === "Kaya"));
    expect(ids.size).toBeGreaterThan(0.8 * theirs.length); expect([...ids].filter((id) => !theirs.some(({ case_id }) => case_id === id))).toEqual([]);
  });
  it("names who leaves out a step that only the large loans need, once", () => {
    expect(saying(wrong.short, "“Second opinion”")).toEqual([expect.stringMatching(/^With Amount of 400,000 or more, “Second opinion” usually comes before “Offer sent”: Brandl leaves it out in 3\d% of the cases, the others in 2%\.$/)]);
  });
  it("keeps the offers of that clerk that went out without it", () => {
    const [line] = saying(wrong.short, "Brandl leaves it out"), ids = new Set(wrong.kept.get(line)), kept = loans(...ALL).filter(({ case_id }) => ids.has(case_id)); expect(kept.length).toBeGreaterThan(20);
    for (const { events } of kept) { expect(events.some(({ activity }) => activity === 7)).toBe(false); expect(events.find(({ activity }) => activity === 5)!.resource).toBe("Brandl"); expect(Number(events[0].attributes!.Amount)).toBeGreaterThanOrEqual(400_000); }
  });
  it("tells that what comes in on a Friday afternoon waits until Monday", () => {
    const line = saying(wrong.short, "“Received” is on a Friday after 12:00"); expect(line).toEqual([expect.stringMatching(/^From “Received” to “Registered” it typically takes 2\.8 days .*, 15 hours at that time on other days\.$/)]);
  });
  it("tells a branch's wait together with whose days it comes from", () => {
    expect(saying(wrong.short, "“Valued”", "typically wait")).toEqual([expect.stringMatching(/^Cases with Branch “Bonn” typically wait 6 days from “Papers checked” to “Valued”, the others 2\.1 days\. Stein does it there, on Wednesdays only\.$/)]);
  });
  it("tells in one line that a broker's papers are asked for more often, and more than once", () => {
    expect(saying(wrong.short, "“FinanzPlus”")).toEqual([expect.stringMatching(/^57% of the cases with Broker “FinanzPlus” go through “Papers asked for”, 17% of the others; 32% do “Papers asked for” more than once, none of the others\.$/)]);
  });
  it("tells none of it where nothing is wrong", () => {
    for (const words of ["was not done between", "That comes from", "leaves it out", "on a Friday", "days only", "more than once"]) expect(saying(right.all, words)).toEqual([]);
    expect(saying(right.short, "“Second opinion”")).toHaveLength(1);
  });
});

describe("round LM-C255: who takes most cases on without a step", () => {
  const STEPS = ["Reported", "Estimate checked", "Approved", "Paid", "Paid too much"], HANDLERS = ["Brandt", "Cole", "Dunn", "Eves", "Ford"];
  /** 2,000 claims, each step by whoever is free. Where `one` skips, Brandt approves four in ten without a checked estimate, the others one in thirty; else each of them one in ten. */
  const found = (one: boolean) => { const draw = drawn(77), who = () => HANDLERS[Math.floor(5 * draw())];
    const traces = Array.from({ length: 2000 }, (_, index) => { const approver = who(), checked = draw() >= (one ? approver === "Brandt" ? 0.4 : 0.03 : 0.1), path = [0, ...(checked ? [1] : []), 2, 3, ...(draw() < (checked ? 0.03 : 0.3) ? [4] : [])];
      return { case_id: `C${index}`, attributes: {}, events: path.map((activity, place) => ({ activity, timestamp: new Date(START + index * 3 * HOUR + place * 2 * DAY).toISOString(), resource: activity === 2 ? approver : who(), attributes: {} })) } as unknown as Trace; });
    return wholly(skippedStepSlices(wholly(logCasesSlices(traces, STEPS, null)), null)).find(({ step }) => step === 1)!; };
  it("is named with the part of them that is theirs", () => {
    const item = found(true); expect(item.mostly).toMatchObject({ label: "Brandt", by: true });
    expect(plainText(skippedStepSentence(item, STEPS) as never)).toMatch(/ In 7\d% of the \d+ cases without it, “Approved” is done by Brandt\.$/);
  });
  it("is nobody where all do so alike", () => { const item = found(false); expect(item).toBeDefined(); expect(item.mostly).toBeUndefined(); });
});

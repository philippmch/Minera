// Round SS: an insurer's claims and a factory's lathes. One of many who did nothing for weeks, whose claims go on without a second approval, and what comes of a theft without a police report.
import { beforeAll, describe, expect, it } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { calendarSeconds } from "../src/calendar-seconds";
import { causeSentence, combinedCauseSlices, laidOutSo } from "../src/combined-causes";
import { handsNextSentence } from "../src/hands-next";
import { kindSkipSlices } from "../src/kind-skips";
import { logClock } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { countedLog } from "../src/ocel-in-short";
import { logCasesSlices } from "../src/over-time";
import { inShort } from "../src/report";
import { reportFindingSlices, type ReportRequest } from "../src/report-findings";
import { wholly } from "../src/slices";
import { standstillCases, standstillSentence, standstillSlices, standstillTable } from "../src/standstills";
import { formatDuration, type Trace } from "../src/types";

const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2026, 0, 5), DAYS = 200, END = START + DAYS * DAY, AWAY = Date.UTC(2026, 3, 6), BACK = Date.UTC(2026, 3, 27, 8);
const TEAMS = { North: ["A. Brandt", "B. Claes", "C. Dorn"], South: ["G. Horn", "H. Ivers", "M. Sommer"], West: ["N. Opitz", "O. Paul", "P. Quast"] } as const;

function rolls(seed: number) {
  const roll = () => { seed = seed + 0x6d2b79f5 | 0; let x = Math.imul(seed ^ seed >>> 15, 1 | seed); x = x + Math.imul(x ^ x >>> 7, 61 | x) ^ x; return ((x ^ x >>> 14) >>> 0) / 4_294_967_296; };
  return { roll, pick: <T,>(from: readonly T[]): T => from[Math.floor(roll() * from.length)], between: (low: number, high: number) => low + (high - low) * roll(), after: (mean: number) => -mean * Math.log(1 - roll()) };
}
interface Log { names: string[]; traces: Trace[]; }
function building() {
  const names: string[] = [], step = (name: string) => { const at = names.indexOf(name); return at < 0 ? names.push(name) - 1 : at; };
  const event = (name: string, time: number, resource: string | undefined, attributes: Record<string, string | null>) => ({ activity: step(name), timestamp: new Date(Math.round(time / 1000) * 1000).toISOString(), resource, attributes });
  return { names, event };
}

/**
 * Claims of 200 days. Planted unless said otherwise: M. Sommer does nothing from 6 to 27 April and nobody takes over (`covered`: a colleague does; `all`: nobody works at
 * all); of 10,000 or more a second approval is asked for, which Team West leaves out in 40% (`alike`: nobody does); thefts without a police report are refused in 55%, those with one in 10%
 * (`never`: in 10% too). `two`: G. Horn is away as well; `strict`: half of the large claims are refused; `unsaid`: no column has the estimate; `slower`: the workshop Carfix needs 9 days more since June, and a hailstorm in March brings many claims, which take a week more. "Paid amount" stands in the row of the payment.
 */
function claims(size: number, { off = "one", alike = false, never = false, strict = false, unsaid = false, seed = 5, slower = false }: { off?: "one" | "two" | "covered" | "all"; alike?: boolean; never?: boolean; strict?: boolean; unsaid?: boolean; seed?: number; slower?: boolean } = {}): Log {
  const { roll, pick, between, after } = rolls(seed), { names, event } = building();
  const traces = Array.from({ length: size }, (_, id) => {
    const draw = roll(); let type = draw < 0.4 ? "Collision" : draw < 0.65 ? "Glass" : draw < 0.75 ? "Liability" : "Theft", estimate = type === "Theft" ? between(3000, 25000) : type === "Glass" ? between(300, 1200) : between(800, 14000);
    const team = pick(["North", "South", "West"] as const), own = pick(TEAMS[team]);
    const events: ReturnType<typeof event>[] = [], columns: Record<string, string> = { Team: team, "Claim type": type, ...(unsaid ? {} : { Estimate: estimate.toFixed(2) }) }, row = (name: string, time: number, who: string, paid: string | null = null) => { if (time < END) events.push(event(name, time, who, { ...columns, "Paid amount": paid })); };
    const at = (time: number): [number, string] => time < AWAY || time >= BACK || (off === "all" ? false : own !== "M. Sommer" && !(off === "two" && own === "G. Horn")) ? [time, own] : off === "covered" ? [time, "H. Ivers"] : [BACK + roll() * 2 * DAY, own];
    let time = START + roll() * DAYS * DAY, who: string = own;
    if (slower) columns.Workshop = pick(["Carfix", "Lang", "Meier"]);
    const hail = slower && id % 5 === 0;
    if (hail) { time = Date.UTC(2026, 2, 3) + roll() * 24 * DAY; type = "Hail"; estimate = between(800, 9000); Object.assign(columns, { "Claim type": type, Estimate: estimate.toFixed(2) }); }
    row("Claim reported", time, "Portal"); time += between(0.1, 2) * HOUR; row("Claim registered", time, "System");
    [time, who] = at(time + after(9) * HOUR); row("Claim assessed", time, who);
    const police = type !== "Theft" || roll() > 0.35;
    if (type === "Theft" && police) { time += between(1, 8) * DAY; row("Police report received", time, "Mail room"); }
    if (type !== "Theft" && estimate > 1500) { time += between(1, 3) * DAY; row("Appraisal done", time, "Appraiser"); }
    [time, who] = at(time + after(10) * HOUR);
    if (roll() < (strict && estimate >= 10000 ? 0.5 : type !== "Theft" ? 0.04 : police || never ? 0.1 : 0.55)) { row("Claim rejected", time, who); row("Claim closed", time + between(0.5, 2) * DAY, "System"); }
    else {
      row("Claim approved", time, who);
      if (estimate >= 10000 && !(team === "West" && !alike && roll() < 0.4)) { time += after(8) * HOUR; row("Second approval", time, `Head ${team}`); }
      if (type !== "Theft") { time += between(1, 4) * DAY; row("Repair started", time, "Workshop"); if (slower) { time += (between(2, 4) + (columns.Workshop === "Carfix" && time >= Date.UTC(2026, 5, 1) ? 9 : 0) + (hail ? 6 : 0)) * DAY; row("Repair finished", time, "Workshop"); } }
      time += between(1, 6) * DAY; row("Paid", time, "Payment run", (estimate * between(0.8, 1)).toFixed(2));
      row("Claim closed", time + between(1, 10) * HOUR, "System");
    }
    return { case_id: `C-${id}`, attributes: {}, events } as unknown as Trace;
  }).filter(({ events }) => events.length);
  return { names, traces };
}

/** Orders that are cut, turned on one of four lathes and packed; `lathe` stands still for five days ("all": each of them; "slow": one, and most orders of the others lie for days too). */
function orders(size: number, lathe: string | null): Log {
  const { roll, pick, between, after } = rolls(7), { names, event } = building();
  const traces = Array.from({ length: size }, (_, id) => {
    let time = START + roll() * DAYS * DAY;
    const events: ReturnType<typeof event>[] = [], row = (name: string, machine: string) => { if (time < END) events.push(event(name, time, `Op ${1 + Math.floor(roll() * 9)}`, { Machine: machine })); };
    row("Cutting", pick(["SAW-1", "SAW-2"])); time += after(4) * HOUR;
    const machine = pick(["CNC-01", "CNC-02", "CNC-03", "CNC-04"]);
    if (lathe === "slow" && machine !== "CNC-02" && time >= AWAY && time < AWAY + 5 * DAY) time += (roll() < 0.6 ? 1.8 : 0.1) * DAY;
    else if ((machine === lathe || lathe === "all" || lathe === "slow" && machine === "CNC-02") && time >= AWAY && time < AWAY + 5 * DAY) time = AWAY + 5 * DAY + roll() * 15 * HOUR;
    row("Turning", machine); time += between(2, 8) * HOUR; row("Packing", "PACK-1");
    return { case_id: `PO-${id}`, attributes: {}, events } as unknown as Trace;
  }).filter(({ events }) => events.length);
  return { names, traces };
}

const casesOf = ({ names, traces }: Log) => wholly(logCasesSlices(traces, names))!;
const pauses = (log: Log) => { const clock = logClock(log.traces); return wholly(standstillSlices(casesOf(log), clock, calendarSeconds)).map((item) => ({ item, words: plainText(standstillSentence(item, log.names, clock, formatDuration)) })); };
const skips = (log: Log) => { const { table, running } = casesOf(log); return wholly(kindSkipSlices(table, running, new Set(["system", "portal", "payment run", "mail room"]))).map((item) => ({ item, words: plainText(handsNextSentence(item, [], log.names)) })); };
const causes = ({ names, traces }: Log) => wholly(combinedCauseSlices(traces, casesOf({ names, traces }), attributeBreakdowns(traces), logClock(traces), calendarSeconds)).map((item) => plainText(causeSentence(item, names, formatDuration)));

describe("round SS: one of many who did nothing for some time", () => {
  let log: Log;
  beforeAll(() => { log = claims(18000); }, 60_000);
  it("is told with the cases that waited, and the other steps in the same line", () => {
    const told = pauses(log);
    expect(told).toHaveLength(1);
    expect(told[0].words).toMatch(/^M\. Sommer did nothing between [456] Apr and 27 Apr 2026, while others went on with “Claim (assessed|approved)”: \d+ cases waited until then, typically [\d.]+d instead of [\d.]+h\. So did \d+ for “Claim (assessed|approved)”\.$/);
    expect(told[0].item.whose).toMatchObject({ value: "M. Sommer", away: true });
    expect(told[0].item.ids.every((index) => log.traces[index].events.some(({ resource }) => resource === "M. Sommer"))).toBe(true);
    expect(standstillCases(told[0].item, log.names, logClock(log.traces))).toMatch(/^cases that waited for “Claim \w+” by M\. Sommer between/);
    expect(JSON.stringify(standstillTable([told[0].item], log.names, false))).toContain("M. Sommer");
  });
  it("is told of two on holiday in the same weeks", () => {
    const told = pauses(claims(6000, { off: "two" }));
    expect(told.map(({ item }) => item.whose?.value).sort()).toEqual(["G. Horn", "M. Sommer"]);
  });
  it("is not where a colleague took over", () => expect(pauses(claims(6000, { off: "covered" }))).toEqual([]));
  it("is not where nobody worked", () => { for (const { item } of pauses(claims(6000, { off: "all" }))) expect(item.whose).toBeUndefined(); });
  it("is told of a machine by its column", () => {
    const made = orders(16000, "CNC-02"), told = pauses(made);
    expect(told.map(({ words }) => words)).toEqual([expect.stringMatching(/^“Turning” was not done with Machine “CNC-02” between [56] Apr and 11 Apr 2026, while others went on: \d+ cases waited until then, typically [\d.]+d instead of [\d.]+h\.$/)]);
    expect(pauses(orders(16000, null))).toEqual([]);
    for (const { item } of pauses(orders(16000, "all"))) expect(item.whose).toBeUndefined();
    expect(pauses(orders(16000, "slow")).filter(({ item }) => item.whose)).toEqual([]);
  });
});

describe("round SS: a group that leaves a step out", () => {
  it("is told of the cases from the amount on that it is meant for", () => {
    const [{ item, words }, ...more] = skips(claims(6000));
    expect(more).toEqual([]);
    expect(words).toMatch(/^With Estimate of 10,000 or more, “Second approval” usually comes before “Repair started”: with Team “West” it is left out in \d\d% of the cases, with the others in none\.$/);
    expect(item.ids).toHaveLength(item.people[0].times);
  });
  it("is told where half of those cases never come as far as that step", () => expect(skips(claims(6000, { strict: true })).map(({ words }) => words)).toEqual([expect.stringMatching(/^With Estimate of 10,000 or more, .* with Team “West” it is left out in/)]));
  it("names no amount that is only known when the money is paid", () => { for (const { words } of skips(claims(6000, { unsaid: true }))) expect(words).not.toContain("Paid amount"); });
  it("names the round amount where some of the cases just past it went without", () => {
    for (const made of [claims(12000, { seed: 8 }), claims(3000, { seed: 16, strict: true })]) expect(skips(made)[0].words).toMatch(/^With Estimate of 10,000 or more,/);
  });
  it("is none that the step is not for: no theft is appraised", () => {
    const { names, traces } = claims(6000);
    for (const { events } of traces) for (const { attributes } of events as { attributes: Record<string, string | null> }[]) { attributes.Cover = attributes["Claim type"] === "Theft" ? "Theft" : "Damage"; delete attributes["Claim type"]; }
    for (const { words } of skips({ names, traces })) expect(words).not.toContain("“Appraisal done”");
  });
  it("is not where all leave it out alike", () => expect(skips(claims(6000, { alike: true }))).toEqual([]));
});

describe("round SS: a step before it is decided how a case goes on", () => {
  it("says what comes of the cases of its kind without it", () => {
    const told = causes(claims(6000));
    expect(told).toContainEqual(expect.stringMatching(/^[45]\d% of the cases with Claim type “Theft” and without “Police report received” go through “Claim rejected”, \d+% of the others with Claim type “Theft”\.$/));
    for (const line of told) expect(line).not.toMatch(/^None of the cases/);
  });
  it("takes a step that none with both things and all with one of them go through for the way the process is laid out", () => {
    expect(laidOutSo(0, 1, 1, 0.9)).toBe(true);
    expect(laidOutSo(1, 0, 0, 0)).toBe(true);
    expect(laidOutSo(0.1, 1, 1, 0.9)).toBe(false);
    expect(laidOutSo(0, 0.5, 1, 0.9)).toBe(false);
  });
  it("says nothing where nothing comes of it", () => expect(causes(claims(6000, { never: true })).filter((line) => line.includes("without “Police report received”"))).toEqual([]));
});

describe("round SS: the first page", () => {
  const firstPage = ({ names, traces }: Log) => inShort(wholly(reportFindingSlices({ data: countedLog({ type: "claims", names, traces }), traces, working: { on: false, text: "" }, map: null, mapNote: null } as unknown as ReportRequest))).shown;
  it("names the workshop that got slower although a hailstorm made a month before it slow, beside what has always been so", () => {
    const lines = firstPage(claims(9000, { slower: true })).map(({ text }) => plainText(text));
    expect(lines[0]).toMatch(/^Since Jun 2026 cases with Workshop “Carfix” take [\d.]+ days longer: /);
    expect(lines).toContainEqual(expect.stringContaining("started in Mar 2026 were ones with Claim type “Hail”"));
    expect(lines).toContainEqual(expect.stringMatching(/^With Estimate of 10,000 or more, .* with Team “West” it is left out in/));
    // Round ST: until then the collisions, most of which that workshop repairs, were named for its longer repairs.
    expect(lines.filter((line) => line.startsWith("Since Jun 2026 cases with Claim type"))).toEqual([]);
  }, 60_000);
  it("names who was away below what else there is to say", () => {
    const shown = firstPage(claims(6000)), line = shown.find(({ text }) => plainText(text).startsWith("M. Sommer did nothing"));
    expect(line?.at).toMatchObject({ view: "timing", kind: "longer" });
    expect(shown.indexOf(line!)).toBeGreaterThan(0);
  }, 60_000);
});

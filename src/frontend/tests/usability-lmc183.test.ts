// Round LM-C183: after whose work cases lie longer, whose the values are, years as years, step starts written "03.56", kinds of cases that are no cases, a step's own minutes.
import { describe, expect, it } from "vitest";
import { caseAmountSlices } from "../src/case-amounts";
import { causeSentence, type CombinedCause } from "../src/combined-causes";
import { changeTime } from "../src/csv-activity-join";
import { guessCsvRoles } from "../src/csv-column-guess";
import { bandLabel, bandLimits, bandWords, belowWords, fromWords, numberBandsOf } from "../src/number-bands";
import { stepDurationReasons, stepDurationStandOuts } from "../src/path-reasons";
import { plainText } from "../src/log-parts";
import { reportFindingSlices } from "../src/report-findings";
import { slowHandsSentence, slowHandsSentences } from "../src/resource-waits";
import { wholly } from "../src/slices";
import { dayFirstColumn, findStartSource, parseStartTime, sampleStartColumn } from "../src/step-durations";
import { systemNamed } from "../src/system-work";
import type { MineraExport, Trace } from "../src/types";

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR, START = Date.UTC(2026, 0, 5);
const randomly = (seed: number) => () => { let t = seed += 0x6D2B79F5; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
type Step = readonly [step: number, minutes: number, who?: string];
const trace = (index: number, since: number, attributes: Record<string, string>, steps: readonly Step[]) => {
  let time = since;
  return { case_id: `C-${index}`, attributes, events: steps.map(([activity, minutes, resource]) => ({ activity, timestamp: new Date(time += minutes * MINUTE).toISOString(), attributes: {}, ...(resource ? { resource } : {}) })) } as unknown as Trace;
};
const logOf = (traces: Trace[], names: readonly string[]) => {
  const paths = new Map<string, number>(), count = (of: (events: Trace["events"]) => number) => traces.reduce((sum, { events }) => sum + of(events), 0);
  for (const { events } of traces) { const path = events.map(({ activity }) => activity).join(); paths.set(path, (paths.get(path) ?? 0) + 1); }
  return { dataset: "x.csv", trace_count: traces.length, event_count: count((events) => events.length), edges: [], traces,
    resources: { resources: [...new Set(traces.flatMap(({ events }) => events.flatMap(({ resource }) => resource ?? [])))].map((name) => ({ name, event_count: count((events) => events.filter(({ resource }) => resource === name).length) })) },
    activities: names.map((name, step) => ({ name, count: count((events) => events.filter(({ activity }) => activity === step).length), start_count: 0, end_count: count((events) => Number(events.at(-1)!.activity === step)) })),
    variants: [...paths].sort(([, a], [, b]) => b - a).map(([path, cases]) => ({ activities: path.split(",").map(Number), count: cases })) } as unknown as MineraExport;
};
const found = (traces: Trace[], names: readonly string[]) => wholly(reportFindingSlices({ data: logOf(traces, names), traces, working: { on: false, text: "" }, map: null, mapNote: null } as never));
const days = (seconds: number) => `${(seconds / 86_400).toFixed(1)} days`;

describe("round LM-C183: after whose work a case lies", () => {
  const NAMES = ["Entered", "Checked", "Opened"];
  /** Three check, two open; what Quist has checked goes on after four days, what the others have after one and a half. */
  const accounts = (slow: number) => { const next = randomly(5); return Array.from({ length: 900 }, (_, index) => {
    const who = ["R. Quist", "A. Moor", "B. Tan"][Math.floor(next() * 3)]!, opens = next() < 0.5 ? "Dee" : "Eli";
    return trace(index, START + index * 5 * HOUR, { branch: next() < 0.5 ? "North" : "South" }, [[0, 0, "Web form"], [1, 600 + 600 * next(), who], [2, (who === "R. Quist" ? slow : 1.5) * 1440 * (0.6 + 0.8 * next()), opens]]);
  }); };
  it("is told where the next step comes later than after the others", () => {
    const { slow } = found(accounts(4), NAMES).resourceWaits!;
    expect(slow.filter(({ after }) => after).map(({ step, people }) => [step, people.map(({ name }) => name)])).toEqual([[1, ["r. quist"]]]);
  });
  it("and not where it comes as soon", () => {
    expect(found(accounts(1.5), NAMES).resourceWaits!.slow.filter(({ after }) => after)).toEqual([]);
  });
  it("in words of its own, never in one line with what waits for the same person", () => {
    const one = { step: 1, people: [{ name: "R. Quist", typical: 4 * 86_400, times: 300 }], others: 1.5 * 86_400 };
    expect(plainText(slowHandsSentence({ ...one, after: true }, ["R. Quist"], NAMES, days))).toBe("After “Checked” by R. Quist (typically 4.0 days), the next step comes later than after the others who do it (1.5 days).");
    expect(slowHandsSentences([{ ...one, after: true }, { ...one, step: 2 }], ["R. Quist"], NAMES, days)).toHaveLength(2);
    expect(slowHandsSentences([{ ...one, after: true }, { ...one, step: 0, after: true }], ["R. Quist"], NAMES, days).map(plainText)).toEqual([expect.stringMatching(/ So they do after “Entered” \(4\.0 days, after the others 1\.5 days\)\.$/)]);
  });
});

describe("round LM-C183: whose the values are", () => {
  const NAMES = ["Ordered", "Translated", "Sent back", "Delivered"];
  const texts = () => { const next = randomly(17); return Array.from({ length: 1600 }, (_, index) => {
    const language = ["ES", "FR", "DE", "JA"][index % 4]!, who = language === "ES" ? next() < 0.5 ? "Hugo" : "Ines" : ["Jan", "Kai", "Lou"][Math.floor(next() * 3)]!, back = next() < (who === "Hugo" ? 0.4 : 0.05);
    return trace(index, START + index * 3 * HOUR, { language }, [[0, 0, "Desk"], [1, 600 + 600 * next(), who], ...(back ? [[2, 300, "Desk"]] as Step[] : []), [3, 300 + 300 * next(), "Desk"]]);
  }); };
  it("says by whom it is where it is one person's cases", () => {
    const item = found(texts(), NAMES).outcomes!.find(({ label }) => label.includes("ES"))!;
    expect(item.within).toMatchObject({ by: "hugo", label: "where Hugo does “Translated”" });
    expect(item.within!.there.held / item.within!.there.cases).toBeGreaterThan(0.3);
    expect(item.within!.elsewhere.held / item.within!.elsewhere.cases).toBeLessThan(0.12);
  });
});

describe("round LM-C183: years are written as years", () => {
  it("in ranges and sentences", () => {
    expect([belowWords(1990, true), fromWords(2015, true), belowWords(1990), fromWords(2015)]).toEqual(["before 1990", "2015 or later", "under 1,990", "2,015 or more"]);
    expect([bandWords("before 1990"), bandWords("2015 or later"), bandWords("1990 – 1999")]).toEqual(["before 1990", "in 2015 or later", "in 1990 – 1999"]);
    const next = randomly(3), built = new Map<number, number>();
    for (let index = 0; index < 900; index++) { const year = 1970 + Math.floor(50 * next()); built.set(year, (built.get(year) ?? 0) + 1); }
    const bands = numberBandsOf([...built].sort(([a], [b]) => a - b)), labels = bands.map((band, at) => bandLabel(band, true, at === 0, at === bands.length - 1));
    expect(labels[0]).toMatch(/^before \d{4}$/);
    expect(labels.at(-1)).toMatch(/^\d{4} or later$/);
    expect(labels.join(" ")).not.toMatch(/\d,\d{3}/);
    expect(bandLimits(bands.at(-1)!, labels.at(-1)!)).toEqual({ min: Number(labels.at(-1)!.slice(0, 4)) });
  });
  it("and never added up, as amounts are", () => {
    const next = randomly(9), traces = Array.from({ length: 200 }, (_, index) => trace(index, START + index * HOUR, { Built: String(1970 + Math.floor(50 * next())), Price: String(100 + Math.floor(900 * next())) }, [[0, 0], [1, 60]]));
    expect(wholly(caseAmountSlices(traces, ["a", "b"])).columns.map(({ label }) => label)).toEqual(["Price"]);
  });
});

describe("round LM-C183: a Danish export of work orders", () => {
  const KINDS = ["Gearkasse", "Pitch", "Sensor", "Generator"], two = (value: number) => String(value).padStart(2, "0");
  const written = (time: number) => { const at = new Date(time); return `${two(at.getUTCDate())}-${two(at.getUTCMonth() + 1)}-${at.getUTCFullYear()} ${two(at.getUTCHours())}.${two(at.getUTCMinutes())}`; };
  const NAMES = ["Arbejdsordre", "Opgave", "Start", "Slut", "Udført af", "Fejltype"];
  // Kinds stand together in the file, work orders overlap.
  const rows = Array.from({ length: 200 }, (_, index) => { const order = Math.floor(index / 8) * 2 + index % 2, end = START + index * 4 * HOUR; return [`ARB${12000 + order}`, ["Alarm", "Vurdering", "Reparation", "Genstart"][(Math.floor(index / 2) + index % 2 * 2) % 4]!, written(end - 40 * MINUTE), written(end), ["Mette", "Ida"][index % 3 % 2]!, KINDS[Math.floor(index / 25) % 4]!]; });
  it("goes by its work orders, not by its four kinds of error", () => {
    expect(guessCsvRoles(NAMES, rows)).toMatchObject({ caseColumn: "Arbejdsordre", activityColumn: "Opgave", timestampColumn: "Slut", resourceColumn: "Udført af" });
    // Under a name that says nothing as well.
    expect(guessCsvRoles(["Løb", ...NAMES.slice(1)], rows).caseColumn).toBe("Løb");
  });
  it("keeps the starts of its steps, with the hour written “03.56”", () => {
    expect(dayFirstColumn(["05-01-2026 03.56", "13-01-2026 08.05"])).toBe(true);
    expect(parseStartTime("05-02-2026 03.56", true)).toBe(Date.UTC(2026, 1, 5, 3, 56));
    expect(changeTime("13-01-2026 08.05")).toBe(Date.UTC(2026, 0, 13, 8, 5));
    expect(sampleStartColumn(NAMES, rows, "Slut", "Arbejdsordre")).toBe("Start");
    const traces = rows.map((row, index) => ({ case_id: row[0], attributes: {}, events: [{ activity: 0, timestamp: new Date(START + index * 4 * HOUR).toISOString(), attributes: { Start: row[2] } }] })) as unknown as Trace[];
    expect(findStartSource(traces)).toEqual({ kind: "column", key: "Start", dayFirst: true });
    // A week in which no day is over twelve: the order in which steps start before they end.
    expect(findStartSource(traces.slice(0, 40).map((one) => ({ ...one, events: one.events.map((event) => ({ ...event, attributes: { Start: String(event.attributes!.Start).replace(".", ":") } })) })) as Trace[])).toEqual({ kind: "column", key: "Start", dayFirst: true });
  });
  it("SCADA is a system", () => { expect([systemNamed("SCADA"), systemNamed("Mette")]).toEqual([true, false]); });
});

describe("round LM-C183: a step's own time as a column", () => {
  /** Repairs with their minutes, longer with "Trapped". */
  const repairs = () => { const next = randomly(21); return Array.from({ length: 400 }, (_, index) => {
    const reason = index % 3 ? "Noise" : "Trapped", minutes = Math.round((reason === "Trapped" ? 120 : 50) * (0.7 + 0.6 * next())), end = START + index * DAY / 4;
    return { case_id: `L${index}`, attributes: { Reason: reason }, events: [{ activity: 0, timestamp: new Date(end).toISOString(), attributes: { Minutes: String(minutes), start: new Date(end - minutes * MINUTE).toISOString() } }] } as unknown as Trace;
  }); };
  const source = { kind: "column", key: "start", dayFirst: false } as const;
  it("is no reason why the step takes longer", () => {
    const names = stepDurationStandOuts(repairs(), ["Repair"], source).map(({ reason }) => reason.kind === "value" && reason.name);
    expect(names).toContain("Reason");
    expect(names).not.toContain("Minutes");
    expect(stepDurationReasons(repairs(), ["Repair"], 0, source).some((reason) => reason.kind === "value" && reason.name === "Minutes")).toBe(false);
  });
});

describe("round LM-C183: a number a step's time grows with", () => {
  it("stays a reason: the pages of a print job", () => {
    const next = randomly(8), traces = Array.from({ length: 400 }, (_, index) => {
      const pages = [16, 32, 48, 96, 200, 240, 320][Math.floor(next() * 7)]!, end = START + index * DAY / 4;
      return { case_id: `P${index}`, attributes: {}, events: [{ activity: 0, timestamp: new Date(end).toISOString(), attributes: { pages: String(pages), start: new Date(end - pages * 24_000 * (0.98 + 0.04 * next())).toISOString() } }] } as unknown as Trace;
    });
    expect(stepDurationStandOuts(traces, ["Print"], { kind: "column", key: "start", dayFirst: false }).some(({ reason }) => reason.kind === "value" && reason.name === "pages")).toBe(true);
  });
});

describe("round LM-C183: a step done again by whoever does it", () => {
  it("is named once", () => {
    const item = { causes: [{ kind: "value", key: "Error", words: "“Generator”" }, { kind: "who", step: 0, name: "Team B" }], comes: { step: 0, again: true, cases: 76, held: 22, others: 900, othersHeld: 40, alone: [{ cases: 150, held: 9 }, { cases: 220, held: 11 }] } } as unknown as CombinedCause;
    expect(plainText(causeSentence(item, ["Repair"], days))).toMatch(/^29% of the cases with Error “Generator” where Team B does “Repair” do it more than once; with only the first of the two it is 6%, with only the second 5%\.$/);
  });
});

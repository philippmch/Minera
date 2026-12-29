// Round LM-C201: what the cases filtered for have more or less of; what is no reason for what happens to cases; who did each step of a planning application.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { amountKind } from "../src/case-amounts";
import { cameOfCases, saysOpinion, saysOutcome } from "../src/case-columns";
import { FILTER_NAMES } from "../src/case-groups";
import { calendarSeconds } from "../src/calendar-seconds";
import { RUNNING } from "../src/case-target";
import { casesOfLogSlices } from "../src/flat-cases";
import { compareSlices, comparisonSentences, comparisonTables } from "../src/compare";
import { guessCsvRoles } from "../src/csv-column-guess";
import { plainText } from "../src/log-parts";
import { outcomeStandOutSlices } from "../src/outcomes";
import { inShort, reportSections } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import type { MineraExport, Trace } from "../src/types";
import { namedWithUnit } from "../src/unit-words";
import { whoDidLines, type HandShare } from "../src/who-did";

/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const START = Date.UTC(2026, 0, 5, 8), HOUR = 3_600_000;
const pick = <T,>(values: readonly T[], at: number): T => values[Math.min(values.length - 1, Math.floor(at * values.length))];

interface Made { attributes: Record<string, string>; steps: readonly string[] }
function logOf(cases: readonly Made[]) {
  const names = [...new Set(cases.flatMap(({ steps }) => steps))];
  const traces = cases.map(({ attributes, steps }, index) => ({ case_id: `C${index}`, attributes, events: steps.map((name, at) => ({ activity: names.indexOf(name), resource: null, timestamp: new Date(START + (index + at) * HOUR).toISOString(), attributes: {} })) }) as unknown as Trace);
  return { names, traces };
}
/** Each path of the log and how many cases take it, the most common first. */
function pathsOf(traces: readonly Trace[]) {
  const counts = new Map<string, number>();
  for (const { events } of traces) { const path = events.map(({ activity }) => activity).join(); counts.set(path, (counts.get(path) ?? 0) + 1); }
  return [...counts].sort((a, b) => b[1] - a[1]).map(([path, count]) => ({ activities: path.split(",").map(Number), count }));
}
function findingsOf(cases: readonly Made[]) {
  const { names, traces } = logOf(cases), counts = names.map((_, step) => traces.reduce((sum, { events }) => sum + events.filter(({ activity }) => activity === step).length, 0));
  const data = { dataset: "made.csv", trace_count: traces.length, event_count: counts.reduce((sum, own) => sum + own, 0), edges: [], traces, resources: { resources: [] },
    activities: names.map((name, step) => ({ name, count: counts[step], start_count: step ? 0 : traces.length, end_count: 0, rework_cases: 0 })), variants: pathsOf(traces) } as unknown as MineraExport;
  return { data, findings: wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never)) };
}
const linesOf = (findings: ReturnType<typeof findingsOf>["findings"]) => inShort(findings).shown.map(({ text }) => plainText(text));
/** All that the report lists or says. */
const told = (findings: ReturnType<typeof findingsOf>["findings"]) => reportSections(findings).flatMap(({ blocks }) => blocks.flatMap((block) => block.kind === "list" ? block.items.map(plainText) : block.kind === "text" ? [plainText(block.text)] : [])).join("\n");

const words = { duration: (seconds: number) => `${Math.round(seconds / 3600)} hours`, share: (part: number, whole: number) => `${Math.round(100 * part / whole)}%` };
/** The cases that `keep` against the others, as a filter shows them. */
function kept(cases: readonly Made[], keep: (made: Made) => boolean, keptBy: readonly string[] = []) {
  const { names: steps, traces } = logOf(cases), compared = wholly(compareSlices(wholly(casesOfLogSlices(traces, steps)), Uint8Array.from(cases, (made) => keep(made) ? 1 : 2), calendarSeconds))!;
  return { compared, names: FILTER_NAMES, lines: comparisonSentences(compared, FILTER_NAMES, { ...words, keptBy }).map(plainText) };
}

/** Moulded parts of three materials: those of `material` with `times` the scrap; an order's quantity is luck. */
const parts = (material: string, times: number, seed = 201) => {
  const roll = dice(seed);
  return Array.from({ length: 600 }, (): Made => {
    const own = pick(["ABS", "PP", "PA6"], roll());
    return { attributes: { Material: own, Machine: pick(["M1", "M2"], roll()), "Scrap (pcs)": String(Math.round((10 + 20 * roll()) * (own === material ? times : 1))), "Quantity": String(100 + Math.round(900 * roll())) }, steps: ["Drying", "Moulding", "Packing"] };
  });
};

describe("what the cases filtered for have more or less of", () => {
  const cases = parts("PA6", 3), pa6 = ({ attributes }: Made) => attributes.Material === "PA6";
  it("is told right after how long they take, with what both typically have", () => {
    const { lines } = kept(cases, pa6), own = lines.filter((line) => line.startsWith("They have "));
    expect(own).toHaveLength(1);
    expect(own[0]).toMatch(/^They have higher Scrap: typically \d+ pcs, the cases the filters leave out \d+ pcs\.$/u);
    expect(lines.indexOf(own[0])).toBe(1);
  });
  it("stands among the first lines of the filtered log and in the report", () => {
    const { compared, names } = kept(cases, pa6), { findings } = findingsOf(cases.filter(pa6)), shown = { ...findings, comparison: { compared, names, given: null, byDuration: false } };
    expect(linesOf(shown).slice(0, 3).some((line) => /^(?:They|The cases shown) have higher Scrap/.test(line))).toBe(true);
    const table = reportSections(shown).find(({ id }) => id === "comparison")!.blocks.find((block) => block.kind === "table" && block.columns[0].header === "Number");
    expect(table).toMatchObject({ rows: [expect.arrayContaining(["Scrap"])] });
  });
  it("lists every number in the workbook, also those that do not differ", () => {
    const { compared, names } = kept(cases, pa6), sheet = comparisonTables(compared, names).find(({ name }) => name === "Numbers")!;
    expect([...sheet.rows].map((row) => [row[0], row[row.length - 1]])).toEqual([["Scrap (pcs)", "yes"], ["Quantity", "no"]]);
  });
  it("says nothing where the two have the same, nor of the number they were kept by", () => {
    for (let seed = 1; seed <= 12; seed++) expect(kept(parts("none", 1, seed), pa6).lines.filter((line) => line.startsWith("They have "))).toEqual([]);
    const most = ({ attributes }: Made) => Number(attributes["Scrap (pcs)"]) >= 40;
    expect(kept(cases, most).lines.some((line) => line.includes("Scrap"))).toBe(true);
    expect(kept(cases, most, ["only cases with Scrap (pcs) of 40 or more"]).lines.filter((line) => line.startsWith("They have "))).toEqual([]);
  });
  it("counts pieces as a unit and a subscription's MRR as money", () => {
    expect(namedWithUnit("Scrap (pcs)")).toMatchObject({ name: "Scrap" });
    expect(amountKind("mrr")).toBe(2);
  });
});

describe("who does more of the cases compared", () => {
  const hand = (here: number, there: number): HandShare => ({ step: 0, who: "Dahl", cases: [here, there], of: [1000, 1000], notable: true });
  const lines = (item: HandShare) => whoDidLines([item, { ...item, who: "Berg", notable: false }], [1000, 1000], ["Mixing"], "the others", words.share).map(plainText);
  it("is told from ten points on, or half as often again", () => {
    expect(lines(hand(310, 220))).toEqual([]);
    expect(lines(hand(340, 220))).toHaveLength(1);
    expect(lines(hand(120, 60))).toHaveLength(1);
  });
});

describe("what is no reason for what happens to cases", () => {
  it("knows what customers thought from what was known before", () => {
    for (const label of ["csat", "Customer rating", "CustomerRating", "Kundenzufriedenheit", "NPS", "survey_score", "Satisfaction (1-5)"]) expect([label, saysOpinion(label), saysOutcome(label)]).toEqual([label, true, true]);
    for (const label of ["Rating", "case:Bewertung", "Credit rating", "Energy rating", "Stars", "Risk score", "Performance rating", "Service", "Success", "Customer", "Quality score"]) expect([label, saysOpinion(label)]).toEqual([label, false]);
  });

  it("takes a bare rating for the customers' only where many cases have none", () => {
    expect(["Rating", "case:Bewertung"].map((key) => [cameOfCases({ key, cases: 500 }, 1000), cameOfCases({ key, cases: 1000 }, 1000)])).toEqual([[true, false], [true, false]]);
    expect(cameOfCases({ key: "Region", cases: 500 }, 1000)).toBe(false);
  });

  /** Repairs: nearly half of those after an accident are done again, few of the others, and whoever had to come back rates it low. */
  const repairs = () => {
    const roll = dice(31);
    return Array.from({ length: 900 }, (): Made => {
      const kind = pick(["Service", "Tyres", "Accident"], roll()), again = roll() < (kind === "Accident" ? 0.45 : 0.08);
      return { attributes: { Kind: kind, Bewertung: roll() < 0.4 ? "" : String(again ? pick([1, 2, 3], roll()) : pick([3, 4, 5], roll())) }, steps: ["Accepted", "Repaired", ...(again ? ["Rework"] : []), "Paid"] };
    });
  };
  it("tells that cases with rework are rated lower, not that low ratings lead to rework", () => {
    const { findings } = findingsOf(repairs()), all = told(findings);
    expect(all).toContain("Kind “Accident”");
    expect(all).not.toMatch(/Bewertung (?:“\d”|of|under)[^\n]*go through/u);
    expect(all).toMatch(/ases going through “Rework” have a lower Bewertung: on average [\d.]+, the others [\d.]+\./u);
    expect(linesOf(findings).some((line) => /^\d+% of the cases with Kind “Accident” go through “Rework”/u.test(line))).toBe(true);
  });

  it("tells which chats are rated lower, though no word calls a csat a share", () => {
    const roll = dice(8), chats = Array.from({ length: 800 }, (): Made => { const topic = pick(["Billing", "Delivery", "Login"], roll()); return { attributes: { topic, csat: String(topic === "Billing" ? pick([1, 2, 3], roll()) : pick([3, 4, 5], roll())) }, steps: ["Started", "Answered", "Closed"] }; });
    expect(linesOf(findingsOf(chats).findings).some((line) => /^Cases with topic “Billing” have a lower csat: on average [\d.]+, the others [\d.]+\.$/u.test(line))).toBe(true);
  });

  it("leaves a step that is for 20 seats or more to that rule", () => {
    const roll = dice(12), subscriptions = Array.from({ length: 1500 }, (): Made => {
      const plan = pick(["starter", "team", "business"], roll()), seats = 1 + Math.floor(40 * roll() ** 2);
      return { attributes: { plan, seats: String(seats), mrr: (seats * { starter: 5, team: 9, business: 15 }[plan]!).toFixed(2) }, steps: ["Trial", "Subscribed", ...(seats >= 20 ? ["Onboarding call"] : []), "Renewed"] };
    });
    const all = told(findingsOf(subscriptions).findings);
    expect(all).toContain("seats of 20 or more");
    expect(all).not.toMatch(/with plan “\w+” and [^\n]*“Onboarding call”/u);
  });
});

describe("a value more of whose cases still run", () => {
  /** Applications, of which `open` in ten of the major ones still run and hardly any other; `committee` in ten of the decided major ones went there. */
  const found = (open: number, committee: number) => {
    const roll = dice(5), running: number[] = [], applications = Array.from({ length: 1200 }, (_, index): Made => {
      const kind = index % 8 === 0 ? "Major" : pick(["Minor", "Householder"], roll()), still = roll() < (kind === "Major" ? open / 10 : 0.02);
      running.push(still ? RUNNING : 0);
      return { attributes: { "Application type": kind }, steps: ["Received", "Visited", ...(still ? [] : [roll() < (kind === "Major" ? committee / 10 : 0.17) ? "Committee decision" : "Officer decision", "Letter sent"])] };
    });
    const { names, traces } = logOf(applications), table = wholly(casesOfLogSlices(traces, names));
    return wholly(outcomeStandOutSlices(traces, { table, running: Uint8Array.from(running), later: undefined }, attributeBreakdowns(traces))).map(({ label, step, held, cases }) => [label, names[step], held === cases]);
  };
  it("is told where the rest of its cases could not make up for it", () => {
    expect(found(3, 10)).toEqual([["Application type “Major”", "Committee decision", true]]);
  });
  it("is left out where they could", () => {
    expect(found(5, 5).filter(([label]) => label === "Application type “Major”")).toEqual([]);
  });
});

describe("who did each step", () => {
  it("is the case officer of a planning application, not the agent who sent it in", () => {
    const names = ["Application Ref", "Status", "Status Date", "Case Officer", "Ward", "Agent"], officers = ["Admin", "P. Shah", "T. Byrne", "K. Ellis"], agents = ["Own", "Hartley Design", "Plan-It Ltd"];
    const rows = Array.from({ length: 60 }, (_, index) => ["Received", "Validated", "Site visit", "Granted"].map((status, at) => [`26/${String(index + 101).padStart(5, "0")}/FUL`, status, `${String(1 + (index + 3 * at) % 28).padStart(2, "0")}/0${1 + at}/2026 09:${10 + index % 50}`, at < 2 ? "Admin" : officers[1 + index % 3], ["North", "South"][index % 2], agents[index % 3]])).flat();
    expect(guessCsvRoles(names, rows)).toMatchObject({ caseColumn: "Application Ref", activityColumn: "Status", resourceColumn: "Case Officer" });
    // Where the officer stays through each case too, nothing says who did the steps better than before.
    expect(guessCsvRoles(names, rows.map((row, at) => row.map((cell, column) => column === 3 ? officers[1 + Math.floor(at / 4) % 3] : cell))).resourceColumn).not.toBeUndefined();
  });
});

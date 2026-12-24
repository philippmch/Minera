// Round LM-C146: a second outcome as strong as the first is told as a log opens, halves of the day in other languages, more columns, and tables under endings nobody knows.
import { describe, expect, it } from "vitest";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { clockMinutes } from "../src/csv-clock-times";
import { clockSeconds, joinedDayClock, looksLikeTimeOfDay } from "../src/csv-date-time";
import { FILTER_NAMES } from "../src/case-groups";
import { calendarSeconds } from "../src/calendar-seconds";
import { compareSlices } from "../src/compare";
import { plainText } from "../src/log-parts";
import { casesOfLogSlices } from "../src/flat-cases";
import { missingEnding, openableLogFile } from "../src/opened-log-file";
import { readsAsMeasure } from "../src/measures";
import { slowWorkers, slowWorkSentence, type StepDurationStandOut } from "../src/path-reasons";
import { inShort } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import type { MineraExport, Trace } from "../src/types";

const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2025, 0, 6, 8);
/** The same numbers in every run, dealt as by chance. */
const dealer = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

const NAMES = ["Received", "Phone call", "Withdrawn", "Interview", "Hired", "Rejected"];
/** 2,000 applications; of the night shift `withdrawn` leave after the call, of the referrals `hired` are taken after the interview. */
function applications(withdrawn: number, hired: number, keep?: (attributes: Record<string, unknown>, index: number) => boolean, names = FILTER_NAMES): string[] {
  const chance = dealer(11), one = (of: readonly string[]) => of[Math.floor(chance() * of.length)], paths = new Map<string, { activities: number[]; count: number }>();
  const traces = Array.from({ length: 2000 }, (_, index) => {
    const attributes = { Shift: one(["Day", "Late", "Night"]), Source: one(["Job board", "Referral", "Agency"]), Site: one(["Leeds", "Hull", "York"]) };
    const steps = chance() < 0.3 ? [0, 5] : chance() < (attributes.Shift === "Night" ? withdrawn : 0.1) ? [0, 1, 2] : [0, 1, 3, chance() < (attributes.Source === "Referral" ? hired : 0.2) ? 4 : 5];
    const key = steps.join(), path = paths.get(key) ?? { activities: steps, count: 0 };
    path.count++; paths.set(key, path);
    let at = START + Math.floor(300 * chance()) * DAY;
    return { case_id: `A-${index}`, attributes, events: steps.map((activity) => ({ activity, timestamp: new Date(at += (1 + 20 * chance()) * HOUR).toISOString(), attributes: {} })) };
  }) as unknown as Trace[];
  // What a filter keeps, beside what it leaves out.
  const compared = keep && wholly(compareSlices(wholly(casesOfLogSlices(traces, NAMES)), Uint8Array.from(traces, ({ attributes }, index) => keep(attributes as Record<string, unknown>, index) ? 1 : 2), calendarSeconds));
  const ends = (step: number) => traces.filter(({ events }) => events[events.length - 1].activity as unknown as number === step).length;
  const data = { dataset: "hiring.csv", trace_count: traces.length, event_count: traces.reduce((sum, { events }) => sum + events.length, 0), activities: NAMES.map((name, at) => ({ name, count: 1, start_count: at ? 0 : traces.length, end_count: ends(at), rework_cases: 0 })), edges: [], variants: [...paths.values()].sort((a, b) => b.count - a.count), resources: { resources: [] }, traces } as unknown as MineraExport;
  const findings = wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null }));
  return inShort(compared ? { ...findings, comparison: { compared, names, given: null, byDuration: false } } : findings).shown.map(({ text }) => plainText(text));
}

describe("In short", () => {
  it("tells both of two things that part the cases far", () => {
    const lines = applications(0.65, 0.75);
    expect(lines.filter((line) => line.includes("Night") && line.includes("Withdrawn"))).toHaveLength(1);
    expect(lines.filter((line) => line.includes("Referral") && line.includes("Hired"))).toHaveLength(1);
    expect(lines.length).toBeLessThanOrEqual(6);
  });
  it("tells one where there is one", () => {
    const lines = applications(0.1, 0.75);
    expect(lines.filter((line) => line.includes("Referral") && line.includes("Hired"))).toHaveLength(1);
    expect(lines.filter((line) => /Night|Day|Late/.test(line))).toEqual([]);
  });
});

describe("In short of a filtered log", () => {
  const referrals = (attributes: Record<string, unknown>) => attributes.Source === "Referral";
  it("begins with what sets the cases shown apart from those left out", () => {
    const lines = applications(0.1, 0.75, referrals);
    expect(lines[0]).toContain("the cases the filters leave out");
    expect(lines.slice(0, 3).some((line) => line.includes("Hired"))).toBe(true);
    expect(lines.length).toBeLessThanOrEqual(6);
  });
  it("says nothing of them where they are alike, or where two groups were picked on Compare", () => {
    expect(applications(0.1, 0.2, (_, index) => index % 2 === 0).join()).not.toContain("leave out");
    expect(applications(0.1, 0.75, referrals, [{ short: "Referral", words: "Referral" }, { short: "Others", words: "the others" }])).toEqual(applications(0.1, 0.75));
  });
});

describe("a number of its own in nearly every case", () => {
  const chance = dealer(5), running = Array.from({ length: 400 }, (_, index) => 41_000 + 3 * index), skewed = running.map(() => Math.round(1000 * Math.exp(2.5 * chance())));
  it("is a measure by its name or by how the numbers lie", () => {
    expect(readsAsMeasure("mileage", running)).toBe(true);
    expect(readsAsMeasure("case:Kilometerstand", running)).toBe(true);
    expect(readsAsMeasure("Floor area", running)).toBe(true);
    expect(readsAsMeasure("Value", skewed.map((value, index) => index % 10 ? value : 10 * value))).toBe(true);
  });
  it("is a number given in turn otherwise", () => {
    expect(readsAsMeasure("Reference", running)).toBe(false);
    expect(readsAsMeasure("Case ID", skewed)).toBe(false);
    expect(readsAsMeasure("mileage", running.slice(0, 5))).toBe(false);
  });
});

describe("with whom a step itself takes longer", () => {
  const item = (value: string, median: number) => ({ step: 0, reason: { kind: "value", level: "event", name: "org:resource", value, short: `Resource “${value}”`, times: 250, others: 450, median, othersMedian: 2520 } }) as unknown as StepDurationStandOut;
  it("is told with both times", () => {
    const items = [item("Dr. Falk", 5400), item("Dr. Ott", 1200)];
    expect(slowWorkers(items)).toEqual([items[0]]);
    expect(plainText(slowWorkSentence(items[0], ["Operation"], (seconds) => `${seconds / 60} minutes`))).toBe("“Operation” typically takes longer with Dr. Falk (90 minutes) than with the others who do it (42 minutes).");
  });
});

describe("the half of the day", () => {
  it.each([["2:05 p. m.", 14], ["2:05\u00a0p.\u00a0m.", 14], ["12:05 a. m.", 0], ["2:05 μμ", 14], ["9:05 π.μ.", 9], ["02:05 CH", 14], ["오후 2:05", 14], ["上午 9:05", 9], ["下午2:05", 14], ["午後2:05", 14], ["2:05 PM", 14], ["14:05", 14]])("%s", (text, hour) => {
    expect(looksLikeTimeOfDay(text)).toBe(true);
    expect(clockSeconds(text)).toBe(hour * 3600 + 300);
    expect(clockMinutes(text)).toBe(hour * 60 + 5);
  });
  it("goes with its day", () => {
    expect(joinedDayClock("13/02/2025", "2:05 p. m.")).toBe("13/02/2025 2:05 PM");
    expect(joinedDayClock("2025-02-13", "오전 9:05:10")).toBe("2025-02-13 9:05:10 AM");
    expect(looksLikeTimeOfDay("2:05 x. m.")).toBe(false);
  });
});

describe("columns", () => {
  const cases = Array.from({ length: 16 }, (_, index) => index), day = (index: number) => String(index + 1).padStart(2, "0"), who = ["TOM", "INES", "OMAR", "JANA"];
  it("a Spanish laboratory's day and hour are one time", () => {
    const rows = cases.flatMap((index) => ["Recepción", "Preparación", "Análisis", "Informe"].map((step, place) => [`M-${700 + index}`, step, `${day(index)}/03/2025`, `${1 + place}:${10 + index} p. m.`, who[(index + place) % 4]]));
    expect(guessedCsvRoles(["Muestra", "Evento", "Fecha", "Hora", "Analista"], rows)).toMatchObject({ caseColumn: "Muestra", activityColumn: "Evento", timestampColumn: "\u0000date+time", resourceColumn: "Analista" });
  });
  it("whoever confirmed a warehouse task did it, and QDATU and QZEIT say when", () => {
    const rows = cases.flatMap((index) => ["HRL", "KOMM", "PACK", "VERS"].map((area, place) => ["001", String(index * 10 + place), `80${700 + index}`, area, `202503${day(index)}`, `1${place}${10 + index}00`, who[(index + place) % 4]]));
    expect(guessedCsvRoles(["LGNUM", "TANUM", "VBELN", "VLTYP", "QDATU", "QZEIT", "QNAME"], rows)).toMatchObject({ caseColumn: "VBELN", activityColumn: "VLTYP", timestampColumn: "\u0000date+time", resourceColumn: "QNAME" });
  });
  it("the door is the step where all were let in", () => {
    const rows = cases.flatMap((index) => ["Main gate", "Lobby", "Lift 2", "Floor 5"].map((door, place) => [`2025-03-${day(index)} 08:${10 + place}:00`, `Holder ${index}`, door, "Granted"]));
    expect(guessedCsvRoles(["Timestamp", "Cardholder", "Door", "Operation"], rows)).toMatchObject({ caseColumn: "Cardholder", activityColumn: "Door", timestampColumn: "Timestamp" });
  });
  it("the kind of document is the step, not the partner who stays the same", () => {
    const rows = cases.flatMap((index) => ["850", "855", "856", "810"].map((kind, place) => [`0000${700 + index}`, `P${index % 6}`, kind, `2025-03-${day(index)} 1${place}:00:00`]));
    expect(guessedCsvRoles(["Interchange Control No", "Partner", "Document Type", "Processed At"], rows)).toMatchObject({ caseColumn: "Interchange Control No", activityColumn: "Document Type", timestampColumn: "Processed At" });
  });
});

describe("a file under an ending of its own program", () => {
  const file = (name: string, text: BlobPart) => new File([text], name), table = "case;step;time\n1;Received;2025-01-01 08:00\n1;Sent;2025-01-02 08:00\n";
  it("opens where it holds a table or a list", async () => {
    expect(await missingEnding(file("orders.edi", table))).toBe(".txt");
    expect(await missingEnding(file("orders.export", '[{"case": 1}]'))).toBe(".json");
    expect(await (await openableLogFile(file("orders.edi", table))).text()).toContain("1;Received;2025-01-01 08:00");
  });
  it("is left as it is where it does not", async () => {
    for (const [name, text] of [["settings.yaml", "a: 1\nb:\n  - c, d\n  - e\n"], ["orders.edi", "ISA*00*          *00*~GS*PO*~ST*850*0001~"], ["report.pbix", "PK\u0003\u0004DataModel"], ["orders.csv", table]]) expect(await missingEnding(file(name, text))).toBeNull();
  });
});

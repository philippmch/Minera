// Round LM-C139: columns by "Retourennr." and "Aktion am", days like "03MAR25", moments in milliseconds; fewer cases coming to a step told as that, limits told as "over 600".
import { describe, expect, it } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { writtenTimeText } from "../src/csv-date-time";
import { digitClock } from "../src/csv-day-clocks";
import { milestoneColumns } from "../src/csv-milestones";
import { bandLabel, bandLimits, bandWords, joinedBandLabel } from "../src/number-bands";
import { inShort } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { resourceWaitSlices, slowHandsSentences } from "../src/resource-waits";
import { limitText } from "../src/step-limits";
import { changesInBrief, logChangeSlices } from "../src/log-changes";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { logCasesSlices, periodOverviewSlices } from "../src/over-time";
import { goneWithout } from "../src/share-changes";
import { wholly } from "../src/slices";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import type { MineraExport, Trace } from "../src/types";

const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2025, 0, 1, 8);
/** The same numbers in every run, dealt as by chance. */
const dealer = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
type Step = readonly [step: number, days: number, who?: string];
interface At { late: boolean; index: number; chance: () => number; of: Record<string, string> }
/** Four cases a day (or `daily`) for 300 days, `late` from July on. */
const cases = (columns: (at: Omit<At, "of">) => Record<string, string>, path: (at: At) => Step[], until = Infinity, daily = 4) => {
  const chance = dealer(11);
  return Array.from({ length: 300 * daily }, (_, index) => {
    const day = Math.floor(index / daily), late = day >= 181, of = columns({ late, index, chance });
    let at = START + day * DAY + (index % daily) * HOUR / 2;
    const events = path({ late, index, chance, of }).map(([activity, days, resource]) => { at += days * DAY; return { at, activity, timestamp: new Date(at).toISOString(), ...(resource ? { resource } : {}) }; });
    return { case_id: `C-${index}`, attributes: of, events: events.filter((event) => event.at < START + until * DAY) };
  }).filter(({ events }) => events.length) as unknown as Trace[];
};
const read = (traces: Trace[], names: string[]) => {
  const log = wholly(logCasesSlices(traces, names)), periods = wholly(periodOverviewSlices(log, UTC_CLOCK, calendarSeconds));
  const changes = wholly(logChangeSlices(traces, log, attributeBreakdowns(traces), UTC_CLOCK, calendarSeconds, [], [], null, periods));
  return { log, changes, brief: changesInBrief(periods, changes, names, longDuration).map(({ text }) => plainText(text)) };
};

describe("columns", () => {
  const two = (value: number) => String(value).padStart(2, "0");
  /** 40 cases of the steps, a row each by its columns. */
  const table = (steps: string[], row: (at: { c: number; s: number; step: string; time: Date }) => string[]) => Array.from({ length: 40 }, (_, c) => steps.map((step, s) => ({ c, s, step, time: new Date(START + c * 5 * HOUR + s * (7 + c % 3) * HOUR) }))).flat()
    .sort((a, b) => a.time.getTime() - b.time.getTime()).map(row);
  const german = (time: Date) => `${two(time.getUTCDate())}.${two(time.getUTCMonth() + 1)}.${time.getUTCFullYear()} ${two(time.getUTCHours())}:${two(time.getUTCMinutes())}`;
  const WHO = ["S. Kruse", "B. Aydin", "M. Thoma", "J. Lenz"];

  it("“Retourennr.” is the case and “Vorgang” beside it the step", () => {
    const names = ["Retourennr.", "Vorgang", "Zeitpunkt", "Bearbeiter", "Rückgabegrund"];
    const rows = table(["Retoure angemeldet", "Paket eingegangen", "Ware geprüft", "Erstattung ausgelöst"], ({ c, s, step, time }) => [`RT${880000 + c}`, step, german(time), WHO[(c + s) % 4], ["Größe passt nicht", "Gefällt nicht", "Defekt"][c % 3]]);
    expect(guessedCsvRoles(names, rows)).toMatchObject({ caseColumn: "Retourennr.", activityColumn: "Vorgang", timestampColumn: "Zeitpunkt", resourceColumn: "Bearbeiter" });
  });
  it("“Aktion am” and “Aktion von” go with “Aktion”, not the holiday's end and whose it is", () => {
    const names = ["Antrags-ID", "Mitarbeiter", "Aktion", "Aktion am", "Aktion von", "Beginn", "Ende"];
    const rows = table(["Beantragt", "Vertretung bestätigt", "Genehmigt", "Verbucht"], ({ c, s, step, time }) => [String(70421 + c), WHO[c % 4], step, german(time), WHO[(c + s) % 4], `${two(1 + c % 28)}.07.2025`, `${two(1 + c % 28)}.08.2025`]);
    expect(guessedCsvRoles(names, rows)).toMatchObject({ caseColumn: "Antrags-ID", activityColumn: "Aktion", timestampColumn: "Aktion am", resourceColumn: "Aktion von" });
  });
  it("an “event” that is a code of its own on every row is no step beside a stage's name", () => {
    const names = ["event", "trackedEntity", "programStage", "programStageName", "occurredAt", "status"];
    const rows = table(["Registration", "ANC 1st visit", "ANC 2nd visit", "Delivery"], ({ c, s, step, time }) => [`ev${c}x${s}`, `te${70421 + c}`, `ps${s}`, step, time.toISOString().slice(0, 23), "COMPLETED"]);
    expect(guessedCsvRoles(names, rows)).toMatchObject({ caseColumn: "trackedEntity", activityColumn: "programStageName", timestampColumn: "occurredAt" });
  });
  it("reads days as airlines write them", () => {
    expect(writtenTimeText("03MAR25")).toBe("2025-03-03T00:00:00");
    expect(writtenTimeText("3mar2025 0812Z")).toBe("2025-03-03T08:12:00Z");
    expect(writtenTimeText("33MAR25")).toBeNull();
    expect(writtenTimeText("12ABC34")).toBeNull();
    expect([digitClock("0812Z"), digitClock("905"), digitClock("905.0"), digitClock("0860Z")]).toEqual(["08:12", "09:05", "09:05", null]);
    const names = ["RecLoc", "Action", "Date", "Agent"], rows = table(["Booked", "Ticketed", "Reissued", "Flown"], ({ c, s, step, time }) => [`Y${100 + c}B`, step, `${two(time.getUTCDate())}JAN25`, `${s + 1}234GS`]);
    expect(guessedCsvRoles(names, rows)).toMatchObject({ caseColumn: "RecLoc", activityColumn: "Action", timestampColumn: "Date" });
  });
  it("moments in milliseconds are steps like any other dates of a row", () => {
    const names = ["uid", "name", "created", "buildingAt", "ready", "barcode"], rows = Array.from({ length: 30 }, (_, c) => { const at = START + c * HOUR; return [`dpl_${c}`, `web-${c % 5}`, String(at), String(at + 3000), c % 7 ? String(at + 70_000) : "", String(1_234_567_890_123 + c)]; });
    expect(milestoneColumns(names, rows)).toMatchObject({ caseColumn: "uid", dates: [{ name: "created", step: true }, { name: "buildingAt", step: true }, { name: "ready", step: true }] });
    // Numbers as long are none where no column is named for a moment.
    expect(milestoneColumns(["uid", "ean", "ean2"], rows.map((row) => [row[0], row[2], row[3]]))).toBeNull();
  });
});

describe("limits a cent past a round number", () => {
  it("are told by the round one", () => {
    expect(bandLabel({ min: 604, max: 9000, from: 600.01 }, false, false, true)).toBe("over 600");
    expect(bandLabel({ min: 3, max: 600, below: 600.01 }, false, true, false)).toBe("up to 600");
    expect(bandWords("over 600")).toBe("over 600");
    expect(bandLimits({ min: 604, max: 9000, from: 600.01 }, "over 600")).toEqual({ min: 600.01 });
    expect(bandLimits({ min: 3, max: 600, below: 600.01 }, "up to 600")).toEqual({ max: 600 });
    expect(joinedBandLabel("400 – 600", "over 600")).toBe("400 or more");
    expect(limitText(600.01)).toBe("600");
  });
  it("others as they are", () => {
    expect(bandLabel({ min: 604, max: 9000, from: 600 }, false, false, true)).toBe("600 or more");
    // Round LM-C209: nothing lies between 0 and a cent.
    expect(bandLabel({ min: 0.02, max: 5, from: 0.01 }, false, false, true)).toBe("over 0");
    expect(bandLabel({ min: 13, max: 50, from: 12.35 }, false, false, true)).toBe("12.35 or more");
    expect(limitText(1234.5)).toBe("1,234.5");
  });
});

describe("what changed", () => {
  const LEADS = ["Lead created", "First call", "Lost", "Demo booked", "Demo held", "Won"], SOURCES = ["Website", "Webinar", "Partner"];
  const leads = (of: (at: At) => boolean) => read(cases(({ chance }) => ({ Source: SOURCES[Math.floor(chance() * 3)] }), (at) => {
    const days = (mean: number) => mean * (0.5 + at.chance());
    return at.chance() < (of(at) ? 0.3 : 0.65) ? [[0, 0], [1, days(1)], [3, days(3)], [4, days(9)], [5, days(9)]] : [[0, 0], [1, days(1)], [2, days(4)]];
  }), LEADS);
  it("fewer that come to a step are told before the time that saves", () => {
    const { brief } = leads(({ late, of }) => late && of.Source === "Webinar");
    // Not of all cases as well: it lies in these.
    expect(brief).toEqual([expect.stringMatching(/^Since Jul 2025 \d\d% of the cases with Source “Webinar” go through “Lost”, \d\d% before; /)]);
    const of = (step: number, more: boolean, part = 0.9) => goneWithout([{ deed: { kind: "through", step }, more, part: -4 * part, of: part }], [6, 2], LEADS, (time) => `${time} days`, "they", () => " (32%, 63% before)");
    expect(of(3, false)).toEqual(["fewer of the", "go through “Demo booked” (32%, 63% before), so they take 4 days less: 2 days on average, 6 days before."]);
    expect(of(2, true)).toEqual(["more of the", "go through “Lost” (32%, 63% before), so they take 4 days less: 2 days on average, 6 days before."]);
    // Where half of it is that the steps go quicker, they did become quicker.
    expect(of(3, false, 0.5)).toBeNull();
  });
  it("so they are where it is all cases", () => {
    expect(leads(({ late }) => late).brief[0]).toMatch(/^Since Jul 2025 more of the cases go through “Lost” \(\d\d%, \d\d% before\), so cases take [\d.]+ days less: /);
  });
  it("two references instead of three is not told as a shorter time from one to the next", () => {
    const { brief } = read(cases(({ index }) => ({ Country: ["Ireland", "Malta"][index % 2] }), ({ late, chance }) => {
      const refs = Array.from({ length: late ? 2 : 3 }, () => 1 + chance() * 9).sort((a, b) => a - b);
      return [[0, 0], ...refs.map((at, place): Step => [1, at - (refs[place - 1] ?? 0)]), [2, 10.5 - refs.at(-1)!]];
    }), ["Applied", "Reference received", "Approved"]);
    expect(brief).toEqual([expect.stringMatching(/^Since Jul 2025 none of the cases do “Reference received” 3 times or more, all before/)]);
  });
  it("lies in one part alone where the others went a little the other way", () => {
    const { changes, brief } = read(cases(({ index }) => ({ Payment: ["Invoice", "PayPal", "Card"][index % 3] }), ({ late, of, chance }) => {
      const days = (mean: number) => mean * (0.5 + chance());
      return [[0, 0], [1, days(4)], [2, days(late && of.Payment === "Invoice" ? 9 : late ? 3.4 : 4)], [3, days(3)]];
    }), ["Registered", "Checked", "Refunded", "Closed"]);
    expect(changes.only?.group.name.words).toBe("cases with Payment “Invoice”");
    expect(brief.filter((line) => /days longer/.test(line))).toHaveLength(1);
  });
});

describe("whom a step waits for", () => {
  const NAMES = ["Created", "First call", "Proposal", "Lost", "Won"];
  const slowOf = (traces: Trace[]) => wholly(resourceWaitSlices(wholly(logCasesSlices(traces, NAMES)), calendarSeconds))!.slow;
  const callers = ["Ann", "Bo", "Cy"], sellers = ["Quentin", "Priya"];
  /** Callers lose leads two days after the call, sellers `days` after the proposal; `slow` takes four times as long after a call. */
  const leads = (slow: string | null) => slowOf(cases(() => ({}), ({ index, chance }) => {
    const days = (mean: number) => mean * (0.5 + chance()), who = callers[index % 3], seller = sellers[index % 2];
    if (chance() < 0.5) return [[0, 0], [1, days(1), who], [3, days(who === slow ? 8 : 2), who]];
    return [[0, 0], [1, days(1), who], [2, days(3), seller], chance() < 0.5 ? [3, days(9), seller] : [4, days(9), seller]];
  }));
  it("not for those who only do it from a later step on", () => expect(leads(null)).toEqual([]));
  it("but for who is slower from the same step", () => expect(leads("Bo")).toMatchObject([{ step: 3, people: [{ name: "bo" }] }]));
  it("an operation that takes longer is no longer wait", () => {
    const steps = ["Admitted", "Surgery"], surgeons = ["Ms Ede", "Mr Roy", "Ms Lim", "Mr Oke"], chance = dealer(5);
    const theatre = (longWork: boolean) => Array.from({ length: 600 }, (_, index) => {
      const at = START + index * 3 * HOUR, who = surgeons[index % 4], slow = who === "Ms Ede", start = at + HOUR * (0.5 + chance()) * (slow && !longWork ? 4 : 1), end = start + HOUR * (0.5 + chance()) * (slow && longWork ? 2.5 : 1);
      return { case_id: `O-${index}`, attributes: {}, events: [{ activity: 0, timestamp: new Date(at).toISOString(), attributes: { start_timestamp: new Date(at).toISOString() } }, { activity: 1, resource: who, attributes: { start_timestamp: new Date(start).toISOString() }, timestamp: new Date(end).toISOString() }] };
    }) as unknown as Trace[];
    const told = (longWork: boolean) => slowHandsSentences(wholly(resourceWaitSlices(wholly(logCasesSlices(theatre(longWork), steps)), calendarSeconds))!.slow, surgeons, steps, longDuration).map(plainText);
    expect(told(true)).toEqual([expect.stringMatching(/^“Surgery” takes longer with Ms Ede \(typically 2\.\d hours\) than with the others who do it \((1|1\.\d|5\d|6\d) (hours?|minutes)\)\.$/)]);
    expect(told(false)).toEqual([expect.stringMatching(/^“Surgery” waits longer for Ms Ede /)]);
  });
});

describe("in short", () => {
  const NAMES = ["Reported", "Appointment made", "Surveyed", "No access", "Work done"], FIRMS = ["Dale & Son", "Harbour", "NetFix"];
  const shownOf = (traces: Trace[]) => {
    const paths = new Map<string, { activities: number[]; count: number }>();
    for (const { events } of traces) { const activities = events.map(({ activity }) => activity), key = activities.join(), path = paths.get(key) ?? { activities, count: 0 }; path.count++; paths.set(key, path); }
    const data = { dataset: "repairs.csv", trace_count: traces.length, event_count: traces.reduce((sum, { events }) => sum + events.length, 0), activities: NAMES.map((name, at) => ({ name, count: traces.filter(({ events }) => events.some(({ activity }) => activity === at)).length, start_count: at ? 0 : traces.length, end_count: 0, rework_cases: 0 })),
      edges: [], variants: [...paths.values()].sort((a, b) => b.count - a.count), resources: { resources: [] }, traces } as unknown as MineraExport;
    return inShort(wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null }))).shown;
  };
  it("whose visits fail more often is among the first things, but not what the news says already", () => {
    const shown = shownOf(cases(({ chance }) => ({ Contractor: FIRMS[Math.floor(chance() * 3)], Trade: ["Damp", "Roofing", "Plumbing"][Math.floor(chance() * 3)] }), ({ of, late, chance }) => {
      const days = (mean: number) => mean * (0.5 + chance());
      return [[0, 0], [1, days(1)], ...(late && of.Trade === "Damp" ? [[2, days(8)]] as Step[] : []), ...(chance() < (of.Contractor === "Dale & Son" ? 0.3 : 0.1) ? [[3, days(2)]] as Step[] : []), [4, days(4)]];
    }));
    expect(plainText(shown[0].text)).toMatch(/“Damp”.*“Surveyed”/);
    expect(shown.filter(({ at }) => at!.kind === "here" || at!.kind === "longer").map(({ text }) => plainText(text))).toEqual([expect.stringMatching(/^\d\d% of the cases with Contractor “Dale & Son” go through “No access”, \d+% of the others/)]);
  });
});

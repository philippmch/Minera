// Round LM-C137: a change has the step it comes from, whoever is slow is so beyond chance, and what a robot does is told as such.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { attributeBreakdowns, compareMedians } from "../src/attribute-breakdown";
import { Resources } from "../src/components/Resources";
import { guessCsvRoles } from "../src/csv-column-guess";
import { handsNextSentence, handsNextSlices } from "../src/hands-next";
import { lateOutcomeSlices } from "../src/late-outcomes";
import { changesInBrief, logChangeSlices, wholeChangeSentence } from "../src/log-changes";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { logCasesSlices, periodOverviewSlices } from "../src/over-time";
import { resourceWaitSlices } from "../src/resource-waits";
import { shareChangeSentence } from "../src/share-changes";
import { amongCases } from "../src/share-words";
import { wholly } from "../src/slices";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import type { MineraExport, Trace } from "../src/types";

const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2025, 0, 1, 8), NAMES = ["Opened", "Approval", "Resolved", "Reopened", "Closed"];
/** The same numbers in every run, dealt as by chance. */
const dealer = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
interface At { late: boolean; kind: string; chance: () => number }
/** Four cases a day for 300 days, of one of three kinds; `late` from July on. */
const cases = (path: (at: At) => [step: number, days: number, who?: string][], kindOf: (late: boolean, chance: () => number) => string = (_, chance) => ["Access", "Mail", "Laptop"][Math.floor(chance() * 3)], columns: (kind: string, late: boolean, chance: () => number) => Record<string, string> = (kind) => ({ Kind: kind })) => {
  const chance = dealer(7);
  return Array.from({ length: 1200 }, (_, i) => {
    const day = Math.floor(i / 4), late = day >= 181, kind = kindOf(late, chance);
    let at = START + day * DAY + (i % 4) * HOUR;
    return { case_id: `C-${i}`, attributes: columns(kind, late, chance), events: path({ late, kind, chance }).map(([activity, days, resource]) => { at += days * DAY; return { activity, timestamp: new Date(at).toISOString(), ...(resource ? { resource } : {}), attributes: {} }; }) };
  }) as unknown as Trace[];
};
const read = (traces: Trace[]) => {
  const log = wholly(logCasesSlices(traces, NAMES)), periods = wholly(periodOverviewSlices(log, UTC_CLOCK, calendarSeconds));
  const changes = wholly(logChangeSlices(traces, log, attributeBreakdowns(traces), UTC_CLOCK, calendarSeconds, [], [], null, periods));
  return { log, periods, changes, brief: changesInBrief(periods, changes, NAMES, longDuration).map(({ text }) => plainText(text)) };
};

describe("a step that is new for all of them", () => {
  it("is what a kind of cases takes longer for", () => {
    const { brief } = read(cases(({ late, kind, chance }) => [[0, 0], ...(late && kind === "Access" ? [[1, 4 + chance()]] as [number, number][] : []), [2, 3 + chance()], [4, 2]]));
    expect(brief).toHaveLength(1);
    expect(brief[0]).toMatch(/^Since Jul 2025 cases with Kind “Access” take 4\.\d days longer: .* That comes from more cases going through “Approval” \(all of them, none before\)\.$/);
  });
  it("is what cases take less for once nobody goes through it, and no times to and from it are told", () => {
    const { brief, periods, changes } = read(cases(({ late, chance }) => [[0, 0], ...(late ? [] : [[1, 4 + chance()]] as [number, number][]), [2, 3 + chance()], [4, 2]]));
    expect(brief).toEqual([expect.stringMatching(/ less: .* That comes from fewer cases going through “Approval” \(none, all of them before\)\.$/)]);
    expect(plainText(wholeChangeSentence(periods, changes, NAMES, longDuration)!)).not.toContain("They spend");
  });
  it("is said in words where it is all or none", () => {
    expect([amongCases(0, 9), amongCases(9, 9), amongCases(3, 9)]).toEqual(["none", "all of them", "33%"]);
  });
});

describe("what comes more often", () => {
  const plain = ({ chance }: At): [number, number][] => [[0, 0], [2, 3 + chance()], [4, 2]];
  it("is found where it is one part's alone", () => {
    const { changes } = read(cases(plain, (_, chance) => chance() < 0.22 ? "Hall 3" : "Hall 1", (kind, late, chance) => ({ Hall: kind, Order: chance() < (late && kind === "Hall 3" ? 0.7 : 0.3) ? "Corrective" : "Planned" })));
    const said = changes.kinds.map((change) => plainText(shareChangeSentence(change, NAMES, longDuration)));
    expect(said).toHaveLength(1);
    expect(said[0]).toMatch(/^Since Jul 2025 \d\d% of the cases with Hall “Hall 3” have Order (“Corrective”, (2|3)\d%|“Planned”, (6|7)\d%) before\. Of the other cases \d\d% do/);
  });
  it("is nothing where the columns are dealt by chance", () => {
    expect(read(cases(plain, (_, chance) => chance() < 0.22 ? "Hall 3" : "Hall 1", (kind, _, chance) => ({ Hall: kind, Order: chance() < 0.3 ? "Corrective" : "Planned" }))).changes.kinds).toEqual([]);
  });
});

it("tells a change and the part most of it lies in as one line", () => {
  const { brief } = read(cases(({ late, kind, chance }) => [[0, 0], [2, 3 + chance() + (late ? kind === "Access" ? 9 : 1.2 : 0)], [4, 2]]));
  expect(brief[0]).toMatch(/^Since Jul 2025 cases take .* Most of that comes from cases with Kind “Access”, which take [\d.]+ days longer\./);
  expect(brief.slice(1).join("\n")).not.toContain("“Access”");
});

describe("who does the work", () => {
  const bot = cases(({ chance }) => {
    const robot = chance() < 0.4, who = robot ? "Assist Bot" : ["Ann", "Ben", "Cleo"][Math.floor(chance() * 3)], again = chance() < (robot ? 0.25 : 0.05);
    return [[0, 0, "Desk"], [2, robot ? 0.01 : 1 + chance(), who], ...(again ? [[3, 1, "Customer"], [2, 1, "Ann"]] as [number, number, string][] : []), [4, 2, "Desk"]];
  });
  const log = wholly(logCasesSlices(bot, NAMES)), people = ["Desk", "Assist Bot", "Ann", "Ben", "Cleo", "Customer"];
  it("tells of a robot whose work comes back", () => {
    const found = wholly(handsNextSlices(log.table, log.running, new Set(["assist bot"]), new Set(["assist bot"])));
    expect(found.map((item) => plainText(handsNextSentence(item, people, NAMES)))).toEqual([expect.stringMatching(/^After “Resolved” “Reopened” comes next more often where it is done by Assist Bot \(2\d% of the times\) than by the others \(\d%\)\.$/)]);
    // As one from outside it is not held against the staff.
    expect(wholly(handsNextSlices(log.table, log.running, new Set(["assist bot"])))).toEqual([]);
  });
  it("does not blame the time for what the robot does", () => {
    expect(wholly(lateOutcomeSlices(log, null, calendarSeconds))).toEqual([]);
  });
  it("tells of the one who sends work back, not of the others who do not", () => {
    const sent = wholly(logCasesSlices(cases(({ chance }) => { const at = Math.floor(chance() * 4), back = chance() < (at === 0 ? 0.33 : at === 1 ? 0.1 : 0.06); return [[0, 0, "Desk"], [2, 1, ["Vogt", "Brandt", "Meier", "Yildiz"][at]], ...(back ? [[3, 1, "Desk"], [2, 1, "Meier"]] as [number, number, string][] : []), [4, 1, "Desk"]]; }), NAMES));
    const found = wholly(handsNextSlices(sent.table, sent.running, new Set()));
    expect(found.filter(({ step }) => step === 2).map(({ then, people: who }) => [then, who.map(({ name }) => name)])).toEqual([[3, ["vogt"]]]);
  });
  it("calls nobody slow for what a night or a weekend adds by chance", () => {
    let slow = 0;
    for (let run = 0; run < 12; run++) {
      const chance = dealer(100 + run), waited = (at: number, hours: number) => { let left = hours * HOUR; for (;;) { const day = new Date(at), closing = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), 17); if (day.getUTCDay() % 6 === 0 || at >= closing) at = closing + 15 * HOUR; else if (at + left > closing) { left -= closing - at; at = closing + 15 * HOUR; } else return at + left; } };
      const dealt = Array.from({ length: 400 }, (_, i) => { let at = waited(START + Math.floor(i / 2) * DAY, chance() * 8); return { case_id: `${i}`, attributes: {}, events: [0, 2, 4].map((activity, place) => { if (place) at = waited(at, -6 * Math.log(chance() * chance())); return { activity, resource: ["Ann", "Ben", "Cleo", "Dan"][Math.floor(chance() * 4)], timestamp: new Date(at).toISOString(), attributes: {} }; }) }; }) as unknown as Trace[];
      slow += wholly(resourceWaitSlices(wholly(logCasesSlices(dealt, NAMES)), calendarSeconds))!.slow.length ? 1 : 0;
    }
    expect(slow).toBeLessThanOrEqual(1);
  });
});

describe("the resource of a table", () => {
  const rows = (who: readonly string[]) => Array.from({ length: 80 }, (_, i) => [`V-${Math.floor(i / 4)}`, ["Bedarf gemeldet", "Vergabe geprüft", "Angebote gewertet", "Zuschlag erteilt"][i % 4], `0${1 + i % 4}.0${1 + Math.floor(i / 4) % 9}.2025 08:16`, who[(i * 7 + Math.floor(i / 4)) % who.length]]);
  const names = ["Vergabenummer", "Vorgang", "Zeitpunkt", "Bearbeitung"];
  it("is “Bearbeitung” where that names who did it, not where it says how far the work is", () => {
    expect(guessCsvRoles(names, rows(["Vogt", "Meier", "Fachamt", "Dr. Kern"])).resourceColumn).toBe("Bearbeitung");
    expect(guessCsvRoles(names, rows(["offen", "in Bearbeitung", "erledigt"])).resourceColumn).toBeUndefined();
  });
  it("can be chosen from the page that lacks it", () => {
    const page = (onChooseColumns?: () => void) => renderToStaticMarkup(createElement(Resources, { data: { dataset: "a.csv", trace_count: 0, event_count: 0, activities: [], edges: [], variants: [], resources: { resources: [] }, traces: [] } as unknown as MineraExport, onChooseColumns }));
    expect(page(() => {})).toContain("Choose the resource column");
    expect(page()).not.toContain("Choose the resource column");
  });
});

it("tells times in whole days apart, though most take the same", () => {
  // Every third takes a day, the others six: the median itself, which none is above.
  const all = Float64Array.from({ length: 120 }, (_, i) => i < 40 ? DAY / 1000 : 6 * DAY / 1000);
  expect(compareMedians(all, all.slice(0, 40))).toMatchObject({ median: 86400, othersMedian: 6 * 86400 });
  expect(compareMedians(all, all.slice(35, 65))).toBeNull();
});

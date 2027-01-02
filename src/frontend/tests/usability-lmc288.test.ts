// Round LM-C288: who of the late cases' kind is late, waits of one kind at hours when nobody else comes, what is told of those with "no", and lines in short that give way.
import { describe, expect, it } from "vitest";
import { guessCsvRoles } from "../src/csv-column-guess";
import { plainText } from "../src/log-parts";
import { inShort, reportSections, type ReportSection } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import type { MineraExport, Trace } from "../src/types";
/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2025, 0, 6), END = Date.UTC(2025, 11, 14);
const iso = (time: number) => new Date(time).toISOString();

interface Step { step: number; at: number; who?: string }
const trace = (id: number, steps: readonly Step[], attributes: Record<string, string> = {}) => ({ case_id: `C${id}`, attributes: {}, events: [...steps].sort((a, b) => a.at - b.at).map(({ step, at, who }) => ({ activity: step, resource: who ?? null, timestamp: iso(at), attributes })) }) as unknown as Trace;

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
  const data = { dataset: "log", activities: names.map((name, at) => ({ name, count: counts[at][0], start_count: counts[at][1], end_count: counts[at][2] })), edges: [...edges.values()], trace_count: traces.length, event_count: traces.reduce((all, { events }) => all + events.length, 0), variants: [...variants.values()].sort((a, b) => b.count - a.count), resources: { resources: [...new Set(traces.flatMap(({ events }) => events.flatMap(({ resource }) => resource ? [resource] : [])))].map((name) => ({ name, event_count: 100 })) } } as unknown as MineraExport;
  return wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never));
}
const linesOf = (sections: readonly ReportSection[]) => [...new Set(sections.flatMap(({ blocks }) => blocks.flatMap((block) => block.kind === "list" ? block.items.map((item) => plainText(item)) : block.kind === "text" ? [plainText(block.text)] : [])))];
/** All lines the report has of a log, each once. */
const report = (names: readonly string[], traces: readonly Trace[]) => linesOf(reportSections(foundIn(names, traces)));

type Made = { steps: [string, number, string?][]; more: Record<string, string> };
const until = (names: readonly string[], cases: readonly Made[], end = END) => cases.flatMap(({ steps, more }, id) => { const own = steps.filter(([, at]) => at <= end).map(([name, at, who]) => ({ step: names.indexOf(name), at, who })); return own.length ? [trace(id, own, more)] : []; });

/** Around `middle`, now and then far longer, as waits are. */
const wait = (middle: number, luck: () => number, wide = 0.4) => middle * Math.exp(wide * Math.sqrt(-2 * Math.log(luck())) * Math.cos(2 * Math.PI * luck()));
const pick = <T,>(list: readonly T[], luck: () => number) => list[Math.floor(list.length * luck())];
const inBrief = (names: readonly string[], cases: readonly Made[]) => inShort(foundIn(names, until(names, cases))).shown.map(({ text, cases: kept }) => ({ line: plainText(text), kept }));

describe("round LM-C288: who of the kind that is late most often", () => {
  const NAMES = ["Registered", "Complete", "Burial", "Billed"];
  const burials = (share: (place: string) => number) => {
    const luck = dice(101), cases: Made[] = [];
    for (let id = 0; id < 2300; id++) {
      const start = START + luck() * 330 * DAY, coffin = luck() < 0.22, place = pick(["North", "South", "Wood", "Old"], luck), due = Math.floor(start / DAY + (coffin ? 10 : 42)) * DAY, buried = coffin ? luck() < share(place) ? due + (1 + 4 * luck()) * DAY : due - 3 * luck() * DAY : start + (14 + 24 * luck()) * DAY;
      cases.push({ steps: [["Registered", start], ["Complete", start + luck() * DAY], ["Burial", buried], ["Billed", buried + wait(40, luck) * DAY]], more: { Kind: coffin ? "Coffin" : pick(["Urn", "Tree"], luck), Cemetery: place, "Burial due": iso(due).slice(0, 10) } });
    }
    return inBrief(NAMES, cases);
  };
  const told = (lines: ReturnType<typeof burials>) => lines.find(({ line }) => /by their “?Burial due/.test(line))!;
  it("is named, with how it is elsewhere", () => expect(told(burials((place) => place === "South" ? 0.38 : 0.09)).line).toMatch(/With Kind “Coffin” 1\d% are late, with the others 0%\. Among them it is above all those with Cemetery “South”: [34]\d%, the rest \d%\./));
  it("and nowhere where they are late alike", () => { const { line } = told(burials(() => 0.17)); expect(line).toMatch(/With Kind “Coffin” 1\d% are late/); expect(line).not.toContain("Among them"); });
  it("and the late ones can be kept from there", () => { const { line, kept } = told(burials(() => 0.17)); expect(line).toContain(`${kept!.count} are late`); });
});

describe("round LM-C288: a wait at hours when one kind of case comes alone", () => {
  const NAMES = ["Checked in", "Seen", "Discharged"];
  const visits = (minutes: (night: boolean) => number) => {
    const luck = dice(103), cases: Made[] = [];
    for (let id = 0; id < 4000; id++) {
      const urgent = luck() < 0.2, day = START + Math.floor(luck() * 340) * DAY, start = urgent ? day + luck() * DAY : day + (8 + 10 * luck()) * HOUR, hour = new Date(start).getUTCHours(), night = urgent && (hour >= 20 || hour < 7), seen = start + wait(minutes(night), luck) * 60_000;
      cases.push({ steps: [["Checked in", start], ["Seen", seen], ["Discharged", seen + wait(20, luck) * 60_000]], more: { Type: urgent ? "Emergency" : pick(["Check-up", "Dental"], luck), Pet: pick(["Dog", "Cat"], luck) } });
    }
    return report(NAMES, until(NAMES, cases)).filter((line) => /Emergency/.test(line) && /(?:between|from) .*(?:19|20|21):00/.test(line)).join("\n");
  };
  it("is told of that kind", () => expect(visits((night) => night ? 80 : 12)).toMatch(/“Seen”/));
  it("and not where it is no longer then", () => expect(visits(() => 12)).toBe(""));
});

describe("round LM-C288: a step done on some days of the week", () => {
  const NAMES = ["Billed", "Reminded", "Paid"];
  /** Bills go out on any working day; a reminder goes out on the next Monday or Thursday from `days` later on. */
  const bills = (days: number) => {
    const luck = dice(107), cases: Made[] = [];
    for (let id = 0; id < 1800; id++) {
      let day = Math.floor(luck() * 300); while (new Date(START + day * DAY).getUTCDay() % 6 === 0) day++;
      let to = day + days; while (![1, 4].includes(new Date(START + to * DAY).getUTCDay())) to++;
      const start = START + day * DAY + 9 * HOUR, reminded = START + to * DAY + 10 * HOUR;
      cases.push({ steps: [["Billed", start], ["Reminded", reminded], ["Paid", reminded + wait(9, luck) * DAY]], more: { Customer: pick(["Private", "Firm"], luck) } });
    }
    return report(NAMES, until(NAMES, cases)).filter((line) => /“Reminded”.*Mondays and Thursdays only/.test(line)).join("\n");
  };
  it("is what cases wait for", () => expect(bills(1)).toMatch(/typically wait/));
  it("not where they wait five weeks whatever the day", () => expect(bills(35)).toBe(""));
});

describe("round LM-C288: what comes of cases", () => {
  it("is told of those with “no” where it is theirs, though they are the more", () => {
    const luck = dice(109), names = ["Billed", "Reminded", "Paid"], cases: Made[] = [];
    for (let id = 0; id < 1500; id++) {
      const start = START + luck() * 280 * DAY, plan = luck() < 0.33, reminded = luck() < (plan ? 0.05 : 0.24), paid = start + (reminded ? 40 : wait(14, luck)) * DAY;
      cases.push({ steps: [["Billed", start], ...(reminded ? [["Reminded", start + 31 * DAY] as [string, number]] : []), ["Paid", paid]], more: { "Savings plan": plan ? "yes" : "no", Office: pick(["A", "B", "C"], luck) } });
    }
    expect(report(names, until(names, cases)).filter((line) => /Savings plan/.test(line) && /“Reminded”/.test(line)).join("\n")).toMatch(/“no”.*2\d%.*go through “Reminded”, \d% of the/);
  });
  const tests = (again: (few: boolean) => number) => {
    const luck = dice(113), names = ["Booked", "Tested", "Failed", "Retest booked", "Passed", "Licence sent", "Not attended"], cases: Made[] = [];
    for (let id = 0; id < 5200; id++) {
      const start = START + luck() * 340 * DAY, lessons = Math.max(2, Math.round(wait(33, luck, 0.45))), few = lessons < 20, tested = start + wait(35, luck) * DAY, steps: Made["steps"] = [["Booked", start]];
      if (luck() < 0.05) steps.push(["Not attended", tested]);
      else if (luck() < (few ? 0.75 : 0.43)) { steps.push(["Tested", tested], ["Failed", tested + HOUR]); if (luck() < again(few)) steps.push(["Retest booked", tested + wait(12, luck) * DAY]); }
      else steps.push(["Tested", tested], ["Passed", tested + HOUR], ["Licence sent", tested + wait(5, luck) * DAY]);
      cases.push({ steps, more: { Lessons: String(lessons), Centre: pick(["Kew", "Harrow"], luck) } });
    }
    return report(names, until(names, cases)).filter((line) => /Lessons (?:of|under)/.test(line) && /“(?:Failed|Retest booked)”/.test(line)).join("\n");
  };
  it("is the step and not the end that follows it as often with all", () => { const lines = tests(() => 0.7); expect(lines).toMatch(/[67]\d% .*go through “Failed”, (?:3|4)\d% of the/); expect(lines).not.toMatch(/end with “Retest booked”/); });
  it("and the end where that is more of them besides", () => { const lines = tests((few) => few ? 0.8 : 0.6); expect(lines).toMatch(/end with “Retest booked”/); });
});

describe("round LM-C288: what a car runs on", () => {
  const cars = (column: string) => {
    const luck = dice(127), names = ["Received", "Papers", "Drained", "Crushed"], cases: Made[] = [];
    for (let id = 0; id < 3600; id++) {
      const start = START + luck() * 320 * DAY, runs = pick(["Essence", "Essence", "Diesel", "Diesel", "Électrique"], luck), site = pick(["Lyon", "Dijon", "Nancy"], luck), papers = start + wait(4, luck) * HOUR, drained = papers + wait(runs === "Électrique" && site === "Lyon" ? 9 : 2, luck) * DAY;
      cases.push({ steps: [["Received", start], ["Papers", papers], ["Drained", drained], ["Crushed", drained + wait(3, luck) * DAY]], more: { [column]: runs, Site: site } });
    }
    return report(names, until(names, cases)).join("\n");
  };
  it("is no result of the work, so what keeps them waiting at one site is told", () => expect(cars("Énergie")).toMatch(/Site “Lyon” and Énergie “Électrique” typically wait [789](?:\.\d)? days from “Papers” to “Drained”; with only one of the two it is/));
});

describe("round LM-C288: in short", () => {
  // Repairs with more amiss than has a place in short: a site that waits, a make that is refused, a mechanic whose work is done twice, owners who take their time, parts that come late since August.
  const repairs = () => {
    const luck = dice(131), names = ["Received", "Checked", "Estimate sent", "Agreed", "Part ordered", "Part in", "Repaired", "Tested", "Sent", "Refused"], cases: Made[] = [];
    for (let id = 0; id < 4000; id++) {
      const start = START + luck() * 335 * DAY, make = pick(["Aster", "Borea", "Corvo", "Delta"], luck), site = pick(["North", "South", "East"], luck), owner = pick(["Firm", "Private", "Private"], luck), by = pick(["Dov", "Eli", "Fay"], luck);
      let at = start + wait(1, luck) * DAY; const steps: Made["steps"] = [["Received", start, "Desk"], ["Checked", at, pick(["Ann", "Ben", "Cyd"], luck)]]; const then = (step: string, days: number, who: string) => { at += wait(days, luck) * DAY; steps.push([step, at, who]); };
      then("Estimate sent", 1, "Desk");
      if (luck() < (make === "Aster" ? 0.4 : 0.06)) then("Refused", 3, "Desk");
      else {
        then("Agreed", owner === "Firm" ? 9 : 2, "Desk");
        if (luck() < (site === "North" ? 0.75 : 0.3)) { then("Part ordered", 0.3, "Desk"); then("Part in", at > Date.UTC(2025, 7, 1) ? 12 : 4, "Store"); }
        then("Repaired", 2, by); then("Tested", 1, "Tess"); if (luck() < (by === "Dov" ? 0.3 : 0.05)) { then("Repaired", 1, by); then("Tested", 1, "Tess"); }
        then("Sent", site === "East" ? 8 : 1.5, "Desk");
      }
      cases.push({ steps, more: { Make: make, Site: site, Owner: owner } });
    }
    return inBrief(names, cases).map(({ line }) => line);
  };
  it("how many do a step more than once gives way to whose cases differ, which has a line more beside the usual path", () => {
    const lines = repairs(); expect(lines).toHaveLength(7);
    expect(lines.join("\n")).toMatch(/Cases with Site “East” typically wait \d(?:\.\d)? days from “Tested” to “Sent”/); expect(lines.join("\n")).toMatch(/take the most common path/); expect(lines.join("\n")).not.toMatch(/do a step more than once/);
  });
});

describe("round LM-C288: who did each step of a scrapyard's cars", () => {
  const HEADER = ["N° VHU", "Énergie", "Site", "Apporté par", "Étape", "Horodatage", "Opérateur"];
  const rows = Array.from({ length: 60 }, (_, car) => ["Réception", "Contrôle des papiers", "Dépollué", "Compacté"].map((step, at) => [`VHU-${1000 + car}`, ["Essence", "Diesel"][car % 2], ["Lyon", "Dijon"][car % 3 % 2], ["Assurance", "Particulier", "Fourrière"][car % 3], step, `${String(1 + car % 27).padStart(2, "0")}/0${2 + at}/2025 1${at}:${10 + car % 49}`, ["Accueil", "Accueil", ["Garnier", "Lopez"][car % 2], "Presse"][at]])).flat();
  it("is the operator, not who brought the car", () => { expect(guessCsvRoles(HEADER, rows)).toMatchObject({ caseColumn: "N° VHU", activityColumn: "Étape", resourceColumn: "Opérateur" }); });
});

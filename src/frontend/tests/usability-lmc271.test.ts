// Round LM-C271: what else is asked of a time sheet: how much is billable and whose hours are not, weeks without entries, what was booked against
// a budget or an estimate; no lines about a process where there is none; and Harvest's export read by project.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { bookedSheets, bookedSlices, noProcess } from "../src/booked-hours";
import { BookedHours } from "../src/components/BookedHours";
import { durationColumn } from "../src/csv-durations";
import { bookedOn } from "../src/csv-each-row";
import { casesOfLogSlices } from "../src/flat-cases";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { inShort } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import { calendarSeconds } from "../src/timing-overview";
import type { MineraExport, Trace } from "../src/types";

/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const DAY = 24 * 3_600_000, MONDAY = Date.UTC(2025, 0, 6), NAMES = ["Design", "Call", "Testing", "Review"], PEOPLE = ["Mia Roth", "Ben Ott", "Zoe Lang", "Tom Eck"];

interface Entry { project: string; day: number; who: string; step: number; more: Record<string, string> }
const log = (entries: readonly Entry[]) => {
  const cases = new Map<string, Entry[]>();
  for (const entry of entries) { const own = cases.get(entry.project); if (own) own.push(entry); else cases.set(entry.project, [entry]); }
  return [...cases].map(([id, own]) => ({ case_id: id, attributes: {}, events: own.map(({ day, who, step, more }) => ({ activity: step, resource: who, timestamp: new Date(MONDAY + day * DAY).toISOString(), attributes: more })) })) as unknown as Trace[];
};
const add = (traces: readonly Trace[]) => wholly(bookedSlices(wholly(casesOfLogSlices(traces, NAMES)), UTC_CLOCK, calendarSeconds))!;

/** What "In short" shows of a log. */
function said(traces: readonly Trace[]): { shown: string[]; pictures: string[] } {
  const counts = NAMES.map(() => [0, 0, 0]), edges = new Map<string, { source: number; target: number; count: number }>();
  for (const { events } of traces) events.forEach(({ activity }, at) => {
    const step = activity as unknown as number;
    counts[step][0]++; if (!at) counts[step][1]++; if (at === events.length - 1) { counts[step][2]++; return; }
    const next = events[at + 1].activity as unknown as number, edge = edges.get(`${step},${next}`);
    if (edge) edge.count++; else edges.set(`${step},${next}`, { source: step, target: next, count: 1 });
  });
  const data = { dataset: "log", activities: NAMES.map((name, at) => ({ name, count: counts[at][0], start_count: counts[at][1], end_count: counts[at][2] })), edges: [...edges.values()], trace_count: traces.length, event_count: traces.reduce((all, { events }) => all + events.length, 0),
    variants: traces.map(({ events }) => ({ count: 1, activities: events.map(({ activity }) => activity) })), resources: { resources: [] } } as unknown as MineraExport;
  const found = wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never)), short = inShort(found);
  return { pictures: found.workPictures.map(({ title }) => title), shown: short.shown.map(({ text }) => plainText(text as never)) };
}

/** A year of an agency: each person has two entries a working day on one of five projects. `away`: who has no entries in which weeks; `billed`: how likely an entry can be billed. */
const PROJECTS = ["ERP rollout", "Shop relaunch", "App v2", "Intranet", "Audit"];
const agency = ({ seed = 11, billed = () => 0.85, away = () => false, more = () => ({}) }: { seed?: number; billed?: (who: string, month: number) => number; away?: (who: string, week: number) => boolean; more?: (project: string, hours: number) => Record<string, string> } = {}) => {
  const draw = dice(seed), entries: Entry[] = [];
  for (let day = 0; day < 350; day++) if (day % 7 < 5) for (const who of PEOPLE) for (let own = 0; own < 2; own++) {
    const project = PROJECTS[Math.floor(5 * draw())], hours = (2 + Math.floor(10 * draw())) / 4, step = Math.floor(4 * draw()), bill = draw() < billed(who, new Date(MONDAY + day * DAY).getUTCMonth());
    if (!away(who, Math.floor(day / 7))) entries.push({ project, day, who, step, more: { Hours: String(hours), "Billable?": bill ? "Yes" : "No", ...more(project, hours) } });
  }
  return entries;
};

describe("round LM-C271: what of a time sheet is billable", () => {
  it("adds up what can be billed, and names whose hours can be least and since when fewer can", () => {
    const entries = agency({ billed: (who, month) => (who === "Ben Ott" ? 0.5 : 0.9) - (month >= 8 ? 0.2 : 0) }), traces = log(entries), booked = add(traces);
    const all = entries.reduce((sum, { more }) => sum + Number(more.Hours), 0), billable = entries.reduce((sum, { more }) => sum + (more["Billable?"] === "Yes" ? Number(more.Hours) : 0), 0);
    expect(booked.measures.map(({ label }) => label)).toEqual(["Hours", "Billable share", "Billable hours"]);
    expect(booked.measures[2].total / 3600).toBeCloseTo(billable, 6);
    const line = said(traces).shown.find((text) => text.includes("billable"));
    expect(line).toMatch(/^\d\d% of the hours are billable: [\d,]+ of [\d,]+\. Of Ben Ott’s it is \d\d%, of the others’ \d\d%\. Since Sep 2025 it is \d\d%, \d\d% before\.$/);
    expect(line).toContain(`${Math.round(100 * billable / all)}% of the hours`);
    const share = bookedSheets(booked)[1];
    expect(share.name).toBe("Billable share by person");
    expect([...share.rows].at(-1)!.at(-1)).toBeCloseTo(billable / all, 6);
  });
  it("names nobody and no month by luck", () => {
    for (let seed = 21; seed < 33; seed++) expect(said(log(agency({ seed }))).shown.find((text) => text.includes("billable"))).toMatch(/^\d\d% of the hours are billable: [\d,]+ of [\d,]+\.$/);
  });
  it("reads a column of the hours that were billed, and still adds up those that were worked", () => {
    const entries = agency().map((entry) => ({ ...entry, more: { "Billed Hours": entry.more["Billable?"] === "Yes" ? entry.more.Hours : "0", Hours: entry.more.Hours } })), booked = add(log(entries));
    expect(booked.column).toBe("Hours");
    expect(booked.measures[2].total / 3600).toBeCloseTo(entries.reduce((sum, { more }) => sum + Number(more["Billed Hours"]), 0), 6);
  });
});

describe("round LM-C271: weeks without entries", () => {
  it("names who has none in weeks in which the others do, and not the weeks nobody works", () => {
    const traces = log(agency({ away: (who, week) => week === 30 || who === "Zoe Lang" && [9, 22, 23, 24].includes(week) })), line = said(traces).shown.find((text) => text.includes("no entries"));
    expect(line).toBe("Zoe Lang has no entries in 4 weeks in which most of the others do (the week of 10 Mar 2025 and 3 weeks from 9 Jun 2025 on).");
    const data = { dataset: "log", activities: NAMES.map((name) => ({ name })), event_count: 2000, trace_count: 5 } as unknown as MineraExport, page = renderToStaticMarkup(createElement(BookedHours, { data, traces, sheet: true }));
    expect(page).toContain("Weeks without entries");
  });
  it("says nothing of a week half the people have none in, nor of who left", () => {
    const line = (away: (who: string, week: number) => boolean) => said(log(agency({ away }))).shown.filter((text) => /no entries|without an entry/.test(text));
    expect(line((who, week) => week === 30 && PEOPLE.indexOf(who) < 2)).toEqual([]);
    expect(line((who, week) => who === "Tom Eck" && week > 25)).toEqual([]);
  });
});

describe("round LM-C271: hours against a budget", () => {
  /** Five projects of about 700 hours each: the first two have less than that. */
  const budgets: Record<string, string> = { "ERP rollout": "500", "Shop relaunch": "600", "App v2": "1000", Intranet: "1200", Audit: "1500" };
  it("tells which projects are over theirs, since when, and offers their cases", () => {
    const entries = agency({ more: (project) => ({ Project: project, "Budget (h)": budgets[project] }) }), booked = add(log(entries)), spent = (name: string) => entries.reduce((sum, { project, more }) => sum + (project === name ? Number(more.Hours) : 0), 0);
    for (const { name, spent: own, budget } of booked.budgets!.lines) { expect(own / 3600).toBeCloseTo(spent(name), 6); expect(budget / 3600).toBe(Number(budgets[name])); }
    let sum = 0;
    const passed = entries.filter(({ project }) => project === "ERP rollout").find(({ more }) => (sum += Number(more.Hours)) > 500)!;
    expect(booked.budgets!.lines.find(({ name }) => name === "ERP rollout")!.since).toBe(MONDAY / DAY + passed.day);
    expect(booked.budgets!.over).toHaveLength(2);
    expect(said(log(entries)).shown.find((text) => text.includes("over their"))).toMatch(/^“ERP rollout” and “Shop relaunch” are over their “Budget \(h\)”: [\d,]+ of 500 hours \(1\d\d%, since \d+ \w+ 2025\) and [\d,]+ of 600 \(1\d\d%, since \d+ \w+ 2025\)\. The other 3 have used \d\d% to \d\d%\.$/);
  });
  it("tells which issues took more than their estimate, and not that small estimates do", () => {
    const draw = dice(5), entries = Array.from({ length: 400 }, (_, id) => { const kind = id % 4 ? "Story" : "Integration", estimate = [4, 8, 16][id % 3], times = (kind === "Integration" ? 1.3 : 0.6) + 0.3 * draw() + (estimate === 4 ? 0.8 : 0);
      return Array.from({ length: 4 }, (_entry, at): Entry => ({ project: `CORE-${id}`, day: Math.floor(id * 0.6) + at, who: PEOPLE[Math.floor(4 * draw())], step: Math.floor(4 * draw()), more: { Hours: (estimate * times * [0.4, 0.3, 0.2, 0.1][at]).toFixed(2), "Original Estimate": String(estimate), "Issue Type": kind } })); }).flat();
    const { often, of } = add(log(entries)).budgets!;
    expect(of).toBeNull();
    expect(often).toMatchObject({ label: "Issue Type", value: "Integration" });
  });
  it("is not made of a number that is no budget of what was booked", () => {
    const draw = dice(3);
    expect(add(log(agency({ more: () => ({ "Budget (h)": String(1 + Math.floor(900 * draw())) }) }))).budgets ?? null).toBeNull();
  });
});

describe("round LM-C271: entries that follow no order", () => {
  it("are no process: nothing is told of paths, waits and cases still running", () => {
    const traces = log(agency());
    expect(noProcess(traces)).toBe(true);
    expect(said(traces).shown.filter((text) => /path|wait|still running|takes the most work/.test(text))).toEqual([]);
    // Round LM-C275: nor how many of its projects are "in progress".
    expect(said(traces).pictures).toEqual(["Events per week"]);
  });
  it("are one where the work goes from step to step", () => {
    const draw = dice(9), traces = log(Array.from({ length: 200 }, (_, id) => NAMES.map((_name, step): Entry => ({ project: `T-${id}`, day: id + step, who: PEOPLE[Math.floor(4 * draw())], step, more: { Hours: String(1 + step) } }))).flat());
    expect(noProcess(traces)).toBe(false);
  });
});

describe("round LM-C271: opening a time sheet", () => {
  const names = ["Date", "Client", "Project", "Task", "Hours", "Person", "Billable Rate"], rows = Array.from({ length: 60 }, (_, at) => [`2025-01-${String(1 + at % 28).padStart(2, "0")}`, ["Borealis", "Nordwind"][at % 2], PROJECTS[at % 5], NAMES[at % 4], String(1 + at % 3), PEOPLE[at % 4], ["90", "110"][at % 2]]);
  it("takes the project for the case", () => {
    expect(bookedOn(names, rows, ["Task", "Person"])).toBe("Project");
    expect(bookedOn(["Issue Key", ...names], rows.map((row, at) => [`CORE-${at % 20}`, ...row]))).toBe("Issue Key");
  });
  it("leaves a table without hours or people alone", () => {
    expect(bookedOn(names.map((name) => name === "Hours" ? "Room" : name), rows)).toBeUndefined();
    expect(bookedOn(names.map((name) => name === "Person" ? "Colour" : name), rows)).toBeUndefined();
  });
  it("reads the hours of a very long one", () => {
    expect(durationColumn("Hours", Array.from({ length: 300_000 }, (_, at) => String(1 + at % 7)))).toMatchObject({ filled: 300_000, largest: 7 * 3600 });
  });
});

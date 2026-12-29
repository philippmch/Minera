// Round LM-C296: words in the place of a date, tables of intakes and outcomes read together, months that only repeat the row's date, and late steps told as such.
import { describe, expect, it } from "vitest";
import { saysDoneYet } from "../src/case-columns";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { milestoneColumns, milestonePlan, milestoneText, withMilestoneSteps } from "../src/csv-milestones";
import { datesAndWords, namesNoDay, saysMore } from "../src/date-words";
import { askedAlone, withDraft } from "../src/form-draft";
import { plainText } from "../src/log-parts";
import { namesMonths } from "../src/period-values";
import { inShort, reportSections, type ReportSection } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import { stepTablesCsv, stepTablesText } from "../src/step-tables";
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


const short = (names: readonly string[], traces: readonly Trace[]) => inShort(foundIn(names, traces)).shown.map(({ text }) => plainText(text));

describe("round LM-C296: words in the place of a date", () => {
  it("are told from dates, and from words that only say there is none yet", () => {
    expect(["cancelled", "tbc", "w/c 12 May 2025", "Q3"].map(namesNoDay)).toEqual([true, true, true, true]);
    expect(["12/05/2025", "2025-05-12", ""].map(namesNoDay)).toEqual([false, false, false]);
    expect(["cancelled", "tbc", "w/c 12 May 2025", "n/a", "on hold"].map(saysMore)).toEqual([true, false, false, false, true]);
    expect(datesAndWords(["12/05/2025", "13/05/2025", "14/05/2025", "cancelled", "cancelled"])).toBe(true);
    expect(datesAndWords(["12/05/2025", "13/05/2025", "14/05/2025", "ref 7712", "cancelled"])).toBe(false);
    expect(datesAndWords(["12/05/2025", "cancelled", "cancelled", "cancelled"])).toBe(false);
  });
  const names = ["Project", "Team", "Enquiry", "Signed", "Installed"], luck = dice(296), day = (at: number) => iso(at).slice(0, 10);
  const rows = Array.from({ length: 60 }, (_, id) => { const at = START + id * 5 * DAY, lost = luck() < 0.3; return [`P-${100 + id}`, pick(["Red", "Blue"], luck), day(at), lost ? "cancelled" : day(at + 9 * DAY), lost ? "" : luck() < 0.1 ? "tbc" : day(at + 40 * DAY)]; });
  it("leave the column a step, and are kept in a column of their own", () => {
    const columns = milestoneColumns(names, rows)!, steps = columns.dates.filter((date) => date.step).map((date) => date.name);
    expect(steps).toEqual(["Enquiry", "Signed", "Installed"]);
    expect(milestoneText(columns, steps)).toContain("“Signed” says “cancelled”");
    const lines = withMilestoneSteps([names, ...rows].map((row) => row.join(",")).join("\n"), ",", milestonePlan(names, columns, steps)!).split("\n"), header = lines[0].split(",");
    expect(header).toContain("Signed (note)");
    expect(header).not.toContain("Installed (note)");
    const lost = rows.find((row) => row[3] === "cancelled")!, own = lines.filter((line) => line.startsWith(`${lost[0]},`) || line.includes(`,${lost[0]},`) );
    expect(own).toHaveLength(1);
    expect(own[0].split(",")[header.indexOf("Signed (note)")]).toBe("cancelled");
    expect(lines.some((line) => line.includes("tbc"))).toBe(false);
  });
});

describe("round LM-C296: intakes and outcomes of the same animals", () => {
  const luck = dice(2961), kinds = ["Adoption", "Transfer", "Return to Owner"], intakes: string[][] = [], outcomes: string[][] = [];
  for (let id = 0; id < 400; id++) {
    const at = START + id * 12 * HOUR, own = [`A${7000 + id}`, pick(["Bella", "Max", "Luna", ""], luck)], breed = pick(["Beagle", "Boxer", "Poodle"], luck), text = (time: number) => iso(time).slice(0, 16).replace("T", " ");
    intakes.push([...own, text(at), pick(["Stray", "Owner Surrender"], luck), breed, pick(["Intact", "Neutered"], luck)]);
    if (luck() < 0.9) outcomes.push([...own, text(at + (1 + luck() * 20) * DAY), pick(kinds, luck), breed, pick(["Neutered", "Spayed"], luck)]);
    if (id % 12 === 0) { const back = at + 60 * DAY; intakes.push([...own, text(back), "Owner Surrender", breed, "Neutered"]); outcomes.push([...own, text(back + 9 * DAY), pick(kinds, luck), breed, "Neutered"]); }
  }
  const heads = [["Animal ID", "Name", "DateTime", "Intake Type", "Breed", "Sex upon Intake"], ["Animal ID", "Name", "DateTime", "Outcome Type", "Breed", "Sex upon Outcome"]];
  it("are one log whose steps are how each stay ended, with what both files say once", () => {
    const got = stepTablesCsv([{ name: "Animal_Center_Intakes.csv", names: heads[0], rows: intakes }, { name: "Animal_Center_Outcomes.csv", names: heads[1], rows: outcomes }] as never)!;
    const [header, ...lines] = got.parts.join("").trim().split("\n").map((line) => line.replace("\r", "").split(","));
    const step = header.indexOf("Activity");
    expect([...new Set(lines.map((line) => line[step]))].sort()).toEqual(["Intake", ...kinds.map((kind) => `Outcome: ${kind}`).sort()]);
    expect(header.filter((name) => /name/i.test(name))).toEqual(["Name"]);
    expect(header.filter((name) => /breed/i.test(name))).toEqual(["Breed"]);
  });
  it("have their type for a step where a file is opened alone, though a few animals come back", () => {
    const back = outcomes.slice(0, 20).map((row) => [row[0], row[1], row[2].replace("2025", "2026"), row[3], row[4], row[5] === "Spayed" ? "Neutered" : "Spayed"]);
    expect(guessedCsvRoles(heads[1], [...back, ...outcomes])).toMatchObject({ caseColumn: "Animal ID", activityColumn: "Outcome Type", timestampColumn: "DateTime" });
  });
});

describe("round LM-C296: a month that repeats the row's date", () => {
  const texts = (...list: string[]) => ({ values: list.map((value) => ({ value })) });
  it("is told from a season, a year and a sprint", () => {
    for (const list of [["March 2025", "Apr 2025"], ["2025-03", "2025-04"], ["03/2025", "04/2025"], ["Q1 2025", "Q2 2025"], ["KW 12 2025", "KW 13 2025"], ["2025-Q3", "2025-Q4", ""]]) expect(namesMonths(texts(...list))).toBe(true);
    for (const list of [["Summer", "Winter"], ["2019", "2020"], ["March", "April"], ["Sprint 14", "Sprint 15"], ["March 2025", "Unknown to us"], ["March 2025"], ["202", "203"]]) expect(namesMonths(texts(...list))).toBe(false);
  });
  it("makes no cases take longer", () => {
    const luck = dice(77), names = ["Intake", "Released"], month = (at: number) => new Date(at).toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
    const traces = until(names, Array.from({ length: 1500 }, (_, id) => { const at = START + id * 0.225 * DAY; return { steps: [["Intake", at], ["Released", at + wait(at > START + 270 * DAY ? 4 : 12, luck) * DAY]] as [string, number][], more: { MonthYear: month(at), Kind: pick(["Dog", "Cat"], luck) } }; }));
    expect(report(names, traces).filter((line) => line.includes("MonthYear"))).toEqual([]);
  });
});

describe("round LM-C296: late steps", () => {
  const names = ["Signed", "Laptop", "Access", "Welcome"], luck = dice(4242);
  /** Finance get their access eleven days late, after the welcome; `due` false: no due dates are kept. */
  const starters = (due: boolean) => Array.from({ length: 900 }, (_, id) => {
    const at = START + id * 9 * HOUR, department = ["Finance", "Sales", "IT"][id % 3], step = (place: number, planned: number, off: number) => ({ step: place, at: at + (planned + off) * DAY, more: due ? { "Due date": iso(at + planned * DAY).slice(0, 10) } : {} });
    const steps = [step(0, 0, 0), step(1, 5, -1 - luck()), step(2, 10, department === "Finance" ? 10 + 2 * luck() : -2 - luck()), step(3, 15, -0.5 - luck())].sort((a, b) => a.at - b.at);
    return { case_id: `E${id}`, attributes: {}, events: steps.map(({ step: activity, at: time, more }) => ({ activity, resource: null, timestamp: iso(time), attributes: { Department: department, ...more } })) } as unknown as Trace;
  });
  it("are told by how late the late ones are, and not also as steps in another order", () => {
    const lines = short(names, starters(true));
    expect(lines.filter((line) => line.startsWith("“Access” is done after its “Due date” in 33% of the cases, typically by "))).toEqual([expect.stringMatching(/ typically by 1[12](?:\.\d)? days\. With Department “Finance” that is /)]);
    expect(lines.filter((line) => line.includes("before “Access”"))).toEqual([]);
  });
  it("leave the other order to be told where nothing says that they are late", () => expect(short(names, starters(false)).join("\n")).toContain("before “Access”"));
});

describe("round LM-C296: what changed", () => {
  const names = ["Intake", "Adopted", "Put down", "Moved"], CHANGED = START + 180 * DAY;
  /** Since July more cats are put down and fewer adopted. */
  const animals = () => { const luck = dice(963); return until(names, Array.from({ length: 5000 }, (_, id) => {
    const at = START + id * 0.0676 * DAY, kind = pick(["Dog", "Cat"], luck), draw = luck(), since = kind === "Cat" && at > CHANGED, end = draw < (since ? 0.18 : 0.05) ? 2 : draw > (since ? 0.53 : 0.59) ? 3 : 1;
    return { steps: [["Intake", at], [names[end], at + wait(12, luck) * DAY]] as [string, number][], more: { Kind: kind } };
  })); };
  it("has one line for more of one end and fewer of the other", () => {
    const found = foundIn(names, animals()), lines = inShort(found).shown.map(({ text }) => plainText(text)).filter((line) => line.startsWith("Since ") && line.includes("“Cat”"));
    expect(linesOf(reportSections(found)).filter((line) => /^Since .* go through “(?:Adopted|Put down)”/.test(line) && line.includes("Of the other cases"))).toHaveLength(2);
    expect(lines.filter((line) => line.includes("go through “Put down”"))).toHaveLength(1);
    expect(lines.filter((line) => /go through “Adopted”|with “Adopted”/.test(line))).toEqual([]);
  });
  it("has nothing of a value that the latest cases have no time to get", () => {
    const luck = dice(5), traces = until(["Intake", "Adopted", "Moved"], Array.from({ length: 5000 }, (_, id) => {
      const at = START + id * 0.0676 * DAY, adopted = luck() < 0.5, foster = adopted && luck() < 0.2, how = foster ? "Foster" : adopted ? "" : "Partner";
      return { steps: [["Intake", at], [adopted ? "Adopted" : "Moved", at + wait(foster ? 22 : 9, luck, 0.8) * DAY]] as [string, number][], more: { how } };
    }));
    const given = traces.map((one) => ({ ...one, events: one.events.map((event, place) => { const { how, ...rest } = event.attributes as Record<string, string>; return { ...event, attributes: { ...rest, ...(place && how ? { "Outcome Subtype": how } : {}) } }; }) })) as unknown as Trace[];
    expect(report(["Intake", "Adopted", "Moved"], given).filter((line) => /^Since .*Outcome Subtype/.test(line))).toEqual([]);
  });
});

describe("round LM-C296: a second wait beside the longest", () => {
  it("is told where there is room for it", () => {
    const luck = dice(555), names = ["Applied", "Approved", "Installed", "Switched on", "Paid"], traces = until(names, Array.from({ length: 1200 }, (_, id) => {
      const operator = pick(["Nord", "Ost", "Sued", "West"], luck), team = pick(["Blue", "Red", "Green", "White"], luck), times = [0, wait(operator === "Nord" ? 48 : 14, luck), wait(20, luck), wait(team === "Blue" ? 11 : 3, luck), wait(20, luck)];
      let at = START + id * 0.2 * DAY;
      return { steps: names.map((name, place) => [name, at += times[place] * DAY] as [string, number]), more: { Operator: operator, Team: team } };
    }));
    const lines = short(names, traces).join("\n");
    expect(lines).toMatch(/Operator “Nord”.*Approved/);
    expect(lines).toContain("Cases with Team “Blue” typically wait 11");
  });
});

describe("round LM-C296: tasks that are still open", () => {
  it("are told from tasks that failed or were skipped by their column", () => {
    expect(saysDoneYet("Status", ["Done", "Waived", "Open"])).toBe(true);
    expect(saysDoneYet("Status", ["Erledigt", "Offen"])).toBe(true);
    expect(saysDoneYet("Status", ["success", "failed", "skipped"])).toBe(false);
    expect(saysDoneYet("Shop", ["Done", "Open"])).toBe(false);
    expect(saysDoneYet("Status", ["Open", "Shipped"])).toBe(false);
  });
  const names = ["Contract", "Laptop", "Training"], luck = dice(1717), LAST = START + 330 * DAY;
  /** Each task is given out at the start and due after `planned` days; Leeds hands its laptops over late. What is not done by the end of the log stands at its start, without one. */
  const traces = Array.from({ length: 1000 }, (_, id) => {
    const at = START + id * 0.33 * DAY, place = ["Leeds", "Bath", "York", "Hull"][id % 4];
    const steps = [[0, 3, 2], [1, 30, place === "Leeds" ? 35 : 27], [2, 60, 50]].map(([step, planned, took]) => {
      const begun = at + step * DAY, done = begun + (took + luck() * 2) * DAY, open = done > LAST;
      return { step, time: open ? begun : done, attributes: { Location: place, Status: open ? "Open" : "Done", "Due date": iso(begun + planned * DAY).slice(0, 10), ...(open ? {} : { start_timestamp: iso(begun) }) } };
    }).filter(({ time }) => time <= LAST).sort((a, b) => a.time - b.time);
    return { case_id: `E${id}`, attributes: {}, events: steps.map(({ step, time, attributes }) => ({ activity: step, resource: null, timestamp: iso(time), attributes })) } as unknown as Trace;
  });
  it("are no news, and no reason for anything", () => {
    const lines = report(names, traces);
    expect(lines.filter((line) => line.includes("Status “"))).toEqual([]);
    const open = traces.filter(({ events }) => events.some(({ activity, attributes }) => (activity as unknown as number) === 1 && attributes?.Status === "Open")).length;
    expect(open).toBeGreaterThan(60);
    expect(lines.filter((line) => line.startsWith("“Laptop” is done after its “Due date” in 25% of the cases that come to it, typically by "))).toHaveLength(1);
  });
});

describe("round LM-C296: a step kept on the map while the panel holds something unapplied", () => {
  const before = { topVariants: 12 }, now = { topVariants: 12, minLength: 4 };
  it("is applied alone, and what is unapplied stays in the panel", () => {
    const { applied, draft } = askedAlone({ before, now } as never, { ...now, startActivities: ["Check"], startActivitiesPositive: true } as never);
    expect(applied).toEqual({ topVariants: 12, startActivities: ["Check"], startActivitiesPositive: true });
    expect(withDraft(draft, applied).form).toEqual({ topVariants: 12, minLength: 4, startActivities: ["Check"], startActivitiesPositive: true });
  });
  it("takes the place of the same filter set in the panel another way", () => {
    const { applied, draft } = askedAlone({ before, now: { ...before, caseDurationMin: 86_400 } } as never, { ...before, caseDurationMin: 3_600, caseDurationMax: 7_200 } as never);
    expect(applied).toEqual({ topVariants: 12, caseDurationMin: 3_600, caseDurationMax: 7_200 });
    expect(withDraft(draft, applied)).toEqual({ form: applied });
  });
  it("adds to the paths picked in the panel", () => {
    const { applied, draft } = askedAlone({ before: {}, now: { admittedVariantLists: [["A"]], admittedVariantsPositive: false } } as never, { admittedVariantLists: [["A"], ["B"]], admittedVariantsPositive: false } as never);
    expect(applied.admittedVariantLists).toEqual([["B"]]);
    expect(withDraft(draft, applied).form.admittedVariantLists).toEqual([["B"], ["A"]]);
  });
});

describe("round LM-C296: a sheet with a column a step", () => {
  it("says where the steps come from, and where a word instead of a date went", () => {
    const luck = dice(88), day = (at: number) => iso(at).slice(0, 10), rows = Array.from({ length: 80 }, (_, id) => { const at = START + id * 3 * DAY, lost = luck() < 0.25; return [`S${100 + id}`, day(at), lost ? "cancelled" : day(at + 8 * DAY), lost ? "" : day(at + 30 * DAY)]; });
    const paid = rows.filter((row) => row[3]).map((row, id) => [`${900 + id}`, row[0], day(Date.parse(row[3]) + 9 * DAY)]);
    const got = stepTablesCsv([{ name: "Projects", names: ["Project no.", "Enquiry", "Signed", "Installed"], rows }, { name: "Payments", names: ["Payment no.", "Project no.", "Paid on"], rows: paid }] as never)!;
    expect(stepTablesText(got.info)).toContain("Where “Signed” says “cancelled” instead of a date there is no such step; the word is kept in “Signed (note)”.");
    expect(got.parts.join("")).toContain("cancelled");
  });
});

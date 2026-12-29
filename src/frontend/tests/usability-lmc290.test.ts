// Round LM-C290: steps whose names have "plan" or "estimate" in them, sheets of shifts, how late people come after a time of day, and kinds told before numbers.
import { describe, expect, it } from "vitest";
import { deadlineName } from "../src/attribute-breakdown";
import { plannedColumnName } from "../src/csv-column-guess";
import { milestoneColumns, stepNames } from "../src/csv-milestones";
import { plainText } from "../src/log-parts";
import { reportSections, type ReportSection } from "../src/report";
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

const clock = (minutes: number) => { const at = ((Math.round(minutes) % 1440) + 1440) % 1440; return `${String(Math.floor(at / 60)).padStart(2, "0")}:${String(at % 60).padStart(2, "0")}`; };
const between = (from: number, to: number, luck: () => number) => from + Math.floor((to - from + 1) * luck());
const dated = (time: number) => iso(time).slice(0, 10);
/** The steps read of a list, and what is kept as columns. */
const read = (names: readonly string[], row: (id: number, luck: () => number) => string[], rows = 300) => { const luck = dice(311), found = milestoneColumns(names, Array.from({ length: rows }, (_, id) => row(id, luck))); return found && { steps: found.dates.filter(({ step }) => step).map(({ name }) => name), kept: found.dates.filter(({ step }) => !step).map(({ name, why }) => `${name}: ${why}`) }; };

describe("round LM-C290: a list of one row a case has all its steps", () => {
  /** Dates one after the other, some days apart, `*` a day to come; some cases have got only so far. */
  const list = (id: string, columns: string) => {
    const dates = columns.split(", ");
    return read([id, "Kind", ...dates.map((name) => name.replace("*", ""))], (row, luck) => {
      let at = START + between(0, 200, luck) * DAY; const until = luck() < 0.2 ? between(1, dates.length, luck) : dates.length;
      return [`${id[0]}${1000 + row}`, pick(["A", "B", "C"], luck), ...dates.map((name, place) => { if (name.startsWith("*")) return dated(at + 12 * DAY); at += between(1, 14, luck) * DAY; return place > until ? "" : dated(at); })];
    });
  };
  it.each([
    ["Repair No", "Received, Estimate sent, Estimate approved, Parts ordered, Repaired, Collected"],
    ["Application Ref", "Received, Validated, Committee meeting, Planning permission granted, *Decision due"],
    ["Patient ID", "Referred, Assessed, Listed, Transplant date, Discharged"],
    ["Case ID", "Opened, Risk assessment, Care plan agreed, Care plan signed, Closed"],
    ["Permit No", "Applied, Plan check completed, Permit issued, Final inspection"],
    ["Deal ID", "Teaser sent, NDA signed, Due diligence started, Due diligence completed, SPA signed"],
    ["Debt No", "Invoiced, Past due notice sent, Payment plan agreed, Written off"],
    ["Trial ID", "Protocol approved, First patient in, Last patient in, Last patient out, Database lock"],
    ["Book ID", "Manuscript received, Copy-edited, Typeset, Printed"],
    ["Order ID", "Ordered, Planted, Watered, Harvested, *Best before"],
    ["Change ID", "Raised, CAB approved, Schedule published, Implemented, *Scheduled start"],
    ["Bauantrag", "Eingegangen, Bauplan geprüft, Fristverlängerung beantragt, Genehmigt, Fertigstellung, *Liefertermin"],
    ["Aanvraagnr", "Sollicitatie ontvangen, Plan van aanpak ondertekend, Besluit genomen"],
    ["Dossier", "Demande reçue, Plan validé, Travaux terminés, *Échéance"],
    ["Loan ID", "Application received, Credit limit approved, Disbursed, *Maturity date"],
    ["Device ID", "Purchased, Commissioned, Repaired, *Next calibration"],
  ])("%s: %s", (id, columns) => {
    const found = list(id, columns), all = columns.split(", ");
    expect(found?.steps).toEqual(all.filter((name) => !name.startsWith("*"))); expect(found?.kept).toEqual(all.filter((name) => name.startsWith("*")).map((name) => `${name.slice(1)}: plan`));
  });
  it("what is planned is still a plan", () => {
    for (const name of ["Plan Start", "Planned completed", "Plan completion date", "Plan delivery", "Scheduled review", "Estimated delivery", "Estimate delivery date", "Target date", "Target completion", "Planned plan approval", "TargetDate", "Plantermin", "Planbeginn", "Frist", "Liefertermin", "Due date", "Fecha estimada"]) expect([name, plannedColumnName(name)]).toEqual([name, true]);
    for (const name of ["EstimateApprovedAt", "estimate_sent_at", "Implantation", "Pflegeplan erstellt", "Plan of action agreed", "Target achieved", "Deadline extended"]) expect([name, plannedColumnName(name)]).toEqual([name, false]);
    expect(["Payment plan agreed", "Due diligence completed", "Target reached"].filter(deadlineName)).toEqual([]); expect(["Plan end", "Due", "Target date"].filter(deadlineName)).toEqual(["Plan end", "Due", "Target date"]);
  });
  const interviews = (booked: boolean) => read(["Candidate ID", "Role", "Applied", "Interview scheduled", "Interviewed", "Hired"], (row, luck) => { const at = START + between(0, 200, luck) * DAY, met = at + between(6, 20, luck) * DAY; return [`C${1000 + row}`, pick(["A", "B"], luck), dated(at), dated(booked ? at + between(1, 4, luck) * DAY : met), dated(met), dated(met + 5 * DAY)]; });
  it("an interview was scheduled some days before it, or is scheduled for its day", () => { expect(interviews(true)?.steps).toEqual(["Applied", "Interview scheduled", "Interviewed", "Hired"]); expect(interviews(false)?.kept).toEqual(["Interview scheduled: plan"]); });
});

describe("round LM-C290: a sheet of shifts", () => {
  const SHIFTS = ["Shift ID", "Date", "Area", "Shift start", "Shift end", "Checked in", "Break", "Checked out"];
  const shift = (pause: (start: number, luck: () => number) => string) => (id: number, luck: () => number) => { const start = pick([480, 780, 1080, 1320], luck); return [`S${id}`, dated(START + between(0, 80, luck) * DAY), pick(["Bar", "Gate"], luck), clock(start), clock(start + 300), clock(start + between(-20, 30, luck)), pause(start, luck), clock(start + 300 + between(-9, 15, luck))]; };
  it("has the shift's times as its plan and what the people did as its steps", () => expect(read(SHIFTS, shift((start, luck) => clock(start + between(90, 200, luck))))).toEqual({ steps: ["Checked in", "Break", "Checked out"], kept: ["Shift start: plan", "Shift end: plan"] }));
  it("but a break of half an hour is no time of day", () => expect(read([...SHIFTS.slice(0, 7), "Handed over", "Checked out"], (id, luck) => { const row = shift(() => "00:30")(id, luck); return [...row.slice(0, 7), clock(480 + between(0, 9, luck)), row[7]]; })?.steps ?? []).not.toContain("Break"));
  it("and steps that stand in another order than they come stay steps", () => expect(read(["Job ID", "Date", "Arrived", "Called", "Started", "Tested", "Signed", "Left"], (id, luck) => { const at = between(500, 900, luck); return [`J${id}`, dated(START + between(0, 80, luck) * DAY), clock(at), clock(at - 47), clock(at + 11), clock(at + 38), clock(at + 41), clock(at + 52)]; })?.steps).toEqual(["Arrived", "Called", "Started", "Tested", "Signed", "Left"]));
  it("“Checked in” and “Checked out” are two steps, and names lose the word before their day", () => {
    expect(stepNames(["Checked in", "Break", "Checked out"])).toEqual(["Checked in", "Break", "Checked out"]);
    expect(stepNames(["Reserviert am", "Zurückgegeben am", "Schaden festgestellt am"])).toEqual(["Reserviert", "Zurückgegeben", "Schaden festgestellt"]);
    expect([["Validé le", "Payée le"], ["Pagado el", "Enviado el"], ["Ontvangen op", "Verzonden op"], ["Termin am", "Ende am"]].map((names) => stepNames(names).join())).toEqual(["Validé,Payée", "Pagado,Enviado", "Ontvangen,Verzonden", "Termin am,Ende am"]);
  });
});

describe("round LM-C290: after a time of day that was agreed", () => {
  const NAMES = ["Booked", "Arrived", "Called in", "Left"];
  /** Visits at a quarter of an hour, some around midnight, one doctor's running `behind` (minutes); `label`: the column, `off`: whether it has nothing to do with the visit. */
  const visits = (behind: number, label = "Appointment", off = false) => {
    const luck = dice(313), cases: Made[] = [];
    for (let id = 0; id < 1500; id++) {
      const due = START + between(0, 300, luck) * DAY + 15 * 60_000 * between(0, 95, luck), doctor = pick(["Amin", "Bell", "Cole", "Diaz"], luck), called = due + (wait(doctor === "Cole" ? behind : 8, luck) - 3) * 60_000;
      cases.push({ steps: [["Booked", due - wait(9, luck) * DAY], ["Arrived", Math.min(due - between(1, 6, luck) * 60_000, called - 60_000)], ["Called in", called], ["Left", called + 15 * 60_000]], more: { Doctor: doctor, [label]: off ? clock(15 * between(0, 95, luck)) : iso(due).slice(11, 16) } });
    }
    return report(NAMES, until(NAMES, cases)).filter((line) => line.includes(`“${label}”`) && /later than/.test(line)).join("\n");
  };
  it("it is told how many are called in late, and by whom", () => expect(visits(40)).toMatch(/^“Called in” is more than 15 minutes later than “Appointment” in \d+% of the cases, typically by [^.]+(?:\.\d)? (?:minutes|hours)\. With Doctor “Cole” that is (?:8|9)\d%, with the others \d+%/));
  it("by whatever name, as all are on the quarter of an hour", () => expect(visits(40, "Slot")).toMatch(/later than “Slot”/));
  it("not of a time that has nothing to do with the steps", () => expect(visits(40, "Slot", true)).toBe(""));
});

describe("round LM-C290: a kind before a number that picks the same", () => {
  const NAMES = ["Checked in", "Loaded", "Sailed"];
  it("lorries, not a height of 3.5 or more", () => {
    const luck = dice(317), cases: Made[] = [];
    for (let id = 0; id < 9000; id++) {
      const kind = pick([...Array<string>(7).fill("Car"), "Van", "Van", "Lorry", "Lorry", "Lorry", "Camper"], luck), night = luck() < 0.25, high = { Car: 1.6, Van: 2.4, Lorry: 3.9, Camper: 3 }[kind]! * (0.9 + 0.2 * luck()), start = START + luck() * 330 * DAY, loaded = start + wait(night && high >= 3.52 ? 95 : 25, luck, 0.3) * 60_000;
      cases.push({ steps: [["Checked in", start], ["Loaded", loaded], ["Sailed", loaded + 10 * 60_000]], more: { "Height (m)": high.toFixed(2), "Vehicle type": kind, Sailing: night ? "Night" : pick(["Morning", "Noon", "Evening"], luck) } });
    }
    const lines = report(NAMES, until(NAMES, cases)).filter((line) => /Lorry|Height/.test(line) && /Night/.test(line)).join("\n");
    expect(lines).toMatch(/Vehicle type “Lorry”/); expect(lines).not.toMatch(/Height/);
  });
});

// Round LM-C187: the stage a case began at, and cases whose last step still runs.
import { describe, expect, it } from "vitest";
import { calendarSeconds } from "../src/calendar-seconds";
import { endGrouping, groupingSlices } from "../src/case-groups";
import { runningCaseSlices } from "../src/case-target";
import { fileWithFirstStages, firstStagesText, wentOnTo, writtenLike } from "../src/csv-first-stages";
import { guessCsvRoles } from "../src/csv-column-guess";
import { csvHeaderNames, csvRecords } from "../src/app-logic";
import { attributeBreakdowns, numberOrClock, restatesSpan } from "../src/attribute-breakdown";
import { standingSlices, standingWords } from "../src/case-worth";
import { flatCaseSlices } from "../src/flat-cases";
import { caseEndings, caseEndWords } from "../src/open-cases";
import { readiedTable } from "../src/readied-table";
import { groupOverview } from "../src/group-overview";
import { endBoardSlices } from "../src/how-they-end";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { inShort } from "../src/report";
import { logCasesSlices } from "../src/over-time";
import { reportFindingSlices } from "../src/report-findings";
import { longDuration } from "../src/timing-overview";
import { wholly } from "../src/slices";
import type { MineraExport, Trace } from "../src/types";

const randomly = (seed: number) => () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const DAY = 24 * 60, written = (minutes: number) => new Date(Date.UTC(2026, 2, 2) + Math.round(minutes) * 60_000).toISOString().slice(0, 16).replace("T", " ");

/** Moves of 40 candidates: [id, from, to, when, who, created]. */
function moves(): string[][] {
  const next = randomly(11), rows: string[][] = [];
  for (let index = 0; index < 40; index++) {
    let at = next() * 100 * DAY, stage = "Applied";
    const id = `C${100 + index}`, created = written(at);
    const go = (to: string) => { at += 60 + next() * 5 * DAY; rows.push([id, stage, to, written(at), next() < 0.5 ? "Maya" : "Tom", created]); stage = to; };
    if (next() < 0.4) { go("Rejected"); continue; }
    go("Interview");
    if (next() < 0.5) go("Rejected"); else { go("Offer"); go("Hired"); }
  }
  return rows.sort((a, b) => a[3]! < b[3]! ? -1 : 1);
}
const NAMES = ["Candidate ID", "From stage", "To stage", "Moved at", "Moved by", "Created"], COLUMNS = { id: "Candidate ID", step: "To stage", time: "Moved at", who: "Moved by" };
const tableOf = (names: readonly string[], rows: readonly string[][]) => new File([`${[names, ...rows].map((row) => row.join(",")).join("\n")}\n`], "moves.csv", { type: "text/csv" });
const rowsOf = async (file: File) => csvRecords(await file.text(), false, Infinity).map((record) => csvHeaderNames(record, ","));
const without = (rows: string[][], column: number) => rows.map((row) => row.filter((_, at) => at !== column));
const pathOf = (rows: string[][], id: string) => rows.filter((row) => row[0] === id).map((row) => row[2]);

describe("round LM-C187: the stage each case began at", () => {
  it("puts it in at the date the case was created", async () => {
    const rows = moves(), file = (await fileWithFirstStages(tableOf(NAMES, rows), ",", COLUMNS, rows))!, [, ...own] = await rowsOf(file);
    expect(own).toHaveLength(rows.length + 40);
    const first = own.filter((row) => row[2] === "Applied");
    expect(first).toHaveLength(40);
    // When the case was created, left from nowhere, and moved by nobody.
    expect(first.every((row) => row[3] === row[5] && row[1] === "" && row[4] === "")).toBe(true);
    expect(firstStagesText(file)).toBe("40 cases begin with the stage their first move left (“From stage”), such as “Applied”. They came to it at “Created”.");
    // Opened again from a download, nothing more is put in.
    expect(await fileWithFirstStages(new File([await file.text()], "again.csv"), ",", COLUMNS, own)).toBeNull();
  });

  it("puts it at the first move where nothing says since when, whichever way the rows run", async () => {
    const rows = without(moves(), 5), names = NAMES.slice(0, 5), up = (await fileWithFirstStages(tableOf(names, rows), ",", COLUMNS, rows))!, turned = [...rows].reverse(), down = (await fileWithFirstStages(tableOf(names, turned), ",", COLUMNS, turned))!;
    const id = rows[0]![0]!, path = ["Applied", ...pathOf(rows, id)];
    expect(pathOf(await rowsOf(up), id)).toEqual(path);
    expect(pathOf(await rowsOf(down), id)).toEqual([...path].reverse());
    expect(firstStagesText(up)).toContain("The file does not say since when they were there, so that step stands at the time of the first move.");
  });

  it("leaves a table alone whose rows do not follow on from each other, or that has the first stage", async () => {
    const rows = moves(), next = randomly(2);
    const mixed = rows.map((row) => [row[0]!, ["Applied", "Interview", "Offer", "Rejected"][Math.floor(next() * 4)]!, ...row.slice(2)]);
    expect(await fileWithFirstStages(tableOf(NAMES, mixed), ",", COLUMNS, mixed)).toBeNull();
    const seen = new Set<string>(), begun = rows.flatMap((row) => { if (seen.has(row[0]!)) return [row]; seen.add(row[0]!); return [[row[0]!, "", "Applied", row[5]!, "", row[5]!], row]; });
    expect(await fileWithFirstStages(tableOf(NAMES, begun), ",", COLUMNS, begun)).toBeNull();
  });

  it("does so as the table opens", async () => {
    const rows = moves(), file = tableOf(NAMES, rows), text = await file.text();
    const table = await readiedTable({ file, picked: file, options: { caseColumn: "Candidate ID", activityColumn: "To stage", timestampColumn: "Moved at", resourceColumn: "Moved by" }, miningOptions: undefined, header: text.split("\n")[0]!, sample: text, delimiter: ",", joinSteps: true });
    expect(firstStagesText(table!.file)).toContain("40 cases begin with");
  });

  it("writes a date as the log's times are written", () => {
    expect(writtenLike("01/05/2026", "03/14/2026 2:10 PM", false)).toBe("01/05/2026 12:00 AM");
    expect(writtenLike("05.01.2026", "14.03.2026 14:10", true)).toBe("05.01.2026 00:00");
    expect(writtenLike("5 Jan 2026", "14 Mar 2026", true)).toBe("5 Jan 2026");
    expect(writtenLike("01/05/2026", "2026-03-14 14:10:00", false)).toBe("2026-01-05 00:00:00");
    expect(writtenLike("01/05/2026", "2026-03-14T14:10:00+01:00", false)).toBeNull();
  });

  it("takes the stage a move went to as the step, by the rows alone", () => {
    const next = randomly(7), names = ["Nº sinistro", "Estado anterior", "Estado novo", "Data", "Utilizador"], rows = Array.from({ length: 60 }, (_, index) => {
      let at = index * 200;
      const path = ["Aberto", "Em análise", ...(next() < 0.3 ? ["Documentos pedidos", "Em análise"] : []), next() < 0.8 ? "Aprovado" : "Recusado", "Pago"];
      return path.slice(1).map((stage, place) => [`SIN-${2000 + index}`, path[place]!, stage, written(at += 600 + next() * 4 * DAY), stage === "Pago" ? "Tesouraria" : ["João Reis", "Ana Melo"][index % 2]!]);
    }).flat();
    expect(guessCsvRoles(names, rows).activityColumn).toBe("Estado novo");
    expect(wentOnTo(names, rows, "Estado anterior", "Nº sinistro", "Data")).toBe("Estado novo");
    expect(wentOnTo(names, rows, "Estado novo", "Nº sinistro", "Data")).toBeUndefined();
  });
});

const STEPS = ["Emergency", "Surgery", "Ward", "Discharged"], HOUR = 3_600_000, iso = (hours: number) => new Date(Date.UTC(2026, 0, 1) + hours * HOUR).toISOString();
/** 200 patients, one after the other: emergency, a surgery for some, the ward, where the last eight still are; `bare` leaves out starts at random. */
function patients({ lifecycle = false, discharged = false, bare = 0 } = {}): Trace[] {
  const next = randomly(5);
  return Array.from({ length: 200 }, (_, index) => {
    const events: object[] = [];
    let at = index * 10;
    const stay = (activity: number, hours: number, open = false) => {
      if (lifecycle) { events.push({ activity, timestamp: iso(at), lifecycle: "start" }); if (!open) events.push({ activity, timestamp: iso(at + hours), lifecycle: "complete" }); }
      else events.push({ activity, timestamp: iso(open ? at : at + hours), attributes: open || next() < bare ? {} : { Aufnahme: iso(at) } });
      at += hours + 0.5;
    };
    stay(0, 2 + next() * 3);
    if (next() < 0.4) stay(1, 1 + next() * 4);
    stay(2, 20 + next() * 60, index >= 192);
    if (discharged && index < 192) events.push({ activity: 3, timestamp: iso(at), attributes: {} });
    return { case_id: `P${index}`, attributes: {}, events };
  }) as unknown as Trace[];
}
const LAST = Array.from({ length: 8 }, (_, index) => `P${192 + index}`);

describe("round LM-C187: a case whose last step still runs is not over", () => {
  it.each([["a start column", {}], ["start and complete events", { lifecycle: true }]])("told from %s", (_, how) => {
    const traces = patients(how), { open, stopped } = caseEndings(traces, STEPS);
    expect(open?.end?.ids).toEqual(LAST);
    expect(open?.end?.unended).toEqual([{ activity: 2, name: "Ward", cases: 8 }]);
    expect(open?.end?.steps).toEqual([]);
    expect(stopped).toBeNull();
    expect(caseEndWords(traces, STEPS, { open, stopped }).get("P199")?.ends).toBe("probably still running at the log's end");
  });

  it("and so everywhere cases are counted by how they end", () => {
    const table = wholly(flatCaseSlices(patients(), STEPS)), running = wholly(runningCaseSlices(table));
    expect(table.ids.filter((_, index) => running[index])).toEqual(LAST);
  });

  it("but not a moment that never has two times, nor starts nobody wrote down", () => {
    expect(caseEndings(patients({ discharged: true }).slice(0, 192), STEPS).open?.end?.unended).toBeUndefined();
    expect(caseEndings(patients({ bare: 0.2 }).slice(0, 192), STEPS).open?.end?.unended).toBeUndefined();
  });

  it("nor a step begun so long ago that it was more likely never closed", () => {
    const traces = patients(), first = traces[0] as unknown as { events: { attributes: object }[] };
    first.events.at(-1)!.attributes = {};
    expect(caseEndings(traces, STEPS).open?.end?.ids).toEqual(LAST);
  });
});

type Step = readonly [activity: number, at: number, start?: number];
const caseOf = (id: number, attributes: Record<string, string>, steps: readonly Step[]) => ({ case_id: `C${id}`, attributes, events: steps.map(([activity, at, start]) => ({ activity, timestamp: iso(at), attributes: start === undefined ? {} : { Start: iso(start) } })) }) as unknown as Trace;
function linesOf(names: readonly string[], traces: Trace[], withEnds = false): string[] {
  const paths = new Map<string, number>(), ways = traces.map(({ events }) => events.map(({ activity }) => activity));
  for (const way of ways) paths.set(way.join(), (paths.get(way.join()) ?? 0) + 1);
  const having = (holds: (way: number[]) => boolean) => ways.filter(holds).length;
  const data = {
    dataset: "log.csv", trace_count: traces.length, event_count: ways.flat().length, edges: [],
    activities: names.map((name, step) => ({ name, count: ways.flat().filter((own) => own === step).length, start_count: having((way) => way[0] === step), end_count: having((way) => way.at(-1) === step), rework_cases: having((way) => way.filter((own) => own === step).length > 1) })),
    variants: [...paths].sort((a, b) => b[1] - a[1]).map(([way, count]) => ({ activities: way.split(",").map(Number), count })),
    performance: { edges: [] }, resources: { resources: [] }, traces,
  } as unknown as MineraExport;
  const found = wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null }));
  if (withEnds) {
    const { table, running } = wholly(logCasesSlices(traces, names)), ends = endGrouping(table, running)!, breakdowns = attributeBreakdowns(traces);
    const groupings = wholly(groupingSlices(traces, table, breakdowns, { measure: calendarSeconds, clock: UTC_CLOCK, duration: longDuration, since: null, running }));
    const board = wholly(endBoardSlices(table, running, ends, groupings, UTC_CLOCK, calendarSeconds));
    found.overview = { value: { ...groupOverview(table, ends.groups, calendarSeconds)!, board }, label: "how they end" };
  }
  return inShort(found).shown.map(({ text }) => plainText(text));
}

describe("round LM-C187: what the first lines say", () => {
  it("not that others take 0 seconds, where these are rejected as they apply", () => {
    const next = randomly(9), traces = Array.from({ length: 1000 }, (_, index) => {
      const referral = index % 8 === 0, steps: Step[] = [[0, index * 6]];
      let at = index * 6;
      const go = (step: number) => { steps.push([step, at]); at += 40 + next() * 120; };
      // Rejected in the row that they applied in, after the call, after the interview, or hired.
      if (next() < (referral ? 0.25 : 0.6)) go(1);
      else { go(2); if (next() < 0.4) go(1); else { go(3); if (next() < 0.5) go(1); else { go(4); go(5); } } }
      return caseOf(index, { Source: referral ? "Referral" : ["Job board", "Agency", "Careers page"][index % 3]! }, steps);
    }), said = linesOf(["Applied", "Rejected", "Phone screen", "Interview", "Offer", "Hired"], traces).join("\n");
    expect(said).not.toMatch(/take longer|0 seconds/);
    expect(said).toContain("Referral");
  });

  it("the step that takes most of the time by which some cases are longer", () => {
    const next = randomly(4), traces = Array.from({ length: 300 }, (_, index) => {
      const at = index * 9, hire = index % 3 === 0 ? 150 + next() * 90 : 30 + next() * 30, back = at + 5 + hire, checked = back + 10 + next() * 20;
      return caseOf(index, { Type: index % 3 === 0 ? "Builder" : "Private" }, [[0, at + 1, at], [1, back, at + 5], [2, checked + 1, checked]]);
    });
    expect(linesOf(["Prepared", "On hire", "Inspected"], traces).join("\n")).toMatch(/Cases with Type “Builder” take longer: .* Most of that is “On hire” itself: 8[.\d]* days, the others 1[.\d]* days\./);
  });

  it("once that only some come to an end, and none in words", () => {
    const next = randomly(6), traces = Array.from({ length: 600 }, (_, index) => {
      const kind = ["Sepsis", "Stroke", "Hip fracture"][index % 3]!, at = index * 5, intensive = next() < (kind === "Sepsis" ? 0.55 : 0.08), on = kind !== "Sepsis" && next() < 0.5;
      return caseOf(index, { diagnosis: kind }, [[0, at], ...(intensive ? [[1, at + 20 + next() * 20] as const] : []), [2, at + 60 + next() * 40], ...(on ? [[3, at + 150 + next() * 40] as const] : [])]);
    }), said = linesOf(["Emergency", "Intensive care", "Ward", "Rehabilitation"], traces, true), ends = said.filter((line) => line.includes("% of the cases with diagnosis") && line.includes("end with “Rehabilitation”"));
    expect(ends).toHaveLength(1);
    expect(ends[0]).toContain("none of the others");
    expect(said.join("\n")).not.toMatch(/None of the cases with diagnosis|(?:^|\s)0% /);
    expect(said.some((line) => /^5\d% of the cases with diagnosis “Sepsis” go through “Intensive care”, \d+% of the others\.$/.test(line))).toBe(true);
  });

  it("nothing of a column that is the time itself, written as hours and minutes", () => {
    const took = Array.from({ length: 200 }, (_, index) => 15 + (index * 37) % 200), clock = (index: number) => `${Math.floor(took[index]! / 60)}:${String(took[index]! % 60).padStart(2, "0")}`;
    expect(restatesSpan(200, clock, (index) => took[index]! * 60, 1, true)).toBe(true);
    // Minutes and seconds are the time too, but not a number that only grows with it.
    expect(restatesSpan(200, clock, (index) => took[index]!, 1, true)).toBe(true);
    expect(restatesSpan(200, clock, (index) => took[index]! * 7, 1, true)).toBe(false);
    expect([numberOrClock("1:20"), numberOrClock("0:01:30"), numberOrClock("2.5"), numberOrClock("1:75"), numberOrClock("A1:20")]).toEqual([80, 1.5, 2.5, NaN, NaN]);
  });

  it("where the unfinished cases are, whose step has not ended", () => {
    const table = wholly(flatCaseSlices(patients(), STEPS)), running = wholly(runningCaseSlices(table)), end = Date.parse(iso(1995));
    const rows = wholly(standingSlices(table, running, end, (from, to) => (to - from) / 1000, null));
    expect(standingWords(rows)).toBe("are at a step that has not ended");
    expect(standingWords(rows.map(({ ongoing: _, ...row }) => row))).toBe("have got no further than a step most cases go on from");
  });
});

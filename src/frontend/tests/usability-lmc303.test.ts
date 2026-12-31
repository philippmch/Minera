// Round LM-C303: changes GLPI writes in words, steps nobody "has done since" the value itself went away, and lines that said one thing three times.
import { describe, expect, it } from "vitest";
import { breakdownFilters } from "../src/attribute-breakdown";
import { calendarSeconds } from "../src/calendar-seconds";
import { changeLogColumns } from "../src/csv-activity-join";
import { fileWithWrittenChanges, writtenChangesText } from "../src/csv-written-changes";
import { openTooLongSlices } from "../src/open-too-long";
import { plainText } from "../src/log-parts";
import { reportSections, type ReportSection } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import type { Trace } from "../src/types";
/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2025, 0, 2);
const iso = (time: number) => new Date(time).toISOString();

interface Step { step: number; at: number; own?: Record<string, string> }
const trace = (id: number, steps: readonly Step[], attributes: Record<string, string> = {}) => ({ case_id: `C${id}`, attributes: {}, events: steps.map(({ step, at, own }) => ({ activity: step, resource: null, timestamp: iso(at), attributes: { ...attributes, ...own } })) }) as unknown as Trace;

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
  const data = { dataset: "log", activities: names.map((name, at) => ({ name, count: counts[at][0], start_count: counts[at][1], end_count: counts[at][2] })), edges: [...edges.values()], trace_count: traces.length, event_count: traces.reduce((all, { events }) => all + events.length, 0), variants: [...variants.values()].sort((a, b) => b.count - a.count), resources: { resources: [] } };
  return wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never));
}
const linesOf = (sections: readonly ReportSection[]) => [...new Set(sections.flatMap(({ blocks }) => blocks.flatMap((block) => block.kind === "list" ? block.items.map((item) => plainText(item)) : block.kind === "text" ? [plainText(block.text)] : [])))];
/** All lines the report has of a log, each once. */
const report = (names: readonly string[], traces: readonly Trace[]) => linesOf(reportSections(foundIn(names, traces)));



describe("round LM-C303: a ticket's history as GLPI exports it", () => {
  const WORDS = {
    fr: { field: "Champ", state: "Statut", first: "Ajouter l'élément", link: "Ajout d'un lien avec un élément : T. Garnier (11)", change: (a: string, b: string) => `Changement de ${a} à ${b}`, states: ["Nouveau", "En cours (Attribué)", "En attente", "Résolu", "Clos"] },
    de: { field: "Feld", state: "Status", first: "Satz hinzugefügt", link: "Verknüpfung zu einem Element hinzufügen: K. Brandt (4)", change: (a: string, b: string) => `Änderung von "${a}" nach "${b}"`, states: ["Neu", "In Bearbeitung (zugewiesen)", "Wartend", "Gelöst", "Geschlossen"] },
    es: { field: "Campo", state: "Estado", first: "Añadir el elemento", link: "Añadir un enlace con un elemento: R. Gil (7)", change: (a: string, b: string) => `Cambiar ${a} a ${b}`, states: ["Nuevo", "En curso (asignada)", "En espera", "Resuelto", "Cerrado"] },
    en: { field: "Field", state: "Status", first: "Add the item", link: "Add a link with an item: J. Reed (9)", change: (a: string, b: string) => `Change ${a} to ${b}`, states: ["New", "Processing (assigned)", "Pending", "Solved", "Closed"] },
  };
  const history = ({ field, state, first, link, change, states }: (typeof WORDS)["fr"], says = change) => {
    const rows = [["ID", "Date", "User", field, "Update"]];
    for (let id = 1; id <= 30; id++) {
      const at = (hour: number) => `2025-03-${String(1 + id % 28).padStart(2, "0")} ${String(8 + hour).padStart(2, "0")}:00`, way = id % 3 ? [0, 1, 3, 4] : [0, 1, 2, 1, 3, 4];
      rows.push([String(id), at(0), "a", "", first], [String(id), at(1), "b", "Technician", link]);
      way.slice(1).forEach((to, place) => rows.push([String(id), at(2 + place), "b", state, says(states[way[place]], states[to])]));
    }
    return rows.map((row) => row.map((cell) => `"${cell.replace(/"/g, '""')}"`).join(";")).join("\n") + "\n";
  };
  const read = async (text: string) => { const written = await fileWithWrittenChanges(new File([text], "history.csv"), text, false); return written && { file: written, rows: (await written.text()).trim().split("\n").map((line) => line.split(";")) }; };
  it.each(Object.entries(WORDS))("has its states as steps, the first one too (%s)", async (_, words) => {
    const { rows, file } = (await read(history(words)))!, [names, ...own] = rows, [from, to] = [names.indexOf("Old value"), names.indexOf("New value")], at = names.findIndex((name) => name === words.field || name === "Field");
    const steps = (id: string) => own.filter((row) => row[0] === id && row[at] === words.state).map((row) => row[to]);
    expect(steps("1")).toEqual([0, 1, 3, 4].map((place) => words.states[place]));
    expect(steps("3")).toEqual([0, 1, 2, 1, 3, 4].map((place) => words.states[place]));
    expect(own.filter((row) => row[at] === "Technician").every((row) => row[to] === "" && row[from] === "")).toBe(true);
    expect(changeLogColumns(names, own)).toMatchObject({ value: "New value", old: "Old value", preferred: words.state });
    expect(writtenChangesText(file)).toContain("are columns of their own");
  });
  it("is left alone where the entries do not say that they are changes", async () => {
    // Fewer than eight in ten are "a -> b", and nothing says that these are changes.
    expect(await read(history(WORDS.en, (a, b) => `${a} -> ${b}`))).toBeNull();
    expect(await read(history(WORDS.en, (_, b) => `Set ${b}`))).toBeNull();
  });
});

const APP = ["Signed up", "Verified", "Project created", "Subscribed"];
/** Users of an app, eight a day for 200 days, a third of whom leave off at each step; from day 150 on it is another version, or with `stays` the old one's users still come and create nothing more. */
const users = ({ stays = false } = {}) => {
  const next = dice(303), switched = START + 150 * DAY, end = START + 200 * DAY;
  return Array.from({ length: 1600 }, (_, id) => {
    const steps: Step[] = [], old = next() < 0.5;
    let at = START + id * 3 * HOUR;
    for (let step = 0; step < 4; step++) {
      if (step === 2 && stays && old && at + 2 * DAY > switched || at > end) break;
      steps.push({ step, at, own: { version: stays ? old ? "5.1" : "5.2" : at < switched ? "5.1" : "5.2" } });
      if (next() < (stays ? 0.05 : 0.3)) break;
      at += (1 + 3 * next()) * DAY;
    }
    return trace(id, steps);
  });
};

describe("round LM-C303: an app's versions", () => {
  const lines = (traces: readonly Trace[]) => report(APP, traces);
  it("are no reason why nobody does a step any more", () => {
    expect(lines(users()).filter((line) => line.includes("has not been done since"))).toEqual([]);
  });
  it("are one where its users still come", () => {
    expect(lines(users({ stays: true }))).toContainEqual(expect.stringMatching(/^With version “5\.1”, “Project created” has not been done since /u));
  });
  it("are said of all cases in words", () => {
    const told = lines(users()).filter((line) => /^Since .*version/u.test(line));
    expect(told[0]).toMatch(/^Since \w+ 2025 all cases have version “5\.2”, \S+ before\./u);
    expect(told.join()).not.toContain("make up all of all");
  });
});

describe("round LM-C303: what a step adds", () => {
  const FIRST_WEEKS = ["Signed up", "Verified", "Imported", "Project created", "Colleague invited", "Checkout started", "Subscribed"];
  const after = (at: number, days: number, next: () => number) => at + days * (0.4 + 1.2 * next()) * DAY;
  /** An app's users in their first weeks. */
  const firstWeeks = () => {
    const next = dice(31);
    return Array.from({ length: 1800 }, (_, id) => {
      const steps: Step[] = [], add = (step: number, days: number) => steps.push({ step, at: at = after(at, days, next) });
      let at = START + id * 3 * HOUR;
      add(0, 0.01);
      if (next() < 0.12) return trace(id, steps);
      add(1, 0.1);
      if (next() < 0.7) add(2, 0.1);
      if (next() < 0.3) return trace(id, steps);
      add(3, 3);
      if (next() < 0.5) add(4, 2);
      if (next() < 0.35) { add(5, 6); if (next() < 0.8) add(6, 0.1); }
      return trace(id, steps);
    });
  };
  const told = (traces: readonly Trace[]) => report(FIRST_WEEKS, traces).filter((line) => /“(?:Colleague invited|Checkout started|Subscribed)”.* typically/u.test(line));
  it("is not told where the others left off on the way to it", () => {
    expect(told(firstWeeks())).toEqual([]);
  });
  it("is where most of the others went another way", () => {
    const names = ["Received", "Checked", "Inspected", "Closed", "Called", "Refused"], next = dice(14), traces = Array.from({ length: 1500 }, (_, id) => {
      const steps: Step[] = [{ step: 0, at: START + id * 4 * HOUR }], add = (step: number, days: number) => steps.push({ step, at: after(steps[steps.length - 1].at, days, next) });
      if (next() < 0.5) { add(1, 1); if (next() < 0.8) { add(2, 9); add(3, 1); } } else { add(4, 1); if (next() < 0.55) add(5, 1); }
      return trace(id, steps);
    });
    expect(report(names, traces)).toContainEqual(expect.stringMatching(/“(?:Inspected|Closed)”.* typically 1\d(?:\.\d)? days/u));
  });
  it("is where the others were through before it", () => {
    const next = dice(8), traces = Array.from({ length: 1200 }, (_, id) => {
      const steps: Step[] = [{ step: 0, at: START + id * 4 * HOUR }], add = (step: number, days: number) => steps.push({ step, at: after(steps[steps.length - 1].at, days, next) });
      add(1, 2); add(3, 1);
      if (next() < 0.2) { add(2, 9); if (next() < 0.5) add(4, 1); }
      return trace(id, steps);
    });
    expect(report(["Received", "Checked", "Inspected", "Answered", "Paid back"], traces)).toContainEqual(expect.stringMatching(/“(?:Inspected|Paid back)”.* typically 1\d(?:\.\d)? days/u));
  });
  const STEPS = ["Received", "Checked", "Inspected", "Closed", "Refused"];
  it("is still told where the others end their own way", () => {
    const next = dice(9), traces = Array.from({ length: 900 }, (_, id) => {
      const at = START + id * 8 * HOUR, more = id % 3 === 0;
      return trace(id, [{ step: 0, at }, { step: 1, at: at + DAY * (1 + next()) }, ...(more ? [{ step: 2, at: at + DAY * (9 + 3 * next()) }, { step: 4, at: at + DAY * (13 + next()) }] : [{ step: 3, at: at + DAY * (3 + next()) }])]);
    });
    expect(report(STEPS, traces)).toContainEqual(expect.stringMatching(/(?:“Inspected”|“Refused”).*typically 13\.\d days/u));
  });
});

const THEATRE = ["Sent for", "In theatre", "Closed", "Left recovery", "Briefed"];
/** Operations by specialty and ASA grade: a fifth of the orthopaedic ones are `status`, a twentieth of the others; grades 3 and 4 lie in recovery for `long` minutes. */
const operations = ({ status = "Cancelled", long = [160, 160], second = 70, briefed = 1 } = {}) => {
  const next = dice(77);
  return Array.from({ length: 2000 }, (_, id) => {
    const Specialty = ["Orthopaedics", "Urology", "ENT", "General"][Math.floor(next() * 4)], grade = 1 + Math.floor(next() * 4), at = START + id * 4 * HOUR, gone = next() < (Specialty === "Orthopaedics" ? 0.22 : 0.05), M = 60_000;
    const rest = (grade > 2 ? long[grade - 3] : grade === 2 ? second : 70) * (0.7 + 0.6 * next()) * M;
    return trace(id, [{ step: 0, at }, ...(next() < (Specialty === "Orthopaedics" ? briefed : 1) ? [{ step: 4, at: at + 5 * M }] : []), ...(gone ? [] : [{ step: 1, at: at + 12 * M }, { step: 2, at: at + 80 * M }, { step: 3, at: at + 80 * M + rest }])], { Specialty, "ASA grade": String(grade), Outcome: gone ? status : "Completed" });
  });
};

describe("round LM-C303: operations that are cancelled", () => {
  const about = (traces: readonly Trace[]) => report(THEATRE, traces).filter((line) => line.includes("Orthopaedics"));
  it("are said to be, and not to come no further as well", () => {
    const lines = about(operations());
    expect(lines).toContainEqual(expect.stringMatching(/^2\d% of the cases with Specialty “Orthopaedics” have Outcome “Cancelled”, \d% of the others\./u));
    expect(lines.filter((line) => /go through|never come to/u.test(line))).toEqual([]);
  });
  it("are told of a step they lack for more than that", () => {
    expect(about(operations({ briefed: 0.5 })).some((line) => line.includes("go through “Briefed”"))).toBe(true);
  });
  it("come no further where the column says no more than that something else came of them", () => {
    expect(about(operations({ status: "Conservative" })).some((line) => line.includes("never come to “In theatre”"))).toBe(true);
  });
});

describe("round LM-C303: parcels that nobody clears through customs any more", () => {
  it("are told of, though none like them has come since", () => {
    const next = dice(12), stopped = START + 150 * DAY, end = START + 200 * DAY;
    const traces = Array.from({ length: 4800 }, (_, id) => {
      const North = id % 4 === 1, at = START + id * DAY / 24, cleared = at + (1 + 2 * next()) * DAY, steps: Step[] = [{ step: 0, at }];
      if (North && at > stopped + 4 * DAY) return null;
      if (cleared < (North ? stopped : end)) steps.push({ step: 1, at: cleared }, ...(cleared + DAY < end ? [{ step: 2, at: cleared + DAY }] : []));
      return trace(id, steps, { Region: North ? "North" : "South" });
    }).filter((one) => one !== null);
    expect(report(["Arrived", "Cleared", "Delivered"], traces)).toContainEqual(expect.stringMatching(/^With Region “North”, “Cleared” has not been done since /u));
  });
});

describe("round LM-C303: numbers beside each other that take as long", () => {
  const about = (traces: readonly Trace[]) => report(THEATRE, traces).filter((line) => line.includes("ASA grade"));
  it("are one finding", () => {
    const lines = about(operations());
    expect(lines).toContainEqual(expect.stringMatching(/^ASA grade “3” or “4”, from “Closed” to “Left recovery”: typically 2\.\d hours/u));
    expect(lines).toContainEqual(expect.stringMatching(/^ASA grade “3” or “4”: typically 3\.\d hours/u));
    expect(lines.filter((line) => /ASA grade “[34]”[:,]/u.test(line))).toEqual([]);
  });
  it("are two where a number between them takes no longer", () => {
    const lines = about(operations({ long: [70, 160], second: 160 }));
    expect(lines.filter((line) => line.includes("“2” or “4”"))).toEqual([]);
    expect(lines.filter((line) => line.includes("“1” or “3”"))).toEqual([]);
  });
  it("are told in order where each takes longer than the last", () => {
    expect(about(operations({ long: [200, 320], second: 120 })).filter((line) => line.includes("“3” or “4”"))).toEqual([]);
  });
});

describe("round LM-C303: cases still undecided after a step", () => {
  /** Of the users whose import failed, two in three try it once more on the same day and leave it at that, the rest get it done: some within hours, most after two weeks. All others never see it fail. */
  const undecided = (names: readonly string[]) => {
    const size = 4000, failed = (id: number) => id < 300, gaveUp = (id: number) => failed(id) && id % 9 < 6, took = (id: number) => !failed(id) || gaveUp(id) ? 0.2 : id % 9 === 6 ? 0.1 : 14;
    const ends = Float64Array.from({ length: 2 * size }, (_, at) => START + (at >> 1) * HOUR + (at % 2 ? took(at >> 1) * DAY : 0));
    const flat = { starts: null, names, ids: Array.from({ length: size }, (_, id) => String(id)), offsets: Int32Array.from({ length: size + 1 }, (_, id) => 2 * id), steps: Int32Array.from({ length: 2 * size }, (_, at) => at % 2 ? gaveUp(at >> 1) ? 1 : 2 : failed(at >> 1) ? 1 : 0), ends };
    return (asked: readonly (number | null)[]) => wholly(openTooLongSlices(flat, Int32Array.from({ length: size }, (_, id) => gaveUp(id) ? 0 : 1), asked, Float64Array.from({ length: size }, (_, id) => flat.ends[2 * id + 1]), calendarSeconds, null, 1));
  };
  it("are not said to end with it hardly ever", () => {
    expect(undecided(["Signed up", "Import failed", "Imported"])([1, 2])).toBeNull();
  });
});

const CHARGE = ["Plugged in", "Charging", "Paused", "Unplugged"];
describe("round LM-C303: what comes next after a step", () => {
  /** The meter stands at 0 when a car begins to charge, and at more when it goes on. */
  const sessions = (next = dice(5)) => Array.from({ length: 1500 }, (_, id) => {
    const at = START + id * 2 * HOUR, paused = next() < 0.25, meter = () => ({ meter: String(4000 + Math.floor(next() * 9000)) });
    return trace(id, [{ step: 0, at, own: { meter: "0" } }, { step: 1, at: at + 60_000, own: { meter: "0" } }, ...(paused ? [{ step: 2, at: at + HOUR, own: meter() }, { step: 1, at: at + 2 * HOUR, own: meter() }] : []), { step: 3, at: at + 3 * HOUR, own: meter() }]);
  });
  it("is not told of a value that only says it is done for the first time", () => {
    expect(report(CHARGE, sessions()).filter((line) => line.startsWith("After “Charging”"))).toEqual([]);
  });
  it("can be kept as a filter, with the number it begins at", () => {
    const next = dice(44), traces = Array.from({ length: 1500 }, (_, id) => {
      const at = START + id * 5 * HOUR, wind = () => 3 + (next() + next() + next()) * 4.1, own = () => ({ wind: wind().toFixed(1) }), there = own(), broken = next() < (Number(there.wind) >= 12 ? 0.45 : 0.03);
      return trace(id, [{ step: 0, at, own: own() }, { step: 1, at: at + 20 * HOUR, own: there }, ...(broken ? [{ step: 2, at: at + 22 * HOUR, own: own() }, { step: 1, at: at + 60 * HOUR, own: { wind: "5.0" } }] : []), { step: 3, at: at + 80 * HOUR, own: own() }]);
    });
    const item = foundIn(CHARGE, traces).said?.find(({ on }) => on === "Charging");
    expect(item).toMatchObject({ label: "wind of 12 or more", value: "Paused", keep: { level: "event", row: { label: "12 or more", value: expect.stringMatching(/^12(?:\.\d)?\.\.1\d\.\d$/u) } } });
    const { filters } = breakdownFilters(null, { key: item!.key, ...item!.keep!, keep: true, shown: traces, activity: "Charging", activityIndex: 1 });
    expect(filters).toMatchObject({ numericAttributeKey: "wind", numericAttributeMin: 12 });
  });
});

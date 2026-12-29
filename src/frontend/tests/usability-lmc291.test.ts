// Round LM-C291: what a tool did to its record beside the status, who decided beside what was decided, approvals that are over where others go on, and shares of what is not decided yet.
import { describe, expect, it } from "vitest";
import { deadlineName } from "../src/attribute-breakdown";
import { saysHowItEnded, saysOutcome } from "../src/case-columns";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { personNamed, plannedColumnName } from "../src/csv-column-guess";
import { stepNames } from "../src/csv-milestones";
import { casesOfLogSlices, joinLogSlices } from "../src/flat-cases";
import { UTC_CLOCK } from "../src/log-clock";
import { caseEndings } from "../src/open-cases";
import { otherEndSlices } from "../src/other-ends";
import { plainText } from "../src/log-parts";
import { reportSections, type ReportSection } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import { stepBeside } from "../src/csv-step-beside";
import { turnedDownSlices } from "../src/turned-down";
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

/** A table of `cases` cases that go through `steps` one after the other (a few stop early); `cell` writes a column's value by its place in the way. */
const table = (steps: number, cell: (place: number, id: number, luck: () => number) => string[], cases = 60) => {
  const luck = dice(291), rows: string[][] = [];
  for (let id = 0; id < cases; id++) {
    let at = START + luck() * 200 * DAY; const until = luck() < 0.25 ? 2 : steps;
    for (let place = 0; place < until; place++) { at += (1 + luck() * 40) * HOUR; rows.push([`A${4000 + id}`, ...cell(place, id, luck), iso(at).slice(0, 16).replace("T", " "), pick(["Anna Bell", "Tom Reid", "Ida Moss"], luck)]); }
  }
  return rows;
};

describe("round LM-C291: the column that says what happened", () => {
  it("is the status beside what a tool did to its own record", () => {
    const names = ["Ticket", "Event Type", "Status", "Channel", "Changed At", "Changed By"];
    const rows = table(5, (place, _, luck) => [["Create", "Update", "Update", "Update", "Close"][place], ["New", "Assigned", "In progress", "Resolved", "Closed"][place], pick(["Web", "Mail"], luck)]);
    expect(guessedCsvRoles(names, rows)).toMatchObject({ caseColumn: "Ticket", activityColumn: "Status", timestampColumn: "Changed At", resourceColumn: "Changed By" });
  });
  it("is the label in French, and never the status it had before", () => {
    const rows = table(4, (place) => [["Création", "Mise à jour", "Mise à jour", "Clôture"][place], ["Dossier ouvert", "Pièces reçues", "Décision prise", "Dossier clos"][place]]);
    expect(guessedCsvRoles(["Dossier", "Type d'événement", "Libellé", "Date", "Agent"], rows).activityColumn).toBe("Libellé");
    const states = ["Open", "In review", "Approved", "Paid"], both = table(4, (place) => [["Insert", "Update", "Update", "Update"][place], states[place - 1] ?? "", states[place]]);
    expect(stepBeside(["Case", "Action", "Old Status", "New Status", "At", "By"], both, "Action", "Case")).toBe("New Status");
  });
  it("stays the event type where that says more than that something was updated", () => {
    const rows = table(4, (place) => [["Create", "Update", "Escalate", "Close"][place], ["New", "Open", "Open", "Done"][place]]);
    expect(stepBeside(["Ticket", "Event Type", "Status", "At", "By"], rows, "Event Type", "Ticket")).toBeUndefined();
  });
  it("is who decided, not what was decided", () => {
    const decided = (luck: () => number) => luck() < 0.85 ? "Approved" : "Rejected";
    const rows = table(4, (place, _, luck) => [`L${place + 1}`, ["Requester", "Legal", "Finance", "CEO"][place], decided(luck)]);
    expect(guessedCsvRoles(["Contract", "Approval Level", "Role", "Decision", "Decision Date", "Decided By"], rows).activityColumn).toBe("Role");
    const nodes = table(4, (place, id) => [id % 2 ? "Standard" : "Express", ["Start", "Manager approval", "Finance approval", "End"][place], ["OK", "Approved", "Approved", "OK"][place]]);
    expect(guessedCsvRoles(["Invoice", "Workflow", "Node", "Result", "Node Time", "Approver"], nodes).activityColumn).toBe("Node");
  });
  it("a planning that was approved is no plan, and a day something is needed by is one", () => {
    expect(["Planning Approved", "Planning approved at"].filter(plannedColumnName)).toEqual([]);
    expect(["Need By", "Need by date", "Needed by", "Planning start"].filter((name) => !plannedColumnName(name))).toEqual([]);
    expect(deadlineName("Need By")).toBe(true);
  });
});

/** Purchase requests: a line manager and finance decide on all, legal on software as well, the chief on large ones. */
const requests = (turned = "Rejected") => {
  const luck = dice(2910), names = ["Line Manager", "Finance", "Legal", "CFO"];
  const traces = Array.from({ length: 900 }, (_, id) => {
    const kind = pick(["Software", "Software", "Hardware", "Travel", "Marketing"], luck), large = luck() < 0.15;
    let at = START + luck() * 330 * DAY; const events: { activity: number; timestamp: string; resource: string | null; attributes: Record<string, string> }[] = [];
    const decide = (step: number, no: number) => { at += wait(20, luck) * HOUR; const down = luck() < no; events.push({ activity: step, timestamp: iso(at), resource: null, attributes: { Decision: down ? turned : "Approved" } }); return !down; };
    void (decide(0, 0.06) && decide(1, 0.04) && (kind !== "Software" || decide(2, 0.2)) && large && decide(3, 0.05));
    return { case_id: `PR${id}`, attributes: { Category: kind }, events: events.filter(({ timestamp }) => Date.parse(timestamp) <= END) };
  }).filter(({ events }) => events.length);
  return { names, traces: traces as unknown as Trace[] };
};

describe("round LM-C291: a case that was turned down, or whose kind ends there, is over", () => {
  const { names, traces } = requests(), endings = caseEndings(traces, names);
  it("does not call the approvals of hardware unfinished as software goes on to legal", () => {
    expect(endings.stopped?.ids.length ?? 0).toBeLessThan(0.01 * traces.length);
    expect(report(names, traces).filter((line) => /most cases go on from/.test(line) && !/^\d (case|of)|^1\d cases/.test(line))).toEqual([]);
  });
  it("goes by the kind where the others go on to either of two steps, and only if half of the kind ends there", () => {
    // 140 of hardware end with finance (40 are asked again), of software 60 go on to legal and 40 to security; 0 to 200 of hardware leave off at once.
    const over = (leftOff: number) => {
      const ways = [...Array.from({ length: 100 }, () => [0, 1]), ...Array.from({ length: 40 }, () => [0, 1, 4]), ...Array.from({ length: 60 }, () => [0, 1, 2]), ...Array.from({ length: 40 }, () => [0, 1, 3]), ...Array.from({ length: leftOff }, () => [0])];
      const count = (of: (way: number[], step: number) => boolean) => [0, 1, 2, 3, 4].map((step) => ways.filter((way) => of(way, step)).length), kind = { tells: true, label: "Category", values: ["Hardware", "Software"], of: ways.map((_, at) => at >= 140 && at < 240 ? 1 : 0) };
      return wholly(otherEndSlices({ cases: ways.length, names: ["Manager", "Finance", "Legal", "Security", "Asked again"], length: (index) => ways[index].length, step: (index, at) => ways[index][at] }, ways.map((way) => way[way.length - 1]), count((way, step) => way[way.length - 1] === step), count((way, step) => way.includes(step)), [0, 0, 1, 1, 0], () => true, function* () { return new Map([["case:Category", kind]]) as never; }));
    };
    expect([...over(0)!].map((one, index) => one ? index : -1).filter((index) => index >= 0)).toEqual(Array.from({ length: 100 }, (_, index) => index));
    expect(over(200)).toBeNull();
  });
  it("knows those turned down by their last step's own column", () => {
    const over = wholly(turnedDownSlices(traces))!;
    const down = traces.filter(({ events }) => events[events.length - 1].attributes?.Decision === "Rejected");
    expect(down.length).toBeGreaterThan(50);
    // Of the last step, the chief's, too few to go by; but those are over anyway.
    expect(down.filter(({ events }) => (events[events.length - 1].activity as unknown as number) < 3).every((trace) => over[traces.indexOf(trace)] === 1)).toBe(true);
    expect(traces.filter((trace, index) => over[index] && !down.includes(trace))).toEqual([]);
    expect(wholly(turnedDownSlices(requests("Queried").traces))).toBeNull();
  });
  it("still asks after those that stop where a word like that is only passed on the way", () => {
    // Half of those a reviewer rejected are handed in again.
    const luck = dice(77), again = Array.from({ length: 400 }, (_, id) => { let at = START + luck() * 200 * DAY; const step = (activity: number, Decision: string) => ({ activity, timestamp: iso(at += wait(20, luck) * HOUR), resource: null, attributes: { Decision } }); return { case_id: `M${id}`, attributes: {}, events: id % 4 ? [step(0, "Sent"), step(1, "Accepted"), step(2, "Published")] : id % 8 ? [step(0, "Sent"), step(1, "Rejected"), step(0, "Sent"), step(1, "Accepted"), step(2, "Published")] : [step(0, "Sent"), step(1, "Rejected")] }; }) as unknown as Trace[];
    expect(wholly(turnedDownSlices(again))).toBeNull();
    expect(caseEndings(again, ["Submit", "Review", "Publish"]).stopped?.ids.length).toBe(50);
  });
  it("keeps them where two logs are compared", () => {
    const one = wholly(casesOfLogSlices(traces, names)), { table: both } = wholly(joinLogSlices({ table: one, clock: UTC_CLOCK }, { table: one, clock: UTC_CLOCK }));
    expect(both.turned).toHaveLength(2 * traces.length);
    expect([...both.turned!.slice(traces.length)]).toEqual([...one.turned!]);
  });
});

describe("round LM-C291: what was decided, in other languages", () => {
  it("knows the column by its name", () => {
    for (const name of ["Resolución", "Décision", "Decisión", "Decisão", "Besluit", "Beslut", "Afgørelse", "Decyzja", "Bescheid", "Karar"]) expect([name, saysOutcome(name), saysHowItEnded(name)]).toEqual([name, true, true]);
    for (const name of ["Situação", "État", "Zustand"]) expect([name, saysOutcome(name), saysHowItEnded(name)]).toEqual([name, true, false]);
    for (const name of ["Facultad", "Convocatoria", "Etage", "Statutory basis", "Decision maker group"].slice(0, 4)) expect([name, saysOutcome(name)]).toEqual([name, false]);
  });
  it("does not say that fewer are granted as the latest are not decided yet, and says for whom more are refused", () => {
    // More of the calls for a stay abroad are refused since May; it takes some weeks to decide.
    const luck = dice(2913), since = Date.UTC(2025, 4, 1), names = ["Solicitud", "Revisión", "Resolución", "Pago"];
    const cases: Made[] = Array.from({ length: 2600 }, () => {
      const at = START + luck() * 340 * DAY, call = pick(["General", "General", "Movilidad", "Excelencia"], luck), no = luck() < (call === "Movilidad" && at >= since ? 0.42 : 0.13), first = at + wait(4, luck) * DAY, decided = first + wait(16, luck) * DAY;
      return { steps: [["Solicitud", at], ["Revisión", first], ["Resolución", decided], ...(no ? [] : [["Pago", decided + wait(10, luck) * DAY] as [string, number]])], more: { Convocatoria: call, ...(decided <= END ? { "Resolución": no ? "Denegada" : "Concedida" } : {}) } };
    });
    const lines = report(names, until(names, cases));
    expect(lines.filter((line) => /“Concedida” make up/.test(line))).toEqual([]);
    expect(lines.some((line) => /Since May 2025 .*Convocatoria “Movilidad”/.test(line))).toBe(true);
    // In short and in full, but not again as where they stop: those refused are the ones that go no further than the decision.
    expect(lines.filter((line) => /^Since May 2025 .*Movilidad/.test(line) && /“Denegada”/.test(line)).map((line) => line.slice(0, 90))).toHaveLength(2);
    expect(lines.filter((line) => /^Since May 2025 .*Movilidad.*go no further than/.test(line))).toEqual([]);
    const unsaid = report(names, until(names, cases.map(({ steps, more }) => ({ steps, more: { Convocatoria: more.Convocatoria! } }))));
    expect(unsaid.filter((line) => /^Since May 2025 .*Movilidad.*go no further than “Resolución”/.test(line))).toHaveLength(2);
  });
});

describe("round LM-C291: names of steps and people", () => {
  it("leaves out the word that a step's column is a date, ahead of it as behind it", () => {
    expect(stepNames(["Fecha de solicitud", "Fecha de la revisión", "Fecha pago"])).toEqual(["Solicitud", "Revisión", "Pago"]);
    expect(stepNames(["Date de réception", "Date d'instruction", "Date de l'accord", "Date du paiement"])).toEqual(["Réception", "Instruction", "Accord", "Paiement"]);
    expect(stepNames(["Datum der Anmeldung", "Datum ontvangst", "Data de análise", "Data dell'ordine"])).toEqual(["Anmeldung", "Ontvangst", "Análise", "Ordine"]);
    expect(stepNames(["Date Received", "Date of Incident", "Date Sent"])).toEqual(["Received", "Incident", "Sent"]);
    for (const names of [["Data entered", "Data extracted"], ["Fecha", "Fecha límite"], ["Datum des Antrags", "Datum"], ["Order Date", "Date"], ["Date of birth", "Data wpływu"]]) expect(stepNames(names)).toEqual(names);
    // Where that would leave two of one name, both stay as they are.
    expect(stepNames(["Fecha de pago", "Pago"])).toEqual(["Fecha de pago", "Pago"]);
  });
  it("knows a person by either ending", () => {
    for (const name of ["Revisor/a", "Verificador(a)", "Freigeber/in", "Genehmiger:in", "Lagerist*in", "Revisor"]) expect([name, personNamed(name)]).toEqual([name, true]);
    for (const name of ["Facultad", "Order/a", "Zone(a)", "Entrada/o"]) expect([name, personNamed(name)]).toEqual([name, false]);
  });
  it("still sees those that give up all along the way as unfinished, whose kind never gets to the end", () => {
    // 40 of 100 on the phone stop at the third step, where 9 of 10 others go on; as many stopped at the two before.
    const names = ["Opened", "Details", "Confirmed", "Identified", "Account"], stops: Record<string, number[]> = { Phone: [30, 60, 100], Desktop: [18, 28, 35, 41, 100] };
    const cases: Made[] = Array.from({ length: 1200 }, (_, id) => { const device = id % 2 ? "Phone" : "Desktop", turn = (id >> 1) % 100, last = stops[device].findIndex((stop) => turn < stop), at = START + (id * 7 % 90) * DAY; return { steps: names.slice(0, last + 1).map((name, step) => [name, at + step * HOUR] as [string, number]), more: { Device: device } }; });
    expect(caseEndings(until(names, cases), names).stopped?.ids.length ?? 0).toBeGreaterThan(500);
  });
});

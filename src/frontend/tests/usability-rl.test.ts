import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import { brokenWords as ruleBroken, ruleWords } from "../src/case-rules";
import { MET, MISSED, NOT_FOR } from "../src/case-target";
import { readBpmn } from "../src/bpmn-file";
import { ModelVersions } from "../src/components/ModelFindings";
import { dataClock } from "../src/log-clock";
import { choiceRule, modelChoicesSlices } from "../src/model-choices";
import { deadlineRule, deadlineWords, drawnDeadlines, modelDeadlinesSlices } from "../src/model-deadlines";
import { notesOf } from "../src/model-flow";
import { comparedModel, comparedRuleSlices, forgetModelChecks, keepModelCheck, leaveModelOut, modelFitSlices } from "../src/model-rules";
import { modelFindingsSlices } from "../src/model-report";
import { forgetFormer, formerOf, keepFormer, knownOfVersion, versionGroups, versionLines, versionNames, versionTables, versionsSlices } from "../src/model-versions";
import { logCasesSlices } from "../src/over-time";
import { drawnModel, forgetSessionModel, matchWords, rememberModel, withUncounted, type OwnModel } from "../src/own-model";
import { wholly } from "../src/slices";
import type { Alignments, MineraExport, Trace } from "../src/types";

const HOUR = 3_600_000, DAY = 24, START = Date.UTC(2024, 0, 1, 8);
const nodeXml = (line: string) => {
  const [kind, id, ...rest] = line.split(" "), name = rest.join(" ");
  if (kind === "clock") return `<intermediateCatchEvent id="${id}" name="${name}"><timerEventDefinition/></intermediateCatchEvent>`;
  if (kind === "daily") return `<startEvent id="${id}" name="${name}"><timerEventDefinition><timeCycle>R/P1D</timeCycle></timerEventDefinition></startEvent>`;
  return kind === "note" ? `<textAnnotation id="${id}"><text>${name}</text></textAnnotation>` : `<${kind} id="${id}" name="${name}"/>`;
};
/** Flows as "a>b:words", a note's line as "a~n"; `boxes`: where things stand, "id x y w h". */
const draw = (nodes: readonly string[], flows: string, more = "", boxes: readonly string[] = []) => `<definitions><process id="p">${more}${nodes.map(nodeXml).join("")}${flows.split(" ").filter(Boolean).map((one, at) => { const tie = /^(.*)~(.*)$/.exec(one); if (tie) return `<association id="t${at}" sourceRef="${tie[1]}" targetRef="${tie[2]}"/>`; const [, from, to, name = ""] = /^([^>]*)>([^:]*):?(.*)$/.exec(one)!; return `<sequenceFlow id="f${at}" sourceRef="${from}" targetRef="${to}" name="${name.replace(/_/g, " ")}"/>`; }).join("")}</process>${boxes.length ? `<BPMNDiagram><BPMNPlane>${boxes.map((one) => { const [id, x, y, w, h] = one.split(" "); return `<BPMNShape bpmnElement="${id}"><Bounds x="${x}" y="${y}" width="${w}" height="${h}"/></BPMNShape>`; }).join("")}</BPMNPlane></BPMNDiagram>` : ""}</definitions>`;

type Event = readonly [step: string, hours: number];
const trace = (id: string, events: readonly Event[], attributes: Record<string, string> = {}) => ({ case_id: id, attributes, events: events.map(([activity, at]) => ({ activity, timestamp: new Date(START + at * HOUR).toISOString(), resource: "A. Kern", attributes: {} })) });
const logOf = (all: readonly ReturnType<typeof trace>[]) => { const names = [...new Set(all.flatMap(({ events }) => events.map(({ activity }) => activity)))], traces = all.map((one) => ({ ...one, events: one.events.map((event) => ({ ...event, activity: names.indexOf(event.activity) })) })) as unknown as Trace[]; return { names, traces, cases: wholly(logCasesSlices(traces, names, null)) }; };
type Log = ReturnType<typeof logOf>;
const clockOf = ({ traces }: Log) => dataClock({} as MineraExport, traces), counted = (log: Log) => ({ clock: clockOf(log), hours: "Mon-Fri 09:00-17:00" });
/** A check as the server answers it, where a drawing is a line of steps: what a path has and the line has not, and the other way round. */
function check(own: OwnModel, line: readonly string[], log: Log): void {
  const paths = new Map<string, number>();
  for (const { events } of log.traces) { const key = JSON.stringify(events.map(({ activity }) => log.names[activity])); paths.set(key, (paths.get(key) ?? 0) + 1); }
  const variants = [...paths].map(([key, count]) => {
    const steps = JSON.parse(key) as string[], moves: { type: string; activity: null; activity_name: string }[] = [];
    let at = 0;
    for (const step of steps) { const next = line.indexOf(step, at); if (next < 0) moves.push({ type: "log", activity: null, activity_name: step }); else { for (; at < next; at++) moves.push({ type: "model", activity: null, activity_name: line[at] }); moves.push({ type: "sync", activity: null, activity_name: step }); at = next + 1; } }
    for (; at < line.length; at++) moves.push({ type: "model", activity: null, activity_name: line[at] });
    return { activity_names: steps, activities: steps.map(() => null), count, moves };
  });
  keepModelCheck(own, { computed: true, variants, trace_count: log.traces.length } as unknown as Alignments, []);
}

const OLD = draw(["startEvent s", "task a Check papers", "note n max. 7 days", "task b Value the house", "exclusiveGateway g From 400,000?", "task v Get second vote", "task o Send offer", "endEvent e"], "s>a a>b b~n b>g g>v:yes g>o:no v>o o>e", "<laneSet><lane id=\"l1\" name=\"Office\"><flowNodeRef>a</flowNodeRef><flowNodeRef>v</flowNodeRef></lane><lane id=\"l2\" name=\"Risk\"><flowNodeRef>b</flowNodeRef></lane></laneSet>");
const NEW = draw(["startEvent s", "task a Check papers", "task m Screen customer", "note n max. 5 days", "task b Value the house", "exclusiveGateway g From 300,000?", "task v Get second vote", "task o Send offer", "endEvent e"], "s>a a>m m>b b~n b>g g>v:yes g>o:no v>o o>e", "<laneSet><lane id=\"l1\" name=\"Office\"><flowNodeRef>a</flowNodeRef></lane><lane id=\"l2\" name=\"Risk\"><flowNodeRef>b</flowNodeRef><flowNodeRef>v</flowNodeRef></lane></laneSet>");
const P = "Papers checked", M = "Customer screened", H = "House valued", V = "Second vote", O = "Offer sent";
/** 200 loans, one a day: from the 101st on the customer is screened. Every fourth is of 350,000, every tenth of 500,000; of the last of these none before the change has a vote at 350,000. */
const loans = logOf(Array.from({ length: 200 }, (_, at) => {
  const first = at * DAY, screened = at >= 100, amount = at % 10 === 0 ? 500_000 : at % 4 === 1 ? 350_000 : 100_000, vote = amount >= (screened ? 300_000 : 400_000);
  return trace(`L${at}`, [[P, first], ...(screened ? [[M, first + 10] as const] : []), [H, first + (at % 5 === 0 && !screened ? 8 * DAY : 3 * DAY)], ...(vote ? [[V, first + 9 * DAY] as const] : []), [O, first + 10 * DAY]], { "Loan amount": String(amount) });
}));
const model = (xml: string, names: readonly string[] = loans.names, name = "own.bpmn") => drawnModel(name, xml, names)!;
const old = () => model(OLD, loans.names, "old.bpmn"), young = () => model(NEW, loans.names, "new.bpmn");
const LINE = [P, H, O];

beforeEach(() => { forgetSessionModel(); forgetFormer(); forgetModelChecks(); try { localStorage.clear(); } catch { /* none here */ } });

describe("round RL: a drawing as rules for Compare", () => {
  it("knows which cases take its steps by the checks made, and says nothing where hardly a path was checked", () => {
    const own = old(), fit = (log: Log) => wholly(modelFitSlices(own, log.cases.table, log.cases.running));
    expect(fit(loans)).toBeNull();
    check(own, LINE, loans);
    const met = fit(loans)!;
    expect([met[1], met[0], met[101]]).toEqual([MET, MISSED, MISSED]);
    // Another log of the same paths, its steps in another order.
    const other = logOf([trace("x", [[M, 0], [P, 1], [H, 2], [O, 3]]), trace("y", [[P, 0], [H, 1], [O, 2]])]);
    expect(fit(other)).toBeNull();
    const known = logOf([trace("y", [[P, 0], [H, 1], [O, 2]]), trace("z", [[P, 0], [M, 1], [H, 2], [O, 3]])]);
    expect([...fit(known)!]).toEqual([MET, MISSED]);
  });
  it("gives the steps, times and choices that are not kept to, by names that stand in a sentence", () => {
    const own = old();
    check(own, LINE, loans);
    expect(wholly(comparedRuleSlices(loans.cases, counted(loans)))).toEqual([]);
    rememberModel(own);
    const rules = wholly(comparedRuleSlices(loans.cases, counted(loans)));
    expect(rules.map(({ rule, kept }) => [ruleWords(rule), ruleBroken(rule), kept.met, kept.missed])).toEqual([
      ["“old.bpmn”: all it says", "cases that do not do all “old.bpmn” says", 80, 120],
      ["“old.bpmn”: the steps as drawn", "cases that differ from “old.bpmn”", 90, 110],
      ["“Value the house”: max. 7 days", "cases that take longer than 7 days to come to “House valued”", 180, 20],
      ["“From 400,000?” as Loan amount says", "cases that go another way at “From 400,000?” than the model says", 175, 25]]);
    // What every case keeps to is no rule to tell them apart by.
    rememberModel(young());
    expect(wholly(comparedRuleSlices(loans.cases, counted(loans))).map(({ rule }) => ruleWords(rule))).toEqual(["“Value the house”: max. 5 days", "“From 300,000?” as Loan amount says"]);
    rememberModel(own);
    leaveModelOut(own, true);
    expect(comparedModel(loans.names)!.out).toBe(true);
    expect(wholly(comparedRuleSlices(loans.cases, counted(loans)))).toEqual([]);
  });
  it("does not take a case that has not come to a choice for one that may yet go wrong", () => {
    const [one] = wholly(modelChoicesSlices(old(), loans.cases.table, loans.cases.running)), short = { ...one, ways: one.ways.map((went, at) => at === 1 ? 0 : went) as Int32Array };
    expect(choiceRule(short).met[1]).toBe(NOT_FOR);
  });
});

describe("round RL: two versions of a drawing", () => {
  const versions = () => { const own = young(), former = old(); return wholly(versionsSlices(own, former, loans.cases, clockOf(loans), counted(loans))); };
  it("says what is another way in them, each with how the cases keep to it", () => {
    expect(versions().changes).toEqual([
      { kind: "step", what: "“Screen customer”", own: "drawn: 100 cases do it (50%)", former: "not drawn" },
      { kind: "lane", what: "“Get second vote”", own: "in the lane “Risk”", former: "in the lane “Office”" },
      { kind: "time", what: "The time for “Value the house”", own: "max. 5 days after “Customer screened”: 20 of 200 cases late", former: "max. 7 days after “Papers checked”: 20 of 200 cases late" },
      { kind: "choice", what: "The choice after “House valued”", own: "“From 300,000?”: 25 of 200 cases go another way", former: "“From 400,000?”: 25 of 200 cases go another way" }]);
    // The same words, counted from another step.
    expect(wholly(versionsSlices(model(NEW.replace("max. 5 days", "max. 7 days")), old(), loans.cases, clockOf(loans), counted(loans))).changes.find(({ kind }) => kind === "time")).toMatchObject({ own: "max. 7 days after “Customer screened”: 20 of 200 cases late", former: "max. 7 days after “Papers checked”: 20 of 200 cases late" });
    expect(wholly(versionsSlices(old(), old(), loans.cases, clockOf(loans), counted(loans))).changes).toEqual([]);
  });
  it("finds steps that changed places, were renamed or are gone", () => {
    const line = (names: readonly string[]) => model(draw(["startEvent s", ...names.map((name, at) => `task t${at} ${name}`), "endEvent e"], ["s", ...names.map((_, at) => `t${at}`), "e"].map((id, at, all) => at ? `${all[at - 1]}>${id}` : "").join(" ")));
    const own = line(["Check papers", "Send offer", "Value the house"]), before = line(["Paper check", "Value the house", "Send offer", "File the papers away"]);
    expect(wholly(versionsSlices(own, before, loans.cases, clockOf(loans), counted(loans))).changes.map(({ kind, what, own: now, former }) => [kind, what, now, former])).toEqual([
      ["step", "“File the papers away”", "not drawn", "drawn, not in the log"], ["name", "“Check papers”", "called “Check papers”", "called “Paper check”"], ["order", "“Offer sent” and “House valued”", "“Offer sent” first", "“House valued” first"]]);
  });
  it("tells which of the two the cases follow, and since when", () => {
    expect(versions().fits).toBeNull();
    check(old(), LINE, loans); check(young(), [P, M, H, O], loans);
    const found = versions(), said = versionLines(found).map((line) => line.map((run) => typeof run === "string" ? run : run.b).join(""));
    expect(versionGroups(found).map(({ label, cases }) => [label, cases.length])).toEqual([["Only as new.bpmn has them", 65], ["Only as old.bpmn has them", 90], ["As neither has them", 45]]);
    expect(said[0]).toBe("65 of 200 cases (33%) take the steps as new.bpmn has them, 90 (45%) as old.bpmn has them. 45 cases (23%) go neither way.");
    expect(said[1]).toMatch(/^Since .* of the cases started take the steps as new\.bpmn has them, none before\.$/);
    expect(versionTables(found, loans.traces).map(({ name, rows }) => [name, [...rows].length])).toEqual([["Two versions", 4], ["Cases by version", 200]]);
    const of = { cases: loans.cases, traces: loans.traces, clock: clockOf(loans), small: true, log: { data: { activities: [] }, fileBase: "log" } } as never;
    const html = renderToStaticMarkup(createElement(ModelVersions, { versions: found, of, busy: false, onOther: () => {}, onLeave: () => {} }));
    expect(html).toContain("new.bpmn beside old.bpmn");
    expect(html).toContain("Check against old.bpmn");
    expect(versionNames({ own: old(), former: { ...young(), name: "old.bpmn" } })).toEqual({ own: "old.bpmn (this one)", former: "old.bpmn (the other one)" });
  });
  it("keeps the drawing checked before as the former one, only where it is of the same process", () => {
    const { names } = loans;
    keepFormer(old(), names); rememberModel(old());
    expect(formerOf(old(), names)).toBeNull();
    keepFormer(young(), names); rememberModel(young());
    expect(formerOf(young(), names)?.name).toBe("old.bpmn");
    // The same one again, after a filter.
    keepFormer(young(), names);
    expect(formerOf(young(), names)?.name).toBe("old.bpmn");
    keepFormer(old(), names); rememberModel(old());
    expect(formerOf(old(), names)?.name).toBe("new.bpmn");
    const other = model(draw(["task a Papers checked", "task x Book a flight", "task y Hire a car"], "a>x x>y"));
    keepFormer(other, names); rememberModel(other);
    expect(formerOf(other, names)).toBeNull();
  });
  it("takes over what was said by hand, but counts a step the new one draws", () => {
    rememberModel(withUncounted(old(), [M, V]));
    const read = knownOfVersion(young(), loans.names);
    expect([...read.uncounted]).toEqual([]);
    rememberModel(withUncounted(model(draw(["task a Check papers", "task b Value the house", "task o Send offer"], "a>b b>o")), [M, V]));
    expect([...knownOfVersion(model(draw(["task a Check papers", "task m Screen customer", "task b Value the house", "task o Send offer"], "a>m m>b b>o")), loans.names).uncounted]).toEqual([V]);
  });
  it("says it in the report, with since when a time and a choice are kept to better", () => {
    keepFormer(old(), loans.names); rememberModel(old()); keepFormer(young(), loans.names);
    const { blocks, tables } = wholly(modelFindingsSlices(young(), loans.cases, loans.traces, { measure: (from, to) => (to - from) / 1000, duration: (seconds) => `${seconds}s`, person: () => true, counted: counted(loans) })), text = JSON.stringify(blocks);
    expect(text).toContain("new.bpmn beside old.bpmn");
    expect(text).toMatch(/Fewer since Apr 2024"\},": 1\.8% of the cases started since then, 25% before/);
    expect(tables.map(({ name }) => name)).toContain("Two versions");
  });
});

describe("round RL: more of what a drawing says", () => {
  it("takes a remark without a line for the step it stands beside", () => {
    const boxes = ["a 0 0 100 80", "b 200 0 100 80", "near 200 120 100 30", "between 110 0 80 30", "far 200 600 100 30"], file = readBpmn(draw(["task a Check papers", "task b Value the house", "note near max. 5 days", "note between max. 2 days", "note far max. 9 days"], "a>b", "", boxes))!;
    expect([...notesOf(file, "p")]).toEqual([["b", ["max. 5 days"]]]);
    expect([...notesOf(readBpmn(draw(["task b Value the house", "note far max. 9 days"], "", "", [boxes[1], boxes[4]]))!, "p")]).toEqual([]);
    const tied = readBpmn(draw(["task a Check papers", "task b Value the house", "note near max. 5 days"], "a>b a~near", "", boxes.slice(0, 3)))!;
    expect([...notesOf(tied, "p")]).toEqual([["a", ["max. 5 days"]]]);
  });
  it("holds the whole case against a time for it, from its first step to its last", () => {
    const drawn = (text: string) => model(draw(["startEvent s", "task a Check papers", "task b Value the house", "task o Send offer", "endEvent e", `note n ${text}`], "s>a a>b b>o o>e e~n"));
    expect(drawnDeadlines(drawn("Durchlaufzeit gesamt max. 9 Tage"), loans.names).map(({ whole, from, by }) => [whole, [...from], [...by]])).toEqual([[true, [P], [O]]]);
    expect(drawnDeadlines(drawn("Average lead time 9 days"), loans.names).filter(({ whole }) => whole)).toEqual([]);
    const late = logOf([...Array.from({ length: 30 }, (_, at) => trace(`c${at}`, [[P, at * DAY], [H, at * DAY + 5], [P, at * DAY + 96], [H, at * DAY + 100], [O, at * DAY + (at % 3 ? 5 : 12) * DAY]])), trace("runs", [[P, 20 * DAY], [H, 33 * DAY]])]);
    const [kept] = wholly(modelDeadlinesSlices(drawn("lead time within 9 days"), late.cases, counted(late)));
    expect(kept.broken.map(({ index, how }) => [late.traces[index].case_id, how])).toEqual([...Array.from({ length: 10 }, (_, at) => [`c${3 * at}`, "late"]), ["runs", "waits"]]);
    expect(deadlineWords(kept, () => "5 days").broken[0]).toMatch(/^11 of 31 cases take longer than 9 days to come to “Offer sent” after “Papers checked”\. 1 of them still waits\./);
    expect(deadlineRule(kept, late.cases).kept.missed).toBe(kept.broken.length);
  });
  it("does not miss a clock in the log", () => {
    const own = model(draw(["daily s Every Monday", "task a Check papers", "clock w Cooling-off 5 days", "task o Send offer"], "s>a a>w w>o"));
    expect(matchWords(own, loans.names)).toMatchObject({ head: "All 2 steps of the model are in the log", lines: ["All of them have another name there."] });
  });
});

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import { readBpmn } from "../src/bpmn-file";
import { bpmnDrawing, bpmnSvg, PRINT_PALETTE } from "../src/bpmn-picture";
import { MET, MISSED, NOT_FOR } from "../src/case-target";
import { conditionWords, meets, numberConditions, numbersSaid, saysNo, saysYes, valuesSaid } from "../src/choice-words";
import { ModelChoices, ModelLanes } from "../src/components/ModelFindings";
import { dataClock } from "../src/log-clock";
import { brokenAt, choiceFigures, choiceName, choiceRule, choiceTables, keptWords, modelChoicesSlices, speaksOf, waysWords } from "../src/model-choices";
import { lanesOf, modelFlow } from "../src/model-flow";
import { handsTables, modelHandsSlices, sameWords, whoWords, wrongWords } from "../src/model-hands";
import { modelFindingsSlices } from "../src/model-report";
import { modelTimesSlices, timeFigures, timeTable, timeWords } from "../src/model-times";
import { logCasesSlices } from "../src/over-time";
import { drawnModel, forgetSessionModel, modelDrawing, modelForLog, rememberModel, withColumn, type OwnModel } from "../src/own-model";
import { drawnPicture } from "../src/report-pictures";
import { wholly } from "../src/slices";
import { sheetWords } from "../src/workbook-cover";
import type { MineraExport, Trace } from "../src/types";

type Arrow = readonly [string, string, string?, string?];
/** A BPMN file of a few steps; `lanes`: what stands in each. */
const bpmn = (nodes: readonly (readonly [string, string, string])[], flows: readonly Arrow[], lanes: Record<string, string[]> = {}, inside = "") => `<definitions><process id="p"><laneSet id="s">${Object.entries(lanes).map(([name, ids], at) => `<lane id="l${at}" name="${name}">${ids.map((id) => `<flowNodeRef>${id}</flowNodeRef>`).join("")}</lane>`).join("")}</laneSet>${nodes.map(([kind, id, name]) => `<${kind} id="${id}" name="${name}"/>`).join("")}${flows.map(([from, to, name = "", said], at) => `<sequenceFlow id="f${at}" sourceRef="${from}" targetRef="${to}" name="${name}">${said ? `<conditionExpression>${said}</conditionExpression>` : ""}</sequenceFlow>`).join("")}${inside}</process></definitions>`;
const NODES = [["startEvent", "start", "Application received"], ["task", "enter", "Enter application"], ["exclusiveGateway", "much", "Over 10,000 €?"], ["task", "second", "Second vote"], ["exclusiveGateway", "join", ""], ["task", "file", "File the papers"], ["task", "pay", "Pay out loan"], ["endEvent", "end", ""]] as const;
const FLOWS: readonly Arrow[] = [["start", "enter"], ["enter", "much"], ["much", "second", "yes"], ["much", "join", "no"], ["second", "join"], ["join", "file"], ["file", "pay"], ["pay", "end"]];
const LANES = { "Front office": ["start", "enter"], "Back office": ["second", "file", "pay"] };
const LOAN = bpmn(NODES, FLOWS, LANES);
const LOG = ["Application received", "Application entered", "Second vote", "Loan paid out"];

interface Kind { many: number; amount: number; second: boolean; votes?: string; team?: string; }
const day = (at: number, hour = 8) => new Date(Date.UTC(2024, 0, 1 + at, hour)).toISOString();
const KINDS: readonly Kind[] = [{ many: 60, amount: 5_000, second: false }, { many: 24, amount: 20_000, second: true }, { many: 6, amount: 20_000, second: true, votes: "A. Kern" }, { many: 5, amount: 20_000, second: false }, { many: 3, amount: 10_000, second: true }, { many: 2, amount: 5_000, second: false }];
/** Received, a day later entered, two days later voted on, ten days after the last step paid. */
const traces = (kinds: readonly Kind[] = KINDS): Trace[] => kinds.flatMap(({ many, amount, second, votes = "B. Wirth", team }, kind) => Array.from({ length: many }, (_, at) => {
  const from = at % 28, event = (activity: number, on: number, resource: string) => ({ activity, timestamp: day(from + on), resource, attributes: team ? { Team: resource === "A. Kern" ? "Front office" : activity === 2 ? team : "Back office" } : {} });
  return { case_id: `${kind}-${at}`, attributes: { "Loan amount": String(amount), Channel: at % 2 ? "Web" : "Branch" }, events: [event(0, 0, "Portal"), event(1, 1, "A. Kern"), ...(second ? [event(2, 3, votes)] : []), event(3, second ? 13 : 11, "B. Wirth")] };
})) as unknown as Trace[];
const casesOf = (all: readonly Trace[], names = LOG) => wholly(logCasesSlices(all, names, null));
const person = (name: string) => name !== "Portal";
const taken = (own: OwnModel, all = traces(), names = LOG) => { const { table, running } = casesOf(all, names); return wholly(modelChoicesSlices(own, table, running)); };
const loan = () => drawnModel("loan.bpmn", LOAN, LOG)!;
const seconds = (from: number, to: number) => (to - from) / 1000;
const days = (value: number) => `${Math.round(value / 8640) / 10} days`;

describe("round RJ: what a drawing says at a choice", () => {
  it("reads numbers in the words people write them", () => {
    const said = (text: string) => { const own = numbersSaid(text); return own && conditionWords(own); };
    expect(["Ab 400.000 €?", "> 10.000", "Amount over 5k", "höchstens 1,5 Mio €", "unter 500 EUR", "1,000 – 5,000", "between 100 and 200", "${amount >= 5000 && amount < 9000}", "nicht über 100", "1000 or more", "bis zu 25.000 £", "5000 < amount"].map(said))
      .toEqual(["400,000 or more", "over 10,000", "over 5,000", "up to 1,500,000", "under 500", "1,000 to 5,000", "100 to 200", "5,000 to under 9,000", "up to 100", "1,000 or more", "up to 25,000", "over 5,000"]);
    expect(["nach mehr als 14 Tagen", "over 3 weeks", "Good enough?", "a > 5 || b > 3", "Level 2"].map(said)).toEqual([null, null, null, null, null]);
  });
  it("knows yes, no and all others, and the values a way names", () => {
    expect(["ja", "Yes", "oui.", "sì"].map(saysYes)).toEqual([true, true, true, true]);
    expect(["nein", "No", "sonst", "others", "alle anderen", "Rest", "andere"].map(saysNo)).toEqual(Array(7).fill(true));
    expect(["Materials", "Notary", "Restaurant"].some(saysNo)).toBe(false);
    expect(valuesSaid({ name: "New / Premium", condition: "" })).toEqual(["New / Premium", "New", "Premium"]);
    expect(valuesSaid({ name: "x", condition: "${kind == 'new'}" })).toEqual(["new"]);
    expect(valuesSaid({ name: "others", condition: "" })).toEqual([]);
  });
  it("gives each way its numbers, the other of two all others", () => {
    const way = (name: string, condition = "") => ({ id: name, name, condition, to: null, next: { steps: new Set<string>(), ends: false } });
    const [yes, no] = numberConditions({ name: "Ab 400.000 €?", branches: [way("ja"), way("nein")] })!;
    expect([meets(yes!, 400_000), meets(no!, 400_000), meets(no!, 399_999)]).toEqual([true, false, true]);
    expect(numberConditions({ name: "", branches: [way("> 100"), way("")] })!.map((one) => conditionWords(one!))).toEqual(["over 100", "up to 100"]);
    expect(numberConditions({ name: "Good?", branches: [way("yes"), way("no")] })).toBeNull();
  });
  it("speaks of a column by the words of its name", () => {
    expect([speaksOf(["Loan amount > 5"], "LoanAmount"), speaksOf(["Darlehen ab 5?"], "Darlehensbetrag"), speaksOf(["Ab 5 €?", "ja"], "Darlehensbetrag")]).toEqual([true, true, false]);
  });
});

describe("round RJ: the way through a drawing", () => {
  const same = new Map(LOG.map((name) => [name, [name]])), file = readBpmn(LOAN)!, { match } = loan();
  it("is read with its lanes and what decides", () => {
    expect(file.lanes.map(({ name, holds }) => [name, holds])).toEqual([["Front office", ["start", "enter"]], ["Back office", ["second", "file", "pay"]]]);
    expect(readBpmn(bpmn([["task", "a", "A"], ["task", "b", "B"]], [["a", "b", "", "${amount &gt; 5}"]]))!.flows[0]).toMatchObject({ name: "", condition: "${amount > 5}" });
    expect([...lanesOf(file, "p")]).toContainEqual(["pay", "l1"]);
  });
  it("looks through what the log does not have", () => {
    const flow = modelFlow(file, "p", match, LOG), [choice] = flow.choices;
    expect([...flow.before("pay")!.steps].sort()).toEqual(["Application entered", "Second vote"]);
    expect([flow.before("file"), flow.before("start")!.ends, flow.before("pay")!.ends]).toEqual([null, true, false]);
    expect(choice).toMatchObject({ name: "Over 10,000 €?", several: false, first: false });
    expect(choice.branches.map(({ name, to, next }) => [name, to, [...next.steps]])).toEqual([["yes", "Second vote", ["Second vote"]], ["no", "File the papers", ["Loan paid out"]]]);
  });
  it("goes through subprocesses, and names the next choice instead of what is behind it", () => {
    const inner = `<subProcess id="s" name="Decide"><startEvent id="i"/><task id="x" name="Second vote"/><sequenceFlow id="g" sourceRef="i" targetRef="x"/></subProcess>`;
    const own = readBpmn(bpmn([["task", "a", "Application received"], ["exclusiveGateway", "g1", "Fine?"], ["exclusiveGateway", "g2", "Large?"], ["task", "b", "Loan paid out"], ["endEvent", "e", ""]], [["a", "g1"], ["g1", "g2", "yes"], ["g1", "e", "no"], ["g2", "s", "yes"], ["g2", "b", "no"], ["s", "b"]], {}, inner))!, flow = modelFlow(own, "p", same, LOG);
    expect(flow.choices.map(({ name, branches }) => [name, branches.map(({ to, next }) => [to, [...next.steps].sort(), next.ends])])).toEqual([
      ["Fine?", [["Large?", ["Loan paid out", "Second vote"], false], [null, [], true]]], ["Large?", [["Second vote", ["Second vote"], false], ["Loan paid out", ["Loan paid out"], false]]]]);
    expect([...flow.before("b")!.steps].sort()).toEqual(["Application received", "Second vote"]);
  });
});

describe("round RJ: whether the choices are kept to", () => {
  it("holds each case's number against the way it goes", () => {
    const [one] = taken(loan());
    expect([one.came, one.went, one.rule?.label]).toEqual([100, [33, 67], "Loan amount"]);
    expect(one.kept.map(({ way, of, broken }) => [way, of, broken.length])).toEqual([[0, 35, 5], [1, 65, 3]]);
    expect(keptWords(one).broken.map(({ words }) => words)).toEqual(["5 of the 35 cases with Loan amount of over 10,000 do not go “yes”, to “Second vote”.", "3 of the 65 cases with Loan amount of up to 10,000 do not go “no”, to “File the papers”."]);
    expect(keptWords(one).line).toBe("92 of 100 cases go the way Loan amount says.");
    expect(waysWords(one)).toBe("Of 100 cases 67 go “no”, to “File the papers” (67%), 33 “yes”, to “Second vote” (33%).");
    expect(brokenAt(one)).toHaveLength(8);
    const { met, kept } = choiceRule(one);
    expect([kept, met[0], met[90], met.includes(NOT_FOR)]).toEqual([{ met: 92, missed: 8 }, MET, MISSED, false]);
  });
  it("says so where all are, and asks nothing of cases that never came to it", () => {
    const all = [...traces([{ many: 30, amount: 5_000, second: false }, { many: 10, amount: 20_000, second: true }]), { case_id: "open", attributes: { "Loan amount": "20000", Channel: "Web" }, events: [{ activity: 0, timestamp: day(0), resource: "Portal" }] } as unknown as Trace], [one] = taken(loan(), all);
    expect([one.came, one.kept.flatMap(({ broken }) => broken), keptWords(one).line]).toEqual([40, [], "All 40 cases go the way Loan amount says."]);
  });
  it("goes by a value the ways name, all others the other way", () => {
    const text = bpmn(NODES.map(([kind, id, name]) => [kind, id, id === "much" ? "Which channel?" : name] as const), FLOWS.map((flow) => flow[2] === "yes" ? [flow[0], flow[1], "Web"] : flow[2] === "no" ? [flow[0], flow[1], "others"] : flow));
    const [one] = taken(drawnModel("loan.bpmn", text, LOG)!);
    expect([one.rule?.label, one.rule?.words]).toEqual(["Channel", ["“Web”", "not “Web”"]]);
    expect(one.kept.reduce((sum, { of }) => sum + of, 0)).toBe(100);
  });
  it("says only how many go each way where nothing in the log decides", () => {
    const [one] = taken(drawnModel("loan.bpmn", LOAN.replace("Over 10,000 €?", "Doubts?"), LOG)!);
    expect([one.rule, one.columns, one.kept, keptWords(one).line]).toEqual([null, [], [], null]);
    expect(choiceName({ name: "", from: new Set(["A", "B"]) })).toBe("The choice after “A” or “B”");
  });
  it("counts a case that comes to a choice twice on both ways, and one that is over at the end", () => {
    const again = bpmn([["task", "a", "Application entered"], ["exclusiveGateway", "g", "Complete?"], ["task", "b", "Second vote"], ["endEvent", "e", ""]], [["a", "g"], ["g", "b", "no"], ["b", "a"], ["g", "e", "yes"]]);
    const cases = [[1, 2, 1, 2, 1], [1]].map((steps, at) => ({ case_id: String(at), events: steps.map((activity, on) => ({ activity, timestamp: day(on) })) })) as unknown as Trace[], { table } = casesOf(cases);
    const [one] = wholly(modelChoicesSlices(drawnModel("x.bpmn", again, LOG)!, table, new Uint8Array(2)));
    expect([one.came, one.went]).toEqual([2, [1, 1]]);
  });
  it("keeps the column chosen by hand, also none", () => {
    forgetSessionModel();
    const none = withColumn(loan(), "much", "");
    expect(taken(none)[0].rule).toBeNull();
    rememberModel(none);
    expect(taken(drawnModel("loan.bpmn", LOAN, LOG, modelForLog(LOG)!)!)[0].rule).toBeNull();
    forgetSessionModel();
    const [{ columns }] = taken(loan());
    expect(columns.map(({ label }) => label)).toEqual(["Loan amount"]);
  });
  it("stands on the drawing and in a workbook", () => {
    const all = taken(loan()), { nodes, lines } = choiceFigures(all), tables = choiceTables(all, traces());
    expect(nodes.get("much")).toMatchObject({ wrong: "8 other way", figure: null });
    expect([...lines]).toEqual([["f2", "33%"], ["f3", "67%"]]);
    expect(tables.map(({ name, rows }) => [name, [...rows].length])).toEqual([["The model's choices", 2], ["Another way", 8]]);
    expect([...tables[1].rows][0].slice(1)).toEqual(["Over 10,000 €?", "Loan amount: 20,000", "“yes”, to “Second vote”", "“no”, to “File the papers”"]);
    for (const table of tables) expect(sheetWords(table)).toMatch(/^(?:How|Every)/);
  });
});

describe("round RJ: waits before the drawing's steps", () => {
  const own = loan(), { table } = casesOf(traces()), times = wholly(modelTimesSlices(own, table, seconds));
  it("are counted from the step the drawing has before", () => {
    expect([times.of.get("enter"), times.of.get("second"), times.of.get("pay")].map((time) => [time!.waits, time!.wait / 86_400])).toEqual([[100, 1], [33, 2], [100, 10]]);
    expect([times.of.has("start"), times.of.has("file")]).toEqual([false, false]);
    expect(timeWords(own, times, days)).toBe("Most waiting is before “Pay out loan”: cases typically wait 10 days for it, 86% of all waiting between the model's steps.");
    expect(timeFigures(own, times, days, days).get("pay")).toMatchObject({ wait: "10 days", figure: null, tint: 1 });
    expect(timeFigures(own, times, days, days).get("file")).toMatchObject({ absent: true });
    expect([...timeTable(own, times)[0].rows].at(-1)!.slice(0, 4)).toEqual(["Pay out loan", "Loan paid out", 100, 240]);
  });
  it("count a step done again only once, and what the drawing does not know not at all", () => {
    const names = [...LOG, "Note written"], one = { case_id: "1", events: [[0, 0], [1, 1], [4, 5], [3, 7], [3, 9]].map(([activity, on]) => ({ activity, timestamp: day(on) })) } as unknown as Trace;
    const found = wholly(modelTimesSlices(drawnModel("loan.bpmn", LOAN, names)!, casesOf([one], names).table, seconds));
    expect([found.of.get("pay")!.waits, found.of.get("pay")!.wait / 86_400]).toEqual([1, 6]);
  });
});

describe("round RJ: who works in the lanes", () => {
  const hands = (all: readonly Trace[], who = person) => wholly(modelHandsSlices(loan(), casesOf(all).table, who))!;
  it("finds one person at work in two lanes of a case", () => {
    const found = hands(traces());
    expect(found.lanes.map((lane) => [lane.lane, lane.steps, whoWords(lane)])).toEqual([["Front office", ["Application received", "Application entered"], "Portal 100, A. Kern 100"], ["Back office", ["Second vote", "Loan paid out"], "B. Wirth 127, A. Kern 6"]]);
    expect(found.same.map(sameWords)).toEqual(["In 6 of the 100 cases with work of people in both “Front office” and “Back office” (6%) one person does steps of both, most often “Application entered” and “Second vote”"]);
    expect([found.wrong, found.roles]).toEqual([[], null]);
    expect([...handsTables(found, traces())[1].rows]).toHaveLength(6);
  });
  it("does not where one name stands on every step of every case", () => {
    const owned = traces().map((trace) => ({ ...trace, events: trace.events.map((event) => ({ ...event, resource: "C. Owner" })) }));
    expect([hands(owned).same, hands(owned).able]).toEqual([[], 0]);
    expect(hands(traces(), (name) => name === "B. Wirth").same).toEqual([]);
  });
  it("holds a column that names the lanes against them", () => {
    const found = hands(traces([{ many: 40, amount: 5, second: true, team: "Back office" }, { many: 4, amount: 5, second: true, team: "Front office" }]));
    expect(found.roles).toEqual({ label: "Team" });
    // The portal's step is the front office's in the drawing.
    expect(found.wrong.map(({ step, by, cases }) => [step, by, cases.length])).toEqual([["Application received", "Back office", 44], ["Second vote", "Front office", 4]]);
    expect(wrongWords(found.wrong[1])).toBe("“Second vote” stands in the lane “Back office”, but “Front office” does it in 4 cases, 9% of the times it is done");
  });
  it("says nothing of a drawing without lanes", () => {
    expect(wholly(modelHandsSlices(drawnModel("x.bpmn", bpmn(NODES, FLOWS), LOG)!, casesOf(traces()).table, person))).toBeNull();
  });
});

describe("round RJ: on the page and in the report", () => {
  beforeEach(forgetSessionModel);
  const all = traces(), cases = casesOf(all), own = loan(), data = { dataset: "loan.csv", trace_count: 100, activities: LOG.map((name) => ({ name })) } as unknown as MineraExport;
  const of = { cases, traces: all, clock: dataClock(data, all), small: true, log: { fileBase: "loan" } as never };
  it("leads with the choice that is not kept to", () => {
    const html = renderToStaticMarkup(createElement(ModelChoices, { taken: taken(own), of, busy: false, onColumn: () => {} }));
    expect(html).toContain("8 cases go another way than the model says");
    expect(html).toContain("no column of the log");
    expect(html).toContain("Show the cases");
    expect(renderToStaticMarkup(createElement(ModelChoices, { taken: [], of, busy: false, onColumn: () => {} }))).toBe("");
  });
  it("lists the lanes", () => {
    const html = renderToStaticMarkup(createElement(ModelLanes, { hands: wholly(modelHandsSlices(own, cases.table, person))!, of }));
    expect(html).toContain("In 6 of the 100 cases");
    expect(html).toContain("B. Wirth 127, A. Kern 6");
  });
  it("tells all three in the report", () => {
    const found = wholly(modelFindingsSlices(own, cases, all, { measure: seconds, duration: days, person })), said = JSON.stringify(found.blocks);
    for (const words of ["Most waiting is before “Pay out loan”", "The model's choices", "5 of the 35 cases with Loan amount of over 10,000", "Who works in the model's lanes", "In 6 of the 100 cases"]) expect(said).toContain(words);
    expect(found.tables.map(({ name }) => name)).toEqual(["Waits in the model", "The model's choices", "Another way", "Who works in the lanes", "Across lanes"]);
  });
  it("draws shares at the arrows, a count of other ways above the choice's name, waits above the steps", () => {
    const place = (id: string, x: number, w: number, h: number) => `<BPMNShape bpmnElement="${id}"><Bounds x="${x}" y="${100 - h / 2}" width="${w}" height="${h}"/></BPMNShape>`;
    const drawn = LOAN.replace("</definitions>", `<BPMNDiagram><BPMNPlane bpmnElement="p">${NODES.map(([kind, id], at) => place(id, at * 160, kind === "task" ? 100 : 40, kind === "task" ? 80 : 40)).join("")}${FLOWS.map((_, at) => `<BPMNEdge bpmnElement="f${at}"><waypoint x="${at * 160}" y="100"/><waypoint x="${at * 160 + 60}" y="100"/></BPMNEdge>`).join("")}</BPMNPlane></BPMNDiagram></definitions>`);
    const model = drawnModel("loan.bpmn", drawn, LOG)!, { nodes, lines } = choiceFigures(taken(model)), drawing = modelDrawing(model)!, svg = bpmnSvg(drawing, nodes, PRINT_PALETTE, "x", lines);
    expect(svg).toContain(">33%</text>");
    expect(drawnPicture(drawing, nodes, lines).svg).toContain(">67%</text>");
    const y = (text: string) => Number(new RegExp(`y="([-\\d.]+)"[^>]*>${text}`).exec(svg)![1]);
    expect(y("8 other way")).toBeLessThan(y("Over 10,000 €\\?"));
    expect(bpmnSvg(drawing, timeFigures(model, wholly(modelTimesSlices(model, cases.table, seconds)), days, days), PRINT_PALETTE, "x")).toContain(">10 days</text>");
    expect(bpmnDrawing(readBpmn(LOAN)!, "p")).toMatchObject({ laid: true }); // Round RM: laid out where the file has no places.
  });
});

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import { readBpmn } from "../src/bpmn-file";
import { bpmnForLog, pnmlForLog } from "../src/bpmn-for-log";
import { bpmnDrawing, bpmnSvg, PRINT_PALETTE } from "../src/bpmn-picture";
import { OwnModelNames, OwnModelResult } from "../src/components/OwnModel";
import { keepCheck } from "../src/kept-checks";
import { modelCheck, pathWords, pickedWords, stepsWords } from "../src/model-check";
import { drawnSteps, guessedSteps, sameStep, stepsFor } from "../src/model-steps";
import { drawnModel, extraSteps, forgetSessionModel, guessWords, knownOf, matchWords, modelDrawing, modelForLog, modelToCheck, openOwnModel, rememberModel, stepCases, stepFigures, tooFewFound, withProcess, withStep, withUncounted, withUndrawn } from "../src/own-model";
import { drawnPicture, drawnRows } from "../src/report-pictures";
import { checkUsualWay, usualWaySlices } from "../src/usual-way";
import type { AlignmentMove, Alignments, MineraExport, Trace } from "../src/types";
import { dataClock } from "../src/log-clock";

/** A loan as a bank draws it: events, a choice, a step the log does not have, a pool for the customer. */
const FLOWS = [["start", "enter"], ["enter", "check"], ["check", "ok"], ["ok", "file", "yes"], ["ok", "no", "no"], ["file", "offer"], ["offer", "signed"], ["signed", "pay"], ["pay", "paid"]] as const;
const NODES = [["startEvent", "start", "Application received"], ["userTask", "enter", "Enter application"], ["serviceTask", "check", "Check credit rating"], ["exclusiveGateway", "ok", "Good enough?"], ["task", "file", "File the papers"], ["sendTask", "offer", "Send offer"], ["intermediateCatchEvent", "signed", "Contract signed"], ["task", "pay", "Pay out loan"], ["endEvent", "paid", "Loan paid out"], ["endEvent", "no", "Application rejected"]] as const;
const LOAN = `<?xml version="1.0"?><bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="x" xmlns:dc="y" xmlns:di="z">
<bpmn:collaboration id="c"><bpmn:participant id="customer" name="Customer"/><bpmn:participant id="bank" name="Bank &amp; Co" processRef="loan"/></bpmn:collaboration>
<bpmn:process id="loan">${NODES.map(([kind, id, name]) => `<bpmn:${kind} id="${id}" name="${name}">${id === "start" ? "<bpmn:messageEventDefinition/>" : ""}</bpmn:${kind}>`).join("")}${FLOWS.map(([from, to, name], at) => `<bpmn:sequenceFlow id="f${at}" sourceRef="${from}" targetRef="${to}"${name ? ` name="${name}"` : ""}/>`).join("")}</bpmn:process>
<bpmndi:BPMNDiagram><bpmndi:BPMNPlane bpmnElement="c"><bpmndi:BPMNShape bpmnElement="bank" isHorizontal="true"><dc:Bounds x="0" y="0" width="1900" height="260"/></bpmndi:BPMNShape>
${NODES.map(([kind, id], at) => `<bpmndi:BPMNShape bpmnElement="${id}"><dc:Bounds x="${60 + at * 180}" y="${/Event/.test(kind) ? 102 : 80}" width="${/Event|Gateway/.test(kind) ? 36 : 100}" height="${/Event|Gateway/.test(kind) ? 36 : 80}"/></bpmndi:BPMNShape>`).join("")}
${FLOWS.map((_, at) => `<bpmndi:BPMNEdge bpmnElement="f${at}"><di:waypoint x="${at * 180}" y="120"/><di:waypoint x="${at * 180 + 60}" y="120"/></bpmndi:BPMNEdge>`).join("")}</bpmndi:BPMNPlane></bpmndi:BPMNDiagram></bpmn:definitions>`;
const LOG = ["Application received", "Application entered", "Credit rating checked", "Offer sent", "Contract signed", "Loan paid out", "Rejected", "Offer recalculated"];
const small = (inside: string, more = "") => `<definitions><process id="p">${inside}</process>${more}</definitions>`;
const same = (names: string[]) => new Map(names.map((name) => [name, [name]]));

describe("round RI: a BPMN file as it was drawn", () => {
  it("is read with its events, pools and places", () => {
    const file = readBpmn(LOAN)!;
    expect(file.nodes.find(({ id }) => id === "start")).toMatchObject({ kind: "start", sign: "message", name: "Application received", process: "loan" });
    expect(drawnSteps(file, "loan").map(({ name, event }) => `${name}${event ? "*" : ""}`)).toEqual(["Application received*", "Enter application", "Check credit rating", "File the papers", "Application rejected*", "Send offer", "Contract signed*", "Pay out loan", "Loan paid out*"]);
    expect(readBpmn("<definitions><process")).toBeNull();
  });
  it("is drawn with figures, and escapes what the file says", () => {
    const file = readBpmn(LOAN.replace("Send offer", "Send &lt;b&gt;offer"))!, drawing = bpmnDrawing(file, "loan")!;
    expect(drawing.steps).toHaveLength(9);
    const svg = bpmnSvg(drawing, new Map([["offer", { figure: "1,200", wrong: "−7", title: "Send\n1,200 cases", tint: 0.5, absent: false }]]), PRINT_PALETTE, "x");
    expect(svg).toContain('data-step="offer"');
    expect(svg).toContain(">1,200</text>");
    expect(svg).toContain("Bank &amp; Co");
    expect(svg).not.toContain("<b>");
  });
  it("is cut into rows for a report where it is too wide, never through a step", () => {
    const drawing = bpmnDrawing(readBpmn(LOAN)!, "loan")!, rows = drawnRows(drawing);
    expect(rows.length).toBeGreaterThan(1);
    expect(rows.reduce((sum, { w }) => sum + w, 0)).toBeCloseTo(drawing.fit.w);
    for (let more = 0; more < 400; more += 20) for (const { x } of drawnRows({ ...drawing, fit: { ...drawing.fit, w: drawing.fit.w + more } }).slice(1)) for (const part of drawing.parts) if (part.of === "node") expect(x > part.box.x && x < part.box.x + part.box.w).toBe(false);
    expect(drawnPicture(drawing, new Map()).svg.match(/<use /g)).toHaveLength(rows.length);
    expect(drawnRows({ ...drawing, fit: { ...drawing.fit, h: 3000 } })).toHaveLength(1);
  });
});

describe("round RI: which step is which", () => {
  it("knows a step by its words, whatever their form and order", () => {
    for (const [a, b] of [["Bonität prüfen", "Bonität geprüft"], ["Approve order", "Order approved"], ["Rechnungsprüfung", "Rechnung geprüft"], ["Rechnungseingang", "Rechnung eingegangen"], ["Zahlungsfreigabe", "Zahlung freigegeben"], ["Create purchase order", "PO created"], ["1.2 Check invoice", "Invoice checked"], ["Valider la demande", "Demande validée"]]) expect(sameStep(a, b), `${a} / ${b}`).toBeGreaterThanOrEqual(0.6);
    for (const [a, b] of [["Approved", "Not approved"], ["Mahnung 1 versenden", "Mahnung 2"], ["Check invoice", "Pay invoice"], ["Akte anlegen", "Angebot neu berechnet"]]) expect(sameStep(a, b), `${a} / ${b}`).toBeLessThan(0.6);
  });
  it("takes none twice, and the work before its outcome", () => {
    const { match, unsure } = guessedSteps(drawnSteps(readBpmn(LOAN)!, "loan"), LOG);
    expect(match.get("Pay out loan")).toEqual(["Loan paid out"]);
    expect(match.get("Loan paid out")).toEqual([]);
    expect(match.get("File the papers")).toEqual([]);
    expect(unsure.has("Application rejected")).toBe(true);
    expect(unsure.has("Enter application")).toBe(false);
    expect(stepsFor("Send offer", LOG)[0]).toBe("Offer sent");
  });
});

describe("round RI: the model with the log's names", () => {
  const written = (xml: string, match = same(["A", "B", "C"])) => bpmnForLog(readBpmn(xml)!, "p", match);
  it("makes steps of the events the log has, and asks for nothing it does not have", () => {
    const own = drawnModel("loan.bpmn", LOAN, LOG)!, xml = bpmnForLog(own.bpmn!, "loan", own.match).xml;
    for (const name of ["Application received", "Contract signed", "Offer sent", "Rejected"]) expect(xml).toContain(`<task id="${name === "Application received" ? "minera_1" : { "Contract signed": "signed", "Offer sent": "offer", Rejected: "no" }[name]}" name="${name}">`);
    expect(xml).toContain('<task id="file"></task>');
    expect(xml).not.toContain("File the papers");
    expect(xml).toMatch(/<startEvent id="start"\/>/);
  });
  it("draws the start and the end that were left out", () => {
    const { xml } = written(small('<task id="a" name="A"/><task id="b" name="B"/><sequenceFlow id="f" sourceRef="a" targetRef="b"/>'));
    expect(xml.match(/<startEvent/g)).toHaveLength(1);
    expect(xml.match(/<endEvent/g)).toHaveLength(1);
    expect(xml).toMatch(/sourceRef="minera_\d+" targetRef="a"/);
  });
  it("takes any of several steps, a choice without its diamond, and leaves out what begins by an event", () => {
    const { xml } = written(small('<startEvent id="s"/><task id="a" name="A"/><endEvent id="e"/><sequenceFlow id="f" sourceRef="s" targetRef="a"/><sequenceFlow id="g" sourceRef="a" targetRef="e"/>'), new Map([["A", ["one", "two"]]]));
    expect(xml).toMatch(/<subProcess id="a">.*name="one".*name="two".*<\/subProcess>/);
    const choice = written(small('<startEvent id="s"/><task id="a" name="A"/><task id="b" name="B"/><endEvent id="e"/><sequenceFlow id="f" sourceRef="s" targetRef="a"/><sequenceFlow id="g" name="ok" sourceRef="a" targetRef="b"/><sequenceFlow id="h" name="not ok" sourceRef="a" targetRef="e"/><sequenceFlow id="i" sourceRef="b" targetRef="e"/>'));
    expect(choice.xml).toMatch(/<exclusiveGateway id="(minera_\d+)"\/><sequenceFlow id="minera_\d+" sourceRef="a" targetRef="\1"\/>/);
    const event = written(small('<startEvent id="s"/><endEvent id="e"/><sequenceFlow id="f" sourceRef="s" targetRef="e"/><subProcess id="x" name="Cancelled" triggeredByEvent="true"><startEvent id="t"/></subProcess>'));
    expect(event.left).toEqual(["Cancelled"]);
    expect(event.xml).not.toContain('"x"');
  });
  it("renames the steps of a net, and passes those the log does not have", () => {
    const step = (id: string, name: string) => `<transition id="${id}"><name><text>${name}</text></name></transition>`, net = `<pnml><net><page>${step("t1", "A &amp; B")}${step("t2", "C")}${step("t3", "D")}<arc id="a" source="t3" target="p"/></page></net></pnml>`;
    const out = pnmlForLog(net, new Map([["A & B", ["a<b"]], ["C", []], ["D", ["x", "y"]]]));
    expect(out).toContain('<transition id="t1"><name><text>a&lt;b</text></name></transition>');
    expect(out).toMatch(/<transition id="t2"><name><text>tau<\/text><\/name><toolspecific [^>]*\$invisible\$/);
    expect(out.match(/<text>x<\/text>/g)).toHaveLength(2);
    expect(out).toContain('<arc id="a" source="minera_1_last"');
  });
});

/** Alignments of a few paths against the loan. */
const moves = (text: string): AlignmentMove[] => text.split(",").map((own) => { const type = own[0] === "+" ? "log" : own[0] === "-" ? "model" : "sync"; return { type, activity: null, activity_name: own.replace(/^[+-]/, "") } as unknown as AlignmentMove; });
const aligned = (paths: [string, number][]): Alignments => ({ computed: true, trace_count: paths.reduce((sum, [, count]) => sum + count, 0), variants: paths.map(([text, count]) => { const own = moves(text); return { moves: own, count, activities: [], activity_names: own.filter(({ type }) => type !== "model").map((move) => move.activity_name) }; }) } as unknown as Alignments);
const [REC, ENT, CHK, OFF, SIG, PAY, REJ, CALC] = LOG;
const FULL = [REC, ENT, CHK, OFF, SIG, PAY].join();
const ALIGNED = aligned([[FULL, 60], [[REC, ENT, CHK, REJ].join(), 10], [[REC, ENT, CHK, OFF, `+${CALC}`, SIG, PAY].join(), 8], [[REC, ENT, `-${CHK}`, OFF, SIG, PAY].join(), 6], [[REC, ENT, CHK, OFF, `-${SIG}`, `-${PAY}`].join(), 5], [[`+${SIG}`, `+${PAY}`, `-${REC}`, `-${ENT}`, `-${CHK}`, `-${REJ}`].join(), 7], [[`-${REC}`, `-${ENT}`, `-${CHK}`, OFF, SIG, PAY].join(), 4]]);

describe("round RI: what the cases do against it", () => {
  const own = drawnModel("loan.bpmn", LOAN, LOG)!, activities = LOG.map((name, at) => ({ name, count: 10 - at })) as MineraExport["activities"];
  it("says of cases that had begun before the log where they begin, not what they left out", () => {
    const check = modelCheck(ALIGNED, activities), begin = check.kinds.find(({ kind }) => kind === "begin")!;
    expect(begin).toMatchObject({ cases: 11, steps: [{ step: SIG, cases: 7 }, { step: OFF, cases: 4 }] });
    expect(stepsWords(begin)).toBe("with “Contract signed” (7 cases) and “Offer sent” (4)");
    expect(check.kinds.find(({ kind }) => kind === "more")).toBeUndefined();
    expect(check.kinds.find(({ kind }) => kind === "missing")).toMatchObject({ cases: 6 });
    expect(check.kinds.find(({ kind }) => kind === "stop")).toMatchObject({ cases: 5 });
    expect(pathWords(check.paths.find(({ count }) => count === 7)!)).toBe("Begins with “Contract signed”, in the middle of the model");
    expect(pickedWords({ kind: "begin", step: SIG })).toBe("cases that begin with “Contract signed”, in the middle of the model");
  });
  it("does not count a step set aside", () => {
    expect(modelCheck(ALIGNED, activities).through).toBe(70);
    expect(modelCheck(ALIGNED, activities, new Set([CALC])).through).toBe(78);
  });
  it("does not count from the start what nearly every case does and the model does not draw", () => {
    const data = { trace_count: 100, activities: [...LOG, "Archived"].map((name) => ({ name, count: name === "Archived" ? 99 : name === CALC ? 120 : 90, rework_cases: name === CALC ? 40 : 0 })) } as unknown as MineraExport;
    const read = withUndrawn(drawnModel("loan.bpmn", LOAN, [...LOG, "Archived"])!, data);
    expect([...read.uncounted]).toEqual(["Archived"]);
    const html = renderToStaticMarkup(createElement(OwnModelResult, { own: read, left: [], busy: false, onChange: () => {}, onCheck: () => {}, data, alignments: ALIGNED, activities, check: modelCheck(ALIGNED, activities) }));
    expect(html).toContain("“Archived” stands in nearly every case: the model does not draw it, so it does not count.");
  });
  it("puts the figures on the drawing", () => {
    const check = modelCheck(ALIGNED, activities), figures = stepFigures(own, stepCases(own, ALIGNED, activities, check), 100, LOG);
    expect(figures.get("check")).toMatchObject({ figure: "83", wrong: "−6", absent: false });
    expect(figures.get("offer")).toMatchObject({ wrong: "5 stop" });
    expect(figures.get("offer")!.title).toContain("In the log: “Offer sent”");
    expect(figures.get("signed")!.title).toContain("7 cases begin with it, in the middle of the model");
    expect(figures.get("file")).toMatchObject({ absent: true, figure: null });
  });
  it("shows the drawing, which step is which, and what only the log has", () => {
    const data = { activities, trace_count: 100 } as unknown as MineraExport, html = renderToStaticMarkup(createElement(OwnModelResult, { own, left: ["Cancelled"], busy: false, onChange: () => {}, onCheck: () => {}, data, alignments: ALIGNED, activities, check: modelCheck(ALIGNED, activities) }));
    expect(html).toContain("The model as it was drawn");
    expect(html).toContain("7 of the model&#x27;s 9 steps are in the log");
    expect(html).toContain("“Application rejected” is taken to be “Rejected”. If that is wrong, change it.");
    expect(html).toContain("One step is only in the log");
    expect(html).toContain("The check leaves out “Cancelled”");
  });
  it("goes into the report", async () => {
    const data = { source_id: "s", activities, trace_count: 100 } as unknown as MineraExport;
    keepCheck(data, { step: "result", minerId: "imported", methodId: "alignments", imported: { activities } as never, importedName: null, importedFile: "loan.bpmn", importedGeneration: 1, own: withUncounted(own, [CALC]) });
    const way = await checkUsualWay(data, { onCheckModel: () => Promise.reject(new Error("no")), onRequestAlignment: () => Promise.resolve(ALIGNED) }, new AbortController().signal);
    const slices = usualWaySlices(way, { traces: [] as Trace[], names: LOG, logEnd: null, clock: dataClock(data, []), diagram: null });
    let made = slices.next();
    while (!made.done) made = slices.next();
    const { blocks } = made.value.section;
    expect(blocks.filter(({ kind }) => kind === "picture")).toHaveLength(1);
    expect(JSON.stringify(blocks)).toContain("“Offer recalculated” is only in the log and not counted as a difference.");
    expect(JSON.stringify(blocks)).toContain("78%");
  });
});

describe("round RI: the names chosen by hand", () => {
  beforeEach(forgetSessionModel);
  const own = drawnModel("loan.bpmn", LOAN, LOG)!;
  it("takes a step from the one it was given to, and says what is a guess", () => {
    const next = withStep(own, "File the papers", [REJ]);
    expect(next.match.get("Application rejected")).toEqual([]);
    expect(guessWords(next)).toBeNull();
    expect(matchWords(withStep(own, "File the papers", ["File the papers"]), LOG).lines.at(-1)).toBe("“File the papers” is not in the log either and counts as left out.");
    expect(modelToCheck(withStep(own, "File the papers", ["File the papers"])).file.name).toBe("loan.bpmn");
    expect(extraSteps(own, LOG.map((name) => ({ name, count: 1 })) as MineraExport["activities"])).toEqual([CALC]);
  });
  it("keeps them for the next export, as far as it has these steps", () => {
    rememberModel(withUncounted(withStep(own, "File the papers", [CALC]), [CALC]));
    expect(modelForLog(LOG)?.name).toBe("loan.bpmn");
    expect(modelForLog(["Register", "Decide"])).toBeNull();
    expect(drawnModel("loan.bpmn", LOAN, LOG, knownOf("loan.bpmn"))!.match.get("File the papers")).toEqual([CALC]);
    const later = drawnModel("loan.bpmn", LOAN, LOG.slice(0, 7), knownOf("loan.bpmn"))!;
    expect(later.match.get("File the papers")).toEqual([]);
    expect(later.uncounted.size).toBe(0);
    expect(knownOf("other.bpmn")).toEqual({});
    rememberModel(withStep(own, "File the papers", [REJ]));
    expect(drawnModel("loan.bpmn", LOAN, LOG, { ...knownOf("loan.bpmn"), chosen: [["File the papers", [REJ]]] })!.match.get("Application rejected")).toEqual([]);
  });
  it("asks for them first where hardly any step was found", () => {
    const names = ["T01", "T02", CHK], other = drawnModel("loan.bpmn", LOAN, names)!;
    expect(tooFewFound(own, LOG)).toBe(false);
    expect(tooFewFound(other, names)).toBe(true);
    const html = renderToStaticMarkup(createElement(OwnModelNames, { own: other, names, busy: false, onChange: () => {}, onCheck: () => {}, onClose: () => {} }));
    expect(html).toContain("1 of the model&#x27;s 9 steps is in the log");
    expect(html).toContain("not in the log, count it as left out");
  });
  it("takes the pool the log is of", async () => {
    const two = `<definitions><process id="big">${"abcde".split("").map((id) => `<task id="${id}" name="Pack ${id}${id}"/>`).join("")}</process><process id="small"><task id="x" name="Send offer"/></process></definitions>`;
    const read = (await openOwnModel(new File([two], "two.bpmn"), LOG))!;
    expect(read.process).toBe("small");
    expect(withProcess(read, "big", LOG).steps).toHaveLength(5);
    expect(modelDrawing(read)).toMatchObject({ laid: true }); // Round RM: laid out where the file has no places.
    expect(await openOwnModel(new File(["hello"], "a.xml"), LOG)).toBeNull();
  });
});

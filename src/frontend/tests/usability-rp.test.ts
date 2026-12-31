import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import { readBpmn } from "../src/bpmn-file";
import { ModelSaidRules } from "../src/components/ModelFindings";
import { dataClock } from "../src/log-clock";
import { modelFindingsSlices } from "../src/model-report";
import { forgetModelChecks, modelRuleSlices } from "../src/model-rules";
import { brokenByAny, modelSaidRulesSlices, ruleAside, saidRuleName, saidRuleTables, saidRuleWordsOf } from "../src/model-said-rules";
import { sameStep } from "../src/model-steps";
import { versionsSlices } from "../src/model-versions";
import { notInEvery, pathSteps, someCasesIn, withSomeCases } from "../src/not-every-case";
import { logCasesSlices } from "../src/over-time";
import { drawnModel, forgetSessionModel, withDeadline, type OwnModel } from "../src/own-model";
import { wholly } from "../src/slices";
import type { MineraExport, Trace } from "../src/types";
import { writtenProcess } from "../src/written-process";

const HOUR = 3_600_000, START = Date.UTC(2024, 0, 1, 8);
type Event = readonly [step: string, who: string | null];
const trace = (id: string, events: readonly Event[], attributes: Record<string, string> = {}) => ({ case_id: id, attributes, events: events.map(([activity, resource], at) => ({ activity, timestamp: new Date(START + at * HOUR).toISOString(), resource, attributes: {} })) });
const logOf = (all: readonly ReturnType<typeof trace>[], more: readonly string[] = []) => { const names = [...new Set([...all.flatMap(({ events }) => events.map(({ activity }) => activity)), ...more])], traces = all.map((one) => ({ ...one, events: one.events.map((event) => ({ ...event, activity: names.indexOf(event.activity) })) })) as unknown as Trace[]; return { names, traces, cases: wholly(logCasesSlices(traces, names, null)) }; };
type Log = ReturnType<typeof logOf>;
const model = (text: string, names: readonly string[]): OwnModel => drawnModel("own.bpmn", writtenProcess(text, names).bpmn!, names)!;
const kept = (text: string, log: Log) => wholly(modelSaidRulesSlices(model(text, log.names), log.cases));
const rulesOf = (text: string, names: readonly string[]) => writtenProcess(text, names).plain.split("\n").filter((line) => line.startsWith("Rule: ")).map((line) => line.slice(6));

const AP = ["Invoice registered", "Goods receipt posted", "Invoice approved", "Difference queried", "Difference settled", "Payment run"];
const POLICY = "Invoice policy\n\n1. Invoice is registered\n2. Goods receipt must be posted before approval\n3. Invoice is approved. Whoever registered an invoice may not approve it.\n4. Payment run\n\nNo invoice is paid twice.";
/** a: registered and approved by one; b: paid twice; c: goods receipt after approval; d: none; e: all well. */
const LOG = logOf([
  trace("a", [["Invoice registered", "Ann"], ["Goods receipt posted", "Leo"], ["Invoice approved", "Ann"], ["Payment run", "Tim"]], { Site: "Old Town" }),
  trace("b", [["Invoice registered", "Ann"], ["Goods receipt posted", "Leo"], ["Invoice approved", "Tim"], ["Payment run", "Tim"], ["Payment run", "Tim"]], { Site: "Port" }),
  trace("c", [["Invoice registered", "Ann"], ["Invoice approved", "Tim"], ["Goods receipt posted", "Leo"], ["Payment run", "Tim"]], { Site: "Old Town" }),
  trace("d", [["Invoice registered", "Leo"], ["Invoice approved", "Tim"], ["Payment run", "Ann"]], { Site: "Port" }),
  trace("e", [["Invoice registered", "Leo"], ["Goods receipt posted", "Leo"], ["Invoice approved", "Tim"], ["Payment run", "Ann"]], { Site: "Port" }),
], AP);

beforeEach(() => { forgetSessionModel(); forgetModelChecks(); });

describe("round RP: the rules a procedure gives", () => {
  it("are read from its sentences, and are no steps of it", () => {
    const own = writtenProcess(POLICY, AP);
    expect(own.title).toBe("Invoice policy");
    expect(own.steps).toHaveLength(4);
    expect(rulesOf(POLICY, AP)).toEqual(["“Goods receipt posted” before “Invoice approved”", "“Invoice registered” and “Invoice approved” by different people", "“Payment run” at most once"]);
  });
  it("are read in the ways people say them, in English and German", () => {
    const read = (sentence: string, names = AP) => rulesOf(`${names[0]}\n${names[2]}\n${names[5] ?? names[3]}\n${sentence}`, names), german = ["Antrag geprüft", "Vertrag unterschrieben", "Zweitvotum", "Darlehen ausgezahlt"];
    expect(read("Payment only after the invoice was approved")).toEqual(["“Payment run” only after “Invoice approved”"]);
    expect(read("An invoice must not be paid before it is approved")).toEqual(["“Payment run” only after “Invoice approved”"]);
    expect(read("Auszahlung erst nach Vertragsunterschrift", german)).toEqual(["“Darlehen ausgezahlt” only after “Vertrag unterschrieben”"]);
    expect(read("Wer den Antrag geprüft hat, darf das Zweitvotum nicht abgeben", german)).toEqual(["“Antrag geprüft” and “Zweitvotum” by different people"]);
  });
  it("come back from the BPMN file, and the written form is read the same", () => {
    const own = writtenProcess(POLICY, AP), again = drawnModel("x.bpmn", own.bpmn!, AP)!;
    expect(again.rules).toHaveLength(3);
    expect(rulesOf(own.plain, AP)).toEqual(rulesOf(POLICY, AP));
    expect(model("Invoice registered\nInvoice approved\nPayment run", AP).rules).toBeUndefined();
  });
  it("read “after its last step” as what comes next", () => {
    const names = ["Received", "Validated", "Report sent"];
    expect(writtenProcess("Received\nValidated\nA report must not be sent before validation", names).plain.split("\n").slice(0, 3)).toEqual(["Received", "Validated", "Report sent"]);
  });
});

describe("round RP: the cases held to them", () => {
  it("counts who breaks each, and leaves out what is not asked", () => {
    const [goods, people, once] = kept(POLICY, LOG);
    // One of four without a goods receipt is no "most": it counts as broken.
    expect(goods.result.broken).toEqual([2, 3]);
    expect(people.result.broken).toEqual([0]);
    expect(once.result.broken).toEqual([1]);
    expect(brokenByAny([goods, people, once])).toBe(4);
    expect(saidRuleWordsOf(people)).toEqual({ broken: "In 1 of 5 cases (20%) the same person does both.", line: "" });
    expect(saidRuleWordsOf(goods).line).toBe("1 never has it, 1 only later.");
  });
  it("does not ask it of cases that have no such step, where these are most", () => {
    const log = logOf([...Array(4)].map((_, at) => trace(`n${at}`, [["Invoice registered", "Ann"], ["Payment run", "Tim"]])).concat([trace("y", [["Invoice registered", "Ann"], ["Difference settled", "Leo"], ["Payment run", "Tim"]]), trace("z", [["Invoice registered", "Ann"], ["Payment run", "Tim"], ["Difference settled", "Leo"]])])), text = "Invoice registered\nPayment run\nDifferences must be settled before payment";
    const [one] = kept(text, log);
    expect(one).toMatchObject({ without: 4 });
    expect(one.result.kept).toMatchObject({ met: 1, missed: 1 });
    expect(saidRuleWordsOf(one)).toEqual({ broken: "1 of 2 cases (50%) comes to “Payment run” without “Difference settled” before it.", line: "It has it later. 4 cases without “Difference settled” are not counted." });
    // "Only after" asks it of every one.
    expect(kept("Invoice registered\nPayment run\nPayment only after the difference is settled", log)[0].result.kept).toMatchObject({ met: 1, missed: 5 });
  });
  it("holds one for some only against these, and says so where the log has no such value", () => {
    const line = (value: string) => kept(`Invoice registered\nInvoice approved\nPayment run\nRule: “Invoice approved” only after “Goods receipt posted”, only for ${value}`, LOG)[0];
    expect(line("Old Town").result.kept).toMatchObject({ met: 1, missed: 1 });
    expect(saidRuleName(line("Old Town"))).toBe("“Invoice approved” only after “Goods receipt posted”, for Site “Old Town”");
    expect(line("Harbour").result.kept).toMatchObject({ met: 3, missed: 2 });
    expect(saidRuleWordsOf(line("Harbour")).line).toContain("“Harbour” is no value of the log");
  });
  it("does not blame a case that was under way before the log starts", () => {
    const own = model(POLICY, AP), begun = Uint8Array.from([0, 0, 0, 1, 0]);
    expect(wholly(modelSaidRulesSlices(own, LOG.cases, begun))[0].result.broken).toEqual([2]);
  });
  it("says when a log names one person for a whole case, or nobody", () => {
    const text = "Invoice registered\nInvoice approved\nPayment run\nWhoever registered an invoice may not approve it", log = (who: string | null) => logOf(["a", "b"].map((id) => trace(id, AP.map((step) => [step, who] as const))));
    expect(saidRuleWordsOf(kept(text, log("Ann"))[0]).line).toContain("the same person at every step of a case");
    expect(saidRuleWordsOf(kept(text, LOG)[0]).line).not.toContain("at every step");
    expect(saidRuleWordsOf(kept(text, log(null))[0])).toEqual({ broken: null, line: "The log does not say who did the steps, so this cannot be told." });
  });
});

describe("round RP: where they are shown", () => {
  const own = model(POLICY, AP), clock = dataClock({} as MineraExport, LOG.traces), counted = { clock, hours: "Mon-Fri 09:00-17:00" }, days = (seconds: number) => `${seconds} s`;
  const html = (columns?: ReadonlyMap<string, string>) => renderToStaticMarkup(createElement(ModelSaidRules, { kept: wholly(modelSaidRulesSlices(own, LOG.cases)), of: { cases: LOG.cases, traces: LOG.traces, log: { fileBase: "log" } as never, clock, small: true }, busy: false, columns, onSetAside: () => {} }));
  it("on Conformance, to be left out where one is not meant so", () => {
    expect(html()).toContain("4 cases break a rule the model gives");
    const [first] = wholly(modelSaidRulesSlices(own, LOG.cases)), less = withDeadline(own, first.id, true);
    expect(ruleAside(less, first)).toBe(true);
    expect(html(less.columns)).toContain("2 cases break a rule the model gives");
    expect(html(less.columns)).toContain("Count it");
  });
  it("in the report, its tables, and on Compare", () => {
    const { blocks, tables } = wholly(modelFindingsSlices(own, LOG.cases, LOG.traces, { measure: (from, to) => (to - from) / 1000, duration: days, person: () => true, counted }));
    expect(JSON.stringify(blocks)).toContain("The rules the model gives");
    expect(tables.map(({ name }) => name)).toEqual(expect.arrayContaining(["Rules in the model", "Break the model's rules"]));
    expect(saidRuleTables([], LOG.traces, LOG.cases.table, clock, days)).toEqual([]);
    expect(wholly(modelRuleSlices(own, LOG.cases, counted)).filter(({ kind }) => kind === "rule").map(({ result }) => result.rule.a)).toHaveLength(3);
    expect(wholly(modelRuleSlices(withDeadline(own, wholly(modelSaidRulesSlices(own, LOG.cases))[0].id, true), LOG.cases, counted)).filter(({ kind }) => kind === "rule")).toHaveLength(2);
  });
  it("beside the version before", () => {
    const before = model(POLICY.replace("\n\nNo invoice is paid twice.", ""), AP), { changes } = wholly(versionsSlices(own, before, LOG.cases, clock, counted));
    expect(changes.filter(({ kind }) => kind === "rule")).toEqual([{ kind: "rule", what: "The rule “Payment run” at most once", own: "1 of 5 cases (20%) has it more than once.", former: expect.any(String) }]);
  });
});

describe("round RP: steps not every case has", () => {
  const names = ["Received", "Metals", "Germs", "Validated", "Sent", "Rejected"], paths = pathSteps([{ activities: [0, 1, 2, 3, 4], count: 60 }, { activities: [0, 1, 3, 4], count: 40 }, { activities: [0, 5], count: 30 }, { activities: [0, 1], count: 25 }]);
  it("are asked about, by the cases that came further", () => {
    expect(notInEvery(model("Received\nMetals\nGerms\nValidated\nSent", names), paths, names)).toEqual([{ step: "Germs", have: 60, of: 100 }]);
    expect(notInEvery(model("Received\nIn any order:\n  Metals\n  Germs\nValidated\nSent", names), paths, names)).toEqual([{ step: "Germs", have: 60, of: 100 }]);
  });
  it("and not where the list already lets a case go without", () => {
    for (const text of ["Received\nMetals\nGerms (if needed)\nValidated\nSent", "Received\nIn any order:\n  Metals\n  Germs (if needed)\nValidated\nSent", "Received\nMetals\nIf wanted: Germs\nValidated\nSent", "Received\nMetals\nValidated\nSent\nAt any time: Germs"]) expect(notInEvery(model(text, names), paths, names)).toEqual([]);
  });
  it("are marked by one line, whatever sentence they stand in", () => {
    expect(someCasesIn("Not in every case: Germs")).toBe("Germs");
    expect(someCasesIn("Germs, not in every case")).toBeNull();
    const text = "Lab work\n\n1. Received\n2. Metals and germs\n3. Validated\n4. Sent", next = withSomeCases(text, ["Germs"]);
    expect(next).toBe(`${text}\nNot in every case: Germs`);
    expect(withSomeCases(next, ["Metals"])).toBe(`${next}, Metals`);
    expect(writtenProcess(next, names).plain).toBe("# Lab work\nReceived\nMetals -> germs (if needed)\nValidated\nSent");
  });
  it("let a case go on past an optional step beside others", () => {
    const joins = (text: string) => { const { nodes, flows } = readBpmn(writtenProcess(text, names).bpmn!)!; return nodes.filter(({ kind }) => kind === "parallel").map(({ id }) => [flows.filter(({ to }) => to === id).length, flows.filter(({ from }) => from === id).length]); };
    // As many arrows come together again as went apart, and one comes in.
    expect(joins("Received\nIn any order:\n  Metals (if needed)\n  Germs (if needed)\nValidated")).toEqual([[1, 2], [2, 1]]);
    expect(joins("Received\nValidated (if needed)\nIn any order:\n  Metals\n  Germs\nSent")).toEqual([[1, 2], [2, 1]]);
  });
});

describe("round RP: sentences", () => {
  const names = ["Submitted", "Returned to applicant", "Resubmitted", "Review submitted", "Seen by doctor", "Order given", "Interview 1", "Interview 2", "Decided"], plain = (line: string) => writtenProcess(`Submitted\n${line}\nDecided`, names).plain.split("\n").slice(1, -1);
  it("tells what is done by two, and what follows on what is incomplete", () => {
    expect(plain("Both submit their review")).toEqual(["Both submit their review (may repeat)"]);
    expect(plain("Incomplete applications are returned to the applicant, who resubmits within 14 days")).toEqual(["If Incomplete applications: Returned to applicant -> Resubmitted (within 14 days)"]);
  });
  it("finds a step by other forms of its words", () => {
    expect(sameStep("First interview", "Interview 1")).toBeGreaterThan(0.6);
    expect(sameStep("First interview", "Interview 2")).toBe(0);
    expect(plain("The doctor sees the patient")[0]).toMatch(/seen by doctor|sees/i);
    expect(sameStep("Give order", "Order given")).toBeGreaterThan(0.9);
  });
});

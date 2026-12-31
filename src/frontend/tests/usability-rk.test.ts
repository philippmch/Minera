import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import { readBpmn } from "../src/bpmn-file";
import { bpmnForLog } from "../src/bpmn-for-log";
import { MET, MISSED, OPEN } from "../src/case-target";
import { ModelChoices, ModelDeadlines } from "../src/components/ModelFindings";
import { dataClock } from "../src/log-clock";
import { foundWords, modelChoicesSlices, type ChoiceTaken } from "../src/model-choices";
import { deadlineCaseWords, deadlineName, deadlinePicked, deadlineRule, deadlineTables, deadlineWords, drawnDeadlines, modelDeadlinesSlices, setAside, tookWords, withDeadlines, type DeadlineKept } from "../src/model-deadlines";
import { modelFlow } from "../src/model-flow";
import { modelFindingsSlices } from "../src/model-report";
import { drawnSteps } from "../src/model-steps";
import { logCasesSlices } from "../src/over-time";
import { drawnModel, forgetSessionModel, modelForLog, rememberModel, withDeadline, type OwnModel } from "../src/own-model";
import { wholly } from "../src/slices";
import { saidWords, timeSaid } from "../src/time-said";
import type { MineraExport, Trace } from "../src/types";

const HOUR = 3_600_000, MONDAY = Date.UTC(2024, 0, 1, 8);
/** One line a node: "task a Check papers"; a clock on a step's edge: "edge b on a stops 24 hours". */
const nodeXml = (line: string) => {
  const [kind, id, ...rest] = line.split(" "), name = rest.join(" ");
  if (kind === "clock") return `<intermediateCatchEvent id="${id}" name="${name}"><timerEventDefinition/></intermediateCatchEvent>`;
  if (kind === "message") return `<intermediateCatchEvent id="${id}" name="${name}"><messageEventDefinition/></intermediateCatchEvent>`;
  if (kind === "edge") return `<boundaryEvent id="${id}" attachedToRef="${rest[1]}" cancelActivity="${rest[2] === "stops"}" name="${rest.slice(3).join(" ")}"><timerEventDefinition/></boundaryEvent>`;
  if (kind === "note") return `<textAnnotation id="${id}"><text>${name}</text></textAnnotation>`;
  return `<${kind} id="${id}" name="${name}"/>`;
};
/** Flows as "a>b", with words "a>b:yes"; a note's line "a~n". */
const draw = (nodes: readonly string[], flows: string, more = "") => `<definitions><process id="p">${nodes.map(nodeXml).join("")}${flows.split(" ").filter(Boolean).map((one, at) => { const tie = /^(.*)~(.*)$/.exec(one); if (tie) return `<association id="t${at}" sourceRef="${tie[1]}" targetRef="${tie[2]}"/>`; const [, from, to, name = ""] = /^([^>]*)>([^:]*):?(.*)$/.exec(one)!; return `<sequenceFlow id="f${at}" sourceRef="${from}" targetRef="${to}" name="${name.replace(/_/g, " ")}"/>`; }).join("")}${more}</process></definitions>`;

type Event = readonly [step: string, hours: number];
const trace = (id: string, events: readonly Event[], attributes: Record<string, string> = {}) => ({ case_id: id, attributes, events: events.map(([activity, at]) => ({ activity, timestamp: new Date(MONDAY + at * HOUR).toISOString(), resource: "A. Kern", attributes: {} })) });
const logOf = (all: readonly ReturnType<typeof trace>[]) => { const names = [...new Set(all.flatMap(({ events }) => events.map(({ activity }) => activity)))], traces = all.map((one) => ({ ...one, events: one.events.map((event) => ({ ...event, activity: names.indexOf(event.activity) })) })) as unknown as Trace[]; return { names, traces, cases: wholly(logCasesSlices(traces, names, null)) }; };
const clockOf = (traces: readonly Trace[]) => dataClock({} as MineraExport, traces), how = (traces: readonly Trace[]) => ({ clock: clockOf(traces), hours: "Mon-Fri 09:00-17:00" });
const held = (own: OwnModel, { traces, cases }: ReturnType<typeof logOf>) => wholly(modelDeadlinesSlices(own, cases, how(traces)));
const days = (seconds: number) => `${Math.round(seconds / 8640) / 10} days`;
const many = (count: number, make: (at: number) => ReturnType<typeof trace>) => Array.from({ length: count }, (_, at) => make(at));

describe("round RK: a length of time as a drawing gives it", () => {
  const said = (text: string) => { const time = timeSaid(text); return time && `${saidWords(time)}${time.side ? ` ${time.side}` : ""}${time.only ? "" : " +"}`; };
  it("is read in words, in several languages and as an engine has it", () => {
    expect(["5 Tage", "innerhalb von 2 Arbeitstagen", "max. 48h", "after two weeks", "nach 24 Std.", "2-3 days", "Widerrufsfrist 14 Tage", "sous 5 jours ouvrés", "4 business hours", "SLA: 1 day", "3 Monate", "2 AT", "10 calendar days or less"].map(said))
      .toEqual(["5 days", "2 working days within", "48 hours within", "2 weeks after", "24 hours after", "3 days", "14 days +", "5 working days within", "4 working hours", "1 day within", "3 months", "2 working days", "10 days within"]);
    expect(["P5D", "R3/PT2H", "P1DT12H", "PT0S", "P2W", "P1Y"].map(said)).toEqual(["5 days", "2 hours", "36 hours", null, "2 weeks", "12 months"].map((one) => one === "12 months" ? "1 year" : one));
  });
  it("is not one where the words say how often, about how long or something else", () => {
    expect(["every 5 days", "ca. 3 days", "Send 3 a day", "24 hours a day", "Dauer: 2 Tage", "Step 4", "Check day", "last 30 days"].map(said)).toEqual(Array(8).fill(null));
  });
  it("is the one of several that says what it is for", () => {
    expect(["Net 30 days: paid at the latest 30 days after the invoice", "Loan of 30 days, paid out within 5 days"].map(said)).toEqual(["30 days within +", "5 days within +"]);
  });
});

const LOG = ["Papers asked for", "Papers received", "Reminder sent", "Papers checked", "Contract signed", "Loan paid out", "Refused"];
const ASK = draw(["startEvent s", "task ask Ask for papers", "eventBasedGateway g", "message in Papers received", "clock wait 5 days", "task remind Send reminder", "task check Check papers", "note n within 2 working days", "endEvent e"], "s>ask ask>g g>in g>wait wait>remind remind>g in>check check~n check>e");
const model = (xml: string, names = LOG) => drawnModel("own.bpmn", xml, names)!;

describe("round RK: the times a drawing gives", () => {
  it("does not take a clock for a step, and knows a reminder sent by another word for it", () => {
    const file = readBpmn(ASK)!;
    expect(drawnSteps(file, "p").map(({ name }) => name)).toEqual(["Ask for papers", "Papers received", "Check papers", "Send reminder"]);
    expect([...model(ASK).match.values()]).toEqual([["Papers asked for"], ["Papers received"], ["Papers checked"], ["Reminder sent"]]);
    expect(model(draw(["task a Erinnerung senden"], ""), ["Erinnerung gelesen", "Erinnerung verschickt"]).match.get("Erinnerung senden")).toEqual(["Erinnerung verschickt"]);
  });
  it("finds a clock beside an answer, one on a step's edge, one on the way and a remark", () => {
    const found = (xml: string, names = LOG) => drawnDeadlines(model(xml, names), names).map(({ kind, text, at, from, by, then, leads, alone }) => [kind, text, at, [...from].sort(), [...by], [...then], leads, alone]);
    expect(found(ASK)).toEqual([
      ["timer", "5 days", null, ["Papers asked for", "Reminder sent"], ["Papers received"], ["Reminder sent"], "Send reminder", true],
      ["within", "within 2 working days", "Check papers", ["Papers received"], ["Papers checked"], [], null, true]]);
    expect(found(draw(["task a Papers received", "task b Check papers", "edge c on b goes 24 hours", "task r Send reminder", "task z Pay out loan"], "a>b b>z c>r"))).toEqual([["timer", "24 hours", "Check papers", ["Papers received"], ["Papers checked"], ["Reminder sent"], "Send reminder", true]]);
    expect(found(draw(["task a Contract signed", "clock w Withdrawal period 14 days", "task b Pay out loan"], "a>w w>b"))).toEqual([["pause", "Withdrawal period 14 days", null, ["Contract signed"], ["Loan paid out"], [], null, true]]);
    expect(found(draw(["task a Contract signed", "task b Pay out loan"], "a>b:max._3_days"))).toEqual([["within", "max. 3 days", null, ["Contract signed"], ["Loan paid out"], [], null, true]]);
    expect(found(draw(["task a Contract signed", "task b Pay out loan within 3 days"], "a>b"))[0].slice(0, 2)).toEqual(["within", "Pay out loan within 3 days"]);
    expect(found(draw(["task a Contract signed", "task b Pay out loan", "note n Runs every 3 days", "note m usual case has 3 days"], "a>b b~n b~m"))).toEqual([]);
  });

  const asked = logOf([
    ...many(6, (at) => trace(`fine${at}`, [["Papers asked for", 0], ["Papers received", 48], ["Papers checked", 60]])),
    ...many(3, (at) => trace(`reminded${at}`, [["Papers asked for", 0], ["Reminder sent", 121], ["Papers received", 150], ["Papers checked", 170]])),
    trace("silent", [["Papers asked for", 0], ["Papers received", 200], ["Papers checked", 210]]),
    trace("early", [["Papers asked for", 0], ["Reminder sent", 30], ["Papers received", 40], ["Papers checked", 60]]),
    // Received on a Friday, checked on Tuesday: two working days; on Wednesday: three.
    trace("weekend", [["Papers asked for", 90], ["Papers received", 96], ["Papers checked", 191]]),
    trace("slow", [["Papers asked for", 90], ["Papers received", 96], ["Papers checked", 218]]),
  ]);
  it("finds who does not keep to them", () => {
    const own = model(ASK, asked.names), [timer, within] = held(own, asked), said = (one: DeadlineKept) => one.broken.map(({ index, how: is }) => [asked.traces[index].case_id, is]);
    expect(said(timer)).toEqual([["silent", "late"], ["early", "soon"]]);
    expect([timer.of, timer.over, timer.followed]).toEqual([13, 4, 4]);
    expect(said(within)).toEqual([["slow", "late"]]);
    expect(deadlineWords(timer, days)).toEqual({ broken: ["1 of the 4 cases that wait longer than 5 days for “Papers received” after “Papers asked for” or “Reminder sent” does not go on to “Reminder sent”.", "1 of the 4 cases that go on to “Reminder sent” does so before the 5 days are over."], line: "Typically it takes 2 days to come to “Papers received”." });
    const words = deadlineWords(within, tookWords(within.deadline, how(asked.traces), days));
    expect(words.broken).toEqual(["1 of 13 cases takes longer than 2 working days to come to “Papers checked” after “Papers received”."]);
    expect(deadlineCaseWords(within.broken[0], asked.names, tookWords(within.deadline, how(asked.traces), days))).toBe("“Papers checked” after 3.1 working days");
    expect([deadlineName(timer.deadline), deadlineName(within.deadline)]).toEqual(["“5 days”", "“Check papers”: within 2 working days"]);
    expect(deadlinePicked(within)).toBe("cases that take longer than 2 working days to come to “Papers checked”");
    expect([...new Set(deadlineRule(within, asked.cases).met)].sort()).toEqual([MET, MISSED].sort());
  });
  it("counts from the last reminder, not from the first question", () => {
    const again = logOf([trace("again", [["Papers asked for", 0], ["Reminder sent", 121], ["Papers received", 250]]), trace("soon", [["Papers asked for", 0], ["Reminder sent", 121], ["Papers received", 125]])]), [timer] = held(model(ASK, again.names), again);
    expect(timer.broken).toEqual([{ index: 0, took: 129 * 3600, how: "late", step: 2 }]);
  });
  it("counts a case that still waits, and days by the calendar", () => {
    const own = model(draw(["task a Contract signed", "clock w Withdrawal period 5 days", "task b Pay out loan"], "a>w w>b"));
    const paid = logOf([trace("fifth", [["Contract signed", 0], ["Loan paid out", 113]]), trace("fourth", [["Contract signed", 0], ["Loan paid out", 110 - 15]])]);
    expect(held(own, paid)[0].broken.map(({ index, how: is }) => [index, is])).toEqual([[1, "soon"]]);
    expect(deadlineWords(held(own, paid)[0], days).broken).toEqual(["1 of 2 cases comes to “Loan paid out” sooner than 5 days after “Contract signed”."]);
    const waiting = logOf([...many(40, (at) => trace(`w${at}`, [["Contract signed", at * 24], ["Loan paid out", at * 24 + (at % 4 ? 24 : at < 30 ? 200 : 24)]])), trace("still", [["Contract signed", 34 * 24]]), trace("new", [["Contract signed", 39 * 24]])]);
    const [kept] = held(model(draw(["task a Contract signed", "task b Pay out loan", "note n max. 3 days"], "a>b b~n")), waiting);
    expect(kept.broken.map(({ index, how: is, step }) => [waiting.traces[index].case_id, is, step])).toEqual([...[0, 4, 8, 12, 16, 20, 24, 28].map((at) => [`w${at}`, "late", 1]), ["still", "waits", null]]);
    expect(deadlineWords(kept, days).broken[0]).toBe("9 of 41 cases take longer than 3 days to come to “Loan paid out” after “Contract signed”. 1 of them still waits.");
    const { met } = deadlineRule(kept, waiting.cases);
    expect([met[1], met[0], met[40], met[41]]).toEqual([MET, MISSED, MISSED, OPEN]);
      });

  beforeEach(() => { forgetSessionModel(); try { localStorage.clear(); } catch { /* none here */ } });
  it("sets one aside, also for the next export", () => {
    const own = model(ASK, asked.names), kept = held(own, asked), less = withDeadline(own, kept[0].deadline.id, true);
    expect(kept.map((one) => setAside(less, one))).toEqual([true, false]);
    rememberModel(less);
    expect(setAside(drawnModel("own.bpmn", ASK, asked.names, modelForLog(asked.names)!)!, kept[0])).toBe(true);
    expect(setAside(withDeadline(less, kept[0].deadline.id, false), kept[0])).toBe(false);
    const long = () => days, figures = withDeadlines(new Map(), kept, own, long);
    expect([figures.get("wait")!.wrong, figures.get("check")!.wrong]).toEqual(["1 late · 1 too soon", "1 late"]);
    expect(withDeadlines(new Map(), kept, less, long).has("wait")).toBe(false);
  });
  it("shows them on the page, in the report and in Excel", () => {
    const own = model(ASK, asked.names), kept = held(own, asked), { traces, names, cases } = asked, clock = clockOf(traces);
    const of = { cases, traces, clock, small: true, log: { data: { activities: names.map((name) => ({ name })) }, fileBase: "log", logSpan: null } } as never;
    const html = (columns?: ReadonlyMap<string, string>) => renderToStaticMarkup(createElement(ModelDeadlines, { kept, of, busy: false, columns, words: () => days, onSetAside: () => {} }));
    expect(html()).toContain("3 cases do not keep to the times the model gives");
    expect(html(new Map([["wait", ""]]))).toMatch(/1 case does not keep to the times.*Left out: .*“5 days”.*Count it/s);
    const { blocks, tables, figures } = wholly(modelFindingsSlices(own, cases, traces, { measure: (from, to) => (to - from) / 1000, duration: days, person: () => true, counted: how(traces) }));
    expect(JSON.stringify(blocks)).toContain("The times the model gives");
    expect(JSON.stringify(blocks)).not.toContain("The model's choices");
    expect(figures(new Map()).get("check")!.wrong).toBe("1 late");
    expect(tables.map(({ name }) => name)).toEqual(expect.arrayContaining(["Times in the model", "Not in time"]));
    expect([...deadlineTables(kept, traces, names)[1].rows].map((row) => row.slice(0, 4))).toEqual([["silent", "“5 days”", "late", "Papers received"], ["early", "“5 days”", "too soon", "Reminder sent"], ["slow", "“Check papers”: within 2 working days", "late", "Papers checked"]]);
  });
  it("keeps the clock's choice out of the choices", () => {
    expect(modelFlow(readBpmn(ASK)!, "p", model(ASK).match, LOG).choices.map(({ clock }) => clock)).toEqual([true]);
  });
});

describe("round RK: what a choice goes by in the log", () => {
  const LOAN = (question: string) => draw(["task a Papers checked", `exclusiveGateway g ${question}`, "task b Contract signed", "task c Refused"], "a>g g>b:yes g>c:no");
  const log = (goes: (amount: number, at: number) => boolean) => logOf(many(120, (at) => trace(`c${at}`, [["Papers checked", 0], [goes(1000 * (at % 40), at) ? "Contract signed" : "Refused", 5]], { "Loan amount": String(1000 * (at % 40)), Region: ["North", "South", "East"][at % 3], Note: `n${at}` })));
  const choice = (question: string, all: ReturnType<typeof logOf>): ChoiceTaken => wholly(modelChoicesSlices(model(LOAN(question), all.names), all.cases.table, all.cases.running))[0];
  it("is told where the drawing does not say", () => {
    expect(foundWords(choice("Good?", log((amount) => amount >= 20_000)))).toBe("In the log Loan amount decides: all 60 cases with 20,000 or more go “yes”, to “Contract signed” and all 60 with under 20,000 go “no”, to “Refused”.");
    expect(foundWords(choice("Good?", log((_, at) => at % 3 === 1)))).toMatch(/^In the log Region decides: all 40 cases with “South” go “yes”/);
    expect(foundWords(choice("Good?", log((_, at) => at % 7 < 3)))).toBeNull();
  });
  it("is told where the cases go by another limit than the drawn one, not where they keep to it", () => {
    const other = choice("Over 30,000 €?", log((amount) => amount >= 20_000));
    expect(foundWords(other)).toMatch(/^In the log Loan amount decides at another limit, 20,000: /);
    expect(foundWords(choice("20,000 € or more?", log((amount) => amount >= 20_000)))).toBeNull();
    const all = log((amount) => amount >= 20_000), of = { cases: all.cases, traces: all.traces, clock: clockOf(all.traces), small: true, log: { data: { activities: all.names.map((name) => ({ name })) }, fileBase: "log", logSpan: null } } as never;
    expect(renderToStaticMarkup(createElement(ModelChoices, { taken: [other], of, busy: false, onColumn: () => {} }))).toContain("at another limit, 20,000");
  });
  it("reads a limit from a remark at the choice", () => {
    const xml = draw(["task a Papers checked", "exclusiveGateway g Second vote?", "task b Contract signed", "task c Refused", "note n From 20,000 € on"], "a>g g>b:yes g>c:no g~n"), all = log((amount) => amount >= 20_000);
    expect(wholly(modelChoicesSlices(model(xml, all.names), all.cases.table, all.cases.running))[0].rule).toMatchObject({ label: "Loan amount" });
  });
});

/** Every way through a written process, as "a b"; "!" where it cannot end properly. */
function ways(xml: string): string[] {
  const { nodes, flows } = readBpmn(xml)!, byId = new Map(nodes.map((node) => [node.id, node])), out = (id: string) => flows.filter(({ from }) => from === id).map(({ id: flow }) => flow), into = (id: string) => flows.filter(({ to }) => to === id).map(({ id: flow }) => flow);
  const found = new Set<string>(), seen = new Set<string>();
  const step = (tokens: string[], done: string[]) => {
    const key = `${[...tokens].sort()}|${done}`;
    if (seen.has(key) || done.length > 8) return;
    seen.add(key);
    const at = (flow: string) => flow.startsWith("@") ? flow.slice(1) : flows.find(({ id }) => id === flow)!.to, less = (used: string[]) => { const left = [...tokens]; for (const one of used) left.splice(left.indexOf(one), 1); return left; };
    let moved = false;
    for (const token of new Set(tokens)) {
      const node = byId.get(at(token))!, said = node.kind === "task" && node.name ? [...done, node.name] : done, go = (more: string[], used = [token], told = said) => { moved = true; step([...less(used), ...more], told); };
      if (node.kind === "end") { if (node.within) go(out(node.within)); else if (tokens.length === 1) { moved = true; found.add(done.join(" ")); } continue; }
      if (node.kind === "exclusive") { for (const next of out(node.id)) go([next]); continue; }
      if (node.kind === "parallel") { const all = into(node.id); if (all.every((one) => tokens.includes(one))) go(out(node.id), all); continue; }
      for (const edge of nodes) if (edge.kind === "boundary" && edge.on === node.id) go(out(edge.id), [token], edge.name ? [...done, edge.name] : done);
      if (node.kind === "subprocess") { go(nodes.filter(({ within, kind }) => within === node.id && kind === "start").map(({ id }) => `@${id}`)); continue; }
      go(out(node.id));
    }
    if (!moved) found.add(`! ${done.join(" ")}`);
  };
  step(nodes.filter(({ within, kind }) => within === null && kind === "start").map(({ id }) => `@${id}`), []);
  return [...found].sort();
}

describe("round RK: ways side by side that are not brought together", () => {
  const written = (xml: string) => { const file = readBpmn(xml)!; return bpmnForLog(file, "p", new Map(drawnSteps(file, "p").map(({ name }) => [name, [name]]))).xml; };
  const all = (nodes: string[], flows: string, more = "") => ways(written(draw(nodes, flows, more)));
  it("are over when each has come to its own end", () => {
    expect(all(["startEvent s", "parallelGateway p", "task a A", "task b B", "endEvent e", "endEvent f"], "s>p p>a p>b a>e b>f")).toEqual(["A B", "B A"]);
    expect(all(["startEvent s", "parallelGateway p", "task a A", "task b B", "endEvent e"], "s>p p>a p>b a>e b>e")).toEqual(["A B", "B A"]);
    expect(all(["task s S", "task a A", "task b B"], "s>a s>b")).toEqual(["S A B", "S B A"]);
    expect(all(["task a A", "task b B"], "")).toEqual(["A B", "B A"]);
  });
  it("wait for each other where they meet at a step, also with a third that goes its own way", () => {
    expect(all(["task s S", "task a A", "task b B", "task z Z"], "s>a s>b a>z b>z")).toEqual(["S A B Z", "S B A Z"]);
    expect(all(["parallelGateway p", "task a A", "task b B", "exclusiveGateway j", "task z Z"], "p>a p>b a>j b>j j>z")).toEqual(["A B Z", "B A Z"]);
    expect(all(["parallelGateway p", "task a A", "task b B", "task c C", "parallelGateway j", "task z Z"], "p>a p>b p>c a>j b>j j>z")).toEqual(["A B C Z", "A B Z C", "A C B Z", "B A C Z", "B A Z C", "B C A Z", "C A B Z", "C B A Z"]);
    // Two arrows of one way into the "+": it comes by one of them.
    expect(all(["parallelGateway p", "exclusiveGateway x", "task a A", "task b B", "parallelGateway j", "task z Z"], "p>x x>a x>j a>j p>b b>j j>z")).toEqual(["A B Z", "B A Z", "B Z"]);
  });
  it("leaves alone what is brought together as it should be, and arrows with words are a choice", () => {
    const xml = written(draw(["parallelGateway p", "task a A", "task b B", "parallelGateway j"], "p>a p>b a>j b>j"));
    expect([ways(xml), xml.includes("subProcess")]).toEqual([["A B", "B A"], false]);
    expect(all(["task s S", "task a A", "task b B"], "s>a:yes s>b:no")).toEqual(["S A", "S B"]);
  });
  it("may go beside a step where a clock on its edge does not stop it", () => {
    const nodes = ["task a A", "task b B", "edge c on b goes 24 hours", "task r R", "task z Z"];
    expect(all(nodes, "a>b b>z c>r")).toEqual(["A B R Z", "A B Z", "A R B Z"]);
    expect(all(nodes, "a>b b>z c>r r>b")).toEqual(["A B R Z", "A B Z", "A R B Z"]);
    expect(all(["task a A", "task b B", "edge c on b stops 24 hours", "task r R", "task z Z"], "a>b b>z c>r")).toEqual(["A B Z", "A R"]);
    // A longer way goes on when the step is done; a daily one comes again.
    expect(all([...nodes, "task q Q"], "a>b b>z c>r r>q")).toEqual(["A B R Q Z", "A B R Z Q", "A B Z", "A B Z R Q", "A R B Q Z", "A R B Z Q", "A R Q B Z"]);
    expect(all(["task b B", "edge c on b goes daily", "task r R"], "c>r")).toEqual(expect.arrayContaining(["B", "daily R B", "daily R daily R B", "daily R daily R daily R B"]));
  });
  it("keeps what stops the step at the edge of both", () => {
    expect(all(["task b B", "edge c on b goes 24 hours", "edge d on b stops 5 days", "task r R", "task x X"], "c>r d>x")).toEqual(["B", "B R", "R B", "X"]);
  });
  it("writes an O with its partner, and one alone as a plain meeting", () => {
    const open = written(draw(["inclusiveGateway o", "task a A", "task b B"], "o>a o>b")), alone = written(draw(["exclusiveGateway x", "task a A", "task b B", "inclusiveGateway o", "task z Z"], "x>a x>b a>o b>o o>z"));
    expect(open.match(/<inclusiveGateway /g)).toHaveLength(2);
    expect(alone).not.toContain("inclusiveGateway");
    expect(ways(alone)).toEqual(["A Z", "B Z"]);
  });
  it("does so inside a subprocess, and passes over an arrow to a step's edge", () => {
    expect(all(["task a A", "task z Z"], "a>s s>z", `<subProcess id="s"><task id="k" name="K"/><task id="l" name="L"/></subProcess>`)).toEqual(["A K L Z", "A L K Z"]);
    expect(all(["task a A", "edge c on a stops 5 days", "task b B", "task d D"], "a>c a>b c>d")).toEqual(["A B", "D"]);
  });
});

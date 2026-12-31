import { describe, expect, it } from "vitest";
import { readBpmn } from "../src/bpmn-file";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AlignmentResultView } from "../src/components/Conformance";
import { dataClock } from "../src/log-clock";
import { MET, MISSED, NOT_FOR } from "../src/case-target";
import { wayWords } from "../src/model-choices";
import { deadlineRule, drawnDeadlines, deadlineWords, modelDeadlinesSlices } from "../src/model-deadlines";
import { logCasesSlices } from "../src/over-time";
import { countedAlignments, differencesIn, drawnModel, forgetSessionModel, rememberModel, stepsThatFit } from "../src/own-model";
import { forgetFormer, formerOf, keepFormer } from "../src/model-versions";
import { wholly } from "../src/slices";
import type { AlignmentMove, Alignments, MineraExport, Trace } from "../src/types";
import { sameStep } from "../src/model-steps";
import { pathsAsText, textOf, writtenProcess } from "../src/written-process";

/** The process a text amounts to: its arrows, its remarks with the step they are tied to, its lanes. */
function read(text: string, names: readonly string[] = []) {
  const own = writtenProcess(text, names), file = own.bpmn ? readBpmn(own.bpmn)! : null, called = new Map(file?.nodes.map(({ id, kind, name, repeats }) => [id, kind === "parallel" ? "+" : kind === "exclusive" && !name ? "x" : `${name}${repeats ? "*" : ""}`]));
  return {
    ...own,
    flows: file?.flows.map(({ from, to, name }) => `${called.get(from)} >${name}> ${called.get(to)}`) ?? [],
    notes: file?.notes.map(({ id, text: said }) => `${said} @${file.links.filter(({ from }) => from === id).map(({ to }) => called.get(to!)).join()}`) ?? [],
    lanes: file?.lanes.map(({ name, holds }) => `${name}: ${holds.map((id) => called.get(id)).join(", ")}`) ?? [],
  };
}

describe("round RN: a process written down as a list of its steps", () => {
  it("reads one step a line, whatever numbers and dots stand before them", () => {
    const flows = ["Start >> Register invoice", "Register invoice >> Approve invoice", "Approve invoice >> Pay", "Pay >> End"];
    for (const text of ["Register invoice\nApprove invoice\nPay", "1. Register invoice\n2. Approve invoice.\n3) Pay", "- Register invoice\n• Approve invoice\n\n* Pay", "Step 1: Register invoice\nStep 2: Approve invoice\nStep 3: Pay", "Register invoice -> Approve invoice → Pay", "1.1 Register invoice\n1.2 Approve invoice\n1.3 Pay"]) expect(read(text).flows).toEqual(flows);
    expect(read("# Accounts payable\nRegister\nPay").title).toBe("Accounts payable");
    expect(read("Verfahrensanweisung Rechnungen\n\n1. Rechnung erfassen\n2. Rechnung freigeben\n3. Zahlen")).toMatchObject({ title: "Verfahrensanweisung Rechnungen", steps: ["Rechnung erfassen", "Rechnung freigeben", "Zahlen"] });
    expect(read("Register invoice").bpmn).toBeNull();
    expect(read("").bpmn).toBeNull();
  });

  it("reads who a step is for only in some cases, in the ways people say it", () => {
    const only = ["Approve >> Over 25,000?", "Over 25,000? >yes> Second approval", "Over 25,000? >no> Pay", "Second approval >> Pay"];
    for (const line of ["If over 25,000: Second approval", "if over 25,000, Second approval", "If over 25,000 then Second approval", "Second approval if over 25,000", "Second approval (over 25,000)", "Over 25,000: Second approval", "Over 25,000? Second approval", "Over 25,000?\n  yes: Second approval\n  no: go on", "Over 25,000?\nyes: Second approval\nno", "Over 25,000?\n  Second approval"]) expect([line, read(`Approve\n${line}\nPay`).flows.filter((flow) => !/Start|End/.test(flow)).sort()]).toEqual([line, [...only].sort()]);
    for (const line of ["Reminder (if needed)", "Reminder (optional)", "Optional: Reminder", "ggf. Reminder", "Reminder, if necessary"]) expect(read(`Approve\n${line}\nPay`).flows).toEqual(expect.arrayContaining(["Approve >> x", "x >> Reminder", "x >> Pay", "Reminder >> Pay"]));
  });

  it("reads what is done otherwise, the way back and the end", () => {
    expect(read("Register\nIf complete: Check\nOtherwise: Ask customer, then back to Register\nPay").flows).toEqual(expect.arrayContaining(["Complete? >yes> Check", "Complete? >no> Ask customer", "Ask customer >> Register", "Check >> Pay"]));
    expect(read("Check\nDecide\n  approved: Pay\n  rejected: Send refusal, end\nArchive").flows).toEqual(expect.arrayContaining(["Decide >> x", "x >approved> Pay", "x >rejected> Send refusal", "Send refusal >> End", "Pay >> Archive"]));
    expect(read("Take order\nIf new customer: Check credit\nElse if large: Call customer\nElse: Greet\nShip").flows).toEqual(expect.arrayContaining(["New customer? >yes> Check credit", "New customer? >no> Large?", "Large? >yes> Call customer", "Large? >no> Greet", "Greet >> Ship", "Call customer >> Ship"]));
    const lost = read("Register\nCheck\nIf wrong: back to Nowhere\nPay");
    expect(lost.problems).toEqual(["Line 3: no step is called “Nowhere”, so nothing leads back to it."]);
  });

  it("reads steps side by side, steps that repeat, and either of two", () => {
    expect(read("Register\nIn any order:\n  Check credit\n  Value the house\nDecide").flows).toEqual(expect.arrayContaining(["Register >> +", "+ >> Check credit", "+ >> Value the house", "Check credit >> +", "Value the house >> +", "+ >> Decide"]));
    expect(read("Gleichzeitig: Bonität prüfen, Objekt bewerten\nEntscheiden").flows).toContain("+ >> Objekt bewerten");
    expect(read("Register\nReminder (may repeat)\nPay").flows).toContain("Register >> Reminder*");
    expect(read("Pack\nShipped or Picked up\nPay", ["Shipped", "Picked up"]).flows).toEqual(expect.arrayContaining(["x >> Shipped", "x >> Picked up", "Picked up >> Pay"]));
    // Two words that are no steps of the log are one name.
    expect(read("Pack\nCheck or repair\nPay").steps).toEqual(["Pack", "Check or repair", "Pay"]);
  });

  it("ties a time to its step, whoever does it to a lane, and a time for all to none", () => {
    const own = read("Register invoice [Accounts]\nApprove invoice (max. 5 days)\nTreasury: Pay within 14 days\nafter 3 days: Archive\nWhole process: max. 30 days");
    expect(own.steps).toEqual(["Register invoice", "Approve invoice", "Pay", "Archive"]);
    expect(own.notes).toEqual(["max. 5 days @Approve invoice", "within 14 days @Pay", "after 3 days @Archive", "Whole process: max. 30 days @"]);
    expect(own.lanes).toEqual(["Accounts: Start, Register invoice", "Treasury: Pay"]);
    expect(read("Sales:\n  Take order\n  Check credit\nWarehouse:\n  Pack").lanes).toEqual(["Sales: Start, Take order, Check credit", "Warehouse: Pack, End"]);
  });

  it("leaves the names of the log whole, whatever stands in them", () => {
    const names = ["SRM: Created", "Approve (optional)", "Check if complete", "Send within 5 days", "Create -> Release", "End", "Paid?"];
    expect(read(names.join("\n"), names).steps).toEqual(names.filter((name) => name !== "End"));
    expect(read("srm: created\nPay", names).steps).toEqual(["SRM: Created", "Pay"]);
    expect(read("Ship\nBack to supplier\nPay", ["Ship", "Back to supplier", "Pay"])).toMatchObject({ steps: ["Ship", "Back to supplier", "Pay"], problems: [] });
  });

  it("reads a table copied out of a workbook or a wiki", () => {
    const own = read("No.\tActivity\tResponsible\tDeadline\tCondition\n1\tRegister invoice\tAccounts\t2 working days\t\n2\tSecond approval\tDirector\tn/a\tAmount over 25,000\n3\tPay\tTreasury\t30 days\talways");
    expect(own.flows).toEqual(expect.arrayContaining(["Register invoice >> Amount over 25,000?", "Amount over 25,000? >yes> Second approval", "Amount over 25,000? >no> Pay"]));
    expect(own.notes).toEqual(["max. 2 working days @Register invoice", "max. 30 days @Pay"]);
    expect(own.lanes).toEqual(["Accounts: Start, Register invoice", "Director: Amount over 25,000?, Second approval", "Treasury: Pay, End"]);
    expect(read("| Schritt | Wer |\n|---|---|\n| Erfassen | Buchhaltung |\n| Zahlen | Kasse |").steps).toEqual(["Erfassen", "Zahlen"]);
    expect(read("1\tRegister\n2\tPay").steps).toEqual(["Register", "Pay"]);
  });

  it("says which line cannot be read as meant", () => {
    expect(read("Register\nPaid?\nArchive").problems).toEqual(["Line 2: “Paid?” needs its answers below it, as “yes: …” and “no: …”."]);
    expect(read("Register\nIn any order:\nArchive").problems).toEqual(["Line 2: “In any order:” needs its steps below it, a little further in."]);
    expect(read("Register\nArchive\nend\nPay").problems).toEqual(["Line 4: nothing leads to “Pay”."]);
    expect(read("Register\nArchive\nmax. 5 days").problems).toEqual(["“max. 5 days” stands behind the last step: write it at the step it is for."]);
  });

  it("goes with the file it is written to", () => {
    const text = "Register <new> & old\n  \"If\" over 5: Check\nPay";
    expect(textOf(writtenProcess(text).bpmn!)).toBe(text);
    expect(textOf("<definitions/>")).toBeNull();
    // "$1" means something to a replacement: an amount in dollars does not.
    const dollars = "Register\nIf over $1,000: Second approval\nPay <now> & file\nCosts $& $15";
    expect(textOf(writtenProcess(dollars).bpmn!)).toBe(dollars);
    expect(readBpmn(writtenProcess("# Loans over $1,000\nRegister\nPay").bpmn!)?.processes[0]?.name).toBe("Loans over $1,000");
    expect(readBpmn(writtenProcess(dollars).bpmn!)?.nodes.some(({ name }) => name === "Over $1,000?")).toBe(true);
  });
});

describe("round RN: the main paths as a list to start from", () => {
  const names = ["Received", "Registered", "Goods in", "Approved", "Paid", "Blocked", "Rejected"], path = (count: number, ...activities: number[]) => ({ count, activities });
  it("marks what not all of them have, in the order the cases do them", () => {
    expect(pathsAsText([path(50, 0, 1, 2, 3, 4), path(40, 0, 1, 3, 4), path(20, 0, 1, 5, 3, 4)], names, [path(50, 0, 1, 2, 3, 4), path(40, 0, 1, 3, 4), path(20, 0, 1, 5, 3, 4), path(9, 0, 1, 5, 2, 3, 4)])).toBe("Received\nRegistered\nBlocked (if needed)\nGoods in (if needed)\nApproved\nPaid");
    expect(pathsAsText([path(5, 0, 2, 2, 4)], names)).toBe("Received\nGoods in (may repeat)\nPaid");
    expect(pathsAsText([], names)).toBe("");
  });
  it("lets the cases that are refused end there, and asks nothing later of them", () => {
    const text = pathsAsText([path(50, 0, 1, 3, 4), path(20, 0, 1, 6)], names);
    expect(text).toBe("Received\nRegistered\nOne of:\n  Rejected, then end\n  go on\nApproved\nPaid");
    expect(read(text, names)).toMatchObject({ problems: [], flows: expect.arrayContaining(["x >> Rejected", "Rejected >> End", "x >> Approved"]) });
  });
});

describe("round RN: steps as a procedure tells them", () => {
  it("puts a German verb together again", () => {
    expect(sameStep("Der Antrag geht ein", "Antrag eingegangen")).toBeGreaterThan(0.85);
    expect(sameStep("Die neuen Unterlagen gehen ein", "Neue Unterlagen eingegangen")).toBeGreaterThan(0.85);
    expect(sameStep("Unterlagen gehen ein", "Unterlagen eingegangen")).toBeGreaterThan(0.85);
    expect(sameStep("Rechnung freigeben", "Rechnung freigegeben")).toBeGreaterThan(0.95);
    expect(sameStep("Die Rechnung wird freigegeben", "Rechnung freigeben")).toBeGreaterThan(0.95);
    expect(sameStep("Die Bank zahlt das Darlehen aus", "Darlehen ausgezahlt")).toBeGreaterThan(0.6);
  });
});

const HOUR = 3_600_000, START = Date.UTC(2024, 0, 1, 8);
describe("round RN: a time whose step before was left out", () => {
  const names = ["Received", "Screened", "Valued", "Paid"], trace = (id: string, ...days: (number | null)[]) => ({ case_id: id, attributes: {}, events: days.flatMap((day, activity) => day === null ? [] : [{ activity, timestamp: new Date(START + day * 24 * HOUR).toISOString(), resource: null, attributes: {} }]) });
  const traces = [trace("in time", 0, 1, 3, 9), trace("late", 0, 1, 9, 12), trace("left out, in time", 0, null, 4, 5), trace("left out, late", 0, null, 8, 9), trace("neither before", null, null, 8, 9)] as unknown as Trace[];
  const cases = wholly(logCasesSlices(traces, names, null)), clock = dataClock({} as MineraExport, traces), held = (text: string) => wholly(modelDeadlinesSlices(drawnModel("own.bpmn", writtenProcess(text, names).bpmn!, names)!, cases, { clock, hours: "Mon-Fri 09:00-17:00" }));
  it("is counted from the last step before it that was done, and says so", () => {
    const [kept] = held("Received\nScreened\nValued (max. 5 days)\nPaid");
    expect(kept).toMatchObject({ of: 4, over: 2, farther: 2, broken: [{ index: 1, took: 8 * 86_400, how: "late" }, { index: 3, took: 8 * 86_400, how: "late" }] });
    expect(deadlineWords(kept, (seconds) => `${seconds / 86_400} days`)).toEqual({ broken: ["2 of 4 cases take longer than 5 days to come to “Valued” after “Screened”."], line: "Typically it takes 6 days. 2 of them left out “Screened” and are counted from the step before." });
    expect([...deadlineRule(kept, cases).met]).toEqual([MET, MISSED, MET, MISSED, NOT_FOR]);
  });
  it("stays as it was where the step before is there, and for a wait", () => {
    expect(held("Screened\nValued (max. 5 days)\nPaid")[0]).toMatchObject({ of: 2 });
    expect(held("Received\nScreened\nValued (after 5 days)\nPaid")[0]).toMatchObject({ of: 2 });
    expect(held("Received\nScreened\nValued (max. 5 days)\nPaid")[0].farther).toBe(2);
    expect(held("Screened\nValued (max. 5 days)\nPaid")[0].farther).toBeUndefined();
  });
  it("does not count from a step that comes later as well", () => {
    const all = [...names, "Reworked"], text = "Received\nScreened\nValued (max. 5 days)\nIncomplete?\n  yes: Reworked, back to Screened\n  no: Paid";
    expect(drawnDeadlines(drawnModel("own.bpmn", writtenProcess(text, all).bpmn!, all)!, all).map(({ from, earlier }) => [[...from], [...earlier ?? []]])).toEqual([[["Screened"], ["Received"]]]);
  });
});

describe("round RN: the scores of a check against a model of one's own", () => {
  const names = ["Received", "Registered", "Approved", "Blocked", "Paid"], activities = names.map((name, id) => ({ id, name, count: 100 })) as unknown as MineraExport["activities"], move = (type: AlignmentMove["type"], activity: number) => ({ type, activity }) as AlignmentMove, line = (count: number, fitness: number, ...moves: AlignmentMove[]) => ({ activities: moves.filter(({ type }) => type !== "model").map(({ activity }) => activity), count, moves, cost: moves.filter(({ type }) => type !== "sync").length, fitness });
  const alignments = { computed: true, exhausted: false, fitness: 0.5, precision: 0.8, fitting_traces: 0, trace_count: 100, total_cost: 140, activity_deviations: [{ activity: 0, synchronous: 0, log_moves: 100, model_moves: 0 }, { activity: 3, synchronous: 0, log_moves: 20, model_moves: 0 }],
    variants: [line(80, 0.7, move("log", 0), move("sync", 1), move("sync", 2), move("sync", 4)), line(20, -0.3, move("log", 0), move("sync", 1), move("log", 3), move("model", 2), move("sync", 4))] } as unknown as Alignments;
  it("counts no step that does not count, and says how many differences a path has", () => {
    const counted = countedAlignments(alignments, activities, new Set(["Received"]));
    expect(counted.variants.map(({ moves }) => differencesIn(moves))).toEqual([0, 2]);
    expect(counted.activity_deviations).toHaveLength(1);
    expect(stepsThatFit(counted)).toEqual({ share: 280 / 320, fit: 280, of: 320 });
    expect(countedAlignments(alignments, activities, new Set())).toBe(alignments);
    expect(alignments.variants[0].moves).toHaveLength(4);
    // What the model does without anyone seeing it is no step.
    const silent = [move("sync", 1), { type: "model", activity: null, silent: true } as unknown as AlignmentMove, move("model", 2)];
    expect(differencesIn(silent)).toBe(1);
    expect(stepsThatFit({ variants: [line(10, 1, ...silent)] } as unknown as Alignments)).toEqual({ share: 0.5, fit: 10, of: 20 });
  });
  it("does not say 0% below a headline of 80%", () => {
    const own = { ...drawnModel("own.bpmn", writtenProcess("Registered\nApproved\nPaid", names).bpmn!, names)!, uncounted: new Set(["Received"]) }, data = { activities, trace_count: 100, event_count: 400, edges: [], variants: [] } as unknown as MineraExport, shown = (view?: typeof own) => renderToStaticMarkup(createElement(AlignmentResultView, { data, alignments: alignments as never, ...(view ? { own: { own: view, left: [], busy: false, onChange: () => {}, onCheck: () => {} } } : {}) })).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    expect(shown(own)).toContain("80 of 100 cases do just what the model says. “Received” does not count.");
    expect(shown(own)).toContain("280 of 320 steps are as the model says");
    expect(shown(own)).toContain("1 path ·");
    expect(shown(own)).toContain("2 differences");
    expect(shown(own)).not.toMatch(/total cost|less-memory/);
    // A mined model keeps the scores of pm4py.
    expect(shown()).toContain("0 of 100 cases do just what the model says.");
    expect(shown()).toContain("total cost 140");
  });
});

describe("round RN: around the list", () => {
  it("does not hold a list against itself while it is put right, but against a drawing", () => {
    const names = ["Registered", "Approved", "Paid"], own = (text: string, bpmn = writtenProcess(text, names).bpmn!) => drawnModel("own.bpmn", bpmn, names)!, first = own("Registered\nApproved\nPaid"), next = own("Registered\nApproved (max. 5 days)\nPaid"), drawn = own("", writtenProcess("Registered\nPaid\nApproved", names).bpmn!.replace(/<documentation[\s\S]*<\/documentation>/, ""));
    forgetSessionModel(); forgetFormer();
    rememberModel(first); keepFormer(next, names);
    expect(formerOf(next, names)).toBeNull();
    rememberModel(drawn); keepFormer(first, names);
    expect(formerOf(first, names)?.text).toBe(drawn.text);
    // The drawing stays what the list is held against.
    rememberModel(first); keepFormer(next, names);
    expect(formerOf(next, names)?.text).toBe(drawn.text);
  });
  it("says of a way without a name where it goes on, not that it ends", () => {
    const next = (...steps: string[]) => ({ name: "", to: null, next: { steps: new Set(steps), ends: false } });
    expect([wayWords(next()), wayWords(next("Pay")), wayWords(next("Pay", "Settle")), wayWords(next("a", "b", "c"))]).toEqual(["to the end", "on to “Pay”", "on to “Pay” or “Settle”", "on to what comes next"]);
  });
});

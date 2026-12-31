import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { anyTimeIn, anyTimeSteps, saysAnyTime } from "../src/any-time";
import { askToWrite, takeAskToWrite } from "../src/ask-to-write";
import { readBpmn } from "../src/bpmn-file";
import { MET, MISSED, NOT_FOR } from "../src/case-target";
import { Parts } from "../src/components/InShort";
import { WrittenSteps } from "../src/components/WrittenSteps";
import { dataClock } from "../src/log-clock";
import { modelCheck, untilOver } from "../src/model-check";
import { deadlineRule, deadlineWords, drawnDeadlines, modelDeadlinesSlices } from "../src/model-deadlines";
import { guessedSteps, sameStep, spokenOf, wordStem } from "../src/model-steps";
import { logCasesSlices } from "../src/over-time";
import { drawnModel } from "../src/own-model";
import type { SummaryItem } from "../src/report";
import { wholly } from "../src/slices";
import { timeFrom, timeOfValue, timeSaid } from "../src/time-said";
import type { AlignmentMove, Alignments, MineraExport, Trace } from "../src/types";
import { overSteps, writtenProcess } from "../src/written-process";

/** Procedures as people paste them, the steps of their logs, those after which cases are over, and what the text says in plain form. */
const PROCEDURES: readonly [string, string[], string[], string, string][] = [
  ["returns", ["Return requested", "Label sent", "Parcel handed in", "Parcel received", "Goods inspected", "Refund calculated", "Label expired", "Refund paid", "Exchange sent", "Refund approved", "Search started", "Refund recalled", "Parcel lost"], ["Refund paid", "Label expired", "Refund recalled", "Exchange sent"],
    "How a return should go\n\n- Customer requests a return in the web shop\n- We send the label the same day\n- Customer hands in the parcel (within 14 days)\n  * if not handed in within 30 days the label expires\n- Parcel arrives at the warehouse\n- Inspect goods, max. 2 working days\n- Damaged or changed mind: calculate refund\n- Exchange wanted: send exchange, done\n- Refunds over 200: approval by team lead\n- Pay refund",
    "# How a return should go\nCustomer requests a return in the web shop\nWe send the label the same day\nOne of:\n  Customer hands in the parcel (within 14 days)\n  the label expires (after 30 days), end\nParcel arrives at the warehouse\nInspect goods, max. 2 working days\nIf Damaged or changed mind: calculate refund\nIf Exchange wanted: send exchange, end\nRefunds over 200: Refund approved\nPay refund"],
  ["desk", ["Ticket opened", "Assigned", "Work started", "Reassigned", "Resolved", "Waiting for vendor", "User confirmed", "Reopened", "Closed", "Vendor replied"], ["Closed"],
    "INCIDENT PROCESS (v3)\n\n1) Open ticket\n2) Assign to a team\n3) Start work\n   At any time: Reassign, Waiting for vendor, Vendor reply\n4) Resolve\n   P1 within 4 hours, P2 within 1 day, P3 within 3 days\n5) User confirms or ticket closes automatically after 5 days\n6) Close\n\nIf the user is not happy the ticket is reopened -> back to 3",
    "# INCIDENT PROCESS (v3)\nOpen ticket\nAssign to a team\nStart work\n  At any time: Reassigned, Waiting for vendor, Vendor replied\nResolve (P1: within 4 hours) (P2: within 1 day) (P3: within 3 days)\nOne of:\n  User confirms\n  Closed (after 5 days), end\nClosed\nIf the user is not happy: the ticket is reopened -> back to Start work"],
  ["ed", ["Registration", "Triage", "First assessment", "CT scan", "CT report", "Reassessment", "Discharge letter", "Discharged", "Blood sample taken", "Lab analysis", "Left without being seen", "Admission requested", "Moved to ward"], ["Discharged", "Left without being seen", "Moved to ward"],
    "Registration\nTriage (within 15 minutes of arrival)\nFirst assessment by a doctor - triage level 1 immediately, 2 within 10 min, 3 within 60 min\nBlood sample and/or CT scan as needed\nLab analysis\nCT report\nReassessment\nDecision: discharge or admit\n  discharge: Discharge letter, Discharged\n  admit: Admission requested, Moved to ward",
    "Registration\nTriage (within 15 minutes of arrival)\nFirst assessment by a doctor (2: within 10 min) (3: within 60 min)\nIn any order:\n  Blood sample taken (if needed)\n  CT scan (if needed)\nLab analysis\nCT report\nReassessment\ndischarge or admit?\n  discharge: Discharge letter -> Discharged\n  admit: Admission requested -> Moved to ward"],
  ["permits", ["Application received", "Completeness check", "Neighbours notified", "Technical review", "Fee paid", "Permit issued", "Fire safety review", "Heritage review", "Documents requested", "Documents received", "Permit refused"], ["Permit issued", "Permit refused"],
    "Step\tDepartment\tDeadline\tRemark\nReceive application\tFront desk\t\t\nCheck completeness\tClerk\t5 working days\tif documents are missing, request them and wait for them\nPay the fee\tCashier\t\t\nNotify neighbours\tClerk\t\t\nTechnical review\tTechnical office\t4 weeks\t\nFire safety review\tFire department\t3 weeks\tonly Commercial\nHeritage review\tHeritage office\t3 weeks\tonly Old Town\nDecide: issue or refuse permit\tHead of office\t90 days after application\t",
    "Receive application [Front desk]\nCheck completeness [Clerk] (max. 5 working days)\nif documents are missing: request documents -> documents received\nPay the fee [Cashier]\nNotify neighbours [Clerk]\nTechnical review [Technical office] (max. 4 weeks)\nFire safety review [Fire department] (max. 3 weeks) (if Commercial)\nHeritage review [Heritage office] (max. 3 weeks) (if Old Town)\nOne of:\n  issue permit [Head of office] (max. 90 days after application)\n  refuse permit [Head of office] (max. 90 days after application)"],
  ["claims", ["Claim reported", "Claim registered", "Cover confirmed", "Photos requested", "Claim declined", "Assessor ordered", "Estimate received", "Claim paid", "Estimate checked", "Photos received", "Damage assessed", "Repair approved", "Car repaired", "Overpayment reclaimed"], ["Claim paid", "Claim declined", "Overpayment reclaimed"],
    "Claims handling, motor\n\n1. Claim comes in (app, phone, website or broker) and is registered\n2. Cover is confirmed\n3. For damages above 5,000 EUR an assessor is ordered and the damage assessed\n4. Otherwise the customer sends an estimate, which we check\n   - Photos may be requested if anything is unclear\n5. Repair approved\n6. Car is repaired by the shop\n7. Claim paid within 10 days of the repair\n\nDeclined claims end after step 2.",
    "# Claims handling, motor\nClaim comes in (app, phone, website or broker) and is registered\nCover is confirmed\nOne of:\n  Claim declined, end\n  go on\nDamages above 5,000 EUR: an assessor is ordered -> the damage assessed\nOtherwise: Estimate received -> Estimate checked\n  Photos may be requested if anything is unclear\nRepair approved\nCar is repaired by the shop\nClaim paid within 10 days of the repair"],
  ["visa", ["Application submitted", "Fee paid", "Fee waived", "Documents checked", "Interview booked", "More documents requested", "Application withdrawn", "Documents uploaded", "Interview held", "Background check started", "Background check finished", "Visa granted", "Visa refused", "Passport returned"], ["Passport returned", "Visa refused", "Application withdrawn"],
    "Submit application\nPay fee (or fee waived for under 6s)\nCheck documents\n  incomplete? request more documents, wait for upload, check again\nBook interview\nHold interview\nBackground check runs in parallel to the interview\nDecision within 15 working days: grant or refuse visa\nReturn passport\nApplicants can withdraw at any point.",
    "Submit application\nOne of:\n  Pay fee\n  Fee waived\nCheck documents\n  incomplete? request more documents -> Documents uploaded, back to Check documents\nBook interview\nIn any order:\n  Hold interview\n  Background check\nOne of:\n  grant visa (within 15 working days)\n  refuse visa (within 15 working days), end\nReturn passport\nAt any time: Application withdrawn (end)"],
  ["samples", ["Sample received", "Registered", "Prepared", "Metals measured", "Sample rejected", "Germs counted", "Validated", "Report sent"], ["Report sent", "Sample rejected"],
    "1. Sample received at the gate\n2. Register sample (same day)\n   Damaged samples are rejected and the process stops\n3. Prepare\n4. Measure metals (1-2 times) and count germs, in any order\n5. Validate - must be a different person than in step 4\n6. Send report (urgent: 24 h, normal: 5 days)",
    "Sample received at the gate\nRegister sample (same day)\n  If Damaged samples: Sample rejected, end\nPrepare\nIn any order:\n  Measure metals (1-2 times)\n  count germs\nValidate\nSend report (urgent: max. 24 h) (normal: max. 5 days)\nRule: “Metals measured” and “Validated” by different people\nRule: “Germs counted” and “Validated” by different people"],
  ["kredit", ["Antrag eingegangen", "Antrag erfasst", "Bonität geprüft", "Unterlagen geprüft", "Unterlagen nachgefordert", "Abgelehnt", "Unterlagen eingegangen", "Objekt bewertet", "Angebot verschickt", "Zweitvotum", "Vertrag unterschrieben", "Darlehen ausgezahlt", "Angebot neu berechnet"], ["Darlehen ausgezahlt", "Abgelehnt"],
    "Ablauf Baufinanzierung (Stand 01/2025)\nDer Antrag kommt über das Portal rein und wird vom Innendienst erfasst.\nBonität prüfen (SCHUFA)\nUnterlagen prüfen. Fehlt etwas, werden Unterlagen nachgefordert, bis alles da ist.\nObjekt bewerten\nAb 400.000 Euro braucht es ein Zweitvotum.\nAngebot verschicken, spätestens 10 Tage nach Antragseingang\nWill der Kunde andere Konditionen: Angebot neu berechnen und nochmal verschicken\nVertrag unterschreiben\nAuszahlung",
    "# Ablauf Baufinanzierung (Stand 01/2025)\nDer Antrag kommt über das Portal rein und wird vom Innendienst erfasst.\nBonität prüfen (SCHUFA)\nUnterlagen prüfen\nFehlt etwas? Unterlagen nachgefordert (may repeat)\nObjekt bewerten\nAb 400.000 Euro: Zweitvotum\nAngebot verschicken, spätestens 10 Tage nach Antragseingang\nWill der Kunde andere Konditionen? Angebot neu berechnen -> Angebot verschicken\nVertrag unterschreiben\nAuszahlung"],
];

describe("round RO: a procedure as people write it", () => {
  for (const [name, names, over, text, plain] of PROCEDURES) it(`reads the steps out of its sentences (${name})`, () => {
    const own = writtenProcess(text, names, new Set(over));
    expect(own.plain).toBe(plain);
    expect(own.problems).toEqual([]);
    // Written like that it says the same, and nothing is left to be read otherwise.
    const again = writtenProcess(own.plain, names, new Set(over)), flows = (bpmn: string) => { const file = readBpmn(bpmn)!, called = new Map(file.nodes.map(({ id, kind, name: step }) => [id, step || kind])); return file.flows.map(({ from, to, name: way }) => `${called.get(from)} >${way}> ${called.get(to)}`).sort(); };
    expect(again.plain).toBe(plain);
    expect(flows(again.bpmn!)).toEqual(flows(own.bpmn!));
    // Every step is one of the log.
    const { steps, match } = drawnModel("own.bpmn", own.bpmn!, names)!;
    expect(steps.filter(({ name: step, clock }) => !clock && !match.get(step)?.length)).toEqual([]);
  });
});

describe("round RO: single sentences", () => {
  const names = ["Received", "Checked", "Assessor ordered", "Damage assessed", "Estimate received", "Estimate checked", "Label sent", "Paid", "Refused", "Reopened"], over = new Set(["Refused"]), plain = (line: string) => writtenProcess(`Received\n${line}\nPaid`, names, over).plain.split("\n").slice(1, -1);
  it("tells the condition from the step, with and without a colon", () => {
    expect(plain("If the damage is high an assessor is ordered")).toEqual(["If the damage is high: an assessor is ordered"]);
    expect(plain("For damages above 5,000 EUR an assessor is ordered")).toEqual(["Damages above 5,000 EUR: an assessor is ordered"]);
    expect(plain("If over 25,000: Checked")).toEqual(["If over 25,000: Checked"]);
  });
  it("reads two steps in one sentence, the second told of the first", () => {
    expect(plain("An assessor is ordered and the damage assessed")).toEqual(["An assessor is ordered -> the damage assessed"]);
    expect(plain("The customer sends an estimate, which we check")).toEqual(["Estimate received -> Estimate checked"]);
    expect(plain("If over 5: Checked and the assessor is ordered -> Damage assessed")).toEqual(["If over 5: Checked -> the assessor is ordered -> Damage assessed"]);
    // Who sends it there is not who gets it.
    expect(plain("We send the label")).toEqual(["We send the label"]);
    expect(spokenOf("We send the label", "Label sent")).toBeGreaterThan(0.7);
  });
  it("does not cut into brackets, and leaves the log's own names and unknown words alone", () => {
    expect(plain("Checked (1-2 times) and paid, in any order")).toEqual(["In any order:", "  Checked (1-2 times)", "  paid"]);
    expect(plain("Colour the poster and hang it up")).toEqual(["Colour the poster and hang it up"]);
    const odd = ["Pick and pack", "If in doubt ask", "Ship or hold"];
    expect(writtenProcess(odd.join("\n"), odd)).toMatchObject({ steps: odd, read: [] });
  });
  it("reads who may not do both as a rule", () => {
    const own = writtenProcess("Received\nChecked - must be a different person than in step 1\nPaid", names);
    expect(own.aside).toEqual([]);
    expect(own.plain).toBe("Received\nChecked\nPaid\nRule: “Received” and “Checked” by different people");
    expect(own.steps).toEqual(["Received", "Checked", "Paid"]);
  });
  it("knows after which steps cases are over", () => {
    expect([...overSteps([{ activities: [0, 1, 7], count: 90 }, { activities: [0, 8], count: 10 }, { activities: [0, 1], count: 40 }, { activities: [9], count: 1 }], names)].sort()).toEqual(["Paid", "Refused"]);
  });
  it("takes no bare “Start” for a step of the log", () => {
    const start = (name: string) => guessedSteps([{ name, event: true }], ["Search started"]).match.get(name);
    expect(sameStep("Start", "Search started")).toBeGreaterThanOrEqual(0.6);
    expect(start("Start")).toEqual([]);
    expect(start("Search is started")).toEqual(["Search started"]);
    expect([wordStem("grant"), wordStem("granted")].every((stem, _, all) => stem === all[0])).toBe(true);
  });
});

describe("round RO: steps that may come at any time", () => {
  const names = ["Received", "Checked", "Paid", "Customer called", "Withdrawn"];
  it("are read in the ways people say it", () => {
    for (const line of ["At any time: Customer called", "Customer called (at any time)", "Customer can call at any time", "Jederzeit: Customer called"]) expect(anyTimeIn(line)).toMatch(/call/i);
    expect(anyTimeIn("Check the time")).toBeNull();
    expect([saysAnyTime("At any time: x"), saysAnyTime("x at any time")]).toEqual([true, false]);
    expect(anyTimeSteps(["At any time: Customer called, Withdrawn (end)", "max. 5 days"], names)).toEqual({ any: new Set(["Customer called", "Withdrawn"]), over: new Set(["Withdrawn"]) });
  });
  it("count nowhere, and one that ends a case ends it", () => {
    const own = drawnModel("own.bpmn", writtenProcess("Received\nChecked\nPaid\nAt any time: Customer called, Withdrawn (end)", names).bpmn!, names)!;
    expect(own.any).toEqual(new Set(["Customer called", "Withdrawn"]));
    expect([...own.uncounted].sort()).toEqual(["Customer called", "Withdrawn"]);
    expect(own.over).toEqual(new Set(["Withdrawn"]));
    const activities = names.map((name, id) => ({ id, name, count: 10 })) as unknown as MineraExport["activities"], move = (type: AlignmentMove["type"], activity: number) => ({ type, activity }) as AlignmentMove, line = (count: number, ...moves: AlignmentMove[]) => ({ activities: moves.filter(({ type }) => type !== "model").map(({ activity }) => activity), count, moves, cost: 1, fitness: 0.5 });
    const alignments = { computed: true, trace_count: 10, variants: [line(6, move("sync", 0), move("log", 3), move("sync", 1), move("sync", 2)), line(3, move("sync", 0), move("log", 4), move("model", 1), move("model", 2)), line(1, move("sync", 0), move("model", 1), move("sync", 2))] } as unknown as Alignments;
    expect(modelCheck(alignments, activities, own.uncounted, names, own.over)).toMatchObject({ cases: 10, through: 9 });
    expect(modelCheck(alignments, activities, own.uncounted, names).through).toBe(6);
    expect(untilOver(alignments.variants[1].moves, ({ activity }) => names[activity!], own.over!)).toHaveLength(2);
  });
});

const HOUR = 3_600_000, START = Date.UTC(2024, 0, 1, 8);
describe("round RO: times counted from a step that is named, for a value, or for the same day", () => {
  const names = ["Received", "Checked", "Approved", "Closed"], trace = (id: string, priority: string, ...days: (number | null)[]) => ({ case_id: id, attributes: { Priority: priority }, events: days.flatMap((day, activity) => day === null ? [] : [{ activity, timestamp: new Date(START + day * 24 * HOUR).toISOString(), resource: null, attributes: {} }]) });
  const traces = [trace("a", "P1", 0, 0.1, 3, 4), trace("b", "P1", 0, 0.5, 9, 10), trace("c", "P2", 0, 2, 3, 12), trace("d", "P2", 0, 1, null, 7)] as unknown as Trace[];
  const cases = wholly(logCasesSlices(traces, names, null)), clock = dataClock({} as MineraExport, traces), held = (text: string) => wholly(modelDeadlinesSlices(drawnModel("own.bpmn", writtenProcess(text, names).bpmn!, names)!, cases, { clock, hours: "Mon-Fri 09:00-17:00" })), long = (seconds: number) => `${seconds / 86_400} days`;
  it("reads them", () => {
    expect(timeFrom("within 10 days of the repair")).toMatchObject({ from: expect.stringContaining("repair"), time: { amount: 10, unit: "day" } });
    expect(timeOfValue("P1: within 4 hours")).toMatchObject({ value: "P1", time: { amount: 4, unit: "hour" } });
    expect(timeSaid("the same day")?.same).toBe(true);
  });
  it("counts from the step it names, however many stand between", () => {
    const [kept] = held("Received\nChecked\nApproved\nClosed (max. 8 days after Received)");
    expect([...kept.deadline.from]).toEqual(["Received"]);
    expect(kept).toMatchObject({ of: 4, broken: [{ index: 1 }, { index: 2 }] });
  });
  it("asks for the same day by the calendar", () => {
    const [kept] = held("Received\nChecked (same day)\nApproved\nClosed");
    expect(kept.broken.map(({ index }) => index)).toEqual([2, 3]);
    expect(deadlineWords(kept, long).broken).toEqual(["2 of 4 cases come to “Checked” only after the day of “Received”."]);
  });
  it("holds each value to its own time", () => {
    const kept = held("Received\nChecked (P1: within 6 hours, P2: within 3 days)\nApproved\nClosed");
    expect(kept.map(({ of, broken, deadline: { only } }) => [only?.shown, of, broken.map(({ index }) => index)])).toEqual(expect.arrayContaining([["P1", 2, [1]], ["P2", 2, []]]));
  });
  it("does not hold whoever comes another way to the time of one way", () => {
    const text = "Received\nChecked\nOne of:\n  Approved\n  Closed (after 5 days), end\nClosed", model = drawnModel("own.bpmn", writtenProcess(text, names).bpmn!, names)!, [kept] = held(text);
    expect([...drawnDeadlines(model, names)[0].elsewhere ?? []]).toEqual(["Approved"]);
    // Only the last one was closed without an approval, on the sixth day after the check.
    expect(kept).toMatchObject({ of: 1, broken: [] });
    expect([...deadlineRule(kept, cases).met]).toEqual([NOT_FOR, NOT_FOR, NOT_FOR, MET]);
    expect([...deadlineRule(held(text.replace("5 days", "9 days"))[0], cases).met]).toEqual([NOT_FOR, NOT_FOR, NOT_FOR, MISSED]);
  });
});

describe("round RO: the list and the way to it", () => {
  const names = ["Received", "Checked", "Refused", "Paid", "Customer called"], shown = (start: string) => renderToStaticMarkup(createElement(WrittenSteps, { start, names, busy: false, error: null, usual: "", data: { event_count: 0 } as unknown as MineraExport, onCheck: () => {}, onClose: () => {} })).replace(/<[^>]+>/g, "|").replace(/\|+/g, "|");
  it("shows how a line was read, and what may be left to come at any time", () => {
    const page = shown("Received\nChecked and paid\n");
    expect(page).toContain("1 line was not read word for word");
    expect(page).toContain("Checked -&gt; paid");
    expect(page).toContain("+ Customer called");
    expect(page).toContain("They may all come at any time");
    const free = shown("Received\nChecked\nRefused\nPaid\nAt any time: Customer called");
    expect(free).not.toContain("In the log and not written");
    expect(free).not.toContain("not read word for word");
  });
  it("is asked for once", () => { askToWrite(); expect([takeAskToWrite(), takeAskToWrite()]).toEqual([true, false]); });
});

describe("round RO: the usual path in “In short”", () => {
  const page = (item: SummaryItem) => renderToStaticMarkup(createElement(Parts, { items: [item], hold: () => {}, busy: false }));
  it("leads to the list of how it should go, and no other line does", () => {
    expect(page({ at: { view: "dfg", kind: "path", way: true }, text: ["44% of the cases take the most common path"] })).toContain("Check against how it should go</a>");
    expect(page({ at: { view: "dfg", kind: "path" }, text: ["Every case takes the same path"] })).not.toContain("Check against");
  });
});

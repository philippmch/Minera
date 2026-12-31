// Round LM-C328: eight exports of programs not looked at before: a trademark's history, a quality system's phases, the jobs of a build server, a survey's calls,
// a Swedish town's building permits, a pharmacy's queue, a broker's activities and an elevator firm's call-outs.
import { afterEach, describe, expect, it } from "vitest";
import { saysWhether } from "../src/case-columns";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { codeNameColumn } from "../src/csv-column-guess";
import { openableLogFile } from "../src/opened-log-file";
import { jsonTableNote, jsonTableNoteText } from "../src/json-table";
import { attributeBreakdowns, durationStandOuts } from "../src/attribute-breakdown";
import { numbersOfThings } from "../src/measures";
import { findStartSource } from "../src/step-durations";
import { repeatsStepNames, namingStep } from "../src/step-naming";
import { oddLines, type OddCases } from "../src/usual-lines";
import { NOT_DONE, STILL_OPEN } from "../src/verdict-words";
import { keepsOfKinds, kindWaySlices, kindWaysSentence, saidByWays } from "../src/kind-ways";
import { plainText } from "../src/log-parts";
import { nameOwners } from "../src/owner-key";
import { logCasesSlices } from "../src/over-time";
import { inShort } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { resultsBySlices, resultsSentence, resultsWords, stepsAreResults } from "../src/results-by";
import { wholly } from "../src/slices";
import type { MineraExport, Trace } from "../src/types";

const DAY = 86_400_000, START = Date.UTC(2026, 0, 5), iso = (time: number) => new Date(time).toISOString();
const trace = (id: number, steps: readonly (readonly [step: number, by?: string])[], attributes: Record<string, string> = {}): Trace =>
  ({ case_id: `c${id}`, attributes, events: steps.map(([activity, by], at) => ({ activity, timestamp: iso(START + id * DAY / 4 + at * DAY), resource: by ?? null, attributes: {} })) }) as unknown as Trace;

describe("round LM-C328: whether a case came back", () => {
  const YES_NO = ["Oui", "Non"];
  it("a column that names the time it was looked at says it as well", () => {
    for (const name of ["Reopened within 7 days", "Returned within 30 days", "Readmitted_30d", "Returned (30 days)", "Rappel sous 30 j", "Recall within 14 days", "Wiederholung innerhalb von 30 Tagen"]) expect(saysWhether(name, YES_NO), name).toBe(true);
  });
  it("so do the words for work that had to be done again, and for what was right the first time", () => {
    for (const name of ["Repeat visit", "Callback", "Recurrence", "First Time Fix", "First Contact Resolution", "Resolved on first call", "FCR", "Relapsed"]) expect(saysWhether(name, YES_NO), name).toBe(true);
  });
  it("a reminder or a promise of a time is none", () => {
    for (const name of ["Rappel", "Recall", "Deliver within 7 days", "Remind in 30 days", "Repeat customer"]) expect(saysWhether(name, YES_NO), name).toBe(false);
  });
  it("only where the values say yes and no", () => expect(saysWhether("Returned within 30 days", ["Shop", "Post"])).toBe(false));
});

describe("round LM-C328: people that are only numbers", () => {
  const table = (person: string, value: (row: number) => string = (row) => String(1400 + row % 5)) => {
    const names = ["RespID", "CallDate", person, "DispText"];
    return guessedCsvRoles(names, Array.from({ length: 60 }, (_, row) => [String(100_000 + Math.floor(row / 3) * 7), iso(START + row * DAY / 24).slice(0, 19), value(row), ["No answer", "Refusal", "Complete"][row % 3]]));
  };
  it("are who did a step under the name of what they do", () => {
    for (const name of ["InterviewerID", "Interviewer", "Inspector No", "technician_id", "Prüfer-Nr", "Approver ID"]) expect(table(name).resourceColumn, name).toBe(name);
  });
  it("not under a name that says nothing of a person", () => {
    for (const name of ["DispCode", "Interview Length", "Inspection No"]) expect(table(name).resourceColumn, name).toBeUndefined();
  });
  it("and no case, though each has rows of their own", () => expect(table("InterviewerID").caseColumn).toBe("RespID"));
  it("nor where it stands before the case", () => {
    for (const name of ["Interviewer ID", "Technician No"]) {
      const roles = guessedCsvRoles([name, "Sample", "CallDate", "DispText"], Array.from({ length: 60 }, (_, row) => [String(1400 + row % 15), `S-${100 + Math.floor(row / 3)}`, iso(START + row * DAY / 24).slice(0, 19), ["No answer", "Refusal", "Complete"][row % 3]]));
      expect([roles.caseColumn, roles.resourceColumn], name).toEqual(["Sample", name]);
    }
  });
});

describe("round LM-C328: calls", () => {
  afterEach(() => nameOwners(null));
  const STEPS = ["No answer", "Refusal", "Appointment made", "Complete"];
  /** 300 people called: nobody answers a third of the calls; `turned`: whom 1417 is turned away by. */
  const calls = (turned = 2) => Array.from({ length: 300 }, (_, id) => { const by = String(1415 + id % 5); return trace(id, [[0, by], [by === "1417" ? id % 6 < turned ? 1 : 3 : id % 7 === 1 ? 1 : id % 7 === 2 ? 2 : 3, by]]); });
  it("whose calls are refused is told, of those somebody answered", () => {
    nameOwners("InterviewerID");
    const [found, ...more] = wholly(resultsBySlices(calls(3), STEPS));
    expect(more).toEqual([]);
    expect(plainText(resultsSentence(found))).toBe("50% of the 60 answered calls by “1417” are “Refusal”, 15% of the 240 others.");
    expect(resultsWords(found)).toBe("cases with “Refusal” by “1417”");
  });
  it("by the log's own word for them, where it has one", () => {
    nameOwners("Interviewer");
    expect(plainText(resultsSentence(wholly(resultsBySlices(calls(3), STEPS))[0]))).toContain("answered calls with Interviewer “1417”");
  });
  it("nobody is named whose calls end as the others' do", () => expect(wholly(resultsBySlices(calls(1), STEPS))).toEqual([]));
  it("a sales team's words are read too, a process with other steps is none", () => {
    expect(stepsAreResults(["Voicemail", "Not interested", "Meeting booked", "Wrong number"])).toBe(true);
    expect(stepsAreResults(["Nicht erreicht", "Verweigert", "Termin vereinbart"])).toBe(true);
    expect(stepsAreResults(["Refusal", "Complete"])).toBe(false);
    expect(stepsAreResults(["No answer", "Refusal", "Complete", "Letter sent"])).toBe(false);
    expect(stepsAreResults(["Successful", "Failed", "Retried"])).toBe(true);
  });
});

describe("round LM-C328: every process can be kept", () => {
  const STEPS = ["Submit", "Interview", "Onboard", "Approve"];
  /** Requisitions and hires have a step of their own, time off has none; two cases are of a fourth kind. */
  const log = [...Array.from({ length: 60 }, (_, id) => trace(id, [[0], [1], [3]], { Type: "Job Requisition" })), ...Array.from({ length: 40 }, (_, id) => trace(60 + id, [[0], [2], [3]], { Type: "Hire" })),
    ...Array.from({ length: 50 }, (_, id) => trace(100 + id, [[0], [3]], { Type: "Time Off" })), trace(150, [[0], [3]], { Type: "Other thing" }), trace(151, [[0], [3]], { Type: "Other thing" })];
  const ways = wholly(kindWaySlices(wholly(logCasesSlices(log, STEPS, null))))!;
  it("also one without a step of its own, not one of two cases", () => {
    expect(ways.plain).toEqual([{ value: "Time Off", held: 50 }]);
    expect(keepsOfKinds(ways, 152).map(({ name, cases }) => [name, cases.count])).toEqual([["Job Requisition", 60], ["Hire", 40], ["Time Off", 50]]);
  });
  it("the line that tells them knows its column", () => {
    const paths = new Map<string, number>(); for (const { events } of log) { const path = events.map(({ activity }) => activity).join(); paths.set(path, (paths.get(path) ?? 0) + 1); }
    const all = log.flatMap(({ events }) => events), count = (test: (own: Trace) => boolean) => log.filter(test).length;
    const data = { dataset: "log.csv", trace_count: log.length, event_count: all.length, traces: log, resources: { resources: [] }, performance: { timed_traces: log.length, edges: [] }, edges: [],
      activities: STEPS.map((name, step) => ({ name, count: all.filter(({ activity }) => activity === step).length, start_count: count(({ events }) => events[0].activity === step), end_count: count(({ events }) => events.at(-1)!.activity === step), rework_cases: 0 })),
      variants: [...paths].map(([path, cases]) => ({ activities: path.split(",").map(Number), count: cases })) } as unknown as MineraExport;
    const { shown } = inShort(wholly(reportFindingSlices({ data, traces: log, logSpan: null, working: { on: false, text: "" }, map: null, mapNote: null } as never)));
    expect(shown.filter(({ kinds }) => kinds).map(({ kinds }) => kinds)).toEqual([["Type"]]);
  });
  it("the sentence names those with steps of their own", () => expect(plainText(kindWaysSentence(ways, STEPS))).not.toContain("Time Off"));
  it("six at most", () => expect(keepsOfKinds({ ...ways, plain: Array.from({ length: 9 }, (_, at) => ({ value: `Kind ${at}`, held: 20 })) }, 400)).toHaveLength(6));
});

describe("round LM-C328: a broker's activities", () => {
  const NAMES = ["Policy", "Activity Code", "Description", "Owner"], WORDS = [["RNEW", "Renewal review started"], ["SUBM", "Submit to carrier"], ["QUOT", "Receive renewal quote"]];
  const rows = Array.from({ length: 30 }, (_, row) => [`P${Math.floor(row / 3)}`, ...WORDS[row % 3], "Pat Moss"]);
  it("codes of four letters are read by their words where the column is called a code", () => expect(codeNameColumn(NAMES, rows, "Activity Code")).toBe("Description"));
  it("words in capitals under another name are none", () => expect(codeNameColumn(["Policy", "Activity", "Description", "Owner"], rows, "Activity")).toBeUndefined());
  it("nor where a code has two texts", () => expect(codeNameColumn(NAMES, rows.map((row, at) => at === 4 ? [row[0], row[1], "Submit again", row[3]] : row), "Activity Code")).toBeUndefined());
  const dated = (dates: (at: number) => Record<string, string>): Trace[] => Array.from({ length: 30 }, (_, id) => ({ case_id: `c${id}`, attributes: {}, events: [0, 1, 2].map((step) => ({ activity: step, timestamp: iso(START + (id + 3 * step + 2) * DAY), resource: null, attributes: dates(START + (id + 3 * step) * DAY) })) }) as unknown as Trace);
  it("a start after its end does not hide the one beside it", () => {
    expect(findStartSource(dated((at) => ({ "Follow Up/Start Date": iso(at + 5 * DAY), "Entered Date": iso(at) })))).toMatchObject({ kind: "column", key: "Entered Date" });
  });
  it("a plan is not taken for want of another", () => {
    expect(findStartSource(dated((at) => ({ "Start Date": iso(at + 5 * DAY), "Planned Start Date": iso(at) })))).toBeNull();
    expect(findStartSource(dated((at) => ({ "Planned Start Date": iso(at) })))).toMatchObject({ key: "Planned Start Date" });
  });
});

describe("round LM-C328: what says itself again", () => {
  const STEPS = ["Received", "Sold", "Returned To Stock"], names = namingStep(STEPS);
  it("a status in the steps' own words is no reason why cases take long", () => {
    expect(repeatsStepNames("Rx Status", [{ value: "Sold" }, { value: "Returned to Stock" }], names)).toBe(true);
    expect(repeatsStepNames("Rx Status", [{ value: "Sold" }, { value: "Transferred" }], names)).toBe(false);
    expect(repeatsStepNames("Plan Type", [{ value: "Sold" }, { value: "Returned to Stock" }], names)).toBe(false);
    const log = Array.from({ length: 200 }, (_, id) => { const back = id % 5 === 0, long = back || id % 3 === 0; return { case_id: `c${id}`, attributes: { "Rx Status": back ? "Returned to Stock" : "Sold", Origin: long ? "Fax" : "eRx" }, events: [[0, 0], [back ? 2 : 1, long ? 14 + id % 4 : 1 + id % 2]].map(([activity, days]) => ({ activity, timestamp: iso(START + (id + days) * DAY), resource: null, attributes: {} })) } as unknown as Trace; });
    expect(durationStandOuts(log, attributeBreakdowns(log), STEPS).map(({ key }) => key)).toEqual(["Origin"]);
    const alone = log.map((own) => ({ ...own, attributes: { "Rx Status": own.attributes!["Rx Status"] } }) as Trace), stand = (steps: readonly string[]) => durationStandOuts(alone, attributeBreakdowns(alone), steps).map(({ key }) => key);
    expect(stand(STEPS)).toEqual([]);
    expect(stand(["Received", "Handed out", "Put back"])).toEqual(["Rx Status"]);
  });
  const odd = (label: string, value: string, kind: "way" | "times" = "way") => ({ kind, cases: [1, 2, 3], of: 100, often: { label, value, broken: 18, of: 100, others: { broken: 8, of: 100 } }, over: null, step: { off: "longer", from: "a", to: "b" } }) as unknown as OddCases;
  const line = (text: string, more = {}) => ({ at: null, text: [{ b: text }, " end with “Returned To Stock”, 4% of the others."], ...more });
  it("an amount within the range that is told is not said again", () => {
    expect(oddLines([odd("Copay ($)", "90.00")], [line("18% of the cases with Copay ($) in 50 – 90")])).toEqual([]);
    expect(oddLines([odd("Copay ($)", "90.00")], [line("18% of the cases with Copay in $50 – $90")])).toEqual([]);
    expect(oddLines([odd("Copay ($)", "90.00")], [line("18% of the cases with Deductible in $50 – $90")])).toHaveLength(1);
    expect(oddLines([odd("Region", "North")], [line("18% of the cases with Region of South")])).toHaveLength(1);
  });
  it("one of several processes goes its own way", () => {
    const told = [line("The log holds several processes", { kinds: ["job", "runs on"] })];
    expect(oddLines([odd("runs on", "macos-26")], told)).toEqual([]);
    expect(oddLines([odd("branch", "main")], told)).toHaveLength(1);
    expect(oddLines([odd("runs on", "macos-26", "times")], told)).toHaveLength(1);
  });
  it("a column that only puts the processes together is known", () => {
    const STEPS = ["Submit", "Interview", "Onboard", "Approve"], log = Array.from({ length: 150 }, (_, id) => trace(id, [[0], ...(id % 3 < 2 ? [[1 + id % 3] as const] : []), [3]], { Type: ["Requisition", "Hire", "Time Off"][id % 3], System: id % 3 < 2 ? "Staffing" : "Leave", Region: id % 2 ? "North" : "South" }));
    const ways = wholly(kindWaySlices(wholly(logCasesSlices(log, STEPS, null))))!;
    expect(ways.label).toBe("Type");
    expect(ways.coarser).toEqual(["System"]);
    expect([saidByWays(ways, "System", [3]), saidByWays(ways, "System", [undefined]), saidByWays(ways, "Region", [1]), saidByWays(ways, "Type", [3])]).toEqual([true, false, false, false]);
  });
  it("work in hand is not done", () => { for (const words of [NOT_DONE, STILL_OPEN]) expect(["In Work", "in process", "In-House"].map((value) => words.test(value))).toEqual([true, true, false]); });
});

describe("round LM-C328: numbers that name something", () => {
  const some = (count: number, from: number, by: number) => Array.from({ length: count }, (_, at) => from + at * by);
  it("forty examiners are no amounts", () => { expect(numbersOfThings("Proceeding Number", some(40, 70_001, 1))).toBe(true); expect(numbersOfThings("Proceeding Number", some(8, 70_001, 1))).toBe(false); });
  it("nor are a build's runs", () => { expect(numbersOfThings("run", some(120, 52_500_000_000, 91_137))).toBe(true); expect(numbersOfThings("run", some(120, 1, 1))).toBe(false); expect(numbersOfThings("revenue", some(120, 52_500_000_000, 91_137))).toBe(false); });
});

describe("round LM-C328: how long a build waited for a machine", () => {
  const time = (seconds: number) => new Date(START + seconds * 1000).toISOString().slice(0, 19) + "Z";
  const job = (id: number, wait: number | null, more: object = {}) => ({ id, run_id: 7, run_attempt: 1, name: `Test ${id}`, workflow_name: "CI", head_branch: "main", conclusion: "success", ...(wait === null ? {} : { created_at: time(0) }), started_at: time(wait ?? 0), completed_at: time(900), labels: ["macos"], runner_name: "own-mac",
    steps: [{ name: "Set up", number: 1, status: "completed", conclusion: "success", started_at: time(wait ?? 0), completed_at: time((wait ?? 0) + 5) }], ...more });
  const read = async (...jobs: object[]) => { const log = await openableLogFile(new File([JSON.stringify({ total_count: jobs.length, jobs })], "jobs.json")); return { rows: (await log.text()).trim().split("\n").slice(1).map((row) => row.split(",").slice(0, 2).join(": ")).sort(), text: jsonTableNoteText(jsonTableNote(log)!) }; };
  it("is a step ahead of its own, said so", async () => {
    const { rows, text } = await read(job(1, 540), job(2, 2));
    expect(rows).toEqual(["7 Test 1: Set up", "7 Test 1: Wait for a runner", "7 Test 2: Set up", "7 Test 2: Wait for a runner"]);
    expect(text).toContain("“Wait for a runner”");
  });
  it("not where all of them start at once, nor of a job that did nothing or says not when it was made", async () => {
    const { rows, text } = await read(job(1, 2), job(2, 3));
    expect(rows).toEqual(["7 Test 1: Set up", "7 Test 2: Set up"]);
    expect(text).not.toContain("Wait for a runner");
    expect((await read(job(1, 540), job(2, null), job(3, 60, { steps: [] }))).rows).toEqual(["7 Test 1: Set up", "7 Test 1: Wait for a runner", "7 Test 2: Set up"]);
  });
});

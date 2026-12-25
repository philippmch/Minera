import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { StepWhy, PathWhy } from "../src/components/PathWhy";
import { startWaitReasons, stepDurationReasons } from "../src/path-reasons";
import { caseSteps, findStartSource } from "../src/step-durations";
import { zipBlob } from "../src/sheet-export";
import { archiveLogFiles, LogChoiceError } from "../src/zip-archive";
import { folderLogFile, pickedFolderLogFile } from "../src/folder-drop";
import { standInFiles } from "../src/combined-log";
import type { MineraExport, Trace } from "../src/types";

const HOUR = 3_600_000, MINUTE = 60_000;
const START = Date.UTC(2024, 0, 1);
const iso = (ms: number) => new Date(ms).toISOString().replace("Z", "+00:00");
const names = ["Create", "Escalate", "Approve", "Ship"];

/**
 * 200 claims recorded with start and complete events. Approve takes 20
 * minutes (+ a few), unless Clerk 4 approves (2 hours) or the claim was
 * escalated first (every 5th: 1 hour more). The wait from Approve to Ship's
 * start is 3 hours, a day more when Team "Risk" approved (every 4th).
 */
function claims(channelEffect = false): Trace[] {
  return Array.from({ length: 200 }, (_, index) => {
    const start = START + index * 8 * HOUR;
    const escalated = index % 5 === 0, clerk = `Clerk ${index % 6}`, risk = index % 4 === 1;
    const events: Array<Record<string, unknown>> = [];
    const step = (activity: number, from: number, minutes: number, extra: Record<string, unknown> = {}) => {
      events.push({ activity, timestamp: iso(from), lifecycle: "start", ...extra });
      events.push({ activity, timestamp: iso(from + minutes * MINUTE), lifecycle: "complete", ...extra });
      return from + minutes * MINUTE;
    };
    // With `channelEffect`, claims created by mail (every 3rd) take 90 minutes more to approve.
    const mail = channelEffect && index % 3 === 2;
    let at = step(0, start, 5, { resource: "System", attributes: { Channel: mail ? "Mail" : "Web" } });
    if (escalated) at = step(1, at + 10 * MINUTE, 15, { resource: "Gus" });
    const approve = 20 + (index % 7) + (clerk === "Clerk 4" ? 100 : 0) + (escalated ? 60 : 0) + (mail ? 90 : 0);
    at = step(2, at + HOUR, approve, { resource: clerk, attributes: { Team: risk ? "Risk" : "Finance" } });
    step(3, at + (risk ? 27 : 3) * HOUR + (index % 5) * MINUTE, 30, { resource: "Hal" });
    return { case_id: `c${index}`, events } as unknown as Trace;
  });
}

const data = (traces: Trace[]): MineraExport => ({
  dataset: "claims.xes", activities: names.map((name) => ({ name, count: 1, start_count: 0, end_count: 0 })), traces,
} as unknown as MineraExport);

describe("round LM-C27: what a step's own duration depends on", () => {
  it("names who does the step and the step taken before it, from start and complete events", () => {
    const traces = claims();
    const source = findStartSource(traces)!;
    expect(source).toEqual({ kind: "lifecycle" });
    // Each step remembers the events that start and end it.
    const steps = caseSteps(traces[0], source);
    expect(steps.map((one) => [one.activity, one.startEvent, one.event])).toEqual([[0, 0, 1], [1, 2, 3], [2, 4, 5], [3, 6, 7]]);
    const reasons = stepDurationReasons(traces, names, 2, source);
    const labels = reasons.map((reason) => reason.label);
    expect(labels).toContain("Resource “Clerk 4” on “Approve”");
    expect(labels).toContain("after “Escalate”");
    const clerk = reasons.find((reason) => reason.value === "Clerk 4")!;
    expect(clerk.times).toBe(33);
    expect(clerk.median / 3600).toBeGreaterThan(1.9);
    expect(clerk.othersMedian / 60).toBeLessThan(40);
    expect(clerk.ids).toHaveLength(33);
    // A step that takes as long whoever does it: nothing.
    expect(stepDurationReasons(traces, names, 3, source)).toEqual([]);
  });

  it("names a value an earlier step carried, such as the channel a claim came in by", () => {
    const reasons = stepDurationReasons(claims(true), names, 2, { kind: "lifecycle" });
    const mail = reasons.find((reason) => reason.value === "Mail")!;
    expect(mail.label).toBe("Channel “Mail” on “Create”");
    expect(mail.short).toBe(mail.label);
    expect(mail.times).toBe(66);
    expect(mail.ids).toHaveLength(66);
    expect(reasons.find((reason) => reason.value === "Web")).toBeUndefined();
  });

  it("reads the step's start from a start column too, and leaves out steps with no start", () => {
    const traces = claims().map((trace) => {
      const events = trace.events.filter((event) => event.lifecycle === "complete").map((event, index) => {
        const started = trace.events.find((other) => other.lifecycle === "start" && other.activity === event.activity)!;
        // Every 10th Approve of the export lost its start.
        const lost = event.activity === 2 && Number(trace.case_id.slice(1)) % 10 === 3;
        return { ...event, lifecycle: undefined, attributes: { ...event.attributes, "Start Time": lost ? "" : started.timestamp.replace("T", " ").replace("+00:00", "") }, index };
      });
      return { ...trace, events } as unknown as Trace;
    });
    const source = findStartSource(traces)!;
    expect(source.kind).toBe("column");
    const reasons = stepDurationReasons(traces, names, 2, source);
    const clerk = reasons.find((reason) => reason.value === "Clerk 4")!;
    expect(clerk.times + clerk.others).toBe(180);
    // The column itself is not something the time depends on.
    expect(reasons.map((reason) => reason.name)).not.toContain("Start Time");
  });

  it("says what a wait from one step's end to the next one's start depends on", () => {
    const traces = claims();
    const [team] = startWaitReasons(traces, names, 2, 3, { kind: "lifecycle" });
    expect(team.label).toBe("Team “Risk” on “Approve”");
    expect(team.times).toBe(50);
    expect(team.median / 3600).toBeCloseTo(27, 0);
    expect(team.othersMedian / 3600).toBeCloseTo(3, 0);
  });

  it("shows the reasons under a step, with Keep and Leave out, and says when nothing stands out", () => {
    const shown = data(claims());
    const html = renderToStaticMarkup(createElement(StepWhy, { cases: { data: shown }, step: "Approve", onFilter: () => {} }));
    expect(html).toContain("How long it takes depends on:");
    expect(html).toMatch(/Resource “Clerk 4”: typically <strong>2\.\d hours<\/strong> \(33 times\)/);
    expect(html).toContain("Leave out");
    expect(renderToStaticMarkup(createElement(StepWhy, { cases: { data: shown }, step: "Ship", emptyText: "Nothing stands out" }))).toBe('<p class="map-details-note">Nothing stands out</p>');
    const wait = renderToStaticMarkup(createElement(PathWhy, { cases: { data: shown }, from: "Approve", to: "Ship", starts: { kind: "lifecycle" } }));
    expect(wait).toMatch(/Team “Risk”: typically <strong>1\.1 days<\/strong> \(50 times\)/);
  });

  it("offers Why? on Timing's step table and on its waits when the log has step starts", async () => {
    const { TimingOverview } = await import("../src/components/TimingOverview");
    const html = renderToStaticMarkup(createElement(TimingOverview, { data: data(claims()), onFilter: () => {} }));
    expect(html).toContain("How long each step takes");
    expect(html).toMatch(/aria-label="Why “Approve” takes long"/);
    const tables = html.split("Where cases wait longest");
    expect(tables[1]).toContain("timing-why-toggle");
  });
});

const zip = async (name: string, parts: Array<[string, string]>) =>
  new File([await zipBlob(parts.map(([path, text]) => ({ name: path, data: [text] })))], name, { type: "application/zip" });
const xes = (cases: number) => `<?xml version="1.0" encoding="UTF-8"?>\n<log xes.version="1.0">\n${Array.from({ length: cases }, (_, i) =>
  `<trace><string key="concept:name" value="c${i}"/><event><string key="concept:name" value="A"/><date key="time:timestamp" value="2020-01-0${1 + (i % 9)}T10:00:00.000+01:00"/></event></trace>`).join("\n")}\n</log>\n`;
const table = (rows: number) => `case,activity,timestamp\n${Array.from({ length: rows }, (_, i) => `O${i},Create,2024-01-02 08:00:00`).join("\n")}\n`;

describe("round LM-C27: which log of an archive or folder to open", () => {
  it("asks first when no log of an archive is clearly the largest", async () => {
    const archive = await zip("BPI_2020.zip", [["PermitLog.xes", xes(7)], ["DomesticDeclarations.xes", xes(10)], ["RequestForPayment.xes", xes(7)], ["readme.txt", "about"]]);
    const asked = await archiveLogFiles(archive).catch((cause) => cause);
    expect(asked).toBeInstanceOf(LogChoiceError);
    expect(asked.message).toBe("BPI_2020.zip holds 3 different logs of similar size. Which one should open?");
    expect(asked.options.map((option: { label: string }) => option.label.replace(/\(\d+ KB\)/, "(n KB)"))).toEqual([
      "Open “DomesticDeclarations.xes” (n KB)", "Open “PermitLog.xes” (n KB)", "Open “RequestForPayment.xes” (n KB)", "Open all 3 as one log"]);
    const [permit] = await archiveLogFiles(asked.options[1].file());
    expect(permit.name).toBe("PermitLog.xes");
    expect(await archiveLogFiles(asked.options[3].file())).toHaveLength(3);
  });

  it("does not offer a table and an XES log as one log", async () => {
    const asked = await archiveLogFiles(await zip("mixed.zip", [["orders.csv", table(10)], ["log.xes", xes(2)]])).catch((cause) => cause);
    expect(asked).toBeInstanceOf(LogChoiceError);
    expect(asked.options).toHaveLength(2);
  });

  it("lets a folder's different logs be picked, and opens a picked folder by the rules of a dropped one", () => {
    const at = (path: string, text: string) => { const file = new File([text], path.split("/").pop()!); Object.defineProperty(file, "webkitRelativePath", { value: path }); return file; };
    let asked: unknown = null;
    try { folderLogFile([{ path: "a.xes", file: at("BPI/a.xes", xes(2)) }, { path: "b.xes", file: at("BPI/b.xes", xes(30)) }], "BPI"); } catch (cause) { asked = cause; }
    expect(asked).toBeInstanceOf(LogChoiceError);
    expect((asked as LogChoiceError).message).toBe("The folder “BPI” holds 2 different logs. Which one should open?");
    expect((asked as LogChoiceError).options.map((option) => option.label)).toEqual([expect.stringMatching(/^Open “a\.xes”/), expect.stringMatching(/^Open “b\.xes”/), "Open all 2 as one log"]);
    expect((asked as LogChoiceError).options[1].file().name).toBe("b.xes");
    expect(standInFiles((asked as LogChoiceError).options[2].file())?.map((file) => file.name)).toEqual(["a.xes", "b.xes"]);
    // A picked folder: one log, or the files of one export as one log; read-me files left out.
    expect(pickedFolderLogFile([at("dl/readme.md", "x"), at("dl/log.csv", table(3))]).name).toBe("log.csv");
    const parts = pickedFolderLogFile([at("exports/2024/orders_01.csv", table(3)), at("exports/2024/orders_02.csv", table(4)), at("exports/.DS_Store", "x")]);
    expect(standInFiles(parts)?.map((file) => file.name)).toEqual(["orders_01.csv", "orders_02.csv"]);
    expect(() => pickedFolderLogFile([at("pics/a.png", "x")])).toThrow("the folder “pics” holds no event log");
  });
});

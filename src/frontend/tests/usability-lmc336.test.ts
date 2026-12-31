// Round LM-C336: what eight exports not looked at before showed: onboarding tasks, a studio's shots, Dynamics 365's cases, a blood bank's units, a repair shop's tickets.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { caseBeginnings, codeGroup, fileWithCodeGroups } from "../src/code-groups";
import { changeLogColumns } from "../src/csv-activity-join";
import { guessCsvRoles } from "../src/csv-column-guess";
import { fileWithJsonCells, jsonCellsText, pairedRecord } from "../src/csv-json-cells";
import { milestoneColumns } from "../src/csv-milestones";
import { fileWithStepTexts } from "../src/csv-step-texts";
import { shownRecords, shownValues } from "../src/json-odata";
import type { Json } from "../src/json-values";
import { jsonRecordsTable } from "../src/json-table";
import { leftLyingSentence, leftLyingSlices, LYING_PART, whoseLyingSentence } from "../src/left-lying";
import { plainText } from "../src/log-parts";
import { logCasesSlices } from "../src/over-time";
import { inShort, reportSections } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import { calendarSeconds } from "../src/timing-overview";
import { turnedOrderSlices } from "../src/turned-orders";
import type { Trace } from "../src/types";
/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR, MONDAY = Date.UTC(2025, 0, 6);
const stamp = (time: number) => new Date(time).toISOString().slice(0, 16).replace("T", " ");
const words = (seconds: number) => `${(seconds / 3600).toFixed(0)} hours`;

describe("round LM-C336: records as Dynamics 365 answers", () => {
  const SHOWN = "@OData.Community.Display.V1.FormattedValue", guid = (kind: number, id: number) => `${String(kind).repeat(8)}-0000-4000-a000-${String(id).padStart(12, "0")}`;
  const STAGES = ["New", "In Progress", "Resolved"], OWNERS = ["Ana Ruiz", "Ben Keller", "Cem Aydin"];
  const record = (id: number, stage: number, title = `CAS-${1000 + id}`) => {
    const at = MONDAY + id * 5 * HOUR + stage * 7 * HOUR;
    return {
      "@odata.etag": `W/"${id * 3 + stage}"`, new_casestagehistoryid: guid(1, id * 3 + stage), [`createdon${SHOWN}`]: `1/${id % 28 + 1}/2025 9:00 AM`, createdon: new Date(at).toISOString(),
      [`new_stage${SHOWN}`]: STAGES[stage], new_stage: 100_000_000 + stage, [`_new_incidentid_value${SHOWN}`]: title, "_new_incidentid_value@Microsoft.Dynamics.CRM.lookuplogicalname": "incident", _new_incidentid_value: guid(2, id),
      [`_ownerid_value${SHOWN}`]: OWNERS[id % 3], _ownerid_value: guid(3, id % 3), [`new_value${SHOWN}`]: "€1,234.50", new_value: 1234.5, [`new_urgent${SHOWN}`]: "Yes", new_urgent: true, _new_queueid_value: null,
    };
  };
  const records = (title?: (id: number) => string) => Array.from({ length: 30 }, (_, id) => STAGES.map((_, stage) => record(id, stage, title?.(id)))).flat();

  it("have each field once, as it is shown, and dates and amounts as they are kept", () => {
    const [first] = shownRecords(records())!;
    expect(first).toEqual({ casestagehistoryid: guid(1, 0), createdon: new Date(MONDAY).toISOString(), stage: "New", incident: "CAS-1000", owner: "Ana Ruiz", value: 1234.5, urgent: "Yes", queue: null });
  });
  it("of one name stay apart by their ids", () => {
    const shown = shownRecords(records((id) => id < 2 ? "Login problem" : `CAS-${id}`))! as Record<string, unknown>[];
    expect(shown[0]).toMatchObject({ incident: "Login problem", "incident id": guid(2, 0) });
    expect(shown[3]).toMatchObject({ incident: "Login problem", "incident id": guid(2, 1) });
    expect(shown[0]).not.toHaveProperty("owner id");
  });
  it("keep a name that another field has already", () => {
    const [one] = shownRecords(records().map((item) => ({ ...item, owner: "team" })))! as Record<string, unknown>[];
    expect(one).toMatchObject({ owner: "team", ownerid: "Ana Ruiz" });
    const [two] = shownRecords(records().map((item) => ({ ...item, owner: "team", ownerid: "x" })))! as Record<string, unknown>[];
    expect(two).toMatchObject({ owner: "team", ownerid: "x", _ownerid_value: "Ana Ruiz" });
  });
  it("lose the mark of the table's maker only where no other field has the name, and most fields carry it", () => {
    const [clash] = shownRecords(records().map((item) => ({ ...item, stage: "own" })))! as Record<string, unknown>[];
    expect(clash).toMatchObject({ stage: "own", new_stage: "New", incident: "CAS-1000" });
    const [few] = shownRecords([{ createdon: "x", new_stage: 1, [`new_stage${SHOWN}`]: "New", new_queue: "A" }])! as Record<string, unknown>[];
    expect(few).toEqual({ createdon: "x", new_stage: "New", new_queue: "A" });
  });
  it("of any other kind are left as they are", () => {
    const plain: Json[] = [{ id: 1, _id_value: "a" }, { id: 2 }];
    expect(shownRecords(plain)).toBeNull();
    expect(shownValues(plain)).toBe(plain);
    const document = { value: plain };
    expect(shownValues(document)).toBe(document);
  });
  it("open by the case, its stage, when that was and whose it is", async () => {
    const csv = await jsonRecordsTable(new File([JSON.stringify({ "@odata.context": "https://x/$metadata#new_casestagehistories", value: records() })], "stages.json"));
    const lines = (await csv!.text()).trim().split("\n").map((line) => line.split(","));
    expect(guessCsvRoles(lines[0], lines.slice(1))).toMatchObject({ caseColumn: "incident", activityColumn: "stage", timestampColumn: "createdon", resourceColumn: "owner" });
  });
});

describe("round LM-C336: a history of what was changed", () => {
  const NAMES = ["Id", "Event Type", "Date Created", "User", "Link", "Attribute Name", "Old Value", "New Value", "Description"], WAY = ["wtg", "ip", "rev", "apr"];
  const rows = Array.from({ length: 160 }, (_, at) => { const shot = Math.floor(at / 8) * 4 + at % 4, step = Math.floor(at % 8 / 4) * 2 + 1, own = `SQ0${10 + shot % 7}_${1000 + shot}`, who = ["Ana Ruiz", "Ben Keller", "Hana Mori"][at % 3]; return [String(9000 + at), "Shot_Change", stamp(MONDAY + at * HOUR), who, own, "sg_status_list", WAY[step - 1], WAY[step], `${who} changed Status from ${WAY[step - 1]} to ${WAY[step]} on Shot ${own}`]; });
  it("names what was changed in “Attribute Name”, the state first", () => expect(changeLogColumns(NAMES, rows)).toMatchObject({ field: "Attribute Name", value: "New Value", old: "Old Value", preferred: "sg_status_list" }));
  it("is of what its “Link” names, not of the sentence that tells the change", () => {
    expect(guessCsvRoles(NAMES, rows).caseColumn).toBe("Link");
    expect(guessCsvRoles(NAMES.map((name) => name === "Link" ? "Entity" : name), rows).caseColumn).toBe("Entity");
    // Where shots go round again the same sentence comes back, too.
    const again = Array.from({ length: 200 }, (_, at) => { const shot = at * 7 % 47, step = at % 3, [from, to] = WAY.slice(step, step + 2), own = `SQ0${10 + shot % 4 * 10}_${1000 + shot}`, who = ["Ana Ruiz", "Ben Keller", "Hana Mori"][shot % 3]; return [String(9000 - at), "Shot_Change", stamp(MONDAY - at * HOUR), who, own, "sg_status_list", from, to, `${who} changed "Status" from "${from}" to "${to}" on Shot ${own}`]; });
    expect(guessCsvRoles(NAMES, again).caseColumn).toBe("Link");
  });
});

describe("round LM-C336: names that say something else beside them", () => {
  it("“Group” is nobody where it is of the blood", () => {
    const names = ["Unit No.", "Step", "At", "Group"], table = (groups: readonly string[]) => Array.from({ length: 90 }, (_, at) => [`G0${5120 + Math.floor(at / 3)}`, ["Requested", "Issued", "Transfused"][at % 3], stamp(MONDAY + at * HOUR), groups[at % groups.length]]);
    for (const groups of [["O NEG", "O POS", "A POS", "AB NEG"], ["0+", "A-", "B+", "AB +"], ["A Rh D pos", "O Rh neg"]]) expect(guessCsvRoles(names, table(groups)).resourceColumn).toBeUndefined();
    expect(guessCsvRoles(names, table(["Theatre", "Ward 7", "ICU", "B"])).resourceColumn).toBe("Group");
  });
  it("a “Warranty return” is a step, when a warranty ends is none", () => {
    const names = ["Ticket #", "Created", "Repaired", "Collected", "Warranty return", "Warranty until"], rows = Array.from({ length: 60 }, (_, at) => { const from = MONDAY + at * 5 * HOUR; return [`T-${500 + at}`, stamp(from), stamp(from + 2 * DAY), stamp(from + 3 * DAY), at % 4 ? "" : stamp(from + 12 * DAY), stamp(from + 200 * DAY)]; });
    expect(milestoneColumns(names, rows)!.dates.filter(({ step }) => step).map(({ name }) => name)).toEqual(["Created", "Repaired", "Collected", "Warranty return"]);
  });
});

describe("round LM-C336: whose tasks lie longest", () => {
  const NAMES = ["Collect documents", "Create accounts", "Order laptop", "Check-in"], IT = ["Marek", "Sara", "Li"];
  const log = (slow = "Marek", days = 4, count = 240) => { const next = dice(7); return Array.from({ length: count }, (_, id) => {
    const from = MONDAY + id * 9 * HOUR + 17 * MINUTE, spread = () => 0.6 + 0.8 * next();
    const task = (activity: number, who: string, came: number, lie: number, work = 40) => { const start = Math.round((came + lie * DAY * spread()) / MINUTE) * MINUTE; return { activity, resource: who, timestamp: new Date(start + Math.round(work * spread()) * MINUTE).toISOString(), attributes: { start_timestamp: new Date(start).toISOString(), Created: new Date(came).toISOString() } }; };
    const it = () => { const who = IT[Math.floor(next() * 3)]; return [who, who === slow ? days : 0.5] as const; }, [first, firstLies] = it(), [second, secondLies] = it();
    const tasks = [task(0, "Paula", from, 0.4), task(1, first, from, firstLies), task(2, second, from, secondLies)].sort((a, b) => a.timestamp < b.timestamp ? -1 : 1);
    return { case_id: `NH-${id}`, attributes: {}, events: [...tasks, task(3, "Paula", Date.parse(tasks[2].timestamp) + 5 * MINUTE, 0.5)] } as unknown as Trace;
  }); };
  const lying = (traces: readonly Trace[]) => wholly(leftLyingSlices(wholly(logCasesSlices(traces as Trace[], NAMES)).table, calendarSeconds));
  it("is told, with every step it is so with", () => {
    const found = lying(log())!;
    expect(found.label).toBe("Created");
    const said = plainText(whoseLyingSentence(found, NAMES, words)! as never);
    expect(said).toMatch(/^Tasks lie far longer with Marek before anybody begins them: “(?:Create accounts|Order laptop)” typically \d+ hours from “Created” to its start, with the others who do it \d+ hours; so does “(?:Create accounts|Order laptop)”\.$/);
    expect(found.whose!.reason.median / 86_400).toBeGreaterThan(3);
    expect(found.whose!.reason.othersMedian / 86_400).toBeLessThan(0.8);
  });
  it("is nobody where all leave them alike, or one only a little longer", () => {
    expect(lying(log("nobody"))!.whose).toBeNull();
    expect(lying(log("Marek", 0.8))!.whose).toBeNull();
  });
  it("is in “In short” and in the report's part of it", () => {
    const traces = log(), counts = NAMES.map((name) => ({ name, count: traces.length, start_count: 1, end_count: 1 }));
    const data = { dataset: "log", activities: counts, edges: [], trace_count: traces.length, event_count: 4 * traces.length, variants: [{ count: traces.length, activities: [0, 1, 2, 3] }], resources: { resources: IT.map((name) => ({ name, event_count: 160, count: 160, events: 160, cases: 160, trace_count: 160, activities: [] })) } };
    const request = { data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never, findings = wholly(reportFindingSlices(request));
    const short = inShort(findings).shown.map(({ text }) => plainText(text as never)).filter((line) => line.includes("Marek"));
    expect(short).toHaveLength(1);
    expect(short[0]).toContain("Tasks lie far longer with Marek");
    expect(JSON.stringify(reportSections(findings))).toContain(LYING_PART);
    expect(leftLyingSentence(findings.lying!, NAMES, words)).toBeNull();
  });
});

describe("round LM-C336: a program's messages in a table", () => {
  const STEPS = ["Order received", "Stock reserved", "Payment captured", "Label printed"];
  const line = (id: number, step: number) => { const at = new Date(MONDAY + id * 20 * MINUTE + step * 3 * MINUTE).toISOString(); return `${at.replace("T", " ").replace("Z", "")},[INFO] ${at} ${`${id * 4 + step}`.padStart(8, "0")}-6822-4a1b-9c2d-60b241999b55 ${STEPS[step]} orderId=ORD-${1000 + id} provider=${["klarna", "stripe"][id % 2]},log`; };
  const text = `@timestamp,@message,@log\n${Array.from({ length: 40 }, (_, id) => STEPS.map((_, step) => line(id, step))).flat().join("\n")}\n`;
  it("are read without level, time and request, their pairs as columns", async () => {
    const read = (await fileWithJsonCells(new File([text], "logs-insights-results.csv"), text, false))!, [header, first] = (await read.text()).split("\n");
    expect(jsonCellsText(read)).toContain("“@message” holds “name=value” pairs on each row");
    expect(header).toBe("@timestamp,level,request_id,orderId,provider,text,@log");
    expect(first).toBe("2025-01-06 00:00:00.000,INFO,00000000-6822-4a1b-9c2d-60b241999b55,ORD-1000,klarna,Order received,log");
    const lines = (await (await fileWithJsonCells(new File([text], "x.csv"), text, false))!.text()).trim().split("\n").map((row) => row.split(","));
    expect(guessCsvRoles(lines[0], lines.slice(1))).toMatchObject({ caseColumn: "orderId", activityColumn: "text", timestampColumn: "@timestamp" });
  });
  it("are so with one pair behind a level or a time, and not without either", () => {
    expect(pairedRecord("ERROR: Payment declined order=7")).toEqual({ level: "ERROR", order: "7", text: "Payment declined" });
    expect(pairedRecord("2025-01-06T08:00:00Z 60b24199-6822-4a1b-9c2d-60b241999b55 Label printed order=7")).toEqual({ request_id: "60b24199-6822-4a1b-9c2d-60b241999b55", order: "7", text: "Label printed" });
    expect(pairedRecord("60b24199-6822-4a1b-9c2d-60b241999b55 Label printed order=7")).toBeNull();
    expect(pairedRecord("Label printed order=7")).toBeNull();
    expect(pairedRecord("INFO Label printed")).toBeNull();
  });
});

describe("round LM-C336: what a case's id begins with", () => {
  const table = (idOf: (at: number) => string, teamOf: (at: number) => string = (at) => ["a", "b", "c"][Math.floor(at / 7) % 3], cases = 60): [string[], string[][]] => [["Ticket ID", "Status", "Changed at", "Team"], Array.from({ length: cases }, (_, at) => ["Open", "Work", "Closed"].map((step, n) => [idOf(at), step, stamp(MONDAY + (at * 5 + n) * HOUR), teamOf(at)])).flat()];
  const groupOf = (idOf: (at: number) => string, teamOf?: (at: number) => string, cases?: number) => { const found = caseBeginnings(...table(idOf, teamOf, cases)); return found && [0, 1, 2].map((at) => codeGroup(idOf(at), found)); };
  it("is a column of its own", async () => {
    expect(groupOf((at) => `${["HR", "IT", "FAC"][at % 3]}-${1000 + at}`)).toEqual(["HR", "IT", "FAC"]);
    expect(groupOf((at) => `SQ0${10 + at % 3 * 10}_${1000 + at}`)).toEqual(["SQ010", "SQ020", "SQ030"]);
    const [names, rows] = table((at) => `${["HR", "IT", "FAC"][at % 3]}-${1000 + at}`), text = [names, ...rows].map((row) => row.join(",")).join("\n") + "\n";
    const read = (await fileWithCodeGroups(new File([text], "tickets.csv"), text, false))!;
    expect((await read.text()).split("\n").slice(0, 2)).toEqual(["Ticket ID,Status,Changed at,Team,Ticket ID group", `${rows[0].join(",")},HR`]);
    expect(await fileWithCodeGroups(read, await read.text(), false)).toBeNull();
  });
  it("leaves out the year, which the times tell", () => {
    expect(groupOf((at) => `ORD-${2024 + at % 2}-${1000 + at}`)).toBeNull();
    expect(groupOf((at) => `S${24 + at % 2}-${1000 + at}`)).toBeNull();
    expect(groupOf((at) => `${["US", "CA"][at % 2]}-${2024 + at % 3}-${1000 + at}`)).toEqual(["US", "CA", "US"]);
  });
  it("is none where all begin alike, too many do, or a column says it", () => {
    expect(groupOf((at) => `HR-${1000 + at}`)).toBeNull();
    expect(groupOf((at) => `${1000 + at}`)).toBeNull();
    const letters = (many: number) => (at: number) => `K${String.fromCharCode(65 + at % many)}-${1000 + at}`;
    expect(groupOf(letters(20), undefined, 200)).toBeNull();
    expect(groupOf(letters(12), undefined, 200)).toEqual(["KA", "KB", "KC"]);
    expect(groupOf((at) => `${["HR", "IT", "FAC"][at % 3]}-${1000 + at}`, (at) => ["People", "Computers", "Buildings"][at % 3])).toBeNull();
    expect(groupOf((at) => `${["HR", "IT", "FAC"][at % 3]}-${1000 + at}`, undefined, 12)).toBeNull();
  });
});

describe("round LM-C336: a sentence that says a change again", () => {
  const WAY = ["wtg", "ip", "rev", "apr"], history = (words: (who: string, from: string, to: string, id: string) => string) => `Date Created,User,Link,Attribute Name,Old Value,New Value,Description\n${Array.from({ length: 240 }, (_, at) => { const who = ["Ana Ruiz", "Ben Keller", "Hana Mori"][at % 3], step = at % 3, id = `Shot ${100 + Math.floor(at / 3)}`; return [stamp(MONDAY + at * HOUR), who, id, "status", WAY[step], WAY[step + 1], words(who, WAY[step], WAY[step + 1], id)].join(","); }).join("\n")}\n`;
  const read = (text: string) => fileWithStepTexts(new File([text], "EventLogEntry.csv"), text, false);
  it("is no column of steps, as any other sentence is", async () => {
    expect(await read(history((who, from, to, id) => `${who} changed Status from ${from} to ${to} on ${id}`))).toBeNull();
    expect((await (await read(history((_, __, to, id) => `Mail ${to === "ip" ? "sent" : "read"} about ${id}`)))!.text()).split("\n")[0]).toContain("Description (step)");
  });
});

describe("round LM-C336: said once, and of what counts", () => {
  const short = (traces: Trace[], names: string[]) => {
    const paths = new Map<string, number>(); for (const { events } of traces) { const way = events.map(({ activity }) => activity).join(); paths.set(way, (paths.get(way) ?? 0) + 1); }
    const all = traces.flatMap(({ events }) => events);
    const data = { dataset: "log", activities: names.map((name, at) => ({ name, count: all.filter(({ activity }) => activity as unknown as number === at).length, start_count: 1, end_count: 1 })), edges: [], trace_count: traces.length, event_count: all.length, variants: [...paths].map(([way, count]) => ({ count, activities: way.split(",").map(Number) })), resources: { resources: [] } };
    const findings = wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never));
    return inShort(findings).shown.map(({ text }) => plainText(text as never));
  };
  type Step = readonly [activity: number, after: number, more?: Record<string, string>];
  const log = (count: number, attributes: (id: number) => Record<string, string>, way: (of: Record<string, string>, next: () => number) => Step[]) => { const next = dice(11); return Array.from({ length: count }, (_, id) => {
    const of = attributes(id); let at = MONDAY + id * 5 * HOUR + 17 * MINUTE;
    return { case_id: `T-${id}`, attributes: of, events: way(of, next).map(([activity, after, more]) => { at += Math.round(after * (0.7 + 0.6 * next()) / MINUTE) * MINUTE; return { activity, timestamp: new Date(at).toISOString(), attributes: more ?? {} }; }) } as unknown as Trace;
  }); };

  it("a ticket entered minutes after somebody came is no other order", () => {
    const NAMES = ["Created", "Device received", "Repaired", "Collected"], source = (id: number) => ({ Source: ["Online", "Walk-in", "Walk-in"][id % 3] });
    const orders = (late: number) => { const traces = log(300, source, (of) => [...(of.Source === "Online" ? [[0, 0], [1, 30 * HOUR]] : [[1, 0], [0, late]]) as Step[], [2, 20 * HOUR], [3, 9 * HOUR]]); return wholly(turnedOrderSlices(traces, wholly(logCasesSlices(traces, NAMES)), attributeBreakdowns(traces))); };
    expect(orders(8 * MINUTE)).toEqual([]);
    expect(orders(3 * HOUR)[0]).toMatchObject({ label: "Source “Online”", step: 0, before: 1 });
  });
  it("what is turned down more often is not told again as done more than once", () => {
    const NAMES = ["Collect documents", "Create accounts", "Check-in"], result = (Result: string) => ({ Result });
    const lines = short(log(400, (id) => ({ Country: ["Spain", "Poland", "Italy"][id % 3] }), (of, next) => { const again: Step[] = []; while (next() < (of.Country === "Spain" ? 0.3 : 0.06) && again.length < 3) again.push([0, 20 * HOUR, result("Rejected")]); return [...again, [0, 20 * HOUR, result("Accepted")], [1, 9 * HOUR], [2, 30 * HOUR]]; }), NAMES);
    expect(lines.filter((line) => line.includes("Spain") && line.includes("Rejected"))).toHaveLength(1);
    expect(lines.filter((line) => line.includes("Spain") && line.includes("more than once"))).toEqual([]);
  });
  it("the wait that makes cases longer is told before a step done half a time more", () => {
    const NAMES = ["New", "In Progress", "Awaiting supplier", "Resolved"];
    const lines = short(log(400, (id) => ({ Queue: ["Warranty", "Technical", "Billing"][id % 3] }), (of, next) => [[0, 0], [1, 5 * HOUR], ...(of.Queue === "Warranty" || next() < 0.4 ? [[2, 5 * HOUR], [1, of.Queue === "Warranty" ? 70 * HOUR : 20 * HOUR]] as Step[] : []), [3, 8 * HOUR]]), NAMES);
    expect(lines.filter((one) => one.includes("“In Progress” more often"))).toEqual([]);
    const [line] = lines.filter((one) => one.includes("Warranty") && one.includes("longer"));
    expect(line).toContain("Most of that is the wait from “Awaiting supplier” to “In Progress”");
    expect(line).not.toContain("more often");
  });
  it("a value that can be read is named before an address of the same cases", () => {
    const NAMES = ["Received", "Captured", "Shipped"], region = (id: number) => ["eu-south-1", "eu-west-1", "us-east-1"][id % 3];
    const lines = short(log(300, (id) => ({ "@log": `arn:aws:logs:${region(id)}:123456789012:log-group:/aws/lambda/order-flow`, region: region(id) }), (of) => [[0, 0], [1, 5 * HOUR], [2, of.region === "eu-south-1" ? 60 * HOUR : 9 * HOUR]]), NAMES).filter((line) => line.includes("eu-south-1"));
    expect(lines[0]).toContain("Cases with region “eu-south-1” take longer");
    expect(lines.join()).not.toContain("arn:");
  });
});

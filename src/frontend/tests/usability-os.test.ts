// Round OS: big logs of a chip factory and others.
import {guessCsvRoles} from "../src/csv-column-guess";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CodedStepsNote } from "../src/components/StepRenameFields";
import { fieldsHeader, fieldsTable } from "../src/fields-log";
import { openableLogFile } from "../src/opened-log-file";
import { combinedLogFile } from "../src/combined-log";
import { attributeBreakdownSlices } from "../src/attribute-breakdown";
import { columnGrouping } from "../src/case-groups";
import { spreadCases, wholly } from "../src/slices";
import { detailedStep, fileWithStepDetails, stepDetailSlices } from "../src/step-details";
import { stepsReadTogether } from "../src/csv-step-marks";
import { stepWordSlices } from "../src/step-words";
import type { Trace } from "../src/types";

describe("steps written as codes that another column has the words of (round OS)", () => {
  const steps = ["1010", "1020", "1030", "1040"], words = ["Wafer Clean", "Dry Etch", "Wafer Clean", "Anneal"];
  const log = (column: string, wordOf: (step: number, at: number) => string | null): Trace[] => Array.from({ length: 40 }, (_, at) => ({
    case_id: `L${at}`, events: steps.map((_, step) => ({ activity: step, timestamp: `2024-01-0${1 + step}T08:00:00Z`, attributes: { EQP_ID: `E${(at + step) % 3}`, [column]: wordOf(step, at) } })),
  }) as unknown as Trace);
  it("are offered with the code before the words two steps share", () => {
    expect(wholly(stepWordSlices(log("OPER_DESC", (step) => words[step]), steps))).toEqual({ column: "OPER_DESC", silent: 0, named: [["1010", "1010 Wafer Clean"], ["1020", "1020 Dry Etch"], ["1030", "1030 Wafer Clean"], ["1040", "1040 Anneal"]] });
  });
  it("are the words alone where each step has its own", () => {
    expect(wholly(stepWordSlices(log("Meaning", (step) => ["Clean", "Etch", "Strip", "Anneal"][step]), steps))?.named.map((one) => one[1])).toEqual(["Clean", "Etch", "Strip", "Anneal"]);
  });
  it("leave a step without words its code", () => {
    expect(wholly(stepWordSlices(log("Meaning", (step, at) => step === 3 ? null : at || step ? ["Clean", "Etch", "Strip"][step] : "Clean"), [...steps]))).toBeNull();
    const many = Array.from({ length: 30 }, (_, step) => `${1000 + step}`), traces = Array.from({ length: 40 }, (_, at) => ({ case_id: `${at}`, events: many.map((_, step) => ({ activity: step, timestamp: "2024-01-01T08:00:00Z", attributes: step === 29 ? {} : { Meaning: `Work ${"abcdefghijklmnopqrstuvwxyzäöü"[step]}bc` } })) })) as unknown as Trace[];
    const found = wholly(stepWordSlices(traces, many));
    expect(found).toMatchObject({ column: "Meaning", silent: 1 });
    expect(renderToStaticMarkup(createElement(CodedStepsNote, { activities: many.map((name) => ({ name })), words: found, onName: () => undefined }))).toContain("One step has nothing there and keeps its code.");
  });
  it("are not named by a column that says something else", () => {
    expect(wholly(stepWordSlices(log("Operator name", (step, at) => ["Kim", "Lee", "Ann"][(at + step) % 3]), steps))).toBeNull();
    expect(wholly(stepWordSlices(log("Text", () => "Produktion"), steps))).toBeNull();
    expect(wholly(stepWordSlices(log("Text", (step) => words[step]), ["Open", "Check", "Pay", "Close"]))).toBeNull();
  });
});

describe("logs that name their columns in a “#Fields:” line (round OS)", () => {
  const head = (names: string) => `#Software: Microsoft Exchange Server\r\n#Version: 15.02.1118.007\r\n#Log-type: Message Tracking Log\r\n#Date: 2025-01-01T00:00:00.000Z\r\n#Fields: ${names}\r\n`;
  const names = "date-time,client-ip,event-id,internal-message-id,message-subject", row = (day: number, at: number) => `2025-01-0${day}T08:0${at % 6}:00.000Z,10.0.0.${at % 9},${at % 2 ? "DELIVER" : "RECEIVE"},${900 + (at >> 1)},"Größe, ${day}"\r\n`;
  it("open as tables, a file a day", async () => {
    const days = [1, 2].map((day) => new File([head(names), ...Array.from({ length: 10 }, (_, at) => row(day, at))], `MSGTRK2025010${day}-1.LOG`));
    const one = await openableLogFile(days[0]);
    expect(one.name).toBe("MSGTRK20250101-1.LOG.csv");
    expect((await one.text()).split(/\r?\n/).slice(0, 2)).toEqual([names, "2025-01-01T08:00:00.000Z,10.0.0.0,RECEIVE,900,\"Größe, 1\""]);
    const both = (await (await combinedLogFile(days)).text()).split(/\r?\n/).filter(Boolean);
    expect(both).toHaveLength(21);
    expect(both.some((line) => line.startsWith("#"))).toBe(false);
  });
  it("keep every row of a file read in several goes", async () => {
    const rows = Array.from({ length: 300_000 }, (_, at) => row(1, at)), text = head(names) + rows.slice(0, 200_000).join("") + head(names) + rows.slice(200_000).join("");
    expect(text.length).toBeGreaterThan(2 * 8_388_608);
    expect(await (await fieldsTable(new File([text], "all.log")))!.text()).toBe(`${names}\n${rows.join("")}`);
  });
  it("are told from the web server's and from other text", async () => {
    expect(fieldsHeader("#Fields: date time cs-uri-stem c-ip\n2025-01-01 08:00:00 / 1.1.1.1")).toBeNull();
    expect(fieldsHeader("date-time,client-ip\n1,2")).toBeNull();
    expect(fieldsHeader("#separator \\x09\n#fields\tts\tuid\tid.orig_h\n#types\ttime\tstring\taddr\n")).toBe("ts\tuid\tid.orig_h");
    expect(await fieldsTable(new File([head(names), row(1, 1), head("date-time,event-id,source"), "x,y,z\r\n"], "all.log"))).toBeNull();
  });
});

describe("one of thousands of values a case has several of (round OS)", () => {
  it("is not held against the cases without it", () => {
    const traces = Array.from({ length: 3_000 }, (_, at) => ({ case_id: `${at}`, events: Array.from({ length: 1 + at % 4 }, (_, step) => ({ activity: 0, timestamp: `2025-01-01T0${step}:00:00Z`, attributes: { product: `P${(at * 7 + step * 131) % 900}`, shop: `S${(at + step) % 5}` } })) })) as unknown as Trace[];
    const found = wholly(attributeBreakdownSlices(traces)), of = (name: string) => columnGrouping(traces, found.find(({ key }) => key === name)!)!;
    expect(of("product").fewOfMany).toBe(true);
    expect(of("shop").fewOfMany).toBeUndefined();
  });
});

describe("payments and charging sessions", () => {
  const steps = ["requested", "approved", "captured", "settled"];
  // 60 dealings at 55 places in the order they came: nearly every place is seen once, as in the first rows of a big file.
  const rows = (place: (n: number) => string) => Array.from({length: 60}, (_, n) => steps.slice(0, 2 + n % 3).map((step, at) => [place(n % 55), `txn_${100000 + n}`, `Street ${n % 55}`, step, `2025-03-0${1 + (n / 10 | 0)} 1${n % 10}:0${at}:00`])).flat();
  it.each([["merchant_id", "transaction_id"], ["chargePointId", "transactionId"], ["Filiale-Nr", "Zahlungsnummer"], ["bike_id", "rental_id"]])("a case is the dealing, not where it was made (%s, %s)", (place, dealing) => {
    expect(guessCsvRoles([place, dealing, "address", "event", "timestamp"], rows(n => `P${1000 + n}`))).toMatchObject({caseColumn: dealing, activityColumn: "event", timestampColumn: "timestamp"});
  });
  it("a machine stays the case where the transaction is one of each row", () => {
    const all = rows(n => `P${1000 + n % 9}`).map((row, n) => [row[0], `t${n}`, ...row.slice(2)]);
    expect(guessCsvRoles(["machine_id", "transaction_id", "address", "event", "timestamp"], all).caseColumn).not.toBe("transaction_id");
  });
});

describe("steps read with what another column says of them", () => {
  const log = (count: number, events: (at: number) => [number, Record<string, string>][]): Trace[] => Array.from({ length: count }, (_, at) => ({ case_id: `${at}`, events: events(at).map(([activity, attributes], step) => ({ activity, attributes, timestamp: `2025-01-01T00:0${step}:00Z` })) })) as unknown as Trace[];
  const charging = log(60, (at) => [[0, { status: "Preparing" }], [1, { status: "Accepted" }], [0, { status: "Charging" }], ...(at % 6 ? [] : [[0, { status: "Faulted" }] as [number, Record<string, string>]]), [2, { status: "Accepted" }], [0, { status: "Finishing" }]]);
  it("a step that comes again with another status each time", () => {
    expect(wholly(stepDetailSlices(charging, ["StatusNotification", "Authorize", "StopTransaction"]))).toEqual({ column: "status", steps: ["StatusNotification"], example: { step: "StatusNotification", says: ["Charging", "Finishing", "Preparing", "Faulted"] }, become: 4 });
  });
  it("not a step done again with the same status, nor by what it was before or who did it", () => {
    const again = log(60, () => [[0, { status: "Open" }], [0, { status: "Open" }], [1, { status: "Done" }], [0, { status: "Open" }]]);
    expect(wholly(stepDetailSlices(again, ["Comment", "Close"]))).toBeNull();
    const others = log(60, (at) => [[0, { old_status: "New", user: "Ann" }], [0, { old_status: "Open", user: `Bob ${at % 3}` }], [1, {}]]);
    expect(wholly(stepDetailSlices(others, ["Status changed", "Close"]))).toBeNull();
  });
  it("codes that mean another step on another route", () => {
    const words = [["Dry Etch", "Wafer Clean", "Photo Coat"], ["Ash", "Dry Etch", "Wafer Clean"]];
    const routes = log(60, (at) => [10, 20, 30].map((_, step): [number, Record<string, string>] => [step, { OPER_DESC: words[at % 2][step] }]));
    expect(wholly(stepDetailSlices(routes, ["1010", "1020", "1030"]))).toEqual({ column: "OPER_DESC", steps: null, example: { step: "1010", says: ["Ash", "Dry Etch"] }, become: 6 });
    // One meaning each: a list of names does.
    expect(wholly(stepDetailSlices(log(60, () => [0, 1, 2].map((step): [number, Record<string, string>] => [step, { OPER_DESC: words[0][step] }])), ["1010", "1020", "1030"]))).toBeNull();
    // Remarks anybody may write are no meanings.
    expect(wholly(stepDetailSlices(log(60, (at) => [0, 1, 2, 0].map((step, n): [number, Record<string, string>] => [step, { text: `Said ${(at * 5 + n * 3) % 50} times` }])), ["1010", "1020", "1030"]))).toBeNull();
  });
  it("the table is written with them", async () => {
    const file = new File(["id;action;status;note\n1;StatusNotification;Faulted;\"a;b\"\n1;Authorize;Accepted;\n1;StatusNotification;;\n"], "x.csv");
    const written = await fileWithStepDetails(file, ";", "action", { column: "status", steps: ["StatusNotification"], example: { step: "StatusNotification", says: ["Faulted"] }, become: 1 }, file);
    expect(await written.text()).toBe("id;action;status;note\n1;StatusNotification: Faulted;Faulted;\"a;b\"\n1;Authorize;Accepted;\n1;StatusNotification;;\n");
    expect(stepsReadTogether(written)?.text).toBe("“StatusNotification” is read with its “status”, such as “StatusNotification: Faulted”.");
    expect(detailedStep("1010", "Dry  Etch", true)).toBe("1010 Dry Etch");
  });
});

describe("a few cases of thousands of events", () => {
  const visited = (count: number, perCase: number) => { const seen: number[] = []; let turns = 0; for (const _ of spreadCases(count, perCase, { cases: 1_000, events: 200_000 }, (index) => seen.push(index))) turns++; return { seen: seen.length, last: seen.at(-1), turns }; };
  it("are looked at in part, with turns for the page between them", () => {
    expect(visited(182, 5_400)).toEqual({ seen: 37, last: 180, turns: 37 });
    expect(visited(100_000, 8)).toEqual({ seen: 1_000, last: 99_900, turns: 7 });
    expect(visited(15, 50_000)).toEqual({ seen: 15, last: 14, turns: 15 });
    expect(visited(60, 40_000).seen).toBe(20);
  });
});

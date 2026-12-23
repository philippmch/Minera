// Round LM-C123: since when more cases go no further than a step, Compare beginning with how they end, how long appointments last, and mails that name their order in the text only.
import { describe, expect, it } from "vitest";
import { csvHeaderNames, csvRecords } from "../src/app-logic";
import { EVERY, endGrouping, OTHERS, pickGroups, type Grouping } from "../src/case-groups";
import { RUNNING } from "../src/case-target";
import { endBoardSentences, endBoardSlices, endBoardTables } from "../src/how-they-end";
import { UTC_CLOCK } from "../src/log-clock";
import { logChangeSlices, shareChanges } from "../src/log-changes";
import { calendarEntries, mailReader, repeatedTimes } from "../src/message-lines";
import { openableLogFile } from "../src/opened-log-file";
import { logCasesSlices } from "../src/over-time";
import { programLogNote, programLogNoteText } from "../src/program-log";
import { shareChangeCases, shareChangeSentence } from "../src/share-changes";
import { wholly } from "../src/slices";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import type { Trace } from "../src/types";

const rows = <T,>(count: number, row: (index: number) => T): T[] => Array.from({ length: count }, (_, index) => row(index));
const table = async (file: File) => csvRecords(await file.text(), false, Infinity).map((record) => [...csvHeaderNames(record, ",")]);
const DAY = 86_400_000;
const words = (line: readonly (string | { b: string })[]) => line.map((run) => typeof run === "string" ? run : run.b).join("");

describe("since when more cases go no further than a step", () => {
  const names = ["Requested", "Offer sent", "Offer accepted", "Cancelled"];
  // Every case gets its offer; from July on three in ten customers never answer it, before one in ten.
  const cases = (silent: (at: number) => boolean): Trace[] => rows(1200, (at) => {
    const start = Date.UTC(2025, 0, 1) + at * 0.3 * DAY, steps = [0, 1, ...silent(at) ? [] : [at % 2 ? 2 : 3]];
    return { case_id: `R-${at}`, attributes: {}, events: steps.map((activity, step) => ({ activity, timestamp: new Date(start + step * (1 + at % 7 / 5) * DAY).toISOString() })) } as unknown as Trace;
  });
  const told = (traces: Trace[]) => shareChanges(wholly(logChangeSlices(traces, wholly(logCasesSlices(traces, names)), [], UTC_CLOCK, calendarSeconds))).filter(({ deed }) => deed.kind === "ends");
  const traces = cases((at) => at < 600 ? at % 10 === 0 : at % 10 < 3);
  it("says so, and from which month on", () => {
    const [change, ...more] = told(traces);
    expect(more).toEqual([]);
    expect(change.deed).toEqual({ kind: "ends", step: 1 });
    expect(words(shareChangeSentence(change, names, longDuration))).toMatch(/^Since Jul 2025 (29|30|31)% of the cases go no further than “Offer sent”, (9|10|11)% before\./);
    expect(shareChangeCases(change, names)).toBe("cases ending with “Offer sent” since Jul 2025");
    expect(Array.from(change.behind, (index) => traces[index].events.length).every((length) => length === 2)).toBe(true);
  });
  it("says nothing where as many as ever stop, nor of the steps cases always end with", () => {
    expect(told(cases((at) => at % 10 === 0))).toEqual([]);
    const refused = rows(1200, (at) => ({ ...traces[at], events: traces[at].events.map((event, step) => ({ ...event, activity: step < 2 ? step : at < 600 ? at % 10 ? 2 : 3 : at % 10 < 4 ? 3 : 2 })) })) as unknown as Trace[];
    expect(told(refused.filter((trace) => trace.events.length === 3))).toEqual([]);
  });
});

describe("what Compare begins with", () => {
  const names = ["Applied", "Approved", "Refused", "Withdrawn"];
  const log = (shares: readonly number[]) => { const traces = rows(200, (at) => { const share = at % 100, end = share < shares[0] ? 1 : share < shares[0] + shares[1] ? 2 : 3; return { case_id: `A-${at}`, events: [0, end].map((activity, step) => ({ activity, timestamp: new Date(Date.UTC(2025, 0, 1 + at + step * (1 + at % 9))).toISOString() })) } as unknown as Trace; }); return wholly(logCasesSlices(traces, names)).table; };
  const slow: Grouping = { id: "duration", label: "How long they take", column: false, groups: [{ id: "slow4", name: { short: "Slowest quarter", words: "the slowest quarter" }, holds: () => true }] };
  const none = { by: null, a: null, b: OTHERS, since: null };
  it("is how they end where that differs, side by side", () => {
    const picked = pickGroups([slow, endGrouping(log([60, 25, 15]), new Uint8Array(200))!], none)!;
    expect([picked.grouping.id, picked.every]).toEqual(["end", true]);
  });
  it("is the rarer of two ends beside the other", () => {
    const picked = pickGroups([slow, endGrouping(log([80, 20, 0]), new Uint8Array(200))!], none)!;
    expect([picked.a.name.short, picked.every, picked.b]).toEqual(["Refused", false, null]);
  });
  it("stays the slowest quarter where nearly all end alike, a target is set, or it was picked", () => {
    const ends = endGrouping(log([60, 25, 15]), new Uint8Array(200))!;
    expect(pickGroups([slow, endGrouping(log([94, 4, 2]), new Uint8Array(200))!], none)!.grouping.id).toBe("duration");
    expect(pickGroups([{ ...slow, groups: [{ ...slow.groups[0], id: "over" }] }, ends], none)!.grouping.id).toBe("duration");
    expect(pickGroups([slow, ends], { ...none, by: "duration" })!.grouping.id).toBe("duration");
    expect(pickGroups([slow, ends], { ...none, by: "end", a: EVERY })!.every).toBe(true);
  });
  it("counts those that still run among neither", () => {
    const still = Uint8Array.from(rows(200, (at) => at % 100 >= 90 ? RUNNING : 0));
    expect(pickGroups([slow, endGrouping(log([90, 0, 10]), still)!], none)!.grouping.id).toBe("duration");
  });
});

describe("how the cases end, by when they started and by what they are", () => {
  const names = ["Requested", "Offer sent", "Retained", "Cancelled"], HOUSES = ["Moving", "Price", "Service"], LINES = ["Fibre", "Cable"];
  // Whoever moves house leaves; of the others half are kept with fibre, a quarter with cable. From July on every fourth offer is never answered.
  const why = (at: number) => at * 7 % 3, line = (at: number) => at * 11 % 5 % 2, chance = (at: number, of: number) => (at * 7919 + of * 104729) % 1009 / 1009;
  const traces = rows(3000, (at) => {
    const start = Date.UTC(2025, 0, 1) + at * 0.12 * DAY, end = at >= 1509 && chance(at, 1) < 0.25 ? null : why(at) === 0 ? 3 : chance(at, 2) < (line(at) ? 0.25 : 0.5) ? 2 : 3;
    return { case_id: `R-${at}`, attributes: {}, events: [0, 1, ...end === null ? [] : [end]].map((activity, step) => ({ activity, timestamp: new Date(start + step * DAY).toISOString() })) } as unknown as Trace;
  });
  const columned = (label: string, values: readonly string[], of: (at: number) => number): Grouping => ({ id: label, label, column: true, groups: values.map((value, place) => ({ id: value, name: { short: value, words: `cases with ${label} “${value}”` }, holds: (at) => of(at) === place })) });
  const { table: log } = wholly(logCasesSlices(traces, names)), running = new Uint8Array(3000), started: Grouping = { id: "start", label: "When they started", column: false, groups: rows(12, (month) => ({ id: `period:${month}`, name: { short: `M${month + 1}`, words: "" }, holds: (at) => new Date(traces[at].events[0].timestamp as string).getUTCMonth() === month })) };
  const board = wholly(endBoardSlices(log, running, endGrouping(log, running)!, [started, columned("reason", HOUSES, why), columned("product", LINES, line), columned("Result", ["yes", "no"], (at) => at % 2)], UTC_CLOCK, calendarSeconds));
  const said = endBoardSentences(board, names).map(words);
  it("says how many end how, since when that changed, and which ones do so more often, each once", () => {
    expect(said[0]).toMatch(/^\d\d% of the cases end with “Cancelled”, \d\d% with “Retained” and \d\d% with “Offer sent”\.$/);
    expect(said.slice(1).find((text) => text.includes("no further"))).toMatch(/^Since Jul 2025 2\d% of the cases go no further than “Offer sent”, none before\.$/);
    expect(said.find((text) => text.includes("“Moving”"))).toMatch(/^\d\d% of the cases with reason “Moving” end with “(Cancelled”, \d\d%|Retained”, \d\d%) of the others\.$|^None of the cases with reason “Moving” end with “Retained”, \d\d% of the others\.$/);
    expect(said.find((text) => /“(Fibre|Cable)”/.test(text))).toMatch(/end with “(Retained|Cancelled)”/);
    // That the others are kept more often follows from it.
    expect(said.filter((text) => /“(Price|Service)”/.test(text))).toEqual([]);
  });
  it("counts each month's and each value's cases once", () => {
    expect(board.periods.map(({ over }) => over).reduce((a, b) => a + b, 0)).toBe(3000);
    expect(board.values.every((value) => value.over + value.others.over === 3000 && value.cases.reduce((a, b) => a + b, 0) === value.over)).toBe(true);
    const [byStart, byValue] = endBoardTables(board);
    expect([byStart.name, [...byStart.rows].length, byValue.name, [...byValue.rows].length]).toEqual(["Ends by start", 13, "Which cases end how", board.values.length]);
  });
  it("leaves the cases that still run out, and a month most of whose cases do unsaid", () => {
    const open = Uint8Array.from(rows(3000, (at) => at >= 2900 ? RUNNING : 0)), own = wholly(endBoardSlices(log, open, endGrouping(log, open)!, [started], UTC_CLOCK, calendarSeconds));
    expect([own.all.over, own.running, own.periods.at(-1)!.unfinished, own.periods[0].unfinished]).toEqual([2900, 100, true, false]);
  });
});

describe("a calendar's appointments", () => {
  const event = (lines: string) => `BEGIN:VEVENT\r\n${lines.split("\n").join("\r\n")}\r\nEND:VEVENT\r\n`, now = Date.UTC(2025, 5, 1);
  it("last from their start to their end", () => {
    const text = event("DTSTART:20250303T080000\nDTEND:20250303T093000\nSUMMARY:Survey P-1") + event("DTSTART:20250304T080000\nDURATION:PT45M\nSUMMARY:Handover P-1") + event("DTSTART;VALUE=DATE:20250305\nDTEND;VALUE=DATE:20250306\nSUMMARY:Closed P-1");
    expect(calendarEntries(text, now)).toEqual([{ time: "2025-03-03T08:00:00", who: "", text: "Survey P-1", end: "2025-03-03T09:30:00" }, { time: "2025-03-04T08:00:00", who: "", text: "Handover P-1", end: "2025-03-04T08:45:00" }, { time: "2025-03-05T00:00:00", who: "", text: "Closed P-1" }]);
  });
  it("take place each time they repeat, but for those left out or moved", () => {
    const text = event("UID:7\nDTSTART:20250303T080000\nDTEND:20250303T090000\nRRULE:FREQ=WEEKLY;COUNT=4\nEXDATE:20250310T080000\nSUMMARY:Check P-1") + event("UID:7\nRECURRENCE-ID:20250317T080000\nDTSTART:20250318T100000\nDTEND:20250318T110000\nSUMMARY:Check P-1");
    expect(calendarEntries(text, now).map(({ time }) => time)).toEqual(["2025-03-03T08:00:00", "2025-03-18T10:00:00", "2025-03-24T08:00:00"]);
  });
  const days = (first: string, rule: string, until = now) => repeatedTimes(Date.parse(`${first}T08:00:00Z`), rule, until).map((at) => new Date(at).toISOString().slice(5, 10));
  it("repeat as their rule says", () => {
    expect(days("2025-03-03", "FREQ=WEEKLY;BYDAY=MO,TH;UNTIL=20250313T235959Z")).toEqual(["03-03", "03-06", "03-10", "03-13"]);
    expect(days("2025-03-03", "FREQ=WEEKLY;INTERVAL=2;COUNT=3")).toEqual(["03-03", "03-17", "03-31"]);
    expect(days("2025-01-31", "FREQ=MONTHLY;COUNT=3")).toEqual(["01-31", "03-31", "05-31"]);
    expect(days("2025-05-29", "FREQ=DAILY")).toEqual(["05-29", "05-30", "05-31"]);
    // A rule Minera does not follow is told once, not wrongly.
    expect(days("2025-03-03", "FREQ=MONTHLY;BYDAY=1MO")).toEqual(["03-03"]);
  });
  it("open as steps with a duration", async () => {
    const text = `BEGIN:VCALENDAR\r\n${rows(12, (at) => event(`DTSTART:202503${String(3 + at).padStart(2, "0")}T080000\nDTEND:202503${String(3 + at).padStart(2, "0")}T1${at % 3}0000\nSUMMARY:${["Survey", "Installation", "Handover"][at % 3]} P-${Math.floor(at / 3) + 100}`)).join("")}END:VCALENDAR`;
    const [header, first, ...rest] = await table(await openableLogFile(new File([text], "Jobs.ics")));
    expect(header).toEqual(["case_id", "activity", "start_timestamp", "timestamp"]);
    expect([first, rest.length]).toEqual([["P-100", "Survey", "2025-03-03T08:00:00", "2025-03-03T10:00:00"], 11]);
  });
});

describe("a mail whose subject names no order", () => {
  const mail = (at: number, subject: string, body: string) => `From shop@lund.example Mon Mar 03 08:00:00 2025\nDate: Mon, ${3 + at} Mar 2025 08:15:00 +0100\nFrom: Lund <shop@lund.example>\nSubject: ${subject}\n${body}\n\n`;
  const read = (text: string) => { const reader = mailReader(); for (const line of text.split("\n")) reader.take(line); return reader.end(); };
  it("is read with the first lines of its text, however they were sent", () => {
    const parts = `Content-Type: multipart/alternative;\n boundary="b1"\n\n--b1\nContent-Type: text/plain; charset="utf-8"\nContent-Transfer-Encoding: base64\n\n${btoa("Your order O-12\nBye")}\n--b1\nContent-Type: text/html\n\n<p>O-99</p>\n--b1--`;
    expect(read(mail(0, "Shipped", parts))[0]).toMatchObject({ text: "Shipped", more: "Your order O-12 \u2028 Bye" });
    expect(read(mail(0, "Shipped", "Content-Type: text/plain; charset=iso-8859-1\nContent-Transfer-Encoding: quoted-printable\n\nBestellung O-12 f=FCr Berg"))[0].more).toBe("Bestellung O-12 für Berg");
    // Not what it answers, nor what is attached.
    expect(read(mail(0, "Shipped", "\nIt is on its way.\n\nOn Mon, 3 Mar 2025 at 08:15, Ann Berg wrote:\n> O-12"))[0].more).toBe("It is on its way.");
  });
  it("goes to the order its text names, and the note says so", async () => {
    const text = rows(12, (at) => mail(at, ["Your order was received", "Your order is packed", "Your order is on its way"][at % 3] + (at < 3 ? " O-100" : ""), `\nHello,\nthis is about order O-${100 + Math.floor(at / 3)}. Call 0800 123456.`)).join("");
    const log = await openableLogFile(new File([text], "Shop.mbox")), [header, ...events] = await table(log), id = header.indexOf("case_id");
    expect(events.map((row) => row[id])).toEqual(rows(12, (at) => `O-${100 + Math.floor(at / 3)}`));
    expect(new Set(events.map((row) => row[header.indexOf("activity")])).size).toBe(3);
    expect(programLogNoteText(programLogNote(log)!)).toContain("9 mails name it only in their text.");
  });
});

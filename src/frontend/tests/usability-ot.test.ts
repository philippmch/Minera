// Round OT: big logs of learning platforms, newsletters, trading and others.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns, attributeBreakdownSlices, durationStandOutSlices } from "../src/attribute-breakdown";
import { compareCaseIds, orderOfIds } from "../src/case-id-order";
import { caseDateSlices } from "../src/case-dates";
import { acrossPlan } from "../src/csv-across";
import { guessedCaseBeside } from "../src/csv-case-join";
import { guessCsvRoles } from "../src/csv-column-guess";
import { oneStepOnly, rowsToGuessBy } from "../src/csv-guess-rows";
import { mailColumns } from "../src/csv-mailings";
import { stepsReadTogether } from "../src/csv-step-marks";
import { jsonLinesCsv, laidOut } from "../src/json-lines";
import { flattenRecord, GrowingCsvWriter } from "../src/json-table";
import { logClock } from "../src/log-clock";
import { numbersOfThings } from "../src/measures";
import { PlainNumbers } from "../src/plain-numbers";
import { wholly } from "../src/slices";
import { inOrder, orderOf, ranks } from "../src/sorted";
import { sampleEndColumn } from "../src/step-durations";
import { xesWithStepDetails } from "../src/step-details";
import type { Trace } from "../src/types";

/** Numbers below `most` in no order, the same each time. */
const drawn = (seed: number) => (most: number): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 2147483648 * most); };

describe("columns of new kinds of logs (round OT)", () => {
  const mail = (at: number, step: string) => [`${91000 + (at >> 4)}`, `${1000 + at % 16}`, `user${at % 16}@web.example`, `1/${1 + (at >> 4)}/2025 9:${10 + at % 16}:00 AM`, step];
  const names = ["SendID", "SubscriberKey", "EmailAddress", "EventDate", "EventType"];
  const mails = Array.from({ length: 80 }, (_, at) => [mail(at, "Sent"), ...at % 2 ? [mail(at, "Open")] : [], ...at % 6 === 1 ? [mail(at, "Click")] : []]).flat();
  it("a newsletter's log goes by reader and mailing", async () => {
    expect(mailColumns(names, mails)).toEqual({ recipient: "SubscriberKey", mailing: "SendID", step: "EventType" });
    const roles = guessCsvRoles(names, mails);
    expect(roles).toMatchObject({ caseColumn: "SubscriberKey", activityColumn: "EventType", timestampColumn: "EventDate" });
    expect(roles.resourceColumn).toBeUndefined();
    expect(await guessedCaseBeside(new File([[names, ...mails].map((row) => row.join(",")).join("\n")], "mails.csv"), ",", names, mails, roles, { time: "EventDate" })).toBe("SendID");
    // A shop's orders are no mails.
    expect(mailColumns(names, mails.map((row) => [...row.slice(0, 4), "Ordered"]))).toBeNull();
  });
  it("rows further on tell the steps where the first ones are all alike", async () => {
    const sent = Array.from({ length: 60_000 }, (_, at) => [`${91000 + at % 4}`, `${10_000 + (at * 7919) % 60_000}`, `user${at}@web.example`, "1/1/2025 9:00:00 AM", "Sent"]), opened = sent.filter((_, at) => at % 3 === 0).map((row) => [...row.slice(0, 4), "Open"]);
    const all = [...sent, ...opened], file = new File([[names, ...all].map((row) => row.join(",")).join("\n")], "mails.csv"), first = all.slice(0, 200);
    expect(file.size).toBeGreaterThan(2 << 20);
    expect(oneStepOnly(names, first)).toBe(true);
    const looked = await rowsToGuessBy(file, names, first, ",");
    expect(new Set(looked.map((row) => row[4]))).toEqual(new Set(["Sent", "Open"]));
  });
  it("trades have the times of FIX messages and the order as the case", () => {
    const head = ["ExecID", "OrderID", "TransactTime", "OrdStatus", "Trader"], rows = Array.from({ length: 60 }, (_, at) => [`E${at}`, `ORD-${100 + Math.floor(at / 3)}`, `20250203-08:12:${10 + at % 50}.123`, ["PendingNew", "New", "Filled"][at % 3], `T${at % 4}`]);
    expect(guessCsvRoles(head, rows)).toMatchObject({ caseColumn: "OrderID", activityColumn: "OrdStatus", timestampColumn: "TransactTime", resourceColumn: "Trader" });
  });
  it("a train is one of its day", async () => {
    const head = ["Betriebstag", "Zugnummer", "Bahnhof", "Abfahrt Ist"], rows = Array.from({ length: 240 }, (_, at) => { const day = 1 + Math.floor(at / 40), train = Math.floor(at % 40 / 4), stop = at % 4; return [`0${day}.01.2025`, `${1000 + train}`, ["Marbach", "Dahlheim", "Seefeld", "Jesberg"][stop], `0${day}.01.2025 ${10 + train}:${10 + 10 * stop}`]; });
    const file = new File([[head, ...rows].map((row) => row.join(";")).join("\n")], "zuege.csv");
    expect(await guessedCaseBeside(file, ";", head, rows, { caseColumn: "Zugnummer", activityColumn: "Bahnhof" }, { time: "Abfahrt Ist" })).toBe("Betriebstag");
    // The first rows are all of one day.
    expect(await guessedCaseBeside(file, ";", head, rows.slice(0, 40), { caseColumn: "Zugnummer", activityColumn: "Bahnhof" }, { time: "Abfahrt Ist" })).toBe("Betriebstag");
  });
  it("a learning record's verb is the step and its “stored” no end", () => {
    const head = ["id", "actor.name", "verb.id", "verb.display", "object.id", "object.definition.name", "context.registration", "timestamp", "stored"];
    const rows = Array.from({ length: 120 }, (_, at) => [`id${at}`, `Learner ${Math.floor(at / 4) % 9}`, `http://adlnet.gov/expapi/verbs/${at % 4}`, ["launched", "answered", "completed", "passed"][at % 4], `https://lms/${at % 7}`, `Question ${at % 7}`, `reg-${Math.floor(at / 4)}`, `2025-01-01T08:${10 + at % 40}:00Z`, `2025-01-01T08:${10 + at % 40}:01Z`]);
    expect(guessCsvRoles(head, rows)).toMatchObject({ activityColumn: "verb.display", timestampColumn: "timestamp" });
    expect(sampleEndColumn(head, rows, "timestamp", "context.registration")).toBeNull();
    expect(acrossPlan(["id", "contextActivities"], Array.from({ length: 30 }, (_, at) => [`${at}`, `[{"id": "https://lms/${at % 3}", "objectType": "Activity"}, {"id": "b"}]`]))).toBeNull();
  });
  it("a train's number is no amount", () => {
    const trains = Array.from({ length: 180 }, (_, at) => 1000 * (1 + at % 14) + at % 13);
    expect(numbersOfThings("Zugnummer", trains)).toBe(true);
    expect(numbersOfThings("Line number", Array.from({ length: 180 }, (_, at) => at + 1))).toBe(false);
    expect(numbersOfThings("Fahrgäste", trains)).toBe(false);
  });
});

describe("JSON Lines read in parts (round OT)", () => {
  const written = (records: readonly unknown[], bad: readonly number[] = []) => new File([records.map((record, at) => `${bad.includes(at) ? "{broken" : JSON.stringify(record)}\n`).join("")], "log.jsonl");
  const whole = (records: readonly object[]) => { const writer = new GrowingCsvWriter(); for (const record of records) writer.record(flattenRecord(record as never)); return writer; };
  it("are the table that is written line by line", async () => {
    // The third megabyte has its keys in another order, a column of its own and one that was empty before.
    const records = Array.from({ length: 30_000 }, (_, at) => at < 20_000 ? { id: at, step: `Step "${at % 5}", ${at % 3}`, by: { name: `N${at % 40}` }, voided: null, note: at % 9 ? undefined : "two\nlines" } : { step: "Late", extra: at % 2 ? at : null, id: at, voided: { reason: "x" }, by: { name: "é" } });
    const file = written(records), read = (await jsonLinesCsv(file, "log.csv"))!;
    expect(file.size).toBeGreaterThan(2 << 20);
    expect(read).toMatchObject({ records: 30_000, bad: 0 });
    const text = await read.file.text(), own = whole(records), cells = (row: string) => row.split(",").length;
    expect(text.slice(0, text.indexOf("\n"))).toBe("id,step,by.name,note,extra,voided.reason");
    expect(cells(text.slice(text.lastIndexOf("\n", text.length - 2) + 1).trim())).toBe(6);
    expect(own.names.filter((name) => name !== "voided")).toEqual(["id", "step", "by.name", "note", "extra", "voided.reason"]);
    expect(text.split("\n").filter((line) => line.startsWith("20001,"))).toEqual(["20001,Late,é,,20001,x"]);
    expect(text).toContain("0,\"Step \"\"0\"\", 0\",N0,\"two\nlines\",,\n");
  });
  it("say which line is none", async () => {
    const records = Array.from({ length: 50 }, (_, at) => ({ id: at }));
    expect(await jsonLinesCsv(written(records, [7, 9]), "log.csv")).toMatchObject({ records: 48, bad: 2, firstBad: 8 });
    expect(await jsonLinesCsv(new File(["nothing\nhere\n"], "log.jsonl"), "log.csv")).toBeNull();
  });
  it("put the cells of a part in the places of the whole", () => {
    expect(laidOut("1,\"a,\n\"\"b\",3\n4,,6\n", [2, 0, -1], 4)).toBe("\"a,\n\"\"b\",,1,\n,,4,\n");
    expect(laidOut("1,2\n", [0, 1], 3)).toBe("1,2,\n");
  });
});

describe("a million of them in order (round OT)", () => {
  const next = drawn(7), kinds: (() => string)[] = [
    () => Array.from({ length: 16 }, () => "0123456789ABCDEF"[next(16)]).join(""), () => `CASE-2024-${next(5000)}`, () => `C${String(next(900)).padStart(1 + next(5), "0")}`,
    () => ["a", "A", "b", "B1", "1", "01", "", "x y", "x_y", "x-y", "x1y02", "x1y2"][next(12)] + "/."[next(2)] + next(20), () => String(next(3000)), () => String(next(30) - 15), () => `${next(9)}.${next(200)}`, () => `K-${next(9)}.${next(200)}`,
    () => Array.from({ length: next(7) }, () => " !\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~aAbZz0189"[next(43)]).join(""), () => `${"abé"[next(3)]}${next(40)}`,
  ];
  it("case ids are listed as they compare", () => {
    for (let round = 0; round < 100; round++) {
      const one = kinds[next(kinds.length)], two = kinds[next(kinds.length)], mixed = next(3) === 0, ids = Array.from({ length: 200 + next(400) }, () => mixed && next(2) ? two() : one());
      const order = [...wholly(orderOfIds(ids.map((case_id) => ({ case_id }))))];
      expect([...order].sort((a, b) => a - b)).toEqual(ids.map((_, at) => at));
      for (let at = 1; at < order.length; at++) { const sign = compareCaseIds(ids[order[at - 1]], ids[order[at]]) || order[at - 1] - order[at]; if (!(sign < 0)) throw new Error(JSON.stringify([ids[order[at - 1]], ids[order[at]]])); }
    }
  });
  it("numbers of any kind are, equal ones as they stand", () => {
    for (const make of [() => (next(2000) - 1000) / 7, () => -next(50) * 1.37, () => [0, -0, 1e-300, -1e300, 5e9, 0.1][next(6)], () => next(1e6) / 1000, () => 40 + next(1e6) / 3e6]) {
      const values = Float64Array.from({ length: 5000 }, make), order = Array.from(values, (_, at) => at).sort((a, b) => values[a] - values[b] || a - b), sorted = order.map((at) => values[at]), places = ranks(values);
      expect([...orderOf(values)]).toEqual(order);
      for (const at of [0, 17, 4999]) expect(places[at]).toBe((sorted.indexOf(values[at]) + sorted.lastIndexOf(values[at])) / 2);
      expect([...inOrder(values.slice())].every((value, at) => value === sorted[at])).toBe(true);
    }
  });
  it("numbers of more digits are read where they are their text", () => {
    const plain = new PlainNumbers();
    expect(plain.read("40.79542637216738")).toBe(40.79542637216738);
    expect(plain.read("-73.99630654873123")).toBe(-73.99630654873123);
    expect(plain.read("12345678901234567890")).toBeNaN();
    expect(plain.alike).toBe(true);
  });
});

describe("numbers of a big log's cases (round OT)", () => {
  const next = drawn(11);
  const traces = Array.from({ length: 24_000 }, (_, at) => {
    const attributes = { lat: String(40 + next(1e6) / 3e6), x: String(900_000 + next(30_000)), fee: (next(4000) / 100).toFixed(2), due: `2025-0${1 + next(9)}-1${next(9)} ${10 + next(12)}:${10 + next(49)}:${10 + next(49)}` };
    return { case_id: `C${at}`, attributes, events: [{ activity: 0, timestamp: "2025-01-01T08:00:00Z" }, { activity: 1, timestamp: `2025-01-01T${10 + next(12)}:00:00Z` }] };
  }) as unknown as Trace[];
  it("are counted as their texts are", () => {
    const all = wholly(attributeBreakdownSlices(traces, {}));
    for (const key of ["lat", "x", "fee"]) {
      const texts = traces.map(({ attributes }) => attributes![key]!), entry = all.find((one) => one.key === key)!;
      expect(entry).toMatchObject({ distinct: new Set(texts).size, cases: 24_000, numeric: true });
      expect(entry.values.reduce((sum, { cases }) => sum + cases, 0)).toBe(24_000);
    }
  });
  it("and dates to the second", () => {
    const { at, days } = wholly(caseDateSlices(traces, logClock(traces), new Float64Array(traces.length))).get("case:due")!;
    expect(days).toBe(false);
    expect([0, 21_000, 23_999].map((index) => at[index])).toEqual([0, 21_000, 23_999].map((index) => Date.parse(`${traces[index].attributes!.due!.replace(" ", "T")}Z`)));
  });
});

describe("a step a case does several times (round OT)", () => {
  it("has its values compared though each case has several of them", () => {
    // Nine in ten end the course ("completed", then "passed" or "failed", and some of these once more until they pass): more times than cases.
    const names = ["Course", "Slide", "Question"], next = drawn(5);
    const traces = Array.from({ length: 400 }, (_, at) => {
      let minute = 0;
      const did = (activity: number, verb: string) => ({ activity, timestamp: new Date(Date.UTC(2025, 0, 1 + at % 20, 8, minute += 1 + next(5))).toISOString(), attributes: { verb } });
      const asked = () => [1, 2, 3, 4].map(() => did(2, "answered")), bad = next(6) === 0, events = [did(0, "launched"), did(0, "initialized"), did(1, "experienced"), ...asked()];
      if (next(10)) events.push(did(0, "completed"), did(0, bad ? "failed" : "passed"), ...bad && next(3) ? [did(0, "initialized"), ...asked(), did(0, "passed")] : []);
      return { case_id: `C${at}`, events: [...events, did(0, "terminated")] };
    }) as unknown as Trace[];
    expect(wholly(durationStandOutSlices(traces, attributeBreakdowns(traces), names)).map(({ value }) => value)).toEqual(["failed", "completed", "passed"]);
  });
});

describe("steps of an XES log read with their status (round OT)", () => {
  it("are named by both", async () => {
    const event = (name: string, status?: string) => `<event><string key="concept:name" value="${name}"/>${status === undefined ? "" : `<string key="status" value="${status}"/>`}</event>`;
    const file = new File([`<log><trace><string key="concept:name" value="1"/>${event("Notice", "A &amp; B")}${event("Start", "Accepted")}${event("Notice")}</trace></log>`], "log.xes");
    const read = await xesWithStepDetails(file, { column: "status", steps: ["Notice"], example: { step: "Notice", says: ["A & B"] }, become: 1 }, file), text = await read.text();
    expect(text).toContain(event("Notice: A &amp; B", "A &amp; B"));
    expect(text).toContain(event("Start", "Accepted") + event("Notice"));
    expect(stepsReadTogether(read)?.text).toBe("“Notice” is read with its “status”, such as “Notice: A & B”.");
  });
});

import { describe, expect, it } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { compareCases, comparisonSentences } from "../src/compare";
import { chat, slackRecords } from "../src/json-chats";
import { jsonRecordsTable, jsonTableNote, jsonTableNoteText } from "../src/json-table";
import type { Json } from "../src/json-values";
import { changeTables, limitMoves, logChangeSlices, shareChanges, wholeChangeSentence } from "../src/log-changes";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { logCasesSlices, periodOverviewSlices } from "../src/over-time";
import { movedLimit, outcomeStandOutSlices } from "../src/outcomes";
import { shareChangeSentence } from "../src/share-changes";
import { wholly } from "../src/slices";
import { slowSpellCases, slowSpellSentence } from "../src/slow-spells";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import type { Trace } from "../src/types";
import { evenWeek } from "../src/week-times";

const HOUR = 3_600_000, START = Date.parse("2025-03-03T08:00:00Z");

/** Orders handed on in a channel: the first message names one, the replies say what was done. */
interface Said { id: string; first: string; at: number; who: string; text: string }
const orders = (count: number, texts = ["new order ORD-# from Miller, 40 units", "stock checked", "packed", "shipped"]): Said[] => Array.from({ length: count }, (_, order) => texts.map((text, step) => (
  { id: `${order * 10 + step + 1}`, first: `${order * 10 + 1}`, at: START + order * 9 * HOUR + step * HOUR, who: ["Ann", "Bo"][step % 2], text: text.replace("#", String(4100 + order)) }))).flat();
const iso = (at: number) => new Date(at).toISOString();
const slack = ({ first, at, who, text }: Said, all: readonly Said[]) => ({ type: "message", ts: `${at / 1000}.000100`, thread_ts: `${all.find(({ id }) => id === first)!.at / 1000}.000100`, user: "U1", user_profile: { real_name: who }, text });
const paths = (value: Json) => { const own = new Map<string, string[]>(); for (const { case_id, activity } of chat(value)?.records ?? []) own.set(String(case_id), [...own.get(String(case_id)) ?? [], String(activity)]); return own; };

describe("chats as their programs export them (round LM-C129)", () => {
  const said = orders(6), way = ["new order … from Miller, … units", "stock checked", "packed", "shipped"], expected = said.filter(({ id, first }) => id === first).map((_, order) => [`ORD-${4100 + order}`, way] as const);
  const written: Record<string, Json> = {
    Slack: { ok: true, messages: said.map((one) => slack(one, said)), has_more: false },
    "Teams' chat": { value: said.map(({ id, first, at, who, text }) => ({ id, replyToId: id === first ? null : first, messageType: "message", createdDateTime: iso(at), from: { user: { displayName: who } }, body: { contentType: "html", content: `<p>${text}</p>` } })) },
    "Teams' channel, replies within": { value: said.filter(({ id, first }) => id === first).map((root) => ({ id: root.id, messageType: "message", createdDateTime: iso(root.at), from: { user: { displayName: root.who } }, body: { contentType: "text", content: root.text },
      replies: said.filter(({ id, first }) => first === root.id && id !== first).map(({ id, at, who, text }) => ({ id, messageType: "message", createdDateTime: iso(at), from: { user: { displayName: who } }, body: { contentType: "text", content: text } })) })) },
    // Each answers the message before it, not the first.
    Telegram: { name: "Orders", type: "private_supergroup", id: 1, messages: [{ id: 0, type: "service", date: "2025-03-03T07:00:00", date_unixtime: "1740985200", action: "create_group", text: "" }, ...said.map(({ id, first, at, who, text }) => (
      { id: Number(id), type: "message", date: iso(at).slice(0, 19), date_unixtime: String(at / 1000), from: who, text: [text.slice(0, 3), { type: "bold", text: text.slice(3) }], ...(id === first ? {} : { reply_to_message_id: Number(id) - 1 }) }))] },
    Discord: { guild: { name: "Shop" }, channel: { name: "orders" }, messages: said.map(({ id, first, at, who, text }) => ({ id, type: id === first ? "Default" : "Reply", timestamp: iso(at), content: text, author: { name: who.toLowerCase(), nickname: who }, ...(id === first ? {} : { reference: { messageId: first } }) })) },
    "Google Chat": { messages: said.map(({ id, first, at, who, text }) => ({ creator: { name: who }, created_date: `${new Date(at).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC" })} at ${new Date(at).toLocaleTimeString("en-US", { timeZone: "UTC" })} UTC`, text, topic_id: first, message_id: `m${id}` })) },
  };

  it.each(Object.entries(written))("reads %s: a reply belongs to the order its conversation began with", (_, value) => {
    expect([...paths(value)]).toEqual(expected);
    expect(chat(value)!.records[1]).toMatchObject({ timestamp: iso(START + HOUR), resource: "Bo" });
  });

  it("opens a file of one, and says how it was read", async () => {
    const table = (await jsonRecordsTable(new File([JSON.stringify(written.Slack)], "history.json")))!;
    expect((await table.text()).split("\n")[2]).toBe("ORD-4100,stock checked,2025-03-03T09:00:00.000Z,Bo,stock checked");
    expect(jsonTableNoteText(jsonTableNote(table)!)).toContain("Read as a Slack chat: a case is what its messages are about (ORD-4100 and so on, 6 of them), with the replies to them");
  });

  it("keeps what names no order out where the others do, and tells talk by its conversations", () => {
    const more = [...said, { id: "900", first: "900", at: START + 90 * HOUR, who: "Ann", text: "lunch?" }], read = chat(more.map((one) => slack(one, more)))!;
    expect(read.text).toContain("1 message that names nothing with a number is left out");
    const talk = orders(4, ["printer down again", "which one", "the grey one upstairs", "restarted it"]).map((one, at) => ({ ...one, text: `${one.text} ${"abcdefghijklmnop"[at]}` }));
    expect([...paths(talk.map((one) => slack(one, talk)))][1]).toEqual(["2025-03-03 17:00 Ann", ["Message", "Reply", "Reply", "Reply"]]);
  });

  it("leaves a list nobody answers in, and other records, to be read as they were", () => {
    const alone = orders(12, ["hello there"]).map((one, at) => ({ ...one, text: `${one.text} ${"abcdefghijklmnop"[at]}` }));
    expect(chat(alone.map((one) => slack(one, alone)))).toBeNull();
    expect(chat([{ id: 1, type: "message", timestamp: "2025-03-03T08:00:00Z" }])).toBeNull();
  });

  it("names two conversations of one minute apart", () => {
    const message = (ts: string, thread: string) => ({ type: "message", ts, thread_ts: thread, user: "U1", text: "hello you" });
    expect(slackRecords([{ path: "Acme/support/2025-03-03.json", messages: [message("1740988800.000100", "1740988800.000100"), message("1740988810.000100", "1740988810.000100"), message("1740989000.000100", "1740988810.000100")] }], []).map(({ case_id }) => case_id))
      .toEqual(["support 2025-03-03 08:00", "support 2025-03-03 08:00 (2)", "support 2025-03-03 08:00 (2)"]);
  });
});

describe("one change told once (round LM-C129)", () => {
  const DAY = 24 * HOUR, FIRST = Date.UTC(2025, 0, 1, 8), NAMES = ["Asked", "Item checked", "Quality inspection", "Second approval", "Paid"];
  interface Own { i: number; late: boolean; kind: string; amount: number }
  const part = (i: number, by: number) => (i * by + Math.floor(i / 4) * 11) % 100 / 100;
  /** Four cases a day for 300 days; `path`: each step and the days until it. */
  const read = (path: (own: Own) => [number, number][]) => {
    const traces = Array.from({ length: 1200 }, (_, i) => {
      const day = Math.floor(i / 4), kind = part(i, 53) < 0.4 ? "Electronics" : "Clothing", amount = 1000 + (i * 7919) % 199 * 100;
      let at = FIRST + day * DAY + i % 4 * HOUR;
      return { case_id: `R-${i}`, attributes: { Category: kind, Amount: String(amount) }, events: path({ i, late: day >= 181, kind, amount }).map(([activity, days]) => ({ activity, timestamp: new Date(at += days * DAY).toISOString(), attributes: {} })) };
    }) as unknown as Trace[];
    const cases = wholly(logCasesSlices(traces, NAMES)), periods = wholly(periodOverviewSlices(cases, UTC_CLOCK, calendarSeconds)), changes = wholly(logChangeSlices(traces, cases, attributeBreakdowns(traces), UTC_CLOCK, calendarSeconds, [], [], null, periods));
    return { changes, whole: plainText(wholeChangeSentence(periods, changes, NAMES, longDuration) ?? []), steps: shareChanges(changes).map((change) => plainText(shareChangeSentence(change, NAMES, longDuration))) };
  };

  it("says of a step in another's place what it replaced, not each of the two", () => {
    // One in ten never gets that far, and takes longest: the shop waits for the parcel.
    const { changes, steps } = read(({ i, late, kind }) => part(i, 29) < 0.1 ? [[0, 0], [4, 30]] : [[0, 0], late && kind === "Electronics" ? [2, 6 + part(i, 71)] : [1, 2 + part(i, 71)], [4, 3 + part(i, 37)]]);
    expect(steps).toHaveLength(1);
    expect(steps[0]).toMatch(/^Since Jul 2025 (8|9)\d% of the cases with Category “Electronics” go through “Quality inspection” instead of “Item checked”, none before\. Of the other cases none do, as before\.$/);
    expect(changes.parts).toHaveLength(1);
    expect(changes.parts[0].origins).toMatchObject([{ deed: { kind: "through", step: 2 }, replaces: 1, more: true }]);
  });

  it("keeps both numbers where a part of the cases still goes the old way", () => {
    const { steps } = read(({ i, late }) => [[0, 0], late && part(i, 29) < 0.7 ? [2, 3] : [1, 3], [4, 3 + part(i, 37)]]);
    expect(steps).toHaveLength(1);
    expect(steps[0]).toMatch(/^Since Jul 2025 (6|7)\d% of the cases go through “Quality inspection”, none before; (2|3)\d% still go through “Item checked”, all before\.$/);
  });

  it("names the group a slowdown lies in alone", () => {
    const { changes, whole } = read(({ i, late, kind }) => [[0, 0], [1, 2 + part(i, 71)], [4, (late && kind === "Electronics" ? 9 : 3) + part(i, 37)]]);
    expect(whole).toMatch(/^Since Jul 2025 cases take [\d.]+ days longer: [\d.]+ days on average, [\d.]+ days before\. That comes from cases with Category “Electronics” alone\.$/);
    expect(changes.parts[0].reasons).toHaveLength(1);
    const all = read(({ i, late }) => [[0, 0], [1, 2 + part(i, 71)], [4, (late ? 9 : 3) + part(i, 37)]]);
    expect(all.changes.only).toBeUndefined();
    expect(all.whole).toContain("more between “Item checked” and “Paid”");
  });

  it("says with a limit what it spares the cases it is no longer for", () => {
    const { changes } = read(({ i, late, amount }) => [[0, 0], ...(amount >= (late ? 12_000 : 6000) ? [[3, 7 + part(i, 71)]] as [number, number][] : []), [4, 3 + part(i, 37)]]), [limit] = limitMoves(changes);
    const text = plainText(shareChangeSentence(limit, NAMES, longDuration));
    expect(text).toContain("“Second approval” is for cases with Amount of 12,000 or more. Before, it was for those of 6,000 or more.");
    expect(text).toMatch(/Cases with Amount in 6,000 – [\d,]+ take 7(\.\d)? days less since then: 3(\.\d)? days on average, 1\d(\.\d)? days before\./);
    expect(changes.parts.filter(({ group }) => /Amount/.test(group.name.words))).toEqual([]);
  });
});

describe("months in which cases took longer (round LM-C129)", () => {
  const DAY = 24 * HOUR, NAMES = ["Received", "Checked", "Answered"];
  const part = (i: number, by: number) => (i * by + Math.floor(i / 4) * 11) % 100 / 100;
  /** Four cases a day for two years; `wait`: the days until a case is answered. */
  const read = (wait: (own: { month: string; supplier: string }) => number) => {
    const traces = Array.from({ length: 2920 }, (_, i) => {
      const start = Date.UTC(2024, 0, 1, 8 + i % 4) + Math.floor(i / 4) * DAY, supplier = part(i, 53) < 0.3 ? "Nord" : "Sud", days = [0, 1 + part(i, 37), wait({ month: iso(start).slice(0, 7), supplier }) * (0.8 + 0.4 * part(i, 71))];
      let at = start;
      return { case_id: `C-${i}`, attributes: { Supplier: supplier }, events: days.map((more, activity) => ({ activity, timestamp: iso(at += more * DAY), attributes: {} })) };
    }) as unknown as Trace[];
    const cases = wholly(logCasesSlices(traces, NAMES)), periods = wholly(periodOverviewSlices(cases, UTC_CLOCK, calendarSeconds)), changes = wholly(logChangeSlices(traces, cases, attributeBreakdowns(traces), UTC_CLOCK, calendarSeconds, [], [], null, periods));
    return { traces, periods, changes, told: (changes.spells ?? []).map((spell) => plainText(slowSpellSentence(spell, NAMES, longDuration))) };
  };

  it("tells the same month of two years as one, with where the time goes", () => {
    const { traces, periods, changes, told } = read(({ month }) => month.endsWith("-08") ? 12 : 5);
    expect(told).toHaveLength(1);
    expect(told[0]).toMatch(/^Cases started in Aug 2024 and Aug 2025 took (7|6\.9) days longer than those before and after: 13(\.\d)? days on average, not 6(\.\d)? days\. They spent (7|6\.9) days more between “Checked” and “Answered”\.$/);
    expect(Array.from(changes.spells![0].behind).every((index) => /-08-/.test(traces[index].events[0].timestamp!))).toBe(true);
    expect(changes.spells![0].behind).toHaveLength(248);
    expect(slowSpellCases(changes.spells![0])).toBe("cases started in Aug 2024 and Aug 2025");
    expect([...changeTables(periods, changes, NAMES, longDuration)[0].rows][0].slice(0, 3)).toEqual([1, told[0], "2024-08-01"]);
  });

  it("tells it of the part of the cases it lies in", () => {
    const { told, changes } = read(({ month, supplier }) => supplier === "Nord" && (month === "2025-03" || month === "2025-04") ? 15 : 5);
    expect(told).toHaveLength(1);
    expect(told[0]).toMatch(/^Cases with Supplier “Nord” started in Mar to Apr 2025 took (9\.\d|10|10\.\d) days longer than those before and after: .* The other cases took 6\.\d days(, not 6\.\d days| as ever)\.$/);
    expect(changes.spells![0].periods.filter(({ within }) => within).map(({ name }) => name)).toEqual(["Mar 2025", "Apr 2025"]);
  });

  it("finds none where nothing passed again, and leaves a lasting change to be told as one", () => {
    expect(read(() => 5).told).toEqual([]);
    expect(read(({ month }) => month >= "2025-06" ? 12 : 5).told).toEqual([]);
  });
});

describe("smaller things said rightly (round LM-C129)", () => {
  const DAY = 24 * HOUR, part = (i: number, by: number) => (i * by + Math.floor(i / 4) * 11) % 100 / 100;

  it("counts a step that came during the log from then on", () => {
    const traces = Array.from({ length: 1200 }, (_, i) => {
      const start = Date.UTC(2025, 0, 1, 8 + i % 4) + Math.floor(i / 4) * DAY, kind = part(i, 53) < 0.4 ? "Electronics" : "Clothing", late = i >= 4 * 181;
      return { case_id: `R-${i}`, attributes: { Category: kind }, events: [0, ...(late && kind === "Electronics" && part(i, 29) < 0.9 ? [1] : []), 2].map((activity, at) => ({ activity, timestamp: iso(start + at * HOUR), attributes: {} })) };
    }) as unknown as Trace[];
    const [first] = wholly(outcomeStandOutSlices(traces, wholly(logCasesSlices(traces, ["Asked", "Quality inspection", "Paid"])), attributeBreakdowns(traces)));
    expect(movedLimit(first)).toEqual(["since July 2025 ", "; before that no case did"]);
    expect(first.held / first.cases).toBeGreaterThan(0.85);
    expect(first.othersHeld).toBe(0);
    expect(first.cases + first.others).toBeLessThan(480);
  });

  it("does not name an hour of an even week", () => {
    const week = (of: (day: number, hour: number) => number) => Array.from({ length: 7 }, (_, day) => Array.from({ length: 24 }, (_, hour) => of(day, hour)));
    expect(evenWeek(week((day, hour) => 38 + (day * 24 + hour) * 7 % 13 - 6))).toBe(true);
    expect(evenWeek(week((day, hour) => day < 5 && hour >= 8 && hour < 17 ? 100 : 5))).toBe(false);
    expect(evenWeek(week(() => 0))).toBe(false);
  });

  it("does not call chance what the averages tell apart", () => {
    // Durations of a few hours or of weeks: half of both kinds finish at about the same time, far more of the one take weeks.
    const table = (longer: number) => Array.from({ length: 1000 }, (_, i) => {
      const own = i < 300, days = 1 + 9 * part(i, 37) + (own && i % 10 < longer ? 6 : 0);
      return { case_id: String(i), events: [0, 1].map((activity) => ({ activity, timestamp: iso(START + i * HOUR + activity * days * DAY), attributes: {} })) };
    }) as unknown as Trace[];
    const say = (longer: number) => { const cases = wholly(logCasesSlices(table(longer), ["Asked", "Paid"])), compared = compareCases(cases.table, Uint8Array.from({ length: 1000 }, (_, index) => index < 300 ? 1 : 2), calendarSeconds)!;
      return comparisonSentences(compared, [{ short: "A", words: "cases of A" }, { short: "B", words: "the others" }], { duration: longDuration, share: (a, b) => `${Math.round(100 * a / b)}%` }).map(plainText); };
    expect(say(0)[0]).toMatch(/no more apart than chance would have them\.$|take equally long/);
    expect(say(3).join(" ")).not.toContain("than chance");
    expect(say(3).join(" ")).toMatch(/On average they take 1\.\d days longer|On average they take 2 days longer/);
  });
});

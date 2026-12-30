// Round LM-C308: an order book of the workshop, a shop's customers, tweets that answer each other, appointments nobody came to, a list that ends before its last cases do.
import { describe, expect, it } from "vitest";
import { logDaySteps } from "../src/attribute-breakdown";
import { blankTable } from "../src/blank-table";
import { saysWhether } from "../src/case-columns";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { csvHeaderNames, csvRecords } from "../src/app-logic";
import { milestoneColumns, stepByColumns, stepNames } from "../src/csv-milestones";
import { rowsUnderHeader } from "../src/csv-preamble";
import { stepPairs } from "../src/csv-step-pairs";
import { UTC_CLOCK } from "../src/log-clock";
import { looseTimeText } from "../src/loose-times";
import { plainText } from "../src/log-parts";
import { timeGoesSentence } from "../src/one-way";
import { conversationRoles, fileWithConversations, firstMessages, repliesText, replyColumns } from "../src/reply-threads";
import { reportSections, type ReportSection } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { DID_COLUMN, fileWithSalesLines, purchaseColumns, SALE_COLUMN } from "../src/sales-lines";
import { wholly } from "../src/slices";
import { dayStepDuration } from "../src/timing-overview";
import type { Trace } from "../src/types";
/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR, MONDAY = Date.UTC(2025, 0, 6);
const day = (time: number) => new Date(time).toISOString().slice(0, 10), clock = (time: number) => new Date(time).toISOString().slice(0, 19).replace("T", " ");

interface Step { step: number; at: number; who?: string; own?: Record<string, string> }
const trace = (id: number, steps: readonly Step[], attributes: Record<string, string> = {}) => ({ case_id: `C${id}`, attributes: {}, events: steps.map(({ step, at, who, own }) => ({ activity: step, resource: who ?? null, timestamp: new Date(at).toISOString(), attributes: { ...attributes, ...own } })) }) as unknown as Trace;

/** What is found out about a log. */
function foundIn(names: readonly string[], traces: readonly Trace[]) {
  const counts = names.map(() => [0, 0, 0]), edges = new Map<string, { source: number; target: number; count: number }>(), variants = new Map<string, { count: number; activities: number[] }>(), people = new Map<string, number>();
  for (const { events } of traces) {
    const steps = events.map(({ activity }) => activity as unknown as number), key = steps.join();
    for (const { resource } of events) if (resource) people.set(resource, (people.get(resource) ?? 0) + 1);
    steps.forEach((step, at) => {
      counts[step][0]++; if (!at) counts[step][1]++; if (at === steps.length - 1) { counts[step][2]++; return; }
      const way = `${step},${steps[at + 1]}`, edge = edges.get(way);
      if (edge) edge.count++; else edges.set(way, { source: step, target: steps[at + 1], count: 1 });
    });
    const variant = variants.get(key);
    if (variant) variant.count++; else variants.set(key, { count: 1, activities: steps });
  }
  const data = { dataset: "log", activities: names.map((name, at) => ({ name, count: counts[at][0], start_count: counts[at][1], end_count: counts[at][2] })), edges: [...edges.values()], trace_count: traces.length, event_count: traces.reduce((all, { events }) => all + events.length, 0),
    variants: [...variants.values()].sort((a, b) => b.count - a.count), resources: { resources: [...people].map(([name, event_count]) => ({ name, event_count })) } };
  return wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never));
}
const linesOf = (sections: readonly ReportSection[]) => [...new Set(sections.flatMap(({ blocks }) => blocks.flatMap((block) => block.kind === "list" ? block.items.map((item) => plainText(item)) : block.kind === "text" ? [plainText(block.text)] : [])))];
const report = (names: readonly string[], traces: readonly Trace[]) => linesOf(reportSections(foundIn(names, traces)));


const put = <T>(list: readonly T[], at: number, value: T): T[] => list.map((own, place) => place === at ? value : own);
const table = (csv: string) => { const [head, ...rows] = csvRecords(csv, false, 100_000).map((record) => csvHeaderNames(record, ",")); return { head, rows }; };

describe("round LM-C308: a sheet kept by hand, with groups over its columns", () => {
  /** A workshop's jobs: a title, the groups, the names, then the jobs; every tenth is not finished. */
  const TITLE = ["Oficina São Jorge", "", "", "", "", "", "", "", "", "", ""], GROUPS = ["", "Entrada", "", "Orçamento", "", "", "Execução", "", "", "Entrega", ""], NAMES = ["Nº OS", "Data", "Atendente", "Data", "Valor", "Responsável", "Início", "Fim", "Mecânico", "Data", "Retorno"];
  const jobs = Array.from({ length: 60 }, (_, id) => { const at = (days: number) => day(MONDAY + (id + days) * DAY), done = id % 10 > 0; return [`${String(1 + id).padStart(4, "0")}/25`, at(0), ["Ana Lima", "Rui Costa"][id % 2], at(1), `${200 + id * 7}`, ["Eva Dias", "Ivo Reis"][id % 3 ? 1 : 0], done ? at(3) : "", done ? at(5) : "", done ? ["Wagner Melo", "Caio Luz", "Davi Paz"][id % 3] : "", done ? at(6) : "", ""]; });
  it("names each date by its group, below a title over all of it", () => {
    const [head, first] = rowsUnderHeader([TITLE, GROUPS, NAMES, ...jobs])!;
    expect(head).toEqual(["Nº OS", "Entrada Data", "Atendente", "Orçamento Data", "Valor", "Responsável", "Execução Início", "Execução Fim", "Mecânico", "Entrega Data", "Retorno"]);
    expect(first).toEqual(jobs[0]);
  });
  it("is a job's case by its number, with a step for each date by whoever stands beside it", () => {
    const [head, ...rows] = rowsUnderHeader([TITLE, GROUPS, NAMES, ...jobs])!, found = milestoneColumns(head, rows)!, steps = found.dates.filter((date) => date.step).map(({ name }) => name);
    expect(found.caseColumn).toBe("Nº OS");
    expect(steps).toEqual(["Entrada Data", "Orçamento Data", "Execução Início", "Execução Fim", "Entrega Data"]);
    expect(stepNames(steps)).toEqual(["Entrada", "Orçamento", "Execução", "Execução", "Entrega"]);
    expect(stepByColumns(head, rows, steps).slice(0, 4)).toEqual(["Atendente", "Responsável", "Mecânico", "Mecânico"]);
  });
  it("leaves one person's column to the case, and one named before the step's day", () => {
    const [head, ...rows] = rowsUnderHeader([TITLE, GROUPS, NAMES, ...jobs])!, steps = ["Entrada Data", "Orçamento Data", "Execução Início", "Execução Fim", "Entrega Data"], without = (...left: string[]) => { const kept = head.map((name, at) => left.includes(name) ? -1 : at).filter((at) => at >= 0); return [head, ...rows].map((row) => kept.map((at) => row[at])); };
    const [own, ...cells] = without("Atendente", "Responsável");
    expect(stepByColumns(own, cells, steps)).not.toContain("Mecânico");
    const early = rows.map((row) => row.map((value, at) => at === 8 ? "Caio Luz" : value));
    expect(stepByColumns(head, early, steps)).not.toContain("Mecânico");
  });
  it("keeps single words, and titles that are years", () => {
    expect(rowsUnderHeader([TITLE, GROUPS.map((title) => title && "2025"), NAMES, ...jobs])?.[0]).not.toContain("2025 Data");
    expect(stepPairs(["Reparo Início", "Reparo Fim", "Taglio inizio", "Taglio fine"]).map(({ name }) => name)).toEqual(["Reparo", "Taglio"]);
  });
});

describe("round LM-C308: order lines that lie apart", () => {
  const lines = Array.from({ length: 150 }, (_, row) => { const id = row * 37 % 60; return [`${row + 1}`, `CA-${2000 + id}`, day(MONDAY + id * DAY), day(MONDAY + (id + 2 + id % 5) * DAY), `Item ${row % 40}`]; }), head = ["Row ID", "Order ID", "Order Date", "Ship Date", "Product Name"];
  it("are the order's, as its dates are the same on each", () => {
    expect(milestoneColumns(head, lines)).toMatchObject({ caseColumn: "Order ID", lines: true });
    // An event of its own on each row.
    expect(milestoneColumns(head, lines.map((row, at) => put(row, 2, day(MONDAY + at * DAY))))).toBeNull();
  });
});

describe("round LM-C308: what customers bought, and when", () => {
  const HEAD = ["customer_id", "date", "number_of_cds", "dollar_value"], bought = Array.from({ length: 80 }, (_, row) => [`${String(1 + row % 30).padStart(5, "0")}`, day(MONDAY + row * DAY), `${1 + row % 4}`, `${(12.5 + row % 9 * 3.1).toFixed(2)}`]);
  const file = (head: readonly string[], rows: readonly string[][]) => new File([[head, ...rows].map((row) => row.join(",")).join("\n") + "\n"], "bought.csv");
  const read = async (head: readonly string[], rows: readonly string[][]) => { const given = file(head, rows), made = await fileWithSalesLines(given, await given.text(), false); return made && table(await made.text()); };
  it("reads the names above values with blanks between them", async () => {
    const text = [` ${HEAD.join(" ")}`, ...bought.map(([id, on, count, value]) => ` ${id} ${on.replaceAll("-", "")}  ${count}  ${value.padStart(6)}`)].join("\n") + "\n";
    expect(blankTable(text)?.names).toEqual(HEAD);
    expect(blankTable(text.split("\n").slice(1).join("\n"))?.names ?? null).toBeNull();
  });
  it("makes each row a purchase of the customer's", async () => {
    expect(purchaseColumns(HEAD, bought)).toEqual({ customer: "customer_id", amount: "number_of_cds", date: "date", done: "Purchase" });
    const { head, rows } = (await read(HEAD, put(bought, 3, put(bought[3], 2, "-1"))))!;
    expect(head).toEqual([...HEAD, SALE_COLUMN]);
    expect(rows.slice(2, 5).map((row) => row[4])).toEqual(["Purchase", "Return", "Purchase"]);
    expect(guessedCsvRoles(head, rows)).toMatchObject({ caseColumn: "customer_id", activityColumn: SALE_COLUMN, timestampColumn: "date" });
  });
  it("calls it what its day is called", async () => {
    const { head, rows } = (await read(["Customer", "Payment Date", "Amount", "Country"], bought.map(([id, on, , value]) => [id, on, value, ["PT", "ES"][Number(id) % 2]])))!;
    expect([head.at(-1), rows[0].at(-1)]).toEqual([DID_COLUMN, "Payment"]);
  });
  it("leaves tables that say what happened, or have each customer once", () => {
    expect(purchaseColumns([...HEAD, "channel"], bought.map((row, at) => [...row, ["web", "shop", "phone"][at % 7 % 3]]))).toBeNull();
    expect(purchaseColumns(HEAD, bought.map((row, at) => put(row, 0, `${at}`)))).toBeNull();
    expect(purchaseColumns(["customer_id", "date", "age", "zip"], bought)).toBeNull();
  });
});

describe("round LM-C308: messages that say which one they answer", () => {
  const HEAD = ["tweet_id", "author_id", "inbound", "created_at", "text", "response_tweet_id", "in_response_to_tweet_id"];
  const at = (minutes: number) => { const text = new Date(MONDAY + minutes * MINUTE).toUTCString(); return `${text.slice(0, 3)} ${text.slice(8, 11)} ${text.slice(5, 7)} ${text.slice(17, 25)} +0000 ${text.slice(12, 16)}`; };
  const talks = Array.from({ length: 40 }, (_, id) => [["", `u${id}`, 0], [`${id}-0`, "ShopHelp", 20], [`${id}-1`, `u${id}`, 30], [`${id}-2`, "ShopHelp", 50]].slice(0, id % 4 ? 4 : 2).map(([to, who, after], place) => [`${id}-${place}`, `${who}`, who === "ShopHelp" ? "False" : "True", at(id * 60 + Number(after)), `message, ${id} ${place}`, "", `${to}`])).flat();
  // The newest first, as such exports are.
  const rows = [...talks].reverse(), csv = [HEAD, ...rows].map((row) => row.map((value) => value.includes(",") ? `"${value}"` : value).join(",")).join("\n") + "\n", file = () => new File([csv], "twcs.csv");
  it("are conversations, whichever comes first in the file", async () => {
    const made = (await fileWithConversations(file(), csv, false))!, { head, rows: read } = table(await made.text());
    expect(head).toEqual([...HEAD, "Conversation", "Message or reply"]);
    const of = (id: string) => read.find((row) => row[0] === id)!.slice(-2);
    expect(["5-0", "5-1", "5-2", "5-3"].map(of)).toEqual([["5-0", "First message"], ["5-0", "Reply"], ["5-0", "Follow-up"], ["5-0", "Reply"]]);
    expect(guessedCsvRoles(head, read)).toMatchObject({ caseColumn: "Conversation", activityColumn: "Message or reply", timestampColumn: "created_at", resourceColumn: "author_id" });
    expect(conversationRoles(HEAD, rows)).toBeNull();
    expect(repliesText(made)).toContain("(40 of them)");
  });
  it("go back to the oldest known one, and stop where they go round", () => {
    expect(Object.fromEntries(firstMessages(new Map([["d", "c"], ["c", "b"], ["b", "a"], ["x", ""]])))).toEqual({ d: "a", c: "a", b: "a", x: "x" });
    expect([...firstMessages(new Map([["a", "b"], ["b", "a"]])).keys()].sort()).toEqual(["a", "b"]);
  });
  it("are left as they are where a thread is named, no text is, or none of the answered ones is there", async () => {
    expect(replyColumns(HEAD, rows)).toEqual({ own: "tweet_id", answers: "in_response_to_tweet_id", date: "created_at", writer: "author_id" });
    expect(replyColumns(put(HEAD, 2, "thread_id"), rows)).toBeNull();
    expect(replyColumns(put(HEAD, 4, "length"), rows)).toBeNull();
    const strangers = csv.split("\n").map((line, place) => place ? line.replace(/,(\d+-\d)$/, ",z$1") : line).join("\n");
    expect(await fileWithConversations(new File([strangers], "twcs.csv"), strangers, false)).toBeNull();
  });
  it("have their moment with the zone before the year, or behind it", () => {
    expect([looseTimeText("Tue Oct 31 22:10:47 -0800 2017", false), looseTimeText("Tue Oct 31 22:10:47 2017 +0200", false)].map((text) => Date.parse(text!))).toEqual([Date.UTC(2017, 10, 1, 6, 10, 47), Date.UTC(2017, 9, 31, 20, 10, 47)]);
    expect(looseTimeText("Tue Oct 31 22:10:47 2017", false)).toMatch(/^2017-10-31.22:10:47$/);
  });
});

describe("round LM-C308: who changed a ticket", () => {
  const HEAD = ["number", "incident_state", "assigned_to", "sys_created_by", "sys_updated_by", "sys_updated_at"], rows = Array.from({ length: 120 }, (_, row) => { const id = Math.floor(row / 3); return [`INC${1000 + id}`, ["New", "Active", "Closed"][row % 3], row % 3 ? `Resolver ${id % 6}` : "?", `Created by ${id % 9}`, `Updated by ${row * 7 % 97}`, clock(MONDAY + id * DAY + row % 3 * HOUR)]; });
  it("is who updated it, not who opened it", () => {
    expect(guessedCsvRoles(HEAD, rows)).toMatchObject({ caseColumn: "number", activityColumn: "incident_state", timestampColumn: "sys_updated_at", resourceColumn: "sys_updated_by" });
    expect(guessedCsvRoles(HEAD, rows.map((row) => put(row, 4, ""))).resourceColumn).not.toBe("sys_updated_by");
  });
});

describe("round LM-C308: what a yes beside a case says came of it", () => {
  it("goes by its name and its values", () => {
    expect([["No-show", "Yes", "No"], ["No_show", "1", "0"], ["Retorno", "sim"], ["Churned", "TRUE", "FALSE", ""], ["Devolução", "Sim", "Não"]].map(([label, ...values]) => saysWhether(label, values))).toEqual([true, true, true, true, true]);
    expect([["No-show", "No"], ["Retorno", "Pneus", "sim"], ["SMS received", "1", "0"], ["Return date", "yes", "no"], ["Complaint", "Late", "Broken", "Lost", "Wrong"]].map(([label, ...values]) => saysWhether(label, values))).toEqual([false, false, false, false, false]);
  });
  /** Appointments, half of them for the same day, the others in one to 29 days; who waits more than two weeks stays away three times as often. */
  const appointments = (() => {
    const roll = dice(41);
    return Array.from({ length: 1500 }, (_, id) => { const at = MONDAY + Math.floor(roll() * 300) * DAY + 9 * HOUR + Math.floor(roll() * 480) * MINUTE, ahead = roll() < 0.45 ? 0 : 1 + Math.floor(roll() * 29), away = roll() < (ahead > 14 ? 0.45 : 0.13), clinic = ["North", "South", "East"][Math.floor(roll() * 3)];
      return trace(id, [{ step: 0, at }, { step: 1, at: ahead ? Math.floor(at / DAY) * DAY + ahead * DAY : at }], { "No-show": away ? "Yes" : "No", Clinic: clinic }); });
  })();
  it("is told of those booked long ahead, not the other way round", () => {
    const lines = report(["Booked", "Appointment"], appointments);
    expect(lines.filter((line) => /comes more than 1[04] days after the start, “No-show” is “Yes” in 4\d% of the cases/.test(line))).toHaveLength(1);
    expect(lines.filter((line) => /No-show “(?:Yes|No)” (?:take|typically wait)/.test(line))).toEqual([]);
    expect(lines.some((line) => line.includes("0 seconds"))).toBe(false);
  });
  it("is told of whom it came of where only the ones it did are marked", () => {
    const roll = dice(7), jobs = Array.from({ length: 600 }, (_, id) => { const by = ["Wagner", "Caio", "Davi", "Nuno"][id % 4], back = roll() < (by === "Wagner" ? 0.3 : 0.05); return trace(id, [{ step: 0, at: MONDAY + id * 6 * HOUR }, { step: 1, at: MONDAY + id * 6 * HOUR + 2 * HOUR }, { step: 2, at: MONDAY + id * 6 * HOUR + (20 + Math.floor(roll() * 60)) * HOUR }], { Mecânico: by, ...(back ? { Retorno: "sim" } : {}) }); });
    const lines = report(["Entrada", "Orçamento", "Entrega"], jobs);
    expect(lines.filter((line) => /^(?:2|3)\d% of the cases with Mecânico “Wagner” have Retorno “sim”, \d% of the others\./.test(line))).toHaveLength(1);
  });
});

describe("round LM-C308: a list that ends before its last cases do", () => {
  /** Letters answered: half within two days, a clinic's after 40; only those over by the last day are in the list. `shift`: more of the clinic's from that day on. */
  const answered = (shift = Infinity, days = 200) => {
    const roll = dice(97), found: Trace[] = [];
    for (let id = 0; id < 4000; id++) { const on = Math.floor(roll() * days), slow = roll() < (on >= shift ? 0.75 : 0.45), at = MONDAY + on * DAY + Math.floor(roll() * 600) * MINUTE, over = at + (slow ? 30 + roll() * 20 : 1 + roll() * 2) * DAY; if (over < MONDAY + days * DAY) found.push(trace(id, [{ step: 0, at }, { step: 1, at: over }], { Desk: slow ? "Clinic" : "Post" })); }
    return found;
  };
  const since = (traces: readonly Trace[]) => report(["Letter", "Answer"], traces).filter((line) => /^Since .* Desk “(?:Clinic|Post)” make up/.test(line));
  it("has fewer of the slow ones at its end, which is no news", () => { expect(since(answered())).toEqual([]); });
  it("still tells what changed long before it", () => { expect(since(answered(90))).toHaveLength(1); });
});

describe("round LM-C308: smaller things said plainly", () => {
  it("adds years of waiting up in days", () => {
    const way = (total: number) => plainText(timeGoesSentence({ from: 0, to: 1, goes: { label: "Clinic", total, cases: 100, values: [{ value: "North", total: total / 2, cases: 30 }] }, with: [], took: { total, typical: 1, most: 1 } } as never, ["Booked", "Seen"], (seconds) => `${seconds} s`));
    expect(way(1905 * 3600)).toContain("adds up to 1,905 hours:");
    expect(way(119_003 * 86_400)).toContain("adds up to 119,003 days:");
  });
  it("calls no time on a day under a day", () => { expect([0, 90, 86_400].map(dayStepDuration)).toEqual(["under a day", "1.5 minutes", "1 day"]); });
  it("knows a step that has only its day, also where it was put behind another of that day", () => {
    const booked = (at: (id: number) => number) => Array.from({ length: 60 }, (_, id) => { const on = MONDAY + id * DAY + 9 * HOUR + id * MINUTE; return trace(id, [{ step: 0, at: on }, { step: 1, at: id % 2 ? on : at(id) }]); });
    expect(logDaySteps(booked((id) => MONDAY + (id + 4) * DAY), UTC_CLOCK)).toBe(true);
    expect(logDaySteps(booked((id) => MONDAY + (id + 4) * DAY + 8 * HOUR), UTC_CLOCK)).toBe(false);
  });
  it("names one step and one path as such", () => {
    const tiles = (sections: readonly ReportSection[]) => sections.flatMap(({ blocks }) => blocks.flatMap((block) => block.kind === "figures" ? block.items.map(({ value, label }) => `${value} ${label}`) : []));
    const found = tiles(reportSections(foundIn(["Booked", "Seen"], Array.from({ length: 40 }, (_, id) => trace(id, [{ step: 0, at: MONDAY + id * DAY }, { step: 1, at: MONDAY + id * DAY + HOUR }])))));
    expect(found).toContain("1 path");
    expect(found).toContain("2 different steps");
  });
  it("says of cases over on the day they began that they are", () => {
    const days = Array.from({ length: 60 }, (_, id) => trace(id, [{ step: 0, at: MONDAY + id * DAY }, { step: 1, at: MONDAY + (id + (id % 3 ? 0 : 5)) * DAY }]));
    expect(report(["Booked", "Seen"], days).filter((line) => line.startsWith("Half the cases are over on the same day, nine in ten within 5 days"))).toHaveLength(1);
  });
  it("does not count a date with the step it is the time of as how far ahead cases began", () => {
    const roll = dice(23), tickets = (own: boolean, label: string) => Array.from({ length: 700 }, (_, id) => { const at = MONDAY + id * 7 * HOUR, asks = roll() < 0.3, over = at + Math.round((asks ? 4 + roll() * 6 : 0.5 + roll() * 3) * 24 * 60) * MINUTE, wanted = own ? over : at + Math.round((asks ? 4 + roll() * 6 : 0.5 + roll() * 3) * 24 * 60) * MINUTE + 37 * 1000;
      return trace(id, [{ step: 0, at }, ...(asks ? [{ step: 1, at: at + 5 * HOUR }] : []), { step: 2, at: over }, { step: 3, at: over + 5 * DAY }], { [label]: clock(wanted) }); });
    const told = (own: boolean, label = "resolved_at") => report(["New", "Awaiting info", "Resolved", "Closed"], tickets(own, label)).filter((line) => line.includes(`whose “${label}” is`));
    expect(told(true)).toEqual([]);
    expect(told(false).length).toBeGreaterThan(0);
    // A hearing's day is agreed on before.
    expect(told(true, "hearing_date").length).toBeGreaterThan(0);
  });
  it("does not say of a step what all of its times have as well", () => {
    const roll = dice(5), talks = (one: boolean) => Array.from({ length: 300 }, (_, id) => { const again = roll() < 0.4, at = MONDAY + id * HOUR; return trace(id, [{ step: 0, at, own: { inbound: "True" } }, ...(id % 9 ? [{ step: 1, at: at + 10 * MINUTE, own: { inbound: one || again ? "False" : ["False", "True"][id % 2] } }] : []), ...(id % 9 && again ? [{ step: 2, at: at + 20 * MINUTE, own: { inbound: "True" } }, { step: 1, at: at + 30 * MINUTE, own: { inbound: "False" } }] : [])]); });
    const told = report(["First", "Reply", "Follow-up"], talks(true)).filter((line) => line.includes("do a step more than once"));
    expect(told).toHaveLength(1);
    expect(told[0]).not.toContain("inbound");
    const web = Array.from({ length: 300 }, (_, id) => trace(id, [0, 1, ...(id % 3 ? [] : [1])].map((step, at) => ({ step, at: MONDAY + id * HOUR + at * MINUTE })), { Channel: id % 40 === 1 && id % 3 ? "Letter" : "Web" }));
    expect(report(["First", "Reply"], web).filter((line) => line.includes("do a step more than once")).join()).not.toContain("Channel");
  });
});

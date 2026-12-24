// Round LM-C149: long cases cut into the rounds they hold, and a machine's log read by the machine.
import { describe, expect, it } from "vitest";

import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { fileWithSignedDates } from "../src/csv-signed-dates";
import { stepsReadTogether } from "../src/csv-step-marks";
import { fileWithRounds, roundsBy, roundSlices, xesWithRounds } from "../src/log-rounds";
import { whenWords } from "../src/spells";
import { evenTimes } from "../src/report";
import { everyGroup, startGroupingSlices } from "../src/case-groups";
import { UTC_CLOCK } from "../src/log-clock";
import { wholly } from "../src/slices";
import type { Trace } from "../src/types";
import { handsTogether, handSteps, whoDidLines, type HandShare } from "../src/who-did";

const SECOND = 1000, START = Date.UTC(2025, 2, 3, 8);
const iso = (at: number) => new Date(at).toISOString().replace(".000Z", "+00:00"), plain = (at: number) => iso(at).slice(0, 19).replace("T", " ");
interface Event { at: number; step: string }
/** The steps, `gap(step)` seconds before each. */
const timed = (steps: readonly string[], gap: (step: string) => number = () => 60): Event[] => { let at = START; return steps.map((step, i) => ({ at: at += (i ? gap(step) : 0) * SECOND, step })); };
const times = <T>(count: number, make: (at: number) => T[]) => Array.from({ length: count }, (_, i) => make(i)).flat();
const logOf = (cases: readonly [string, Event[]][]) => {
  const names = [...new Set(cases.flatMap(([, events]) => events.map(({ step }) => step)))];
  return { names, traces: cases.map(([case_id, events]) => ({ case_id, events: events.map(({ at, step }) => ({ activity: names.indexOf(step), timestamp: iso(at) })) })) as unknown as Trace[] };
};
const rounds = (cases: readonly [string, Event[]][], made = false) => { const { names, traces } = logOf(cases), found = wholly(roundSlices(traces, names, made)); return found && { whole: found.whole, starts: found.starts.map(({ step, cases: count }) => [names[step], count]) }; };
const press = (count: number) => times(count, (i) => ["Load", "Heat", "Press", ...(i % 9 === 4 ? ["Alarm"] : []), "Eject"]);

describe("round LM-C149: cases that hold one round after another", () => {
  it("are found, with the step that begins a round first", () => {
    const found = rounds([["Press A", timed(press(40), (step) => step === "Load" ? 300 : 60)], ["Press B", timed(press(30), (step) => step === "Load" ? 300 : 60)]])!;
    expect(found.whole).toBe(2);
    expect(found.starts[0]).toEqual(["Load", 70]);
  });
  it("begin after the longest wait where a log starts in the middle of one", () => {
    const steps = ["Weld", "Inspect", ...times(60, () => ["Pick", "Clamp", "Weld", "Inspect"])];
    // What comes before the first "Pick" is a case as well.
    expect(rounds([["Cell", timed(steps, (step) => step === "Pick" ? 90 : 20)]])!.starts[0]).toEqual(["Pick", 61]);
  });
  it("may hold a step several times: a tour with its stops", () => {
    const tours = times(30, (i) => ["Leave depot", ...times(2 + i % 3, () => ["Arrive", "Unload", "Sign"]), "Back at depot"]);
    expect(rounds([["Van 1", timed(tours)], ["Van 2", timed(tours)]])!.starts[0]).toEqual(["Leave depot", 60]);
  });
  it("are no tickets that were reworked, and no stays in a ward", () => {
    const ticket = ["Open", ...times(8, () => ["Work", "Review", "Return"]), "Close"], stay = ["Admission", ...times(9, () => ["Ward round", "Medication", "Vital signs"]), "Discharge"];
    expect(rounds(times(12, (i): [string, Event[]][] => [[`T-${i}`, timed(ticket)]]))).toBeNull();
    expect(rounds(times(12, (i): [string, Event[]][] => [[`P-${i}`, timed(stay)]]))).toBeNull();
    expect(rounds(times(80, (i): [string, Event[]][] => [[`O-${i}`, timed(["Order", "Pay", "Ship", "Invoice"])]]))).toBeNull();
  });
  it("are put together again where pauses made the cases", () => {
    const events = timed(press(60), () => 60), half = events.findIndex(({ at }) => at > START + 7200 * SECOND);
    expect(rounds([[`A ${plain(START).slice(0, 16)}`, events.slice(0, half)], [`A ${plain(events[half].at).slice(0, 16)}`, events.slice(half)]], true)).toMatchObject({ whole: 1, starts: expect.arrayContaining([["Load", 60]]) });
  });
});

const rowsOf = async (file: File) => (await file.text()).trim().split("\n");
describe("round LM-C149: a table with a case for each round", () => {
  const columns = { id: "Machine", step: "State", time: "Since" };
  it("has them in a column more, whatever order its rows are in, and goes back to the file by its columns", async () => {
    const a = timed(["Heat", ...press(2)], () => 60), b = timed(press(1), () => 61);
    const rows = [...a.map((event) => ({ ...event, of: "A" })), ...b.map((event) => ({ ...event, of: "B" }))].sort((x, y) => x.at - y.at);
    const file = new File([`Machine,State,Since\n${rows.map(({ of, step, at }) => `${of},${step},${plain(at)}`).join("\n")}\n`], "m.csv"), roles = { caseColumn: "Machine" };
    const { file: written, column } = await fileWithRounds(file, ",", columns, "Load", file, roles), out = (await rowsOf(written)).map((row) => row.split(","));
    expect([out[0], column]).toEqual([["Machine", "State", "Since", "case"], "case"]);
    expect(out.filter(([of]) => of === "A").map(([, step, , id]) => `${step} ${id}`)).toEqual(["Heat A 2025-03-03 08:00", ...[1, 5].flatMap((minute) => ["Load", "Heat", "Press", "Eject"].map((step) => `${step} A 2025-03-03 08:0${minute}`))]);
    expect(new Set(out.filter(([of]) => of === "B").map((row) => row[3]))).toEqual(new Set(["B 2025-03-03 08:00"]));
    expect(stepsReadTogether(written)).toMatchObject({ apart: file, roles, text: "A new case starts with each “Load”: the 2 cases of the file are read as 4.", back: "Keep the cases of the file" });
    expect(roundsBy(columns)).toBe("Machine");
    expect(roundsBy({ id: "Site" })).toBeUndefined();
  });
  it("tells rounds within one minute apart by the second, and without times by their number", async () => {
    const quick = timed(press(3), () => 5), file = new File([`Machine,State,Since\n${quick.map(({ step, at }) => `A,${step},${plain(at)}`).join("\n")}\n`], "q.csv");
    expect([...new Set((await rowsOf((await fileWithRounds(file, ",", columns, "Load", file)).file)).slice(1).map((row) => row.split(",")[3]))]).toEqual(["A 2025-03-03 08:00:00", "A 2025-03-03 08:00:20", "A 2025-03-03 08:00:40"]);
    const none = new File([`Machine,State,Since\n${quick.map(({ step }) => `A,${step},`).join("\n")}\n`], "n.csv");
    expect([...new Set((await rowsOf((await fileWithRounds(none, ",", columns, "Load", none)).file)).slice(1).map((row) => row.split(",")[3]))]).toEqual(["A #1", "A #2", "A #3"]);
  });
  it("has them in place of the cases made of pauses", async () => {
    const events = timed(press(2)), file = new File([`State,Since,case\n${events.map(({ step, at }, i) => `"${step}",${plain(at)},2025-03-03 08:0${i < 6 ? 0 : 6}`).join("\n")}\n`], "c.csv");
    const { file: written, column } = await fileWithRounds(file, ",", { id: "case", step: "State", time: "Since", made: { of: null } }, "Load", file), out = await rowsOf(written);
    expect([column, out[0]]).toEqual(["case", "State,Since,case"]);
    expect(out.slice(1).map((row) => row.split(",")[2])).toEqual([...Array(4).fill("2025-03-03 08:00"), ...Array(4).fill("2025-03-03 08:04")]);
  });
});

describe("round LM-C149: an XES log with a trace for each round", () => {
  it("keeps every event and what is said of its case", async () => {
    const events = timed(press(3)), file = new File([`<log>\n<trace>\n<string key="concept:name" value="Cell 1"/><string key="hall" value="N"/>\n${events.map(({ step, at }) => `<event><string key="concept:name" value="${step}"/><date key="time:timestamp" value="${iso(at)}"/></event>`).join("\n")}\n</trace>\n</log>`], "m.xes");
    const log = await xesWithRounds(file, "Load", file), text = await log.text();
    expect([text.match(/<trace>/g)!.length, text.match(/<event>/g)!.length, text.match(/key="hall"/g)!.length]).toEqual([3, events.length, 3]);
    expect(text).toContain('value="Cell 1 2025-03-03 08:04"');
    expect(stepsReadTogether(log)!.text).toBe("A new case starts with each “Load”: the 1 case of the file is read as 3.");
  });
});

describe("round LM-C149: a machine's table", () => {
  const steps = ["Beladen", "Aufheizen", "Halten", "Entladen"];
  it("is read by the machine, and its “Vorgang” is the step", () => {
    const rows = times(20, (i) => steps.map((step, k) => [`Ofen ${1 + i % 2}`, step, `0${1 + i % 9}.03.2025 0${5 + k}:12`]));
    expect(guessedCsvRoles(["Anlage", "Vorgang", "Zeitpunkt"], rows)).toMatchObject({ caseColumn: "Anlage", activityColumn: "Vorgang", timestampColumn: "Zeitpunkt" });
  });
  it("has no temperature for its case", () => {
    const rows = times(20, (i) => steps.map((step, k) => [`2025-03-0${1 + i % 9} 0${5 + k}:12:00`, step, ["Anna Kern", "Jonas Weber"][i % 2], `${40 + (i * 7 + k * 3) % 10}.${k}`]));
    const roles = guessedCsvRoles(["Timestamp", "Event", "Operator", "Temperature"], rows);
    expect(roles).toMatchObject({ activityColumn: "Event", timestampColumn: "Timestamp", resourceColumn: "Operator" });
    expect(roles.caseColumn).toBeUndefined();
  });
});

describe("round LM-C149: cases named by a person and a day", () => {
  it("are no dates with who signed them", async () => {
    const table = (name: string) => `State,Since,${name}\n${times(6, (i) => [`Load,2025-03-0${1 + i} 08:00,Press A 2025-03-0${1 + i} 08:00`, `Eject,2025-03-0${1 + i} 08:20,Press A 2025-03-0${1 + i} 08:00`]).join("\n")}\n`;
    const read = (name: string) => fileWithSignedDates(new File([table(name)], "a.csv"), table(name), false);
    expect([await read("case"), await read("case 2")]).toEqual([null, null]);
    expect(await (await read("Checked"))!.text()).toContain("Checked by");
  });
});

describe("round LM-C149: since when, in exports of a few weeks or months", () => {
  /** The periods cases a day apart are shown side by side by, and those that can be picked besides. */
  const periods = (days: number) => {
    const first = Float64Array.from({ length: days }, (_, day) => START + day * 86_400_000), found = wholly(startGroupingSlices({ first, last: first, seconds: new Float64Array(days) } as never, UTC_CLOCK, null))!;
    return [everyGroup(found), found.groups.filter(({ whole }) => whole)].map((groups) => groups.map(({ name }) => name.short));
  };
  it("goes by days for three weeks and by weeks for a quarter, whose weeks and months can still be picked", () => {
    const [days, weeks] = periods(21);
    expect([days.length, days[0], weeks]).toEqual([21, "Mon 3 Mar", ["Week of 3 Mar", "Week of 10 Mar", "Week of 17 Mar"]]);
    const [each, months] = periods(90);
    expect([each.length, each[1], months]).toEqual([13, "Week of 10 Mar", ["Mar 2025", "Apr 2025", "May 2025"]]);
    expect(periods(200)).toEqual([["Mar 2025", "Apr 2025", "May 2025", "Jun 2025", "Jul 2025", "Aug 2025", "Sep 2025"], []]);
  });
});

describe("round LM-C149: a spell of weeks", () => {
  it("is named by the weeks it lasts", () => {
    const weeks = ["15 Dec 2025", "22 Dec 2025", "29 Dec 2025", "5 Jan 2026"].map((day) => ({ from: "2025-12-15", name: { short: day, words: `cases started in the week of ${day}` } })) as never;
    expect(whenWords([0], weeks)).toBe("the week of 15 Dec 2025");
    expect(whenWords([0, 1], weeks)).toBe("the weeks of 15 to 22 Dec 2025");
    expect(whenWords([2, 3], weeks)).toBe("the weeks of 29 Dec 2025 to 5 Jan 2026");
  });
});

describe("round LM-C149: findings that say one thing once", () => {
  it("tell of a machine that does every step on one line", () => {
    const names = ["Load", "Heat", "Press", "Cool", "Eject"], hand = (step: number, who: string, cases: readonly [number, number]): HandShare => ({ step, who, cases, of: [54, 825], notable: true });
    const hands = [...names.map((_, step) => hand(step, "Press B", [31, 256])), hand(0, "Press C", [10, 289])], lines = handsTogether(hands);
    expect(lines.map(({ who, steps }) => [who, handSteps(steps, names)])).toEqual([["Press B", "Load, Heat, Press and 2 more"], ["Press C", "Load"]]);
    const share = (part: number, whole: number) => `${Math.round(100 * part / whole)}%`;
    expect(whoDidLines(hands, [54, 825], names, "the other cases", share).map((line) => line.map((run) => typeof run === "string" ? run : run.b).join(""))).toEqual(["Press B does “Load” and 4 other steps in 57% of them, in 31% of the other cases."]);
  });
  it("know when every step takes as long as the others", () => {
    expect(evenTimes([{ share: 0.25, median: 19 }, { share: 0.25, median: 19 }, { share: 0.24, median: 20 }, { share: 0.23, median: 19 }, { share: 0.03, median: 60 }])).toEqual({ shortest: 19, longest: 20 });
    expect(evenTimes([{ share: 0.5, median: 40 }, { share: 0.25, median: 19 }, { share: 0.25, median: 20 }])).toBeNull();
  });
});

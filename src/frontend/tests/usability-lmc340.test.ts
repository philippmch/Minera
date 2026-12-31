// Round LM-C340: what eight exports not looked at before showed: insurance claims, app analytics, a bank's register, service jobs, order notes, an emergency department, a game, expense reports.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { caseAmountSlices } from "../src/case-amounts";
import { saysWhether } from "../src/case-columns";
import { guessCsvRoles } from "../src/csv-column-guess";
import { fileWithStepTexts, stepTexts } from "../src/csv-step-texts";
import { areDates } from "../src/number-bands";
import { caseEndingSlices, endsReached } from "../src/open-cases";
import { logCasesSlices } from "../src/over-time";
import { outcomeStandOutSlices } from "../src/outcomes";
import { ownCheckCases, ownCheckSentence, ownCheckSlices } from "../src/own-checks";
import { wholly } from "../src/slices";
import { statedOpenInXes } from "../src/stated-open";
import type { Trace } from "../src/types";

const HOUR = 3_600_000, BEGIN = Date.UTC(2025, 0, 6), when = (hours: number) => new Date(BEGIN + hours * HOUR).toISOString().slice(0, 19).replace("T", " ");

describe("round LM-C340: who entered a step and who let it pass", () => {
  const STEPS = ["Captured", "Screened", "Opened"], MAKERS = ["aruiz", "bkeller", "cmoss"], CHECKERS = ["hlang", "ipetit"];
  const rows = (first: readonly string[], second: readonly string[]) => Array.from({ length: 40 }, (_, id) => STEPS.map((step, at) => [`ACO${70_000 + id}`, step, first[(id + at) % first.length], second[(id * 2 + at) % second.length], when(id * 9 + at * 3)])).flat();
  it("is the one who entered it, whichever stands first", () => {
    for (const [maker, checker] of [["MAKER_ID", "CHECKER_ID"], ["Maker", "Checker"], ["INPUTTER", "AUTHORISER"], ["Preparer", "Reviewer"]]) {
      expect(guessCsvRoles(["REF", "STAGE", maker, checker, "DT"], rows(MAKERS, CHECKERS)), maker).toMatchObject({ caseColumn: "REF", activityColumn: "STAGE", resourceColumn: maker });
      expect(guessCsvRoles(["REF", "STAGE", checker, maker, "DT"], rows(CHECKERS, MAKERS)), checker).toMatchObject({ resourceColumn: maker });
    }
  });
  it("is nobody where a maker is whose make a thing is", () => {
    expect(guessCsvRoles(["REF", "STAGE", "Maker", "Size", "DT"], rows(["Bosch", "Miele", "Smeg"], ["S", "L"])).resourceColumn).toBeUndefined();
  });
  it("is who performed an event of a hospital, before its ward", () => {
    expect(guessCsvRoles(["FIN", "Event", "Nurse Unit", "Performed Prsnl", "Performed Dt/Tm"], rows(["ED", "4W"], ["Novak, Gina RN", "Lang, Ana MD", "Moss, Eli RN"]))).toMatchObject({ caseColumn: "FIN", activityColumn: "Event", resourceColumn: "Performed Prsnl" });
  });
  it("is not whoever uses an app", () => {
    const events = Array.from({ length: 60 }, (_, id) => STEPS.map((step, at) => [step, `${((id >> 1) * 7919 + 4_000_000).toString(16)}f`, String(1_762_150_000 + id * 541), when(id + at / 60)])).flat();
    const { caseColumn, resourceColumn } = guessCsvRoles(["event_name", "user_pseudo_id", "ga_session_id", "event_time"], events);
    expect([caseColumn, resourceColumn]).toEqual(["ga_session_id", undefined]);
  });
});

describe("round LM-C340: steps passed by the one who did them", () => {
  const NAMES = ["Captured", "Screened"], plain = (parts: unknown) => (parts as (string | { b: string })[]).map((part) => typeof part === "string" ? part : part.b).join("");
  const find = (checker: (id: number, step: number, maker: string) => string | null, column = "CHECKER_ID", more: object = {}) => wholly(ownCheckSlices(Array.from({ length: 100 }, (_, id) => ({ case_id: `A${id}`, attributes: {}, events: NAMES.map((_, activity) => {
    const maker = ["tnovak", "aruiz", "cmoss"][id % 3], own = checker(id, activity, maker);
    return { activity, resource: maker, timestamp: "", attributes: own === null ? {} : { [column]: own }, ...more };
  }) })) as unknown as Trace[]));
  it("are told with who it was and at which step", () => {
    const found = find((id, step, maker) => step && id % 30 === 0 ? maker.toUpperCase() : "hlang")!;
    expect(found).toEqual({ column: "CHECKER_ID", steps: 4, of: 200, cases: [0, 30, 60, 90], who: "tnovak", step: 1 });
    expect(plain(ownCheckSentence(found, NAMES))).toBe("4 of 200 steps (2%) were checked by the same person who did them (“CHECKER_ID”), each time “tnovak” at “Screened”.");
    expect(ownCheckCases(found)).toContain("CHECKER_ID");
    const several = find((id, _, maker) => id % 25 === 0 ? maker : "hlang", "Approved by")!;
    expect(several).toEqual({ column: "Approved by", steps: 8, of: 200, cases: [0, 25, 50, 75] });
    expect(plain(ownCheckSentence(several, NAMES))).toBe("8 of 200 steps (4%) were checked by the same person who did them (“Approved by”).");
  });
  it("are none where it is once or twice, the way they work, nobody's or another column's", () => {
    expect(find((id, step, maker) => step && id < 2 ? maker : "hlang")).toBeNull();
    expect(find((id, _, maker) => id % 4 ? "hlang" : maker)).toBeNull();
    expect(find(() => null)).toBeNull();
    expect(find((id, step, maker) => step && id % 30 === 0 ? maker : "hlang", "Approver role")).toBeNull();
    expect(find((id, step, maker) => step && id % 30 === 0 ? maker : "hlang", "Assigned to")).toBeNull();
    // Each step's start says the same once more.
    expect(find((id, step, maker) => step && id % 30 === 0 ? maker : "hlang", "CHECKER_ID", { lifecycle: "start" })).toBeNull();
    expect(find((id, step) => step && id % 30 === 0 ? "System" : "hlang", "CHECKER_ID", { resource: "System" })).toBeNull();
  });
});

describe("round LM-C340: a new version that crashes", () => {
  const NAMES = ["Opened", "Checkout", "app_exception", "Payment", "Purchase"];
  const log = () => Array.from({ length: 900 }, (_, id) => {
    const version = id % 3 ? "5.1.3" : "5.2.0", place = Math.floor(id / 3), visit = place >> 1, steps = place % 2 ? [0] : version === "5.2.0" && visit % 7 ? [0, 1, 2] : visit % 11 ? [0, 1, 3, 4] : [0, 1];
    return { case_id: `s${id}`, attributes: { version }, events: steps.map((activity, at) => ({ activity, resource: null, timestamp: new Date(BEGIN + (id + at / 60) * HOUR).toISOString(), attributes: {} })) };
  }) as unknown as Trace[];
  const first = (name: string) => { const names = NAMES.map((own) => own === "app_exception" ? name : own), traces = log(), [found] = wholly(outcomeStandOutSlices(traces, wholly(logCasesSlices(traces, names)), attributeBreakdowns(traces))); return [found.row.value, names[found.step]]; };
  it("is told of by its crash, not the old one by what it still can do", () => {
    expect(first("app_exception")).toEqual(["5.2.0", "app_exception"]);
    expect(first("App crashed")).toEqual(["5.2.0", "App crashed"]);
    // A step only the ones take is how the process is laid out.
    expect(first("Express lane")[0]).toBe("5.1.3");
  });
});

describe("round LM-C340: cases a status calls open, of an XES log", () => {
  const END = BEGIN + 9000 * HOUR, text = (key: string, value: string) => `<string key="${key}" value="${value}"/>`;
  type Made = { status: (id: number, at: number) => string; key?: string; on?: "trace" | "event"; steps?: (id: number) => string[]; step?: string };
  const log = ({ status, key = "STATUS_CURRENT", on = "event", steps = (id) => id % 5 ? ["Filed", "Reviewed", "Finaled"] : ["Filed", "Reviewed"], step = "concept:name" }: Made) =>
    new File([`<?xml version="1.0"?><log><global scope="trace">${text("concept:name", "x")}</global>`, ...Array.from({ length: 50 }, (_, id) => `<trace>${text("concept:name", `P&amp;${id}`)}${on === "trace" ? text(key, status(id, 0)) : ""}${steps(id).map((name, at) => `<event>${text(step, name)}<date key="time:timestamp" value="${when(id * 9 + at * 30).replace(" ", "T")}Z"/>${on === "event" ? text(key, status(id, at)) : ""}</event>`).join("")}</trace>\n`), "</log>"], "permits.xes");
  const told = (id: number) => id % 5 ? "Finaled" : "In Review", OPEN = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45].map((id) => `P&${id}`);
  const read = (made: Made, keys = [made.key ?? "STATUS_CURRENT", "concept:name"], step = made.step ?? "concept:name") => statedOpenInXes(log(made), keys, step, END);
  it("still run, whether their events carry it or they do", async () => {
    for (const on of ["event", "trace"] as const) expect(await read({ status: told, on }), on).toMatchObject({ stated: "STATUS_CURRENT", end: END, ids: OPEN });
    expect(await read({ status: told, step: "Action" })).toMatchObject({ ids: OPEN });
  });
  it("are none where the status changes, is another thing's, says it is over, or goes with no step", async () => {
    expect(await read({ status: (id, at) => at ? told(id) : "In Review" })).toBeNull();
    expect(await read({ status: (id, at) => at ? "Pending" : told(id) })).toBeNull();
    expect(await read({ status: told, key: "Payment status" })).toBeNull();
    expect(await read({ status: () => "Finaled" })).toBeNull();
    expect(await read({ status: told, steps: () => ["Filed", "Finaled"] })).toBeNull();
    // Nor where the status is what the steps are named by.
    expect(await read({ status: told, steps: (id) => [told(id)], step: "Status", key: "Status" }, ["Status"], "Status")).toBeNull();
  });
});

describe("round LM-C340: a crash is no end to get to", () => {
  const NAMES = ["Opened", "Checkout", "app_exception", "Purchase", "Logged"];
  const visits = (crash: number) => Array.from({ length: 300 }, (_, id) => ({ case_id: `s${id}`, attributes: {}, events: (id % 3 === 0 ? id % 2 ? [0, 1] : [0] : id % 2 ? [0, 1, 3] : [0, 1, crash]).map((activity, at) => ({ activity, resource: null, timestamp: new Date(BEGIN + (id * 9 + at) * HOUR).toISOString(), attributes: {} })) })) as unknown as Trace[];
  it("those it ended are told apart from those that got there", () => {
    const stopped = wholly(caseEndingSlices(visits(2), NAMES)).stopped!;
    expect(stopped).toMatchObject({ finished: 200, failed: 100 });
    expect(endsReached(stopped)).toEqual({ got: 100, there: ["Purchase"], failed: 100, wrong: ["app_exception"] });
  });
  it("and nothing is where all of them got to an end", () => {
    const stopped = wholly(caseEndingSlices(visits(4), NAMES)).stopped!;
    expect(stopped.failed).toBeUndefined();
    expect(endsReached(stopped)).toEqual({ got: 200, there: ["Logged", "Purchase"], failed: 0, wrong: [] });
  });
});

describe("round LM-C340: columns that say something else than they seem to", () => {
  it("days written as one number do not add up", () => {
    expect(areDates([20251103, 20240229])).toBe(true);
    for (const values of [[20251103], [20251103, 20250229], [20251103, 20251301], [20251103, 4711], [20251103.5, 20251104]]) expect(areDates(values), String(values)).toBe(false);
    const traces = Array.from({ length: 60 }, (_, id) => ({ case_id: `s${id}`, attributes: {}, events: [0, 1, 2].map((activity) => ({ activity, resource: null, timestamp: new Date(BEGIN + (id * 9 + activity) * HOUR).toISOString(), attributes: { event_date: String(20251103 + (id + activity) % 7), Fee: String(12.5 + (id * 7 + activity * 11) % 90) } })) })) as unknown as Trace[];
    expect(wholly(caseAmountSlices(traces, ["a", "b", "c"])).columns.map(({ label }) => label)).toEqual(["Fee"]);
  });
  it("a job's recall is that somebody had to come once more", () => {
    expect(saysWhether("Recall", ["Yes", "No"])).toBe(true);
    expect(saysWhether("Recall", ["Class I", "Class II"])).toBe(false);
  });
  it("a shop's order notes are read as steps by their texts", async () => {
    const rows = Array.from({ length: 120 }, (_, id) => [`Payment via Stripe charge complete (Charge ID: ch_${id * 7919}x${id})`, "Order status changed from Pending payment to Processing.", `Order shipped via DHL. Tracking number: ${3_000_000 + id * 541}`].map((text, at) => `${id * 3 + at},${40_000 + id},${when(id * 5 + at)},WooCommerce,"${text}"`)).flat();
    const text = ["comment_ID,comment_post_ID,comment_date,comment_author,comment_content", ...rows].join("\n"), out = await fileWithStepTexts(new File([text], "order_notes_export.csv"), text, false);
    expect(stepTexts(out)?.column).toBe("comment_content (step)");
  });
});

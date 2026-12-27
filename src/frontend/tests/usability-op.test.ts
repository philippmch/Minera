// Round OP: a value read on a step is held against the waits of the cases that have one there; page addresses are steps without what changes in them.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { attributeBreakdowns, waitStandOuts, waitStandOutTable } from "../src/attribute-breakdown";
import { ActivityTable } from "../src/components/ActivityTable";
import { tooManyStepsText } from "../src/components/TooManySteps";
import { buildEfgMatrix } from "../src/eventually-follows";
import { tooManySteps } from "../src/finding-help";
import { fileWithStepTexts, stepTexts, stepTextsText } from "../src/csv-step-texts";
import { pageStep, readPages } from "../src/page-steps";
import { numbersOfThings } from "../src/measures";
import { caseEndings } from "../src/open-cases";
import { oneOwnerLog, passedOnCases } from "../src/owner-cases";
import { programLogFile } from "../src/program-log";
import type { MineraExport, Trace } from "../src/types";

const HOUR = 3600_000, NAMES = ["Open", "In Review", "Done"];
/** Issues that are reviewed after `wait` hours by `who` (null: nobody is named there). */
const issues = (kinds: readonly { cases: number; who: readonly (string | null)[]; wait: (at: number) => number }[]): Trace[] => {
  let number = 0;
  return kinds.flatMap(({ cases, who, wait }) => Array.from({ length: cases }, (_, at): Trace => {
    const begin = Date.UTC(2024, 0, 1) + number * 7 * HOUR, name = who[at % who.length], review = begin + wait(at) * HOUR, time = (when: number) => new Date(when).toISOString();
    return { case_id: `K-${++number}`, events: [
      { activity: 0, timestamp: time(begin), attributes: {} }, { activity: 1, timestamp: time(review), attributes: name ? { assignee: name } : {} }, { activity: 2, timestamp: time(review + HOUR), attributes: {} },
    ] } as unknown as Trace;
  }));
};
const found = (traces: Trace[]) => waitStandOuts(traces, attributeBreakdowns(traces), NAMES, 20).filter(({ key }) => key === "assignee");

describe("a wait of a value that only some cases have on the step", () => {
  it("does not tell of every value where the cases without one wait less", () => {
    const traces = issues([{ cases: 200, who: ["ann", "bob", "cem", "dora"], wait: (at) => 30 + at * 7 % 10 }, { cases: 400, who: [null], wait: (at) => 5 + at * 7 % 6 }]);
    expect(found(traces)).toEqual([]);
  });
  it("tells of the one who is slower than the others there are, and says beside whom", () => {
    const traces = issues([{ cases: 150, who: ["ann", "bob", "cem"], wait: (at) => 30 + at * 7 % 10 }, { cases: 50, who: ["dora"], wait: (at) => 80 + at * 7 % 10 }, { cases: 400, who: [null], wait: (at) => 5 + at * 7 % 6 }]);
    const [slow] = found(traces);
    expect(slow).toMatchObject({ value: "dora", cases: 50, others: 150, among: "with an assignee", neighbour: 0 });
    expect(slow.othersMedian / 3600).toBeGreaterThan(30);
    expect(waitStandOutTable([slow], NAMES)).toMatchObject({ columns: expect.arrayContaining([{ header: "Compared with" }]), rows: [expect.arrayContaining(["the other cases with an assignee"])] });
  });
  it("does so on each step where a case has several values", () => {
    const again = (kinds: Parameters<typeof issues>[0]) => issues(kinds).map((trace, at) => trace.events[1].attributes?.assignee && at % 2 ? { ...trace, events: [trace.events[0], trace.events[1], { ...trace.events[2], attributes: { assignee: "eve" } }] } as Trace : trace);
    expect(found(again([{ cases: 200, who: ["ann", "bob", "cem", "dora"], wait: (at) => 30 + at * 7 % 10 }, { cases: 400, who: [null], wait: (at) => 5 + at * 7 % 6 }]))).toEqual([]);
    const [slow] = found(again([{ cases: 150, who: ["ann", "bob", "cem"], wait: (at) => 30 + at * 7 % 10 }, { cases: 50, who: ["dora"], wait: (at) => 80 + at * 7 % 10 }, { cases: 400, who: [null], wait: (at) => 5 + at * 7 % 6 }]));
    expect(slow).toMatchObject({ value: "dora", onStep: true, cases: 50, others: 150, among: "with an assignee on “In Review”" });
  });
  it("holds it against all others where every case has one", () => {
    const traces = issues([{ cases: 150, who: ["ann", "bob", "cem"], wait: (at) => 30 + at * 7 % 10 }, { cases: 50, who: ["dora"], wait: (at) => 80 + at * 7 % 10 }]);
    const [slow] = found(traces);
    expect(slow).toMatchObject({ value: "dora", cases: 50, others: 150 });
    expect(slow.among).toBeUndefined();
    expect(waitStandOutTable([slow], NAMES).columns).not.toContainEqual({ header: "Compared with" });
  });
});

describe("page addresses as steps", () => {
  const read = (addresses: readonly string[]) => { const rows = new Map<string, number>(); for (const address of addresses) rows.set(address, (rows.get(address) ?? 0) + 1); const step = pageStep(readPages(rows)); return { step, kinds: new Set(addresses.map(step)).size }; };
  it("leave out numbers and searches, and keep the few pages there are", () => {
    const { step } = read(["/", "/cart", "/product/17", "/product/18?color=red", "/search?q=a+1", "/checkout/address/", "https://shop.example/order/4711/pay#top"]);
    expect(["/", "/cart", "/product/17", "/product/18?color=red", "/search?q=a+1", "/checkout/address/", "https://shop.example/order/4711/pay#top", "logout"].map(step))
      .toEqual(["/", "/cart", "/product/…", "/product/…", "/search", "/checkout/address", "/order/…/pay", "logout"]);
  });
  it("take many pages side by side as one, but at the top not those many visit", () => {
    const words = (at: number) => `about-${"abcdefghij"[at % 10]}${"klmnopqrst"[Math.floor(at / 10) % 10]}${"uvwxyzabcd"[Math.floor(at / 100) % 10]}`, many = (count: number, of: (at: number) => string) => Array.from({ length: count }, (_, at) => of(at));
    const { step, kinds } = read([...many(400, (at) => `/blog/${words(at)}`), ...many(400, (at) => `/shoes/${words(at)}/reviews`), ...many(700, (at) => `/${words(at)}`), ...many(200, () => "/cart"), ...many(200, () => "/"), "/blog"]);
    expect([`/blog/${words(5)}`, `/shoes/${words(7)}/reviews`, `/${words(9)}`, "/cart", "/", "/blog"].map(step)).toEqual(["/blog/…", "/shoes/…/reviews", "/…", "/cart", "/", "/blog"]);
    expect(kinds).toBe(6);
  });
  it("go by the page a script is asked for", () => {
    const { step } = read(Array.from({ length: 90 }, (_, at) => `/index.php?id=${at}&route=${["checkout/cart", "product/view", "account"][at % 3]}`));
    expect(step("/index.php?id=5&route=checkout/cart")).toBe("/index.php?route=checkout/cart");
  });

  const clicks = (header: string, rest: (at: number) => string) => new File([[header, ...Array.from({ length: 600 }, (_, at) => `s${Math.floor(at / 4)},2024-01-0${1 + at % 4} 10:00:00,${["/", `/product/${at * 7}`, `"/search?q=a,${at}"`, "/cart"][at % 4]}${rest(at)}`)].join("\n") + "\n"], "clicks.csv", { type: "text/csv" });
  it("stand in a column of their own beside the addresses", async () => {
    const file = clicks("session,time,page_url,device", (at) => at % 2 ? ",mobile" : ",desktop"), written = await fileWithStepTexts(file, await file.text(), false);
    expect(stepTexts(written)).toMatchObject({ name: "page_url", column: "page_url (step)", texts: 302, steps: 4, pages: true });
    expect((await written!.text()).split("\n").slice(0, 5)).toEqual(["session,time,page_url,page_url (step),device", "s0,2024-01-01 10:00:00,/,/,desktop", "s0,2024-01-02 10:00:00,/product/7,/product/…,mobile", '"s0",2024-01-03 10:00:00,"/search?q=a,2",/search,desktop'.replace('"s0"', "s0"), "s0,2024-01-04 10:00:00,/cart,/cart,mobile"]);
    expect(stepTextsText(written)).toContain("302 different addresses in “page_url” are of 4 kinds of page");
  });
  it("are left alone beside a column that says what was done", async () => {
    const file = clicks("session,time,page_url,event", (at) => `,${["view", "click", "search", "add to cart"][at % 4]}`);
    expect(await fileWithStepTexts(file, await file.text(), false)).toBeNull();
  });
});

describe("a web server's log of a site with hundreds of articles", () => {
  it("has a step for each kind of page, and the address beside it", async () => {
    const word = (at: number) => `about-${"abcdefghij"[at % 10]}${"klmnopqrst"[Math.floor(at / 10) % 10]}${"uvwxyzabcd"[Math.floor(at / 100) % 10]}`, lines: string[] = [];
    for (let visit = 0; visit < 300; visit++) ["/", `/blog/${word(visit)}`, `/blog/${word(visit + 7)}`, "/newsletter"].forEach((page, at) =>
      lines.push(`10.0.${visit >> 8}.${visit & 255} - - [${String(1 + (visit % 28)).padStart(2, "0")}/Jan/2024:10:${String(at).padStart(2, "0")}:00 +0000] "${at === 3 ? "POST" : "GET"} ${page} HTTP/1.1" 200 512 "-" "Mozilla/5.0"`));
    const table = await programLogFile(new File([lines.join("\n")], "access.log"), true), rows = (await table!.text()).trim().split("\n").map((row) => row.split(","));
    expect(new Set(rows.slice(1).map((row) => row[1]))).toEqual(new Set(["/", "/blog/…", "POST /newsletter"]));
    expect(rows[0]).toContain("address");
    expect(rows[2][rows[0].indexOf("address")]).toBe(`/blog/${word(0)}`);
  });
});

describe("numbers of customers who come back", () => {
  const visits = (key: string, of: (at: number) => string): Trace[] => Array.from({ length: 4000 }, (_, at): Trace => {
    const begin = Date.UTC(2024, 0, 1) + at * HOUR, value = of(at);
    return { case_id: `V-${at}`, attributes: { [key]: value }, events: [{ activity: 0, timestamp: new Date(begin).toISOString(), attributes: {} }, { activity: 2, timestamp: new Date(begin + HOUR).toISOString(), attributes: {} }] } as unknown as Trace;
  });
  const values = (key: string, of: (at: number) => string) => attributeBreakdowns(visits(key, of)).find((entry) => entry.key === key)!.values.map(({ value }) => value);
  it("are not put into ranges", () => {
    for (const key of ["user_id", "customer", "Customer number"]) expect(values(key, (at) => String(10000 + at * 7919 % 1500)).some((value) => /under|–|to|\.\./.test(value))).toBe(false);
  });
  it("but amounts, sizes and ages are", () => {
    for (const key of ["amount", "customer_age_days", "mileage"]) expect(values(key, (at) => String(10000 + at * 7919 % 1500)).length).toBeGreaterThan(1);
    expect(numbersOfThings("Order lead time (days)", Array.from({ length: 500 }, (_, at) => at))).toBe(false);
    expect(numbersOfThings("order_value", Array.from({ length: 500 }, (_, at) => at ** 3))).toBe(false);
  });
});

describe("calls that are passed on in a queue", () => {
  const call = (id: string, who: readonly string[]): Trace => ({ case_id: id, events: who.map((resource, at) => ({ activity: at, timestamp: new Date(Date.UTC(2024, 0, 1, 0, at)).toISOString(), ...(resource ? { resource } : {}), attributes: {} })) }) as unknown as Trace;
  const network = { resources: [{ name: "ann", event_count: 4 }, { name: "bob", event_count: 2 }], handovers: [{ source: 0, target: 0, count: 2 }], total_handovers: 2 } as unknown as MineraExport["resources"];
  it("do not stay with one person", () => {
    const passed = [call("1", ["ann", "ann"]), call("2", ["ann", "", "bob"])], kept = [call("1", ["ann", "ann"]), call("2", ["bob", "", "bob"])];
    expect([passedOnCases(passed), passedOnCases(kept)]).toEqual([1, 0]);
    expect([oneOwnerLog(network, passed), oneOwnerLog(network, kept), oneOwnerLog(network)]).toEqual([false, true, true]);
  });
});

describe("a log of tens of thousands of different steps", () => {
  const log = (steps: number) => ({ activities: Array.from({ length: steps }, (_, at) => ({ name: `step ${at}`, count: steps - at, start_count: 0, end_count: 0 })), edges: [], variants: [], eventually_follows: [{ source: 1, target: 0, count: 7 }, { source: steps - 1, target: 0, count: 9 }] }) as unknown as MineraExport;
  it("is not looked through for what stands out, which holds each step beside each other", () => {
    expect([tooManySteps(log(1500)), tooManySteps(log(5000)), tooManySteps(log(5001))]).toEqual([false, false, true]);
    expect(tooManyStepsText(77131)).toContain("77,131 different steps");
  });
  it("is not told to end with one of them", () => {
    const visits = (pages: number) => {
      const traces = Array.from({ length: 1200 }, (_, at) => {
        const time = (minutes: number) => new Date(Date.UTC(2024, 0, 1) + at * HOUR + minutes * 60_000).toISOString(), page = at % 6 ? [{ activity: 1 + at % pages, timestamp: time(5), attributes: {} }] : [];
        return { case_id: `V-${at}`, events: [{ activity: 0, timestamp: time(0), attributes: {} }, ...page] } as unknown as Trace;
      });
      return caseEndings(traces, ["Home", ...Array.from({ length: pages }, (_, page) => `/product/${page}`)]).stopped;
    };
    expect(visits(5)?.ids).toHaveLength(200);
    expect(visits(200)).toBeNull();
  });
  it("has only the pairs counted that the matrix shows", () => {
    const { activities, eventually_follows: edges } = log(40_000), all = buildEfgMatrix(activities.slice(0, 200), [{ source: 1, target: 0, count: 7 }]), some = buildEfgMatrix(activities, edges!, 100);
    expect([some.order.length, some.counts.length, some.counts[0].length, some.max]).toEqual([40_000, 100, 100, 9]);
    expect(some.counts).toEqual(all.counts.slice(0, 100).map((row) => row.slice(0, 100)));
  });
  it("lists its most common steps first, the others when asked", () => {
    const list = (steps: number) => renderToStaticMarkup(createElement(ActivityTable, { data: log(steps) }));
    expect(list(300).match(/<tr>/g)).toHaveLength(301);
    expect(list(300)).not.toContain("<button");
    expect(list(40_000).match(/<tr>/g)).toHaveLength(301);
    expect(list(40_000)).toContain("Show 200 more of 40,000 activities");
  });
});

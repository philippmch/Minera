// Round NO: a large workbook is read by a helper thread, which hands over the finished table.
import { afterEach, describe, expect, it, vi } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { casesMemory, casesMustFit, loadTraces, markLiveTraces, retainTraces, traceLoad } from "../src/mine-traces";
import { openableLogFile, workbookNote, workbookSheetFile } from "../src/opened-log-file";
import { workbookAnswer, type WorkbookAnswer, type WorkbookAsked } from "../src/workbook-read";
import { movedLimit, outcomeStandOutSlices } from "../src/outcomes";
import { logCasesSlices } from "../src/over-time";
import { wholly } from "../src/slices";
import { TraceLoadNote } from "../src/components/TraceLoadNote";
import type { MineraExport, Trace } from "../src/types";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { useWorkbookHelper } from "../src/workbook-work";
import type { HelperThread } from "../src/table-work";

const COLUMNS = "Order\tStep\tTime";
/** A web page's table under a workbook's name, with a second one beside it. */
const page = (rows: number) => {
  const table = (lines: string[]) => `<table>${lines.map((line) => `<tr>${line.split("\t").map((cell) => `<td>${cell}</td>`).join("")}</tr>`).join("")}</table>`;
  const events = Array.from({ length: rows }, (_, at) => `O-${Math.floor(at / 3)}\t${["Receive", "Check, twice", "Ship"][at % 3]}\t2025-03-0${at % 3 + 1} 08:00:00`);
  return new File([`<html><body>${table([COLUMNS, ...events])}${table(["Code\tMeaning", "A\tOpen", "B\tClosed"])}</body></html>`], "orders.xls");
};

/** A thread that does the work here, or what `instead` says. */
const threads: { ended: boolean }[] = [];
const helper = (instead?: (thread: HelperThread) => void) => () => {
  const own = { ended: false };
  const thread: HelperThread = {
    onmessage: null, onerror: null, onmessageerror: null,
    postMessage: (message) => {
      if (instead) { queueMicrotask(() => instead(thread)); return; }
      const asked = structuredClone(message as WorkbookAsked);
      void workbookAnswer(asked, (answer) => { const sent = structuredClone(answer as WorkbookAnswer); if (!own.ended) thread.onmessage?.({ data: sent } as MessageEvent); });
    },
    terminate: () => { own.ended = true; },
  };
  threads.push(own);
  return thread;
};
/** What a file opens as, in all that is told of it. */
const opened = async (file: File) => { const log = await openableLogFile(file), note = workbookNote(log); return { name: log.name, type: log.type, text: await log.text(), note: note && { ...note, workbook: note.workbook.name } }; };

afterEach(() => { useWorkbookHelper(null); threads.length = 0; vi.restoreAllMocks(); });

describe("a workbook read beside the page", () => {
  it("opens as the page would open it, and the thread ends with it", async () => {
    const alone = await opened(page(60));
    useWorkbookHelper(helper(), 0);
    expect(await opened(page(60))).toEqual(alone);
    expect(alone.text.split("\n").length).toBe(62);
    expect(alone.note?.others).toHaveLength(1);
    expect(threads).toEqual([{ ended: true }]);
  });

  it("opens the sheet that was picked", async () => {
    const other = (await opened(page(6))).note!.others[0].name, picked = () => workbookSheetFile(page(6), other);
    const alone = await opened(picked());
    useWorkbookHelper(helper(), 0);
    expect(await opened(picked())).toEqual(alone);
    expect(alone.text).toContain("A,Open");
  });

  it("says what is wrong with a file in the same words", async () => {
    const empty = () => new File(["<html><body><p>No table</p></body></html>"], "report.xls"), broken = () => new File([new Uint8Array([0x50, 0x4b, 3, 4, 1, 2, 3])], "report.xlsx");
    for (const file of [empty, broken]) {
      useWorkbookHelper(null);
      const words = await openableLogFile(file()).then(() => "", (cause: Error) => cause.message);
      expect(words).not.toBe("");
      useWorkbookHelper(helper(), 0);
      await expect(openableLogFile(file())).rejects.toThrow(words);
    }
  });

  it("reads text under a workbook's name as text", async () => {
    useWorkbookHelper(helper(), 0);
    expect((await opened(new File([`${COLUMNS}\nO-1\tReceive\t2025-03-01 08:00:00\nO-1\tShip\t2025-03-02 08:00:00\n`], "orders.xls"))).text).toContain("O-1\tShip");
  });

  it("is read on the page where the thread breaks, and where it cannot start", async () => {
    const alone = await opened(page(12)), warned = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const broken = [helper((thread) => thread.onerror?.({ preventDefault: () => undefined, message: "out of memory" } as ErrorEvent)), helper((thread) => thread.onmessage?.({ data: { failed: "DataCloneError" } } as MessageEvent)), () => { throw new Error("no threads"); }];
    for (const starter of broken) {
      useWorkbookHelper(starter, 0);
      expect(await opened(page(12))).toEqual(alone);
    }
    expect(warned).toHaveBeenCalledTimes(3);
    expect(threads.every(({ ended }) => ended)).toBe(true);
  });

  it("stops with the file, and leaves a small one to the page", async () => {
    useWorkbookHelper(helper(() => undefined), 0);
    const stop = new AbortController(), reading = openableLogFile(page(12), stop.signal);
    setTimeout(() => stop.abort(new Error("another file")), 5);
    await expect(reading).rejects.toThrow("another file");
    expect(threads).toEqual([{ ended: true }]);
    useWorkbookHelper(helper());
    await opened(page(12));
    expect(threads).toHaveLength(1);
  });
});

describe("a log whose cases are more than a browser tab holds", () => {
  const GB = 2 ** 30;
  afterEach(() => { retainTraces(null); vi.unstubAllGlobals(); });

  it("is told by the text of its first cases and the memory a tab may use", () => {
    // 3.1 million events of 14 columns take 490 bytes an event in all threads of the tab, and 5.5 million of them fit into 4 GB.
    expect(() => casesMustFit(5_500_000, 84, 4 * GB)).not.toThrow();
    expect(() => casesMustFit(4_715_705, 43, 4 * GB)).not.toThrow();
    expect(() => casesMustFit(6_000_000, 84, 4 * GB)).toThrow("The 6,000,000 events of this log are too many for one browser tab: their cases would take about 3.6 GB of the 4.0 GB it may use.");
    // A browser that does not say what a tab may use tries.
    expect(() => casesMustFit(60_000_000, 84, undefined)).not.toThrow();
    expect(casesMemory(1_000_000, 500)).toBe(1_200_000_000);
  });

  it("stops reading, says so, and offers no second try", async () => {
    const line = (at: number) => `\n{"case_id":"C${at}","events":[[0,"2025-03-01T08:00:00"],[1,"2025-03-01T09:00:00"],[0,"2025-03-02T08:00:00"]]}`;
    const events = 9_000_000, count = events / 3, piece = Array.from({ length: 20_000 }, (_, at) => line(at)).join(",");
    const data = { dataset: "big.csv", trace_count: count, event_count: events, source_id: "3", activities: ["A", "B"].map((name) => ({ name, count: 1, start_count: 0, end_count: 0 })), edges: [], variants: [],
      trace_summary: { traces: "on_demand", trace_count: count, event_count: events, max_trace_length: 3, run_id: "00000000000000ab" } } as unknown as MineraExport;
    markLiveTraces(data);
    let sent = 0, aborted = false;
    vi.stubGlobal("fetch", async (_: string, init: RequestInit) => {
      init.signal!.addEventListener("abort", () => { aborted = true; });
      const text = new TextEncoder();
      return new Response(new ReadableStream({ pull(to) {
        to.enqueue(text.encode(`${sent ? "," : `{"family":"ANALYSIS_TRACES","source_id":"3","run_id":"00000000000000ab","trace_count":${count},"event_count":${events},"shape":"compact","traces":[`}${piece}`));
        if (++sent === 150) to.close();
      } }));
    });
    const clock = performance;
    vi.stubGlobal("performance", { now: () => clock.now(), memory: { jsHeapSizeLimit: 2 * GB } });
    await loadTraces(data);
    const load = traceLoad(data);
    expect(load).toMatchObject({ status: "error", tooLarge: true });
    expect(load.status === "error" && load.error).toContain("The 9,000,000 events of this log are too many for one browser tab");
    expect(aborted).toBe(true);
    expect(sent).toBeLessThan(10);
    const shown = (note: object) => renderToStaticMarkup(createElement(TraceLoadNote, { load: { ...load, retry: () => undefined, ...note } }));
    expect(shown({})).not.toContain("Try again");
    expect(shown({ tooLarge: undefined })).toContain("Try again");
  });
});

describe("a step the first cases of a log had not come to yet", () => {
  const HOUR = 3_600_000, DAY = 24 * HOUR, part = (at: number, by: number) => (at * by + Math.floor(at / 100) * 11) % 100 / 100;
  /** 100 cases a day from January on; 90% of the electronics are inspected, `after` days in, from the case `from` on. */
  const log = (after: number, from = 0) => Array.from({ length: 3000 }, (_, at) => {
    const start = Date.UTC(2025, 0, 1, 8 + at % 4) + Math.floor(at / 100) * DAY, kind = part(at, 53) < 0.4 ? "Electronics" : "Clothing", inspected = at >= from && kind === "Electronics" && part(at, 29) < 0.9;
    return { case_id: `R-${at}`, attributes: { Category: kind }, events: [[0, 0], ...(inspected ? [[1, after]] : []), [2, after + 1]].map(([activity, days]) => ({ activity, timestamp: new Date(start + days * DAY).toISOString(), attributes: {} })) };
  }) as unknown as Trace[];
  const said = (traces: Trace[]) => movedLimit(wholly(outcomeStandOutSlices(traces, wholly(logCasesSlices(traces, ["Asked", "Quality inspection", "Paid"])), attributeBreakdowns(traces)))[0]);

  it("is not one that came during the log", () => {
    expect(said(log(2))).toEqual(["", ""]);
    expect(said(log(2, 1500))).toEqual(["since 18 January 2025 ", "; before that no case did"]);
  });
});

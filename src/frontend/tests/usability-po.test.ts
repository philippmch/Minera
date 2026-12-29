import { afterEach, describe, expect, it, vi } from "vitest";
import { holdsTableRows, keptUpload, keptXesFile } from "../src/kept-uploads";
import { preparedXesBlob, type PreparedOutput } from "../src/preparation-workspace";
import { DEFAULT_TARGET, isTransformationRun, requestTransformation, targetOptions, transformationCsvBlob, transformationMatrix, transformationTotals, transformedXesBlob, wholeTransformation, type TransformationRun } from "../src/transformation-workspace";

afterEach(() => vi.unstubAllGlobals());
const named = (count: number) => Array.from({ length: count }, (_, index) => ({ index, case_id: `c${index}`, event_count: 2 }));
const targets = (cases: number, of = cases) => ({
  family: "LOG_TRANSFORMATION", source_id: "7", cases: named(cases), transformed_xes: null,
  result: { family: "LOG_TO_TARGET", variant: "next_activity", trace_count: of, target_width: 2, padded: false, classes: ["A", "B"], rows: Array.from({ length: cases }, () => [[0, 1], [0, 0]]) },
  ...(of > cases ? { shown: { case_count: of, event_count: of * 2, empty_case_count: 0, row_count: of * 2 } } : {}),
});
/** Answers each request by its address, and says what was asked. */
const serve = (answer: (url: string) => { body: unknown; status?: number; type?: string; kept?: string }) => {
  const asked: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string) => {
    const url = String(input); asked.push(url);
    const { body, status = 200, type = "application/json", kept } = answer(url);
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "Content-Type": type, ...(kept ? { "X-Minera-Kept-Upload": kept } : {}) } });
  }));
  return asked;
};

describe("tables of a big log (round PO)", () => {
  it("come with their first rows, and say how many there are", async () => {
    const asked = serve(() => ({ body: targets(3, 9000) }));
    const run = await requestTransformation("targets", "7", targetOptions(DEFAULT_TARGET));
    expect(new URL(asked[0], "http://x").searchParams.get("rows")).toBe("5000");
    expect(transformationTotals(run)).toEqual({ case_count: 9000, event_count: 18000, empty_case_count: 0, row_count: 18000 });
    expect(transformationMatrix(run).count).toBe(6);
  });
  it("count what they hold where that is all", () => {
    expect(transformationTotals(targets(3) as unknown as TransformationRun)).toEqual({ case_count: 3, event_count: 6, empty_case_count: 0, row_count: 6 });
  });
  it("are refused where the parts do not fit each other", () => {
    const part = targets(3, 9000);
    expect(isTransformationRun(part)).toBe(true);
    expect(isTransformationRun({ ...part, shown: undefined })).toBe(false);
    expect(isTransformationRun({ ...part, shown: { ...part.shown!, case_count: 2 } })).toBe(false);
    expect(isTransformationRun({ ...part, shown: { ...part.shown!, row_count: -1 } })).toBe(false);
  });
  it("are written whole into every file", async () => {
    const asked = serve((url) => url.includes("output=csv") ? { body: "a,b\n1,2\n", type: "text/csv" } : { body: url.includes("rows=") ? targets(1, 4) : targets(4) });
    const run = await requestTransformation("targets", "7", targetOptions(DEFAULT_TARGET));
    expect(await (await transformationCsvBlob(run)).text()).toBe("a,b\n1,2\n");
    const whole = await wholeTransformation(run);
    expect([whole.cases.length, whole.shown, JSON.parse(whole.report_json).response.cases.length, JSON.parse(whole.report_json).request.method]).toEqual([4, undefined, 4, "targets"]);
    expect(asked.slice(1).map((url) => [url.includes("rows="), url.includes("output=csv")])).toEqual([[true, true], [false, false]]);
    expect(await wholeTransformation(whole)).toBe(whole);
  });
  it("say why a file cannot be had", async () => {
    serve((url) => url.includes("rows=") && !url.includes("output=csv") ? { body: targets(1, 4) } : { body: { error: "not enough memory" }, status: 503 });
    const run = await requestTransformation("targets", "7", targetOptions(DEFAULT_TARGET));
    await expect(transformationCsvBlob(run)).rejects.toThrow("not enough memory");
    await expect(wholeTransformation(run)).rejects.toThrow("not enough memory");
  });
});

describe("logs made from a table (round PO)", () => {
  const output = { id: "training", name: "Training log", case_count: 1, event_count: 1, activity_attribute: "concept:name", complete_activity_field: true, xes: "<log/>", xes_error: null } as unknown as PreparedOutput;
  const run = { request_url: "/api/log-util?variant=split_train_test&source_id=7" };
  it("open as rows of that table, whatever their size", async () => {
    const asked = serve(() => ({ body: "Order,Step\nk1,Pay\n", type: "text/csv", kept: "kept-3" }));
    const made = [await preparedXesBlob(run, output, undefined, true), await preparedXesBlob(run, { ...output, xes: null, xes_deferred: true }, undefined, true),
      await transformedXesBlob({ ...targets(1), transformed_xes: "<log/>", request_url: "/api/label-splitting?source_id=7" } as unknown as TransformationRun, undefined, true)];
    for (const blob of made) {
      const file = keptXesFile(blob, "orders - training.xes");
      expect([file.name, holdsTableRows(file), keptUpload(file), await file.text()]).toEqual(["orders - training.csv", true, "kept-3", "Order,Step\nk1,Pay\n"]);
    }
    expect(asked).toEqual([...Array(2).fill(`${run.request_url}&output=training&keep=true&table=true`), "/api/label-splitting?source_id=7&output=log&keep=true&table=true"]);
  });
  it("open as the XES they came with where the backend cannot write it again", async () => {
    serve(() => ({ body: { error: "the source log changed" }, status: 400 }));
    const file = keptXesFile(await preparedXesBlob(run, output, undefined, true), "orders - training.xes");
    expect([file.name, holdsTableRows(file), await file.text()]).toEqual(["orders - training.xes", false, "<log/>"]);
    await expect(preparedXesBlob(run, { ...output, xes: null, xes_deferred: true }, undefined, true)).rejects.toThrow("the source log changed");
  });
  it("are downloaded as XES", async () => {
    const asked = serve(() => ({ body: "<log></log>", type: "application/xml" }));
    expect(await (await preparedXesBlob(run, output)).text()).toBe("<log/>");
    expect(await (await preparedXesBlob(run, { ...output, xes: null, xes_deferred: true })).text()).toBe("<log></log>");
    expect(asked).toEqual([`${run.request_url}&output=training&gzip=true`]);
  });
});

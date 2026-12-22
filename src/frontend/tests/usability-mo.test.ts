import { afterEach, describe, expect, it, vi } from "vitest";
import { EFG_STEP, efgShown } from "../src/eventually-follows";
import { keptUpload, keptXesFile } from "../src/kept-uploads";
import { preparedXesBlob, type PreparationRun, type PreparedOutput } from "../src/preparation-workspace";
import { transformedXesBlob, type TransformationRun } from "../src/transformation-workspace";

// Round MO: a prepared or relabelled log too big to come with its result was downloaded, compressed and sent back when it was
// opened. The backend keeps the file it wrote, as it does for a group's cases, and the open names it.
const output = { id: "training", xes: null, xes_deferred: true } as PreparedOutput;
const prepared = { request_url: "/api/log-util?variant=split_train_test&source_id=7&include_source=true" } as PreparationRun;
const relabelled = { transformed_xes: null, transformed_xes_deferred: true, request_url: "/api/label-splitting?source_id=7&include_source=true" } as TransformationRun;
const backend = () => {
  const fetch = vi.fn(async (_url: string, _init?: RequestInit) => new Response("<log/>", { headers: { "Content-Type": "application/xml", "X-Minera-Kept-Upload": "kept-9" } }));
  vi.stubGlobal("fetch", fetch);
  return () => fetch.mock.calls.map(([url]) => url);
};
afterEach(() => vi.unstubAllGlobals());

describe("prepared logs open by the name the backend keeps them under", () => {
  it("asks for the file to be kept when it is opened", async () => {
    const asked = backend();
    for (const [blob, url] of [
      [await preparedXesBlob(prepared, output, undefined, true), `${prepared.request_url}&output=training&keep=true`],
      [await transformedXesBlob(relabelled, undefined, true), `${relabelled.request_url}&output=log&keep=true`],
    ] as const) {
      const file = keptXesFile(blob, "orders - training.xes");
      expect([file.name, file.type, await file.text(), keptUpload(file)]).toEqual(["orders - training.xes", "application/xml", "<log/>", "kept-9"]);
      expect(asked()).toContain(url);
    }
  });

  it("keeps nothing for a download, nor for a log that came with its result", async () => {
    const asked = backend();
    expect(keptUpload(await preparedXesBlob(prepared, output))).toBeUndefined();
    expect(asked()).toEqual([`${prepared.request_url}&output=training`]);
    const small = keptXesFile(await preparedXesBlob(prepared, { ...output, xes: "<log/>", xes_deferred: undefined }, undefined, true), "small.xes");
    expect([await small.text(), keptUpload(small)]).toEqual(["<log/>", undefined]);
  });
});

describe("the eventually-follows matrix of a log with hundreds of different steps", () => {
  it("shows the most frequent activities first and the rest on request", () => {
    const order = Array.from({ length: 300 }, (_, id) => 299 - id);
    expect(efgShown(order, EFG_STEP)).toEqual(order.slice(0, EFG_STEP));
    expect(efgShown(order, 290)).toHaveLength(300);
    expect(efgShown(order.slice(0, EFG_STEP + 10), EFG_STEP)).toHaveLength(EFG_STEP + 10);
  });
});

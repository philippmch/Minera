import { openableLogFile } from "../src/opened-log-file";
import { isObjectCentricFile, isObjectCentricHead, jsonRecordsTable } from "../src/json-table";
import { afterEach, describe, expect, it, vi } from "vitest";
import { requestOcelConformance, requestOcelDiscovery } from "../src/api";
import { backendFetch } from "../src/backend-fetch";
import { fileSha256 } from "../src/file-digest";
import { appendOcelLog } from "../src/ocel-log-upload";
import { forgetPageLog, showPageLog } from "../src/page-log";

afterEach(() => { vi.unstubAllGlobals(); forgetPageLog(); });

/** A backend that keeps the last log it was sent under a name. */
function keepingBackend() {
  let sequence = 0, kept = "";
  const seen: string[] = [];
  const fetch = vi.fn(async (_url: string, init: RequestInit) => {
    const form = init.body as FormData, others = [...form.keys()].filter((key) => key !== "log" && key !== "kept_log" && key !== "keep_log");
    const name = form.get("kept_log");
    seen.push([name === null ? `file ${(form.get("log") as File).name}` : `name ${String(name)}`, ...others].join(" + "));
    if (name !== null) return name === kept ? new Response("{}") : new Response('{"error":"gone"}', { status: 410 });
    if (form.get("keep_log") !== "true") return new Response("{}");
    kept = `kept-${++sequence}`;
    return new Response("{}", { headers: { "X-Minera-Kept-Log": kept } });
  });
  vi.stubGlobal("fetch", fetch);
  return { seen, fetch, restart: () => { kept = ""; } };
}
const big = (name: string) => new File([new Uint8Array(2 ** 20)], name);
async function ask(log: File, field?: string) {
  const form = new FormData();
  form.append("variant", "ocdfg");
  appendOcelLog(form, log, log.name);
  if (field) form.append(field, "1");
  return backendFetch("/api/ocel/discover", { method: "POST", body: form });
}

describe("an object-centric log", () => {
  it("goes to the backend once and by its name after that", async () => {
    const backend = keepingBackend(), log = big("orders.sqlite"), other = big("claims.xml");
    await ask(log); await ask(log, "more");
    expect(backend.seen).toEqual(["file orders.sqlite + variant", "name kept-1 + variant + more"]);
    // Another log takes its place: the first is sent again when it is asked about.
    await ask(other);
    expect((await ask(log)).status).toBe(200);
    expect(backend.seen.slice(2)).toEqual(["file claims.xml + variant", "name kept-1 + variant", "file orders.sqlite + variant"]);
    backend.restart();
    await ask(log);
    expect(backend.seen.slice(5)).toEqual(["name kept-3 + variant", "file orders.sqlite + variant"]);
  });

  it("is sent as it is when it is small", async () => {
    const backend = keepingBackend(), log = new File(["{}"], "small.json");
    await ask(log); await ask(log);
    expect(backend.seen).toEqual(["file small.json + variant", "file small.json + variant"]);
    expect((backend.fetch.mock.calls[0][1].body as FormData).get("keep_log")).toBeNull();
  });

  it("is named by the requests of the app, with the page's log beside it", async () => {
    const backend = keepingBackend(), log = big("orders.xml");
    showPageLog(null);
    await expect(requestOcelDiscovery(log, { variant: "otg" })).rejects.toThrow("invalid OCEL discovery");
    await expect(requestOcelConformance(log, new File(["{}"], "normative.json"), { variant: "ocdfg" })).rejects.toThrow("invalid OCEL conformance");
    expect(backend.seen).toEqual(["file orders.xml", "name kept-1 + normative"]);
    expect(new Headers(backend.fetch.mock.calls[1][1].headers).get("X-Minera-Log")).toBe("none");
  });
});

it("a file's fingerprint is worked out once", async () => {
  const file = new File(["abc"], "a.txt"), read = vi.spyOn(file, "arrayBuffer");
  expect(await fileSha256(file)).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  await fileSha256(file);
  expect(read).toHaveBeenCalledTimes(1);
});

describe("a large object-centric JSON file", () => {
  const document = (first: string, last = "}") => new File([first, " ".repeat(8 << 20), last], "big.json");
  const parsed = vi.spyOn(JSON, "parse");
  it("is told by how it begins, without parsing it", async () => {
    for (const head of ['{"objectTypes":[', '{\n "eventTypes": [', '{"ocelVersion":"2.0",', '{"ocel:global-event":{', '{"ocel:events" : {',
      '{"events":[{"id":"e1","type":"pay","time":"2024-01-01","attributes":[{"name":"a","value":1}],"relationships":[{"objectId":"o1"',
      '{"objects":[{"id":"o1","type":"order","relationships":[]']) {
      const file = document(head);
      parsed.mockClear();
      expect(await jsonRecordsTable(file)).toBeNull();
      expect(isObjectCentricFile(file), head).toBe(true);
      expect(parsed.mock.calls.filter(([text]) => text.length > 1 << 17)).toEqual([]);
    }
  });
  it("is read as before where the beginning does not tell, or the end is missing", async () => {
    for (const head of ['{"events":[{"id":"e1","type":"click"}],"x":"', '{"activities":[],"objectTypes":[', '{"data":{"events":[']) expect(isObjectCentricHead(head), head).toBe(false);
    const cut = document('{"objectTypes":[', "{");
    await expect(jsonRecordsTable(cut)).rejects.toThrow();
    expect(isObjectCentricFile(cut)).toBe(false);
  });
});

it("an object-centric XML file whose download broke off says so", async () => {
  const text = '<?xml version="1.0"?>\n<log><object-types><object-type name="order"/></object-types><events><event id="e1"/></events></log>';
  const whole = new File([text], "orders.xml");
  expect(await openableLogFile(whole)).toBe(whole);
  await expect(openableLogFile(new File([text.slice(0, -20)], "orders.xml"))).rejects.toThrow("ends in the middle");
});

// Round MK: the upload discovery tools on a big log, and answers too large for the browser.
import {afterEach, describe, expect, it, vi} from "vitest";
import {defaultInductiveInputForm, runInductiveInput} from "../src/inductive-input-workbench";
import {defaultWorkflowInputForm, runWorkflowInput} from "../src/workflow-input-workbench";
import {readNativeResponse, unusableResponse} from "../src/native-response";

afterEach(() => vi.unstubAllGlobals());
const log = () => new File(["case_id,activity\n1,A\n"], "log.csv", {type: "text/csv"});

describe("a log too large for its copies to come back", () => {
  it.each([["Inductive", () => runInductiveInput(log(), defaultInductiveInputForm())], ["workflow", () => runWorkflowInput(log(), defaultWorkflowInputForm())]])("asks the %s tool to leave the log's copies out and explains an answer the browser cannot hold", async (_, run) => {
    const fetcher = vi.fn().mockResolvedValue(new Response("", {status: 200, headers: {"content-length": "926672966"}}));
    vi.stubGlobal("fetch", fetcher);
    await expect(run()).rejects.toThrow("The result is 926.7 MB, more than the browser can read. Try again with fewer cases, for example after filtering the log.");
    expect(fetcher.mock.calls[0][1].headers).toEqual({"X-Minera-Log-Copies-Up-To": "20000"});
  });
});

describe("the words for an answer that cannot be used", () => {
  const read = async (response: Response) => {await readNativeResponse(response, {path: "/x"}); return unusableResponse(response, "no envelope").message;};
  it("names the size only when the server sent it uncompressed", async () => {
    expect(await read(new Response("", {headers: {"content-length": "5000000", "content-encoding": "gzip"}}))).toMatch(/^The result could not be read by the browser, most likely because it is too large\./);
    expect(await read(new Response(""))).toMatch(/too large/);
  });
  it("keeps the caller's message for a readable or a failed answer", async () => {
    expect(await read(new Response("{}"))).toBe("no envelope");
    expect(await read(new Response("invalid"))).toBe("no envelope");
    expect(await read(new Response("", {status: 500}))).toBe("no envelope");
  });
});

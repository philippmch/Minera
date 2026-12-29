// Round PX: an XES log's starts and ends are read together in parts, and nobody is held against people with another job.
import { describe, expect, it } from "vitest";
import { casesOfLogSlices } from "../src/flat-cases";
import { handsNextSentence, handsNextSlices } from "../src/hands-next";
import { plainText } from "../src/log-parts";
import { wholly } from "../src/slices";
import { livedStepsJob, xesWithLivedSteps } from "../src/step-lifecycle";
import type { Trace } from "../src/types";
import { xesParts } from "../src/xes-text";

const event = (name: string, transition: string, minute: number, who = "Ann") => `<event><string key="concept:name" value="${name}"/><string key="lifecycle:transition" value="${transition}"/><string key="org:resource" value="${who}"/><date key="time:timestamp" value="${new Date(Date.UTC(2025, 0, 6) + minute * 60_000).toISOString().replace("Z", "+00:00")}"/></event>`;
const HEAD = `<?xml version="1.0" encoding="UTF-8"?>\n<log xes.version="1.0">\n<global scope="event"><string key="lifecycle:transition" value="unknown"/></global>\n`;
/** Cases of two steps, each with its start and its end; from case `pausesFrom` on the second one is paused for half an hour. */
const log = (cases: number, pausesFrom = Infinity) => HEAD + Array.from({ length: cases }, (_, index) => `<trace><string key="concept:name" value="Käse ${index}"/>${event("Prüfung", "start", index)}${event("Prüfung", "complete", index + 10)}${event("Pay", "start", index + 20)}${index >= pausesFrom ? event("Pay", "suspend", index + 30) + event("Pay", "resume", index + 60) : ""}${event("Pay", "complete", index + 90)}</trace>\n`).join("") + "</log>\n";
const fileOf = (text: string) => new File([text], "steps.xes", { type: "application/xml" });
const read = async (text: string, file = fileOf(text)) => { const made = await xesWithLivedSteps(file, file); return made && made.text(); };
const whole = async (file: Blob, size: number) => { const parts: string[] = []; for await (const part of xesParts(file, size)) parts.push(await part.text()); return parts; };

describe("round PX: an XES log of starts and ends in parts", () => {
  it("is cut after whole traces, wherever the parts would end", async () => {
    const text = log(400), file = fileOf(text);
    for (const size of [1, 700, 5_000, 65_529, 65_536, 1 << 20]) {
      const parts = await whole(file, size);
      expect(parts.join("")).toBe(text);
      for (const part of parts.slice(0, -1)) expect(part.endsWith("</trace>")).toBe(true);
    }
  });
  it("is written part by part as it is at once, the log's own attributes left as they are", async () => {
    const text = log(60, 20), run = () => livedStepsJob.begin({ ends: false, pauses: true });
    const atOnce = run()(text, 0), parts = await whole(fileOf(text), 900), one = run(), done = parts.map((part, at) => one(part, at));
    expect((await Promise.all(done.map((part) => part.text.text()))).join("")).toBe(await atOnce.text.text());
    expect(new Set(done.flatMap(({ words }) => words))).toEqual(new Set(["start", "complete", "suspend", "resume"]));
    expect(await atOnce.text.text()).toContain(`<string key="lifecycle:transition" value="unknown"/></global>`);
  });
  it("reads the same packed and unpacked", async () => {
    const text = log(50), plain = await read(text), packed = await read(text, new File([await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer()], "steps.xes.gz"));
    expect(plain).toContain(`<date key="start_timestamp" value="2025-01-06T00:00:00.000+00:00"/>`);
    expect(plain!.match(/<event>/g)).toHaveLength(100);
    expect(packed).toBe(plain);
  });
  it("has the time on hold of every step where only cases far down are paused", async () => {
    const size = Math.ceil((3 << 20) / log(100).length) * 100, text = (await read(log(size, size - 5)))!;
    expect(text.match(/key="on hold \(hours\)" value="0.5"/g)).toHaveLength(5);
    expect(text.match(/key="on hold \(hours\)" value="0"/g)).toHaveLength(2 * size - 5);
  });
  it("stays as it is where some transition is no moment of a step", async () => {
    expect(await read(log(50).replace(/value="complete"(?![\s\S]*value="complete")/, `value="Kühlung"`))).toBeNull();
  });
});

const NAMES = ["Register", "Check", "Ask for papers", "Turn down", "Assess"];
/** After "Check" an expert assesses most claims; one of 40 clerks asks for papers (or turns the claim down, `down` of the times), and now and then an expert does. */
const claims = (down: (clerk: number) => number) => {
  let seed = 11;
  const next = () => { let t = seed += 0x6D2B79F5; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  return Array.from({ length: 12_000 }, (_, index): Trace => {
    const clerk = Math.floor(next() * 40), expert = `Expert ${Math.floor(next() * 4)}`, papers = next() < 0.3, by = papers && next() < 0.1 ? expert : `Clerk ${clerk}`;
    const steps: [number, string][] = [[0, "Web"], [1, `Clerk ${Math.floor(next() * 40)}`], ...(papers ? [[next() < down(clerk) ? 3 : 2, by] as [number, string]] : [[4, expert] as [number, string]])];
    let at = Date.UTC(2025, 0, 6) + index * 3_600_000;
    return { case_id: `C${index}`, attributes: {}, events: steps.map(([activity, resource]) => ({ activity, resource, timestamp: new Date(at += 3_600_000 * (1 + next())).toISOString(), attributes: {} })) } as unknown as Trace;
  });
};
const own = (traces: Trace[]) => { const table = wholly(casesOfLogSlices(traces, NAMES)); return wholly(handsNextSlices(table, new Uint8Array(traces.length), new Set(["web"]))).filter((item) => item.own); };

describe("round PX: one of those who decide, among experts who mostly do something else", () => {
  it("is not named for doing what all with the same job do", () => {
    expect(own(claims(() => 0.2))).toEqual([]);
  });
  it("is held against those with the same job", () => {
    const found = own(claims((clerk) => clerk === 7 ? 0.75 : 0.2));
    expect(found).toHaveLength(1);
    expect(plainText(handsNextSentence(found[0], [], NAMES))).toMatch(/^After “Check” clerk 7 does “Turn down” in [78]\d% of the cases, the others who decide there in (?:19|2[01])%\./);
  });
});

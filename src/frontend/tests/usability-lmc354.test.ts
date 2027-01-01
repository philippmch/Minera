// Round LM-C354: the app in Firefox, and a log that is still there after a reload in a private window.
import { describe, expect, it } from "vitest";
import { bytesAsFiles, filesAsBytes } from "../src/last-log";
import type { ReportBlock } from "../src/report";
import { FIREFOX_BREAKS, REPORT_CSS } from "../src/report-html";
import { reportSlides } from "../src/report-pptx";
import { settingWords } from "../src/visualization-explanation";

describe("a log kept where the browser takes no files", () => {
  it("is kept as its bytes, with all that is said of it, and comes back as a file", async () => {
    const file = new File(["case;step\r\n1;Größe\r\n"], "Fälle.csv", { type: "text/csv", lastModified: 1_700_000_000_000 }), sheet = new File([new Uint8Array([0, 255, 10])], "plan.xlsx");
    const kept = await filesAsBytes({ id: "a", file, made: ["two files"], pick: undefined, apart: { file: sheet, text: "x" }, savedAt: 5 });
    expect(JSON.stringify(kept)).not.toContain("Größe");
    const back = bytesAsFiles(structuredClone(kept)) as { id: string; file: File; made: string[]; apart: { file: File; text: string }; savedAt: number };
    expect(back).toMatchObject({ id: "a", made: ["two files"], apart: { text: "x" }, savedAt: 5 });
    expect(back.file).toBeInstanceOf(File);
    expect([back.file.name, back.file.type, back.file.lastModified, await back.file.text()]).toEqual(["Fälle.csv", "text/csv", 1_700_000_000_000, "case;step\r\n1;Größe\r\n"]);
    expect([...new Uint8Array(await back.apart.file.arrayBuffer())]).toEqual([0, 255, 10]);
  });
  it("leaves alone what holds no file, and what is too large for the page's memory", async () => {
    expect(await filesAsBytes({ id: "a", filters: { activities: ["x"] } })).toBeNull();
    expect(await filesAsBytes({ one: new File(["123456"], "a"), two: new File(["123456"], "b") }, 10)).toBeNull();
    const state = { id: "a", table: new Int32Array(3) };
    expect(bytesAsFiles(state)).toBe(state);
  });
});

describe("slides of the whole report", () => {
  const table = (rows: number): ReportBlock => ({ kind: "table", columns: [{ header: "Step" }, { header: "Times", right: true }], rows: Array.from({ length: rows }, (_, at) => [`Step ${at}`, String(at)]) });
  const titles = (blocks: ReportBlock[], headline = false) => reportSlides({ title: "Claims", about: [], notes: "", sections: [{ id: "durations", title: "How long cases take", ...(headline ? { headline: true as const } : {}), blocks }] }).slides.slice(1)
    .map((slide) => /type="title"[\s\S]*?<a:t>([^<]*)/.exec(slide)?.[1]);
  const count = (text: string, words: string) => text.split(`<a:t>${words}<`).length - 1;

  it("are named by what is on them, not five times by their section", () => {
    const blocks: ReportBlock[] = [{ kind: "subheading", text: "Why the slowest take so long" }, table(12), { kind: "subheading", text: "What changed" }, table(12), { kind: "subheading", text: "Where the unfinished cases are" }, table(40)];
    expect(titles(blocks)).toEqual(["How long cases take", "What changed", "Where the unfinished cases are", "Where the unfinished cases are (continued)", "Where the unfinished cases are (continued)"]);
    // The heading is the title then, and does not stand below it once more.
    const { slides } = reportSlides({ title: "Claims", about: [], notes: "", sections: [{ id: "durations", title: "How long cases take", blocks }] });
    expect([count(slides[1], "Why the slowest take so long"), count(slides[2], "What changed")]).toEqual([1, 1]);
  });
  it("say where one goes on with the slide before it, but for a sentence as its title", () => {
    expect(titles([table(40)])).toEqual(["How long cases take", "How long cases take (continued)", "How long cases take (continued)"]);
    expect(new Set(titles([table(50)], true))).toEqual(new Set(["How long cases take"]));
  });
});

it("keeps headings with what follows them on paper in Firefox, and leaves other browsers as they were", () => {
  expect(REPORT_CSS).toContain(FIREFOX_BREAKS(".report :is(h2,h3,.lead)", ".report .table"));
  expect(FIREFOX_BREAKS("h2", "table")).toMatch(/^@supports \(-moz-appearance:none\)\{/);
});

it("writes what a field is set to as plain words in a picture", () => {
  expect(settingWords({ value: "start", selectedOptions: [{ text: " when they started " }] })).toBe("when they started");
  expect(settingWords({ value: "14" })).toBe("14");
  expect(settingWords({ value: "", selectedOptions: [] })).toBe("");
});

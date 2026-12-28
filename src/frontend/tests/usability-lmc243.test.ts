import { beforeEach, describe, expect, it } from "vitest";
import { rolesByFile } from "../src/components/CsvColumnPicker";
import { guessCsvRoles, sessionOfLegs } from "../src/csv-column-guess";
import { fileWithRunNumbers, runColumn, runNumbersText } from "../src/csv-run-numbers";
import { attribute, child, keepTemplate, keptTemplates, nodesOf, openOffice, parseXml, partXml, relationsOf, useTemplateStore, writeXml, type OfficeFile } from "../src/office-template";
import type { Report } from "../src/report";
import { DOCX_TYPE, reportDocx } from "../src/report-docx";
import type { ReportPicture } from "../src/report-pictures";
import { PPTX_TYPE, reportPptx, reportSlides } from "../src/report-pptx";
import { zipBlob } from "../src/sheet-export";
import { letterWidth, slideDesign } from "../src/slide-design";
import type { FlatCases } from "../src/flat-cases";
import { wholly } from "../src/slices";
import { rememberRows, stepColumnSlices } from "../src/step-columns";
import type { Trace } from "../src/types";

// Round LM-C243: the report in a PowerPoint or Word template of one's own, the legs of a call as one case, and more exports.

const OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships", XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n`;
const picture: ReportPicture = { svg: "<svg/>", width: 400, height: 300, alt: "The map" };
const report: Report = {
  title: "Claims & more", about: [[{ b: "claims.csv" }, " · written today"]], notes: "For the board.",
  sections: [
    { id: "summary", title: "In short", blocks: [{ kind: "figures", items: [{ value: "60", label: "cases" }] }, { kind: "list", items: [["Half finish within ", { b: "2 days" }]] }] },
    { id: "map", title: "Process map", blocks: [{ kind: "text", text: ["The steps."] }, { kind: "picture", ...picture }] },
    { id: "steps", title: "Steps", blocks: [{ kind: "subheading", text: "Each step" }, { kind: "table", columns: [{ header: "Step" }, { header: "Events", right: true }], rows: [["Check", "12"], ["Pay", "9"]] }] },
  ],
} as unknown as Report;
const draw = async () => new Uint8Array([137, 80, 78, 71]);

const rels = (items: readonly (readonly [string, string, string, boolean?])[]) => `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items.map(([id, type, target, external]) => `<Relationship Id="${id}" Type="${OFFICE}/${type}" Target="${target}"${external ? ` TargetMode="External"` : ""}/>`).join("")}</Relationships>`;
const zipped = async (name: string, parts: Record<string, string>) => new File([await zipBlob(Object.entries(parts).map(([part, data]) => ({ name: part, data: [data] })))], name);
const PPT = `xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${OFFICE}" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"`;
const holder = (type: string, place: readonly number[] | null, words = "", list = "") => `<p:sp><p:nvSpPr><p:cNvPr id="2" name="x"/><p:cNvSpPr/><p:nvPr><p:ph ${type}/></p:nvPr></p:nvSpPr><p:spPr>${place ? `<a:xfrm><a:off x="${place[0] * 12700}" y="${place[1] * 12700}"/><a:ext cx="${place[2] * 12700}" cy="${place[3] * 12700}"/></a:xfrm>` : ""}</p:spPr><p:txBody><a:bodyPr/><a:lstStyle>${list}</a:lstStyle><a:p><a:r><a:t>${words}</a:t></a:r></a:p></p:txBody></p:sp>`;
const layout = (name: string, type: string, shapes: string) => `${XML}<p:sldLayout ${PPT}${type ? ` type="${type}"` : ""}><p:cSld name="${name}"><p:spTree>${shapes}</p:spTree></p:cSld></p:sldLayout>`;
/** A template of 720 by 405 points with a slide in it, sections, a program and a dark text colour of its own. */
const deck = (more: Record<string, string> = {}) => zipped("Acme.potm", {
  "[Content_Types].xml": `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="bin" ContentType="application/vnd.ms-office.vbaProject"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.ms-powerpoint.template.macroEnabled.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/></Types>`,
  "_rels/.rels": rels([["rId1", "officeDocument", "ppt/presentation.xml"], ["rId2", "extended-properties", "docProps/app.xml"]]),
  "docProps/app.xml": "<Properties><TitlesOfParts>Old slide</TitlesOfParts></Properties>",
  "ppt/presentation.xml": `${XML}<p:presentation ${PPT}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst><p:sldId id="256" r:id="rId2"/></p:sldIdLst><p:sldSz cx="9144000" cy="5143500"/><p:notesSz cx="1" cy="1"/><p:extLst><p:ext uri="{x}"><p14:sectionLst xmlns:p14="y"><p14:section name="Old"/></p14:sectionLst></p:ext></p:extLst></p:presentation>`,
  "ppt/_rels/presentation.xml.rels": rels([["rId1", "slideMaster", "slideMasters/slideMaster1.xml"], ["rId2", "slide", "slides/slide1.xml"], ["rId3", "vbaProject", "vbaProject.bin"]]),
  "ppt/vbaProject.bin": "program",
  "ppt/slides/slide1.xml": `<p:sld ${PPT}>Old slide</p:sld>`,
  "ppt/slides/_rels/slide1.xml.rels": rels([["rId1", "image", "../media/secret.png"]]), "ppt/media/secret.png": "secret", "ppt/media/logo.png": "logo",
  "ppt/slideMasters/slideMaster1.xml": `${XML}<p:sldMaster ${PPT}><p:cSld><p:spTree>${holder(`type="title"`, [30, 20, 600, 50])}${holder(`type="body" idx="1"`, [30, 80, 660, 280])}${holder(`type="sldNum" idx="4"`, [600, 375, 90, 20])}</p:spTree></p:cSld><p:sldLayoutIdLst><p:sldLayoutId id="1" r:id="rId1"/><p:sldLayoutId id="2" r:id="rId2"/><p:sldLayoutId id="3" r:id="rId3"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle><a:lvl1pPr><a:defRPr sz="2800"/></a:lvl1pPr></p:titleStyle><p:bodyStyle><a:lvl1pPr><a:defRPr sz="1800"><a:solidFill><a:schemeClr val="tx2"/></a:solidFill></a:defRPr></a:lvl1pPr></p:bodyStyle></p:txStyles></p:sldMaster>`,
  "ppt/slideMasters/_rels/slideMaster1.xml.rels": rels([["rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"], ["rId2", "slideLayout", "../slideLayouts/slideLayout2.xml"], ["rId3", "slideLayout", "/ppt/slideLayouts/slideLayout3.xml"], ["rId4", "theme", "../theme/theme1.xml"], ["rId5", "image", "../media/logo.png"], ["rId6", "slide", "../slides/slide1.xml"]]),
  "ppt/slideLayouts/slideLayout1.xml": layout("Titelfolie", "title", holder(`type="ctrTitle"`, [60, 100, 600, 80]) + holder(`type="subTitle" idx="1"`, [60, 200, 600, 100])),
  "ppt/slideLayouts/slideLayout2.xml": layout("Titel und Inhalt", "obj", holder(`type="title"`, null) + holder(`idx="1"`, null)),
  "ppt/slideLayouts/slideLayout3.xml": layout("Nur Titel", "", holder(`type="title"`, null) + holder(`type="sldNum" sz="quarter" idx="12"`, null, "‹#›") + holder(`type="ftr" idx="11"`, [200, 375, 300, 20], "Acme – internal")),
  "ppt/theme/theme1.xml": `${XML}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:themeElements><a:fontScheme name="x"><a:majorFont><a:latin typeface="Verdana"/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/></a:minorFont></a:fontScheme></a:themeElements></a:theme>`,
  ...more,
});
const WORD = `xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="${OFFICE}"`;
/** A template as Word writes it in German, with a cover, two sections, a letterhead, its own address and protection. */
const letter = () => zipped("Vorlage.dotx", {
  "[Content_Types].xml": `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.template.main+xml"/><Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/></Types>`,
  "_rels/.rels": rels([["rId1", "officeDocument", "word/document.xml"]]),
  "word/document.xml": `${XML}<w:document ${WORD}><w:body><w:p><w:pPr><w:sectPr><w:headerReference w:type="default" r:id="rId3"/><w:pgSz w:w="11906" w:h="16838"/></w:sectPr></w:pPr><w:r><w:t>Titelblatt</w:t></w:r></w:p><w:p/><w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1800" w:gutter="0"/><w:cols w:num="2"/></w:sectPr></w:body></w:document>`,
  "word/_rels/document.xml.rels": rels([["rId1", "styles", "styles.xml"], ["rId2", "settings", "settings.xml"], ["rId3", "header", "header1.xml"], ["rId4", "image", "media/cover.png"], ["rId5", "numbering", "numbering.xml"]]),
  "word/styles.xml": `${XML}<w:styles ${WORD}><w:style w:type="paragraph" w:default="1" w:styleId="Standard"><w:name w:val="Normal"/><w:rPr><w:rFonts w:ascii="Verdana"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="berschrift1"><w:name w:val="heading 1"/><w:basedOn w:val="Standard"/></w:style><w:style w:type="character" w:styleId="ListBullet"><w:name w:val="Liste"/></w:style></w:styles>`,
  "word/numbering.xml": `${XML}<w:numbering ${WORD}><w:abstractNum w:abstractNumId="4"/><w:num w:numId="7"><w:abstractNumId w:val="4"/></w:num></w:numbering>`,
  "word/settings.xml": `${XML}<w:settings ${WORD}><w:attachedTemplate r:id="rId1"/><w:documentProtection w:edit="readOnly"/><w:zoom w:percent="90"/></w:settings>`,
  "word/_rels/settings.xml.rels": rels([["rId1", "attachedTemplate", "file:///srv/vorlagen/x.dotx", true]]),
  "word/header1.xml": `<w:hdr ${WORD}/>`, "word/_rels/header1.xml.rels": rels([["rId1", "image", "media/logo.png"], ["rId2", "hyperlink", "https://acme.test/", true]]), "word/media/logo.png": "logo", "word/media/cover.png": "secret",
});

const opened = async (blob: Blob, name: string) => openOffice(new File([blob], name));
/** Every relation leads somewhere, every part is led to, and every part has a kind. */
async function whole(file: OfficeFile): Promise<string[]> {
  const parts = [...file.parts.keys()], led = new Set<string>();
  for (const part of ["", ...parts.filter((name) => !name.endsWith(".rels"))]) for (const relation of await relationsOf(file, part)) if (!relation.external) { expect(file.parts.has(relation.target), `${part} -> ${relation.target}`).toBe(true); led.add(relation.target); }
  const plain = parts.filter((name) => !name.endsWith(".rels") && name !== "[Content_Types].xml");
  expect([...led].sort()).toEqual([...plain].sort());
  for (const part of plain) expect(file.types.get(part) ?? file.byEnding.get(part.split(".").at(-1)!), part).toBeTruthy();
  return plain;
}
const all = async (file: OfficeFile) => (await Promise.all([...file.parts.values()].map((part) => part.text()))).join("\n");

describe("round LM-C243: XML read and written back", () => {
  it("keeps what is not touched", () => {
    const text = `<a:x xmlns:a="u" b='1 > 0'><a:y c="&quot;&#8364;"/><!-- note --> t &amp; u <![CDATA[<z>]]></a:x>`, root = parseXml(text);
    expect(writeXml(root)).toBe(text);
    expect(attribute(child(root, "y"), "c")).toBe("\"€");
    expect(nodesOf(root)).toHaveLength(1);
    expect(() => parseXml("<a><b></a>")).toThrow(/damaged/);
  });
});

describe("round LM-C243: slides in a template", () => {
  it("finds the layouts, the room on them and the colour of the text", async () => {
    const design = await slideDesign(await openOffice(await deck()));
    expect(design).toMatchObject({ width: 720, height: 405, opening: "ppt/slideLayouts/slideLayout1.xml", section: "ppt/slideLayouts/slideLayout3.xml", openingTitle: "ctrTitle", ink: `<a:schemeClr val="tx2"/>`, letter: 1, footer: { words: "Acme – internal" }, number: `type="sldNum" idx="12"` });
    expect(design.titleLetter).toBeGreaterThan(1.1);
    expect(design.sectionRoom).toMatchObject({ size: 28, place: { x: 30, y: 20, width: 600, height: 50 } });
    // As far in as the title's words, below the title and above the footer.
    expect(design.area.x).toBeCloseTo(37.2); expect(design.area.width).toBeCloseTo(645.6);
    expect(design.area.y).toBeCloseTo(80); expect(design.area.y + design.area.height).toBeLessThan(375);
  });
  it("writes the report into it and leaves its slides, sections and programs out", async () => {
    const file = await opened(await reportPptx(report, draw, await deck()), "report.pptx"), parts = await whole(file), text = await all(file);
    expect(file.types.get("ppt/presentation.xml")).toBe(`${PPTX_TYPE}.main+xml`);
    expect(parts.filter((part) => part.startsWith("ppt/slides/"))).toHaveLength(4);
    expect(parts).toEqual(expect.arrayContaining(["ppt/media/logo.png", "ppt/media/reportPicture1.png", "docProps/core.xml"]));
    expect(parts.some((part) => /vba|secret|app\.xml/.test(part))).toBe(false);
    expect(text).not.toMatch(/Old slide|sectionLst|secret/);
    // The slides stand between the masters and their size, as the format asks.
    expect(nodesOf(await partXml(file, "ppt/presentation.xml")).map(({ name }) => name)).toEqual(["p:sldMasterIdLst", "p:sldIdLst", "p:sldSz", "p:notesSz"]);
    const layouts = await Promise.all([1, 2].map(async (at) => (await relationsOf(file, `ppt/slides/slide${at}.xml`)).find(({ type }) => type.endsWith("/slideLayout"))!.target));
    expect(layouts).toEqual(["ppt/slideLayouts/slideLayout1.xml", "ppt/slideLayouts/slideLayout3.xml"]);
    const first = await file.parts.get("ppt/slides/slide1.xml")!.text(), second = await file.parts.get("ppt/slides/slide2.xml")!.text();
    expect(first).toContain("Claims &amp; more"); expect(first).toContain("For the board."); expect(first).toContain(`<p:ph type="subTitle" idx="1"/>`);
    expect(second).toContain("Acme – internal"); expect(second).toContain(`<a:schemeClr val="tx2"/>`);
    // 16 points on a slide of 960 by 540 are 12 on one of 720 by 405.
    expect(second).toContain(`sz="1200"`);
  });
  it("makes a long title smaller, and tells of the report on a slide of its own where the opening has no room", async () => {
    const long = { ...report, title: "What became of every claim of the northern region between January and December of the last year and why" };
    const design = await slideDesign(await openOffice(await deck({ "ppt/slideLayouts/slideLayout1.xml": layout("Titel", "title", holder(`type="ctrTitle"`, [60, 100, 400, 60])) })));
    const { slides } = reportSlides(long, design);
    expect(slides).toHaveLength(5);
    expect(slides[1]).toContain("About this report"); expect(slides[1]).toContain("claims.csv");
    expect(Number(/<p:ph type="ctrTitle"\/>.*?sz="(\d+)"/.exec(slides[0])![1])).toBeLessThan(2_800);
  });
  it("looks as before without a template", () => {
    const { slides } = reportSlides(report);
    expect(slides).toHaveLength(4);
    expect(slides[1]).toContain(`<a:schemeClr val="tx2"/>`); expect(slides[1]).toContain(`<p:ph type="sldNum" sz="quarter" idx="12"/>`); expect(slides[1]).toContain(`sz="1600"`);
  });
  it("tells wide fonts from narrow ones", () => expect(["Calibri", "Arial", "Verdana", ""].map(letterWidth)).toEqual([1, 1.1, 1.22, 1]));
});

describe("round LM-C243: a document in a template", () => {
  it("takes its styles by name, its page and its letterhead", async () => {
    const file = await opened(await reportDocx(report, draw, await letter()), "report.docx"), parts = await whole(file), text = await all(file);
    expect(file.types.get("word/document.xml")).toBe(`${DOCX_TYPE}.main+xml`);
    expect(parts).toEqual(expect.arrayContaining(["word/header1.xml", "word/media/logo.png", "word/media/reportPicture1.png"]));
    expect(text).not.toMatch(/Titelblatt|srv\/vorlagen|attachedTemplate|documentProtection|cover|secret/);
    expect(text).toContain("https://acme.test/");
    const main = await file.parts.get("word/document.xml")!.text(), section = main.slice(main.lastIndexOf("<w:sectPr"));
    expect(main).toContain(`<w:pStyle w:val="berschrift1"/>`); expect(main).toContain(`<w:pStyle w:val="Heading2"/>`);
    // The letterhead of the section before, the page of the last one, and no columns.
    expect(section).toMatch(/^<w:sectPr><w:headerReference w:type="default" r:id="rId3"\/><w:pgSz w:w="12240"/); expect(section).not.toContain("w:cols");
    // As wide as the template's page allows; a picture is not cut off by lines of a fixed height.
    expect(main).toContain(`<w:tblW w:w="9000" w:type="dxa"/>`); expect(main).toMatch(/w:lineRule="auto"\/><w:ind w:left="0" w:right="0" w:firstLine="0"\/><w:jc w:val="center"\/>/);
  });
  it("adds the styles and bullets it lacks, based on its own text", async () => {
    const file = await opened(await reportDocx(report, draw, await letter()), "report.docx"), styles = nodesOf(await partXml(file, "word/styles.xml")), ids = styles.map((style) => attribute(style, "styleId"));
    // "ListBullet" is a style of letters there: ours goes by another id.
    expect(ids).toEqual(["Standard", "berschrift1", "ListBullet", "Title", "Heading2", "ReportListBullet"]);
    expect(styles.slice(3).map((style) => attribute(child(style, "basedOn"), "val"))).toEqual(["Standard", "Standard", "Standard"]);
    const numbering = nodesOf(await partXml(file, "word/numbering.xml"));
    expect(numbering.map((own) => [own.name, attribute(own, "abstractNumId") ?? attribute(own, "numId")])).toEqual([["w:abstractNum", "4"], ["w:abstractNum", "5"], ["w:num", "7"], ["w:num", "8"]]);
    expect(attribute(child(numbering[3], "abstractNumId"), "val")).toBe("5");
    expect(await file.parts.get("word/document.xml")!.text()).toContain(`<w:pStyle w:val="ReportListBullet"/><w:numPr><w:ilvl w:val="0"/><w:numId w:val="8"/></w:numPr>`);
  });
});

describe("round LM-C243: files that are no templates", () => {
  const said = async (name: string, ...bytes: BlobPart[]) => openOffice(new File(bytes, name)).then(() => "", (error: Error) => error.message);
  it("says what to do instead", async () => {
    const old = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0, 0]);
    expect(await said("a.ppt", old)).toMatch(/old format of PowerPoint.*\.pptx/);
    expect(await said("a.dotx", old)).toMatch(/password/);
    expect(await said("a.docx", "hello")).toMatch(/is no PowerPoint or Word file/);
    expect(await said("a.docx", (await letter()).slice(0, 700))).toMatch(/damaged/);
    expect(await said("a.zip", await zipBlob([{ name: "log.csv", data: ["a,b"] }]))).toMatch(/is no PowerPoint or Word file/);
    const book = await zipBlob([{ name: "[Content_Types].xml", data: [`<Types><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>`] }, { name: "_rels/.rels", data: [rels([["rId1", "officeDocument", "xl/workbook.xml"]])] }, { name: "xl/workbook.xml", data: ["<workbook/>"] }]);
    expect(await said("a.xlsx", book)).toMatch(/Excel workbook/);
  });
  it("asks for a layout with a title where there is none", async () => {
    const bare = layout("Leer", "blank", "");
    await expect(slideDesign(await openOffice(await deck({ "ppt/slideLayouts/slideLayout1.xml": bare, "ppt/slideLayouts/slideLayout2.xml": bare, "ppt/slideLayouts/slideLayout3.xml": bare })))).rejects.toThrow(/no layout for a slide with a title/);
  });
});

describe("round LM-C243: templates are kept", () => {
  const held = new Map<string, unknown>();
  beforeEach(() => { held.clear(); useTemplateStore({ get: async (key) => held.get(key), put: async (key, value) => { held.set(key, value); }, delete: async (key) => { held.delete(key); } }); });
  it("one of each kind, until taken back", async () => {
    const word = await letter(), slides = await deck();
    await keepTemplate("docx", word); await keepTemplate("pptx", slides);
    useTemplateStore({ get: async (key) => held.get(key), put: async () => undefined, delete: async (key) => { held.delete(key); } });
    expect(await keptTemplates()).toEqual({ docx: word, pptx: slides });
    expect(await keepTemplate("docx", null)).toEqual({ pptx: slides });
    expect([...held.keys()]).toEqual(["report-template-pptx"]);
  });
  it("holds while the page is open where the browser keeps nothing", async () => {
    useTemplateStore({ get: async () => { throw new Error("no"); }, put: async () => { throw new Error("full"); }, delete: async () => undefined });
    const word = await letter();
    await keepTemplate("docx", word);
    expect(await keptTemplates()).toEqual({ docx: word });
  });
});

describe("round LM-C243: the legs of a call", () => {
  const legs = (header: string, ids: readonly string[]) => new File([`${header},Start Time,End Time,Agent Name,CSQ Names\n${ids.map((id, at) => `${id},2025-03-0${1 + at % 9} 10:00:00,2025-03-0${1 + at % 9} 10:05:00,Ana,${at % 2 ? "Orders" : "Helpdesk"}`).join("\n")}\n`], "calls.csv", { type: "text/csv" });
  const made = async (file: File) => fileWithRunNumbers(file, await file.text(), false);
  it("belong to one case, called by what is in front of their number", async () => {
    const file = (await made(legs("Node ID - Session ID - Sequence No.", ["1-45000-0", "1-45000-1", "1-45001-0", "1-45002-0", "1-45002-1", "1-45002-2"])))!, [header, ...rows] = (await file.text()).trim().split("\n").map((line) => line.split(","));
    expect(header.at(-1)).toBe("Node ID - Session ID"); expect(rows.map((row) => row.at(-1))).toEqual(["1-45000", "1-45000", "1-45001", "1-45002", "1-45002", "1-45002"]);
    expect(runColumn(file)).toBe("Node ID - Session ID"); expect(runNumbersText(file)).toContain("numbers each part of a case");
    expect(guessCsvRoles(header, rows).caseColumn).toBe("Node ID - Session ID");
  });
  it("only where the numbers do come again within a call", async () => {
    expect(await made(legs("Session ID - Sequence No.", ["1-0", "2-0", "3-0"]))).toBeNull();
    expect(await made(legs("Session ID - Sequence No.", ["A", "A", "B"]))).toBeNull();
    expect(await made(legs("Order ID - Region", ["1-0", "1-1", "2-0"]))).toBeNull();
    expect(sessionOfLegs(["Call ID / Leg", "x"])).toEqual({ legs: "Call ID / Leg", session: "Call ID" });
  });
});

describe("round LM-C243: exports", () => {
  it("of workflow engines go by the task and the node", () => {
    const tasks = ["Enter request", "Review", "Pay"], rows = Array.from({ length: 30 }, (_, i) => [String(1000 + Math.floor(i / 3)), "Expense Report", tasks[i % 3], "Ana Kurz", `2025-03-0${1 + i % 3} 10:00:00`, `2025-03-0${1 + i % 3} 12:00:00`, i % 2 ? "CLOSED" : "OPEN"]);
    expect(guessCsvRoles(["APP_NUMBER", "PRO_TITLE", "TAS_TITLE", "USR_NAME", "DEL_DELEGATE_DATE", "DEL_FINISH_DATE", "DEL_THREAD_STATUS"], rows)).toMatchObject({ caseColumn: "APP_NUMBER", activityColumn: "TAS_TITLE" });
    expect(guessCsvRoles(["Workflow-ID", "Workflowname", "Knotenname", "Bearbeiter", "Eingegangen am", "Bearbeitet am", "Entscheidung"], rows)).toMatchObject({ caseColumn: "Workflow-ID", activityColumn: "Knotenname", resourceColumn: "Bearbeiter" });
  });
  it("of a dentist’s appointments do not take the chair for a person", () => {
    const names = ["Appt ID", "Patient Name", "Provider", "Operatory", "Appt Date/Time", "Length (min)", "Status", "Reason"];
    const rows = Array.from({ length: 40 }, (_, i) => [String(3000 + i), ["Mia Ward", "Zoe Hall", "Max Reed"][i % 3], ["DDS1", "HYG1"][i % 2], `OP-${1 + i % 4}`, `03/${10 + i % 18}/2025 10:00 AM`, "30", ["Completed", "Broken", "Scheduled"][i % 3], ["Prophy", "Crown", "Exam"][i % 3]]);
    expect(rolesByFile(names, rows, undefined).resourceColumn).toBe("Provider");
  });
});

describe("round LM-C243: columns of the steps of a big log", () => {
  it("are read where somebody asks for them", () => {
    const cases = 200_001, events = 3, traces = Array.from({ length: cases }, (_, i) => ({ case_id: String(i), events: Array.from({ length: events }, (_, at) => ({ activity: at, timestamp: null, attributes: { Belt: `B${(i + at) % 4}` } })) })) as unknown as Trace[];
    const table = { steps: new Int32Array(cases * events), offsets: Int32Array.from({ length: cases + 1 }, (_, i) => i * events), people: null } as unknown as FlatCases;
    rememberRows(table, traces);
    expect(wholly(stepColumnSlices(table))).toEqual([]);
    const [belt] = wholly(stepColumnSlices(table, true));
    expect(belt).toMatchObject({ label: "Belt", values: ["B0", "B1", "B2", "B3"] }); expect([...belt.of.slice(0, 4)]).toEqual([0, 1, 2, 1]);
  });
});

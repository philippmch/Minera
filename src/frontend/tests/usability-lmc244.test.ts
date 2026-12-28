import { describe, expect, it } from "vitest";
import { rolesByFile } from "../src/components/CsvColumnPicker";
import { callTime, callWentTo, pieceBeside } from "../src/csv-call-legs";
import { stepClocks } from "../src/csv-step-clocks";
import { OBJECT_TYPE_COLORS } from "../src/object-type-colors";
import { openOffice, parseXml } from "../src/office-template";
import type { Report } from "../src/report";
import { reportDocx } from "../src/report-docx";
import type { GraphLayout } from "../src/layout";
import { bucketsPicture, mapPicture, type ReportPicture } from "../src/report-pictures";
import { reportPptx } from "../src/report-pptx";
import { zipBlob } from "../src/sheet-export";
import { slideDesign } from "../src/slide-design";
import { sampleEndColumn } from "../src/step-durations";
import { apart, backdropOf, colourOf, contrast, documentColours, inColours, namedBy, pictureColours, themeColours } from "../src/template-colours";

// Round LM-C244: the report's pictures in a template's colours, and the legs of a call by where it went.

const A = `xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"`, OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships", XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n`;
const theme = (colours: Record<string, string>) => `${XML}<a:theme ${A}><a:themeElements><a:clrScheme name="x">${Object.entries({ dk1: `<a:sysClr val="windowText" lastClr="000000"/>`, lt1: `<a:sysClr val="window" lastClr="FFFFFF"/>`, dk2: `<a:srgbClr val="1F2A44"/>`, lt2: `<a:srgbClr val="EEEEEE"/>`, ...Object.fromEntries(Object.entries(colours).map(([name, hex]) => [name, `<a:srgbClr val="${hex}"/>`])) }).map(([name, own]) => `<a:${name}>${own}</a:${name}>`).join("")}</a:clrScheme><a:fontScheme name="x"><a:majorFont><a:latin typeface="Arial"/></a:majorFont><a:minorFont><a:latin typeface="Arial"/></a:minorFont></a:fontScheme></a:themeElements></a:theme>`;
const TEAL = theme({ accent1: "00695C", accent2: "00897B", accent3: "FFB300", accent4: "5E35B1", accent5: "E53935", accent6: "FAFAFA" });

describe("round LM-C244: a template's colours", () => {
  const own = themeColours(parseXml(TEAL)), usual = namedBy(null);
  it("reads them as they are written", () => {
    expect(own.get("dk1")).toBe("#000000"); expect(own.get("accent1")).toBe("#00695c");
    expect(colourOf(parseXml(`<a:schemeClr val="tx1"><a:lumMod val="65000"/><a:lumOff val="35000"/></a:schemeClr>`), own, usual)).toBe("#595959");
    expect(colourOf(parseXml(`<a:schemeClr val="bg1"/>`), own, namedBy(parseXml(`<p:clrMap bg1="dk2" tx1="lt1"/>`)))).toBe("#1f2a44");
    expect(colourOf(parseXml(`<a:schemeClr val="phClr"/>`), own, usual)).toBeNull();
  });
  it("tells what is behind a slide", () => {
    const slide = (look: string) => parseXml(`<p:sldLayout><p:cSld>${look}</p:cSld></p:sldLayout>`);
    expect(backdropOf(slide(""), own, usual)).toBeUndefined();
    expect(backdropOf(slide(`<p:bg><p:bgRef idx="1001"><a:schemeClr val="tx2"/></p:bgRef></p:bg>`), own, usual)).toBe("#1f2a44");
    expect(backdropOf(slide(`<p:bg><p:bgPr><a:gradFill><a:gsLst><a:gs pos="0"><a:srgbClr val="000000"/></a:gs><a:gs pos="100000"><a:srgbClr val="202020"/></a:gs></a:gsLst></a:gradFill></p:bgPr></p:bg>`), own, usual)).toBe("#101010");
    expect(backdropOf(slide(`<p:bg><p:bgPr><a:blipFill/></p:bgPr></p:bg>`), own, usual)).toBeNull();
  });
  it.each([["white", "#ffffff", "#000000"], ["dark", "#1f2a44", "#ffffff"], ["a photograph under white text", null, "#ffffff"]])("finds colours that can be seen and told apart on %s", (_, paper, ink) => {
    const { paper: behind, ink: words, accent, series } = pictureColours(own, { paper, ink });
    expect(contrast(words, behind)).toBeGreaterThanOrEqual(7); expect(contrast(accent, behind)).toBeGreaterThanOrEqual(3);
    expect(series).toHaveLength(OBJECT_TYPE_COLORS.length); expect(series[0]).toBe(accent);
    for (const [at, one] of series.entries()) { expect(contrast(one, behind)).toBeGreaterThan(1.7); for (const other of series.slice(0, at)) expect(apart(one, other)).toBeGreaterThan(0.05); }
  });
  it("takes the first colour that is one, and the text's where a template has none", () => {
    expect(pictureColours(new Map([["accent1", "#7f7f7f"], ["accent2", "#0050a0"]]), {}).accent).toBe("#0050a0");
    expect(pictureColours(new Map([["accent1", "#7f7f7f"], ["accent2", "#262626"]]), { ink: "#111111" }).accent).toBe("#111111");
    expect(pictureColours(new Map(), {}).accent).toBe("#b04a1e");
  });
  it("draws a picture in them, on nothing, and leaves late and in time as they are read", () => {
    const colours = documentColours(parseXml(TEAL), "Arial"), plain = inColours(bucketsPicture([{ label: "1 day", count: 3 }, { label: "2 days", count: 1 }])!, colours);
    expect(plain.clear).toBe(true); expect(plain.svg).not.toMatch(/#c98a63|#201d18|#6b655b/i); expect(plain.svg).toContain("'Arial', 'Familjen Grotesk'");
    const judged = inColours(bucketsPicture([{ label: "1 day", count: 3, late: false }, { label: "2 days", count: 1, late: true }])!, colours);
    expect(judged.svg).toContain(`fill="#3f7d4f"`); expect(judged.svg).toContain(`fill="#b04a1e"`);
  });
});

const rels = (items: readonly (readonly [string, string, string])[]) => `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items.map(([id, type, target]) => `<Relationship Id="${id}" Type="${OFFICE}/${type}" Target="${target}"/>`).join("")}</Relationships>`;
const zipped = async (name: string, parts: Record<string, string>) => new File([await zipBlob(Object.entries(parts).map(([part, data]) => ({ name: part, data: [data] })))], name);
const PPT = `${A} xmlns:r="${OFFICE}" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"`;
const holder = (type: string, y: number, height: number) => `<p:sp><p:nvSpPr><p:nvPr><p:ph ${type}/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="381000" y="${y * 12700}"/><a:ext cx="11000000" cy="${height * 12700}"/></a:xfrm></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/></p:txBody></p:sp>`;
/** Slides of a dark design: the names of its colours are the other way round. */
const deck = () => zipped("Dark.potx", {
  "[Content_Types].xml": `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.template.main+xml"/></Types>`,
  "_rels/.rels": rels([["rId1", "officeDocument", "ppt/presentation.xml"]]),
  "ppt/presentation.xml": `${XML}<p:presentation ${PPT}><p:sldMasterIdLst><p:sldMasterId id="1" r:id="rId1"/></p:sldMasterIdLst><p:sldSz cx="12192000" cy="6858000"/></p:presentation>`,
  "ppt/_rels/presentation.xml.rels": rels([["rId1", "slideMaster", "slideMasters/slideMaster1.xml"]]),
  "ppt/slideMasters/slideMaster1.xml": `${XML}<p:sldMaster ${PPT}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree>${holder(`type="title"`, 20, 60)}${holder(`type="body" idx="1"`, 100, 380)}</p:spTree></p:cSld><p:clrMap bg1="dk2" tx1="lt1" bg2="dk1" tx2="lt2"/><p:sldLayoutIdLst><p:sldLayoutId id="1" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`,
  "ppt/slideMasters/_rels/slideMaster1.xml.rels": rels([["rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"], ["rId2", "theme", "../theme/theme1.xml"]]),
  "ppt/slideLayouts/slideLayout1.xml": `${XML}<p:sldLayout ${PPT} type="titleOnly"><p:cSld name="Title Only"><p:spTree>${holder(`type="title"`, 20, 60)}</p:spTree></p:cSld></p:sldLayout>`,
  "ppt/theme/theme1.xml": TEAL,
});
const WORD = `xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="${OFFICE}"`;
const letter = () => zipped("Letter.dotx", {
  "[Content_Types].xml": `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.template.main+xml"/></Types>`,
  "_rels/.rels": rels([["rId1", "officeDocument", "word/document.xml"]]), "word/_rels/document.xml.rels": rels([["rId1", "theme", "theme/theme1.xml"]]),
  "word/document.xml": `${XML}<w:document ${WORD}><w:body><w:p/></w:body></w:document>`, "word/theme/theme1.xml": TEAL,
});
const report = (picture: ReportPicture) => ({ title: "Claims", about: [], notes: "", sections: [{ id: "map", title: "Durations", blocks: [{ kind: "picture", ...picture }] }] }) as unknown as Report;

describe("round LM-C244: the report's pictures in a template", () => {
  // Round LM-C245: what is a chart is drawn by the program itself; a picture without one stays a picture.
  const picture: ReportPicture = { ...bucketsPicture([{ label: "1 day", count: 3 }])!, charts: undefined };
  const drawn = async (write: typeof reportPptx, template: File | null) => { const seen: ReportPicture[] = []; await write(report(picture), async (own) => { seen.push(own); return new Uint8Array([137]); }, template); return seen[0]; };
  it("are light on a dark slide", async () => {
    const { colours } = await slideDesign(await openOffice(await deck()));
    expect(colours.paper).toBe("#1f2a44"); expect(colours.ink).toBe("#ffffff"); expect(contrast(colours.accent, colours.paper)).toBeGreaterThanOrEqual(3);
    const own = await drawn(reportPptx, await deck());
    expect(own.clear).toBe(true); expect(own.svg).toContain(`fill="#ffffff"`);
  });
  it("take a document's main colour, and stay as they were without a template", async () => {
    expect((await drawn(reportDocx, await letter())).svg).toContain(`fill="${inColours(picture, documentColours(parseXml(TEAL), "Arial")).svg.match(/<rect[^>]*fill="(#\w+)"/)![1]}"`);
    expect(await drawn(reportDocx, null)).toMatchObject({ svg: picture.svg }); expect((await drawn(reportPptx, null)).clear).toBeUndefined();
  });
});

describe("round LM-C244: the map's picture", () => {
  it("holds the figure of a step repeated at once, beside its outermost path", () => {
    const edge = { key: "0>0", count: 12_372, width: 2, opacity: 1, path: "M90,20 C120,10 120,40 90,30", headPoints: "", label: { x: 104, y: 25 } };
    const drawn = mapPicture({ fit: { x: 0, y: 0, w: 110, h: 60 }, nodes: [], terminals: [], edges: [edge], showLabels: true } as unknown as GraphLayout);
    const box = /viewBox="0 0 ([\d.]+) 60"/.exec(drawn.svg)!, x = Number(/<text x="([\d.]+)"/.exec(drawn.svg)![1]);
    expect(Number(box[1])).toBeGreaterThan(x + 6 * 6); expect(drawn.width).toBe(Math.round(Number(box[1])));
  });
});

const stamp = (at: number) => new Date(Date.UTC(2025, 2, 3, 8) + at * 60_000).toISOString().slice(0, 19).replace("T", " ");
/** `calls` with a leg for each of `places`, the second one left out now and then. */
const legs = (row: (call: number, leg: number, time: string) => string[]) => Array.from({ length: 24 }, (_, call) => [0, 1, 2].slice(0, 2 + call % 2).map((leg) => row(call, leg, stamp(call * 45 + leg)))).flat();

describe("round LM-C244: the legs of a call", () => {
  it("go by the group a call waited for (Avaya)", () => {
    const names = ["CALLID", "SEGMENT", "SEGSTART", "SEGSTOP", "DISPVDN", "DISPSPLIT", "ANSLOGIN", "QUEUETIME", "TALKTIME", "DISPOSITION", "CALLING_PTY"];
    const rows = legs((call, leg, time) => [`${10_000 + call}`, `${leg + 1}`, time, time.replace(/00$/, "40"), "5001", `${[1, 2 + call % 2, 5][leg]}`, `${7001 + (call + leg) % 5}`, "12", "80", "2", `+1201555${1000 + call}`]);
    expect(rolesByFile(names, rows, undefined)).toMatchObject({ caseColumn: "CALLID", activityColumn: "DISPSPLIT", resourceColumn: "ANSLOGIN" });
  });
  it("go by whom or what was called (3CX), and by the kind of place (Webex)", () => {
    const names = ["Call Time", "Call ID", "From", "To", "Direction", "Status", "Ringing", "Talking"];
    const rows = legs((call, leg, time) => [time, `00000198-${1000 + call}`, `+1201555${1000 + call}`, ["Main IVR (801)", "Support Queue (802)", "Anna Kurz (101)"][leg], "Inbound", ["Answered", "Unanswered"][(call + leg) % 2], "0:00:04", "0:01:10"]);
    expect(rolesByFile(names, rows, undefined)).toMatchObject({ caseColumn: "Call ID", activityColumn: "To" });
    const kinds = ["Start time", "Correlation ID", "Call type", "Answered", "User", "Calling number", "Called number", "User type"];
    const calls = legs((call, leg, time) => [time, `c${1000 + call}-ab`, "SIP_INBOUND", String(leg > 0), ["Main menu", "Support", "Eva Lind"][leg], `+1201555${1000 + call}`, `${1000 + leg}`, ["AutomatedAttendantVideo", "CallQueue", "User"][leg]]);
    expect(callWentTo(kinds, calls, "Correlation ID", "Answered")).toEqual({ place: "User type" });
  });
  it("end when the call was over, not when it was answered", () => {
    const names = ["Call ID", "Start Time", "Connect Time", "Disconnected Time", "Callee"], rows = legs((call, leg, time) => [`${9000 + call}`, time, time.replace(/00$/, "05"), time.replace(/00$/, "50"), ["Menu", "Billing", "Support"][leg]]);
    expect(rolesByFile(names, rows, undefined)).toMatchObject({ caseColumn: "Call ID", activityColumn: "Callee", timestampColumn: "Disconnected Time" });
    const lasted = ["Call ID", "Start time", "Answer time", "Duration"], timed = rows.map((row) => [row[0], row[1], row[2], "45"]);
    expect(callTime(lasted, timed, "Answer time")).toBe("Start time"); expect(sampleEndColumn(lasted, timed, "Start time", "Call ID")).toBeNull();
    expect(callTime(["Ticket", "Created", "Answered"], timed, "Answered")).toBeUndefined();
  });
  it("leaves other lists alone: numbers called by sales, callers who call again, tickets", () => {
    const names = ["Call ID", "Call Time", "From", "To", "Status"];
    expect(callWentTo(names, legs((call, leg, time) => [`c${call}`, time, "100", `+1301555${call * 7 + leg}`, "Answered"]), "Call ID", "Status")).toBeUndefined();
    expect(callWentTo(["ANI", "CALL TIME", "SKILL", "DISPOSITION"], legs((call, leg, time) => [`+1201${call}`, time, ["Billing", "Sales", "Help"][leg], "Resolved"]), "ANI", "DISPOSITION")).toBeUndefined();
    expect(callWentTo(["Ticket ID", "Time", "To", "Status"], legs((call, leg, time) => [`T${call}`, time, ["A", "B", "C"][leg], "Open"]), "Ticket ID", "Status")).toBeUndefined();
  });
});

describe("round LM-C244: the pieces of an order", () => {
  const names = ["Container", "Mfg Order", "Operation", "Move In Time"], rows = Array.from({ length: 12 }, (_, piece) => ["Place", "Reflow", "Test"].map((step, at) => [`SN${100 + piece}`, `MO${1 + Math.floor(piece / 6)}`, step, stamp(piece * 9 + at)])).flat();
  it("are the cases where each goes its own way", () => {
    expect(rolesByFile(names, rows, undefined)).toMatchObject({ caseColumn: "Container", activityColumn: "Operation" });
  });
  it("are not where one goes through several orders, or an order has one", () => {
    expect(pieceBeside(names, rows.map((row, at) => [row[0], `MO${at % 5}`, row[2], row[3]]), "Mfg Order")).toBeUndefined();
    expect(pieceBeside(names, rows.map((row) => [row[0], row[0].replace("SN", "MO"), row[2], row[3]]), "Mfg Order")).toBeUndefined();
  });
});

describe("round LM-C244: a reservation's date and time beside its other moments", () => {
  const names = ["Reservation ID", "Date", "Time", "Created", "Status", "Seated Time", "Left Time"];
  const rows = Array.from({ length: 20 }, (_, at) => [`R${at}`, "03/12/2025", `${1 + at % 9}:15 PM`, `03/0${1 + at % 9}/2025 10:0${at % 10} AM`, ["Complete", "No Show"][at % 2], "03/12/2025 09:20 PM", "03/12/2025 10:45 PM"]);
  it("are one step of its case (SevenRooms)", () => expect(stepClocks(names, rows)).toEqual([{ name: "Reservation time", day: 1, clock: 2 }]));
  it("are left as they were where the case has several rows, or nothing else is timed", () => {
    expect(stepClocks(names, rows.map((row, at) => [`R${at % 5}`, ...row.slice(1)]))).toEqual([]);
    expect(stepClocks(names.slice(0, 5), rows.map((row) => row.slice(0, 5)))).toEqual([]);
  });
});

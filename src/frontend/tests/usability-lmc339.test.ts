// Round LM-C339: what six exports not looked at before showed: building permits, a plant's time clock, complaints, appointments, a customs broker's list, invoices.
import { afterEach, describe, expect, it } from "vitest";
import { amountKind, shareNamed } from "../src/case-amounts";
import { standingWords } from "../src/case-worth";
import { guessCsvRoles } from "../src/csv-column-guess";
import { milestoneColumns } from "../src/csv-milestones";
import { namesTheDoers } from "../src/doer-ids";
import { operationRoles } from "../src/operation-numbers";
import { logCasesSlices } from "../src/over-time";
import { suggestedRuleSlices } from "../src/rule-suggestions";
import { wholly } from "../src/slices";
import { saysItIsOpen } from "../src/stated-open";
import { openKey, openWords, showStillOpen, type StillOpen } from "../src/still-open";
import type { Trace } from "../src/types";
import { watchedIn } from "../src/watched-until";

const HOUR = 3_600_000, BEGIN = Date.UTC(2025, 0, 6), when = (hours: number) => new Date(BEGIN + hours * HOUR).toISOString().slice(0, 19).replace("T", " "), day = (days: number) => when(days * 24).slice(0, 10);

describe("round LM-C339: the operations of a plant's orders", () => {
  const TEXTS = ["Sägen", "Drehen", "Fräsen", "Prüfen"];
  const rows = (number = (step: number) => `00${step + 1}0`, orders = 30) => Array.from({ length: orders }, (_, id) => TEXTS.map((text, step) => [String(1_000_700 + id), number(step), text, `M-${step + 1}`, when(id * 9 + step * 5)])).flat();
  it("are cases by the order and steps by their own words, however they are headed", () => {
    for (const [order, number, text, machine] of [["Fertigungsauftrag", "Vorgang", "Vorgangstext", "Arbeitsplatz"], ["Order", "Operation No.", "Operation Description", "Work Center"], ["Ordre de fabrication", "Opération", "Libellé opération", "Machine"], ["Orden de fabricación", "Operación", "Descripción", "Máquina"], ["MO Number", "OpSeq", "Operation", "Resource"]]) {
      const names = [order, number, text, machine, "Start"];
      expect(operationRoles(names, rows()), number).toEqual({ caseColumn: order, activityColumn: text });
      expect(guessCsvRoles(names, rows()), number).toMatchObject({ caseColumn: order, activityColumn: text });
    }
  });
  it("are steps by the number's own words before another text, and the order alone where nothing is said in words", () => {
    const names = ["Auftrag", "Vorgang", "Artikelbezeichnung", "Vorgangstext", "Ende"];
    expect(operationRoles(names, rows().map(([order, number, text, , time]) => [order, number, `Teil ${text}`, text, time]))).toEqual({ caseColumn: "Auftrag", activityColumn: "Vorgangstext" });
    // What the article is called goes with the order and not with the number.
    expect(operationRoles(["Auftrag", "Vorgang", "Bezeichnung", "Platz", "Ende"], rows().map(([order, number, , place, time]) => [order, number, `Welle ${"abcdefghijklmnopqrstuvwxyz"[Number(order) % 26]}`, place, time]))).toEqual({ caseColumn: "Auftrag" });
    const beside = (text: (order: number, own: string) => string) => operationRoles(["Auftrag", "Vorgang", "Bezeichnung", "Platz", "Ende"], rows().map(([order, number, own, place, time]) => [order, number, text(Number(order), own), place, time]));
    expect(beside((order) => ["Welle", "Bolzen", "Flansch"][order % 3])).toEqual({ caseColumn: "Auftrag" });
    // Nor is what somebody wrote in two of five rows.
    expect(beside((order, own) => order % 5 < 2 ? `${own} für Los ${order}` : own)).toEqual({ caseColumn: "Auftrag" });
  });
  it("are none where the number is a case's own, or no order stands beside it", () => {
    const names = ["Fertigungsauftrag", "Vorgang", "Vorgangstext", "Arbeitsplatz", "Ende"];
    expect(operationRoles(names, rows((step) => String(48_211 + step)))).toBeNull();
    expect(operationRoles(names, rows((step) => String(step * 7 + 1)))).toBeNull();
    expect(operationRoles(["Kunde", ...names.slice(1)], rows())).toBeNull();
    expect(operationRoles(["Auftragsart", ...names.slice(1)], rows())).toBeNull();
    // One order for all rows says nothing of cases.
    expect(operationRoles(names, rows().map((row) => ["1", ...row.slice(1)]))).toBeNull();
    expect(operationRoles(names, rows(undefined, 2))).toBeNull();
  });
  it("have numbers nobody adds up", () => {
    for (const name of ["Vorgang", "Operation", "Opération", "AVO"]) expect(amountKind(name), name).toBeNull();
    expect(amountKind("Amount")).not.toBeNull();
    expect(shareNamed("Vorgang")).toBe(false);
  });
});

describe("round LM-C339: a customs broker's list", () => {
  it("has the declarations as cases, not the goods declared", () => {
    const STEPS = ["Lodged", "Accepted", "Released"], rows = Array.from({ length: 70 }, (_, id) => STEPS.map((step, at) => [`25DE${String(481_516_234 + id * 7919)}A${id % 10}`, ["84713000", "61091000", "94036010"][id % 3], step, when(id * 5 + at * 3)])).flat();
    for (const goods of ["Warennummer", "HS code", "Artikelnr."]) expect(guessCsvRoles(["MRN", goods, "Status", "Zeitpunkt"], rows), goods).toMatchObject({ caseColumn: "MRN", activityColumn: "Status" });
  });
});

describe("round LM-C339: an id that says who did a step once more", () => {
  const doers = [0, 1, 2, 0, 1, 2, -1], of = (values: readonly number[]) => (at: number) => values[at];
  it("is known by one id for each and each with one id", () => {
    expect(namesTheDoers("clinician id", doers.length, of([5, 3, 4, 5, 3, 4, 1]), of(doers))).toBe(true);
    expect(namesTheDoers("clinician id", doers.length, of([5, 3, 4, 5, 3, 3, 1]), of(doers))).toBe(false);
    expect(namesTheDoers("clinician id", doers.length, of([5, 3, 3, 5, 3, 3, 1]), of(doers))).toBe(false);
    expect(namesTheDoers("clinician id", doers.length, of([5, 3, 4, 6, 3, 4, 1]), of(doers))).toBe(false);
  });
  it("leaves out rows without either, and is none of something else or of one person", () => {
    expect(namesTheDoers("clinician id", doers.length, of([5, 255, 4, 5, 3, 4, 5]), of(doers))).toBe(true);
    expect(namesTheDoers("room", doers.length, of([5, 3, 4, 5, 3, 4, 1]), of(doers))).toBe(false);
    expect(namesTheDoers("clinician id", 3, of([5, 5, 5]), of([0, 0, 0]))).toBe(false);
  });
});

describe("round LM-C339: rules nobody means", () => {
  const told = (name: string, value: (number: number) => string) => {
    const traces = Array.from({ length: 200 }, (_, id) => ({ case_id: `P-${id}`, attributes: { [name]: value(id % 197) }, events: [0, 1].map((activity) => ({ activity, resource: null, timestamp: new Date(BEGIN + (id * 5 + activity) * HOUR).toISOString(), attributes: {} })) })) as unknown as Trace[];
    const { table, running } = wholly(logCasesSlices(traces, ["Filed", "Paid"]));
    return JSON.stringify(wholly(suggestedRuleSlices(traces, table, running)));
  };
  it("no two cases at one address are not asked for, of one invoice they are", () => {
    expect(told("invoice number", (number) => `INV-${10_000 + number}`)).toContain("invoice number");
    for (const name of ["ADDRESS", "Anschrift", "Phone", "E-Mail"]) expect(told(name, (number) => `${number} Oak St`), name).not.toContain(name);
  });
});

describe("round LM-C339: applications turned down", () => {
  const NAMES = ["Permit", "Filed", "Reviewed", "Approved", "Finaled", "Status"];
  const permits = (refused = "Denied", dates = (id: number) => [day(id), day(id + 9), "", ""]) => Array.from({ length: 80 }, (_, id) => id % 8 === 0 ? [`BP-${1000 + id}`, ...dates(id), refused] : [`BP-${1000 + id}`, day(id), day(id + 9), day(id + 20), day(id + 60), "Finaled"]);
  const stopped = (rows: string[][], names = NAMES) => (milestoneColumns(names, rows) as { stopped?: unknown } | null)?.stopped;
  it("end with what was said of them", () => {
    expect(stopped(permits())).toEqual({ status: "Status", values: ["Denied"] });
    expect(stopped(permits("Rejected"))).toEqual({ status: "Status", values: ["Rejected"] });
    expect(stopped(permits("Waiting"))).toBeUndefined();
  });
  it("do not where they came to the last step as the others did", () => {
    // A repair whose quote was declined is collected all the same.
    expect(stopped(permits("Declined", (id) => [day(id), day(id + 9), "", day(id + 12)]))).toBeUndefined();
    // One called off is over whatever it lacks.
    expect(stopped(permits("Cancelled", (id) => [day(id), day(id + 9), "", day(id + 12)]))).toEqual({ status: "Status", values: ["Cancelled"] });
  });
  it("do not where a date of its own says when", () => {
    const names = [...NAMES.slice(0, 5), "Rejected on", "Status"], rows = permits().map((row, id) => [...row.slice(0, 5), row[5] === "Denied" ? day(id + 11) : "", row[5]]);
    expect(milestoneColumns(names, rows)).not.toBeNull();
    expect(stopped(rows, names)).toBeUndefined();
    // Or what was decided on one: "Resolution date: Denied" is a step already.
    const grants = permits().map(([id, filed, reviewed, , paid, status], at) => [id, filed, reviewed, day(at + 20), status === "Denied" ? "Denied" : "Granted", status === "Denied" ? "" : paid, status === "Denied" ? "Denied" : "Paid"]);
    const columns = ["Application", "Application date", "Review date", "Resolution date", "Resolution", "Payment date", "Status"];
    expect(milestoneColumns(columns, grants)?.dates.some(({ outcome }) => outcome === "Resolution")).toBe(true);
    expect(stopped(grants, columns)).toBeUndefined();
  });
});

describe("round LM-C339: cases a status calls open", () => {
  const roles = { caseColumn: "Permit", activityColumn: "Activity", timestampColumn: "Time" }, END = BEGIN + 9000 * HOUR;
  afterEach(() => showStillOpen(null));
  const lines = (status: (id: number) => string, header = "Permit,Activity,Time,STATUS_CURRENT", steps = (id: number) => id % 5 ? ["Filed", "Reviewed", "Finaled"] : ["Filed", "Reviewed"]) =>
    [header, ...Array.from({ length: 50 }, (_, id) => steps(id).map((step, at) => `P${id},${step},${when(id * 9 + at * 30)},${status(id)}`)).flat()].join("\n");
  const read = (text: string): Promise<StillOpen | null> => watchedIn(new File([text], "permits.csv"), ",", roles, END), told = (id: number) => id % 5 ? "Finaled" : "In Review";
  it("still run, however long ago their last step was", async () => {
    const found = (await read(lines(told)))!;
    expect(found).toMatchObject({ stated: "STATUS_CURRENT", end: END, ids: [0, 5, 10, 15, 20, 25, 30, 35, 40, 45].map((id) => `P${id}`) });
    expect(new Set(found.until)).toEqual(new Set([null]));
    // And are told by that column, not by rows of theirs.
    showStillOpen(found);
    expect([openWords(false), openWords(true)]).toEqual(["are still open by their “STATUS_CURRENT”", "is still open by its “STATUS_CURRENT”"]);
    expect(standingWords([{ undone: 3, cases: 3, ongoing: 0 }] as never)).toBe("are still open by their “STATUS_CURRENT”");
    expect(openKey(found)).not.toBe(openKey({ ...found, stated: undefined }));
    showStillOpen({ ...found, stated: undefined });
    expect(openWords(false)).toBe("have steps in the file that nobody has done yet");
  });
  it("are none where the status is not kept up, changes, or is another thing's", async () => {
    // Open ones that have come to the last step as well.
    expect(await read(lines(told, undefined, () => ["Filed", "Reviewed", "Finaled"]))).toBeNull();
    expect(await read(lines(told, "Permit,Activity,Time,Payment status"))).toBeNull();
    let row = 0;
    expect(await read(lines((id) => row++ % 2 ? "In Review" : told(id)))).toBeNull();
    // Nor where it only begins to change further down than the first rows.
    expect(await read([...lines(told).split("\n"), ...Array.from({ length: 400 }, (_, id) => `R${id % 200},${id < 200 ? "Filed" : "Finaled"},${when(id)},Finaled`), ...Array.from({ length: 900 }, (_, id) => [`Q${id},Filed,${when(id)},In Review`, `Q${id},Reviewed,${when(id + 9)},Finaled`]).flat()].join("\n"))).toBeNull();
    // Too few of either kind.
    const ways = (of: string) => (id: number) => (id === 5) === (of === "open") ? ["Filed", "Reviewed"] : ["Filed", "Reviewed", "Finaled"];
    expect(await read(lines((id) => id === 5 ? "In Review" : "Finaled", undefined, ways("open")))).toBeNull();
    expect(await read(lines((id) => id === 5 ? "Finaled" : "In Review", undefined, ways("over")))).toBeNull();
  });
  it("say so in many words", () => {
    for (const open of ["In Review", "PENDING", "on_hold", "Awaiting documents", "In Bearbeitung", "En trámite", "Under investigation"]) expect(saysItIsOpen(open), open).toBe(true);
    for (const over of ["Finaled", "In effect", "Denied", "Closed", "Cancelled", "in Kraft", "Resolved", ""]) expect(saysItIsOpen(over), over).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import { encodingText } from "../src/components/TextEncodingNotice";
import { guessCsvRoles } from "../src/csv-column-guess";
import { encodingNote, fileInEncoding, filePick, fileWithPick, openableLogFile } from "../src/opened-log-file";
import { timeColumnRewrite } from "../src/csv-date-time";
import { csvBlob } from "../src/download";
import { incompleteRowsText } from "../src/untimed-rows";
import { likelyEncoding, pieceDecoder, readsGarbled, TWICE, ungarbled, utf8Counts } from "../src/text-encoding";

/** Text as the bytes a single-byte encoding writes. */
function written(text: string, encoding: string): Uint8Array {
  const decode = pieceDecoder(encoding), byte = new Map(Array.from({ length: 256 }, (_, code) => [decode(Uint8Array.of(code), true), code]));
  return Uint8Array.from(text, (char) => byte.get(char)!);
}
const hex = (text: string) => Uint8Array.from(text.match(/../g)!, (pair) => parseInt(pair, 16));
const table = (steps: readonly string[]) => "case;step;time\n" + steps.map((step, row) => `${1 + (row >> 1)};${step};2025-03-0${1 + row} 08:00\n`).join("");
const file = (name: string, ...parts: BlobPart[]) => new File(parts, name, { lastModified: Date.UTC(2025, 5, 1) });

const SAMPLES: [string, string[]][] = [
  ["windows-1251", ["Регистрация претензии", "Проверка документов", "Ремонт автомобиля", "Закрытие случая"]],
  ["koi8-r", ["Регистрация претензии", "Проверка документов", "Ремонт автомобиля", "Закрытие случая"]],
  ["ibm866", ["Регистрация претензии", "Проверка документов", "Ремонт автомобиля", "Закрытие случая"]],
  ["windows-1250", ["Złożenie wniosku", "Weryfikacja dokumentów", "Płatność przyjęta", "Zamknięcie zgłoszenia"]],
  ["windows-1250", ["Přijetí žádosti", "Kontrola dokumentů", "Platba přijata", "Uzavření případu"]],
  ["ibm852", ["Przyjęcie zgłoszenia", "Płatność przyjęta", "Złożenie wniosku", "Zamknięcie sprawy"]],
  ["windows-1253", ["Υποβολή αίτησης", "Έλεγχος εγγράφων", "Πληρωμή", "Κλείσιμο υπόθεσης"]],
  ["windows-1254", ["Başvuru alındı", "Belge kontrolü", "Ödeme yapıldı", "Dosya kapatıldı"]],
  ["windows-1255", ["קבלת בקשה", "בדיקת מסמכים", "אישור תשלום", "סגירת תיק"]],
  ["windows-1256", ["استلام الطلب", "مراجعة المستندات", "الموافقة على الدفع", "إغلاق الملف"]],
  ["windows-1252", ["Antrag geprüft", "Rückfrage", "Größe geändert", "Auszahlung bestätigt"]],
  ["windows-1252", ["Demande reçue", "Vérification", "Pièces complétées", "Dossier clôturé"]],
  ["windows-1252", ["Køb godkendt", "Ændret", "Afsluttet på lager", "Forespørgsel"]],
  ["windows-1252", ["Ticket “opened”", "Price: 12 €", "Waiting – customer", "Closed…"]],
  ["ibm850", ["Antrag geprüft", "Rückfrage", "Größe geändert", "Auszahlung bestätigt"]],
  ["macintosh", ["Antrag geprüft", "Rückfrage", "Größe geändert", "Auszahlung bestätigt"]],
];

describe("LM-C84: tables that are not UTF-8", () => {
  it.each(SAMPLES)("reads %s by its words", async (encoding, steps) => {
    const bytes = written(table(steps), encoding);
    expect(likelyEncoding(bytes)).toBe(encoding);
    const log = await openableLogFile(file("log.csv", bytes as BlobPart));
    expect(await log.text()).toBe(table(steps));
    expect(encodingNote(log)).toMatchObject({ encoding, picked: false });
  });

  it.each([
    ["shift_jis", "8ef395742c8f88979d92860a928d95b682f08ef382af957482af82dc82b582bd2c8fb394460a8366815b835e82f08a6d944682b782e92c8f6f89d70a", "受付,処理中\n注文を受け付けました,承認\nデータを確認する,出荷\n"],
    ["euc-jp", "bcf5c9d52cbde8cdfdc3e60ac3edcab8a4f2bcf5a4b1c9d5a4b1a4dea4b7a4bf2cbeb5c7a70aa5c7a1bca5bfa4f2b3cec7a7a4b9a4eb2cbdd0b2d90a", "受付,処理中\n注文を受け付けました,承認\nデータを確認する,出荷\n"],
    ["gb18030", "cce1bdbbc9eac7eb2cc9f3bacbcda8b9fd0abfcdbba7b8b6bfee2cb2d6bfe2b7a2bbf50ab6a9b5a5cdeab3c92ccdcbbfeeb4a6c0ed0a", "提交申请,审核通过\n客户付款,仓库发货\n订单完成,退款处理\n"],
    ["big5", "b4a3a5e6a5d3bdd02cbc66aed6b371b94c0aabc8a4e1a549b4da2caddcae77b56fb3660aad71b3e6a7b9a6a82cb068b4dab342b27a0a", "提交申請,審核通過\n客戶付款,倉庫發貨\n訂單完成,退款處理\n"],
    ["euc-kr", "c1d6b9ae20c1a2bcf62cb0e1c1a620c8aec0ce0ab9e8bcdb20c1d8baf12cb9e8bcdb20bfcfb7e10ac8afbad220bfe4c3bb2cc3b3b8ae20bfcfb7e10a", "주문 접수,결제 확인\n배송 준비,배송 완료\n환불 요청,처리 완료\n"],
  ])("reads %s, two bytes a character", (encoding, bytes, text) => {
    expect(likelyEncoding(hex(bytes))).toBe(encoding);
    expect(pieceDecoder(encoding)(hex(bytes), true)).toBe(text);
  });

  it("finds the encoding when the first megabyte is plain ASCII", async () => {
    const rows = "1;Start;2025-03-01 08:00\n".repeat(50_000), log = await openableLogFile(file("log.csv", "case;step;time\n", rows, written("2;Проверка документов;2025-03-01 09:00\n2;Ремонт автомобиля;2025-03-01 10:00\n", "windows-1251") as BlobPart));
    expect((await log.text()).endsWith("2;Проверка документов;2025-03-01 09:00\n2;Ремонт автомобиля;2025-03-01 10:00\n")).toBe(true);
  });

  it("leaves UTF-8 as it is, and reads the lines of an older file put behind it", async () => {
    const plain = file("log.csv", table(["Antrag geprüft", "Проверка", "受付", "Erledigt"])), same = await openableLogFile(plain);
    expect(same).toBe(plain);
    expect(encodingNote(same)).toBeUndefined();
    const both = await openableLogFile(file("both.csv", table(["Antrag geprüft", "Rückfrage", "Prüfung", "Geändert", "Größe", "Übergabe"]), written("9;Lösung bestätigt;2025-03-09 08:00\n", "windows-1252") as BlobPart));
    expect(await both.text()).toContain("Geändert");
    expect(await both.text()).toContain("9;Lösung bestätigt;");
    expect(encodingText(encodingNote(both)!.encoding, false)).toContain("Some lines of this file are not Unicode");
    expect(utf8Counts(new TextEncoder().encode("ä€😀"))).toEqual({ whole: 3, broken: 0 });
  });

  it("reads letters garbled before the export", async () => {
    const garble = (text: string) => new TextDecoder("windows-1252").decode(new TextEncoder().encode(text)), steps = ["Antrag geprüft", "Rückfrage – Kunde", "12 € gezahlt", "Проверка"];
    expect(ungarbled(garble(steps.join("\n")))).toBe(steps.join("\n"));
    const log = await openableLogFile(file("log.csv", garble(table(steps))));
    expect(await log.text()).toBe(table(steps));
    expect(encodingNote(log)?.encoding).toBe(TWICE);
    for (const text of ["São Paulo – SÃO “X”", "Ã is a letter", "Geprüft, 5 °C"]) expect(readsGarbled(text)).toBe(false);
  });

  it("reads the file in the encoding chosen, here and after a reload, but not the next export that is UTF-8", async () => {
    const steps = ["Uèinkovito", "Zakljuèeno"], source = file("log.csv", written(table(steps), "windows-1252") as BlobPart);
    const chosen = await openableLogFile(fileInEncoding(source, "windows-1250"));
    expect(await chosen.text()).toBe(table(["Učinkovito", "Zaključeno"]));
    expect(encodingNote(chosen)).toMatchObject({ encoding: "windows-1250", picked: true });
    const pick = filePick(fileInEncoding(source, "windows-1250"));
    expect(pick).toEqual({ encoding: "windows-1250" });
    expect(await (await openableLogFile(fileWithPick(source, pick))).text()).toBe(await chosen.text());
    const next = table(["Učinkovito", "Zaključeno"]);
    expect(await (await openableLogFile(fileWithPick(file("next.csv", next), pick))).text()).toBe(next);
  });

  it("opens PowerShell's JSON, which is UTF-16", async () => {
    const text = "\uFEFF" + JSON.stringify([{ case_id: 1, activity: "Prüfung", timestamp: "2025-03-01T08:00:00Z" }, { case_id: 1, activity: "Ende", timestamp: "2025-03-01T09:00:00Z" }]);
    const log = await openableLogFile(file("log.json", new Uint8Array(Uint16Array.from(text, (char) => char.charCodeAt(0)).buffer) as BlobPart));
    expect(await log.text()).toContain("1,Prüfung,2025-03-01T08:00:00Z");
  });
});

describe("LM-C84: CSV for Excel", () => {
  it("marks a table with letters beyond ASCII as UTF-8, and no other", async () => {
    const bytes = async (parts: string[]) => [...new Uint8Array(await csvBlob(parts).arrayBuffer())].slice(0, 4);
    expect(await bytes(["a,b\r\n", "Größe,1\r\n"])).toEqual([0xef, 0xbb, 0xbf, 97]);
    expect(await bytes(["a,b\r\n", "x,1\r\n"])).toEqual([97, 44, 98, 13]);
  });
});

describe("LM-C84: times and rows of real logs", () => {
  it("reads the running example's times, and a web server's", () => {
    const read = (values: string[]) => { const rewrite = timeColumnRewrite(values.map((value) => [value]), 0); return values.map((value) => rewrite?.convert(value)); };
    expect(read(["30-12-2010:11.02", "31-12-2010:10.06", "05-01-2011:15.12", "06-01-2011:11.18"])).toEqual(["2010-12-30T11:02:00", "2010-12-31T10:06:00", "2011-01-05T15:12:00", "2011-01-06T11:18:00"]);
    expect(read(["10/Oct/2025:13:55:36 +0200"])).toEqual(["2025-10-10T13:55:36+02:00"]);
  });

  it("says which rows are left out for an empty case or activity", () => {
    expect(incompleteRowsText(undefined)).toBeNull();
    expect(incompleteRowsText({ without_case: 0, without_activity: 0 })).toBeNull();
    expect(incompleteRowsText({ without_case: 441, without_activity: 0 }, "source", "category")).toBe("The log is without 441 rows where “source” is empty: an event needs a case and an activity. If these rows belong in the log, choose another column for the case.");
    expect(incompleteRowsText({ without_case: 0, without_activity: 1 }, "id", "step")).toBe("The log is without 1 row where “step” is empty: an event needs a case and an activity.");
  });
});

describe("LM-C84: column guesses", () => {
  it("takes no column for the step that most rows leave empty, and finds who works on a Russian claim", () => {
    const rows = Array.from({ length: 30 }, (_, row) => [String(row), String(row >> 1), `2025-03-${String(1 + (row % 28)).padStart(2, "0")}`, ["milestone", "decision", "incident"][row % 3], row % 6 ? "" : "village history research"]);
    expect(guessCsvRoles(["id", "day", "date", "category", "source"], rows).activityColumn).toBe("category");
    // A few rows share a source, no two of these days are one: still not the case.
    const early = Array.from({ length: 40 }, (_, row) => [String(row + (row > 30 ? -1 : 0)), ["milestone", "decision", "incident"][row % 3], `2025-03-${String(1 + (row % 28)).padStart(2, "0")}`, row % 4 ? "" : "village history research", row % 4 ? "" : `note ${row >> 3}`]);
    expect(guessCsvRoles(["day", "category", "date", "source", "sources"], early).caseColumn).toBe("day");
    expect(guessCsvRoles(["ID", "Событие", "Время", "Имя работника"], [["1", "Проверка", "2025-03-01", "Анна Егорова"], ["1", "Ремонт", "2025-03-02", "Илья Сидоров"], ["2", "Проверка", "2025-03-03", "Анна Егорова"]]).resourceColumn).toBe("Имя работника");
  });
});

describe("LM-C84: XES logs that are not UTF-8", () => {
  const xes = (encoding: string, step: string) => `<?xml version="1.0" encoding="${encoding}"?>\n<log>${"<trace/>".repeat(100)}<trace>${`<event><string key="concept:name" value="${step}"/></event>`.repeat(30)}</trace></log>`;
  it.each([["windows-1251", "Проверка", "windows-1251"], ["ISO-8859-1", "Prüfung", "windows-1252"], ["UTF-8", "Prüfung", "windows-1252"]])("opens one that says %s", async (said, step, encoding) => {
    const log = await openableLogFile(file("log.xes", written(xes(said, step), encoding) as BlobPart));
    expect(await log.text()).toBe(xes("UTF-8", step));
    expect(log.name).toBe("log.xes");
    expect(encodingNote(log)?.encoding).toBe(said === "UTF-8" ? encoding : undefined);
  });
  it("leaves a UTF-8 log as it is", async () => {
    const plain = file("log.xes", xes("UTF-8", "Prüfung"));
    expect(await openableLogFile(plain)).toBe(plain);
  });
});

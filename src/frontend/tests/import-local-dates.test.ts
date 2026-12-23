import { describe, expect, it } from "vitest";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { dittoColumns, dittosText, fileWithFilledDown } from "../src/csv-filled-down";
import { fileWithHandTimes, handTimesText, withYears, yearlessDate, yearlessNotes } from "../src/csv-hand-times";
import { datedNotes } from "../src/csv-notes";
import { fileWithOldDates, oldDate, oldDateColumns, oldDatesText } from "../src/csv-old-dates";
import { writtenChanges } from "../src/csv-written-changes";
import { localDates, persianDate, persianDay } from "../src/local-dates";
import { looseTimeText } from "../src/loose-times";

const file = (text: string, name = "log.csv", lastModified = Date.UTC(2025, 5, 1)) => new File([text], name, { type: "text/csv", lastModified });
type Read = (file: File, sample: string, truncated: boolean) => Promise<File | null>;
const through = async (read: Read, text: string, ...more: [string?, number?]) => read(file(text, ...more), text, false);
const lines = async (made: File | null) => (await made!.text()).trimEnd().split("\n");

describe("dates as each country writes them (round LM-C131)", () => {
  // The browser's own spellings, each day of it read back.
  const times = Array.from({ length: 60 }, (_, at) => new Date(Date.UTC(2025, 0, 3 + at * 5 + at % 3, (at * 7) % 24, (at * 13) % 60)));
  it.each(["ru-RU", "uk-UA", "tr-TR", "cs-CZ", "sk-SK", "hu-HU", "ro-RO", "bg-BG", "el-GR", "hr-HR", "sr-RS", "sl-SI", "fi-FI", "et-EE", "lv-LV", "lt-LT", "he-IL", "ar-EG", "fa-IR", "hi-IN", "th-TH", "vi-VN", "id-ID", "ja-JP", "zh-CN", "zh-TW", "ko-KR", "it-IT", "pl-PL", "pt-BR", "fr-CA", "sv-SE", "da-DK"])("reads the medium and the full dates of %s", (tag) => {
    for (const style of ["medium", "full"] as const) {
      const written = times.map((time) => new Intl.DateTimeFormat(tag, { dateStyle: style, timeStyle: "short", timeZone: "UTC" }).format(time)), read = localDates(written);
      // Those another reader knows ("2025年1月3日 08:12") need no letters of a language.
      if (!read) { expect(written.every((value) => looseTimeText(value, true))).toBe(true); continue; }
      expect(written.map((value) => read.read(value))).toEqual(times.map((time) => `${time.toISOString().slice(0, 16).replace("T", " ")}:00`));
    }
  });

  it("writes such a column plainly and says so", async () => {
    const made = await through(fileWithOldDates, "Заявка;Этап;Изменено\n1;Создана;3 мар. 2025 г., 08:12:07\n1;Закрыта;12 мая 2025 г., 17:40:00\n2;Создана;31 дек. 2024 г., 09:00:00\n");
    expect(await lines(made)).toEqual(["Заявка;Этап;Изменено", "1;Создана;2025-03-03 08:12:07", "1;Закрыта;2025-05-12 17:40:00", "2;Создана;2024-12-31 09:00:00"]);
    expect(oldDatesText(made)).toBe("“Изменено” holds dates as they are written in Russian: “3 мар. 2025 г., 08:12:07” is read as 2025-03-03 08:12:07.");
    const greek = [["3/3/2025, 8:12 μ.μ."], ["13/3/2025, 12:05 π.μ."], ["14/3/2025, 12:05 μ.μ."]], [column] = oldDateColumns(["Ώρα"], greek);
    expect(greek.map(([value]) => oldDate(value, column.kind, column.local))).toEqual(["2025-03-03 20:12:00", "2025-03-13 00:05:00", "2025-03-14 12:05:00"]);
  });

  it("leaves names, numbers and dates others read alone", () => {
    const kinds = (values: string[]) => oldDateColumns(["Text"], values.map((value) => [value]));
    expect(kinds(["Meyer 2025 12", "Schulz 2024 11", "Wolf 2023 10"])).toEqual([]);
    expect(kinds(["Order 17 of 3 Mar 2025", "Order 18 of 4 Mar 2025", "Order 19 of 5 Mar 2025"])).toEqual([]);
    expect(kinds(["3 Mar 2025 08:12", "4 Mar 2025 08:12", "5 Mar 2025 08:12"])).toEqual([]);
    expect(kinds(["31 фев. 2025 г.", "32 мар. 2025 г.", "30 фев. 2025 г."])).toEqual([]);
    expect(kinds(["1403-1", "1403-2", "1404-1"])).toEqual([]);
  });

  it("reads the Persian calendar", () => {
    const persian = new Intl.DateTimeFormat("en-u-ca-persian-nu-latn", { year: "numeric", month: "numeric", day: "numeric", timeZone: "UTC" });
    for (let day = Date.UTC(1995, 0, 1); day < Date.UTC(2040, 0, 1); day += 5 * 86_400_000) {
      const parts = persian.formatToParts(day), of = (type: string) => Number(parts.find((part) => part.type === type)!.value), ours = new Date(day);
      expect(persianDay(of("year"), of("month"), of("day"))).toEqual([ours.getUTCFullYear(), ours.getUTCMonth() + 1, ours.getUTCDate()]);
    }
    expect([persianDate("1403/12/30 08:12"), persianDate("1404/12/30"), persianDate("1403/13/01")]).toEqual(["2025-03-20 08:12", null, null]);
    expect(guessedCsvRoles(["شماره درخواست", "مرحله", "تاریخ", "کارشناس"], [["1", "ثبت", "2025-03-03", "A B"], ["1", "تایید", "2025-03-04", "C D"], ["2", "ثبت", "2025-03-03", "A B"], ["2", "تایید", "2025-03-05", "C D"]]).resourceColumn).toBe("کارشناس");
  });

  it("reads a dot after the year and a comma before the clock", () => {
    expect([looseTimeText("3. 1. 2025, 0:05", true), looseTimeText("3.01.2025. 08:12", true)]).toEqual(["2025-01-03T00:05:00", "2025-01-03T08:12:00"]);
  });
});

describe("sheets kept by hand (round LM-C131)", () => {
  it("reads ditto marks as the value above them", async () => {
    const made = await through(fileWithFilledDown, 'Job,Step,Date,By\nJ1,Booked,03/03/2025,Ann\n"""",Cleaned,"""",Tom\n〃,Tested,04/03/2025,do.\nJ2,Booked,"""",Ann\ndto.,Tested,05/03/2025,Ann\n');
    expect(await lines(made)).toEqual(["Job,Step,Date,By", "J1,Booked,03/03/2025,Ann", "J1,Cleaned,03/03/2025,Tom", "J1,Tested,04/03/2025,Tom", "J2,Booked,04/03/2025,Ann", "J2,Tested,05/03/2025,Ann"]);
    expect(dittosText(made)).toBe("The ditto marks in “Job”, “Date” and “By” are read as the value above them.");
    // A column of one word that means more, and marks with nothing above.
    expect(dittoColumns(["Task"], [["do"], ["do"], ["buy"]])).toEqual([]);
  });

  it("gives the days within a cell their year", async () => {
    const made = await through(fileWithHandTimes, "Order;History;Entered\n1;Packed 30.12. 08:34, Shipped 04.01. 11:03;30.12.2024\n2;Packed 05.03. 08:34, Shipped 06.03. 10:00;05.03.2025\n3;Packed 07.03. 08:34;07.03.2025\n");
    expect(await lines(made)).toEqual(["Order;History;Entered", "1;Packed 2024-12-30 08:34, Shipped 2025-01-04 11:03;30.12.2024", "2;Packed 2025-03-05 08:34, Shipped 2025-03-06 10:00;05.03.2025", "3;Packed 2025-03-07 08:34;07.03.2025"]);
    expect(handTimesText(made)).toBe("The dates in “History” name no year: the one of the other date in the row is taken, and a date that goes back by half a year or more from the one before it is in the next.");
    expect(yearlessNotes(["Note"], [["Version 3.4. and 5.6. of it"], ["see 1.2."], ["none"]])).toEqual([]);
  });

  it("reads steps with their times one after another", () => {
    expect(datedNotes("Packed: Mar 3, 2025 8:34 AM | Shipped: Mar 4, 2025 1:30 PM").map(({ text, date }) => [text, date])).toEqual([["Packed", "Mar 3, 2025 8:34 AM"], ["Shipped", "Mar 4, 2025 1:30 PM"]]);
    expect(datedNotes("Packed 03.03.2025 08:34, Shipped 04.03.2025 13:30").map(({ text }) => text)).toEqual(["Packed", "Shipped"]);
    expect(yearlessDate("Mar 3")).toMatchObject({ month: 3, day: 3 });
  });

  it("puts a list of last autumn that was saved in January in the year before", () => {
    const read = withYears([["30.09."], ["12.11."], ["20.12."]], [0], true, null, Date.UTC(2026, 0, 9));
    expect(read.map(([day]) => day)).toEqual(["2025-09-30", "2025-11-12", "2025-12-20"]);
  });

  it("does not take a count of pieces for a change of a field", () => {
    const rows = Array.from({ length: 12 }, (_, at) => [String(at >> 1), at % 2 ? `Stock levels reduced: Mug (#${at}) ${40 + at}→${39 + at}` : "Order status changed from Processing to Completed."]);
    expect(writtenChanges(["order_id", "note"], rows.map((row, at) => at % 2 ? row : [row[0], "Payment taken"]))).toBeNull();
    expect(writtenChanges(["order_id", "note"], rows)).toMatchObject({ kind: "within" });
  });
});

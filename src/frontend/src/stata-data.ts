// Round LM-C370: Stata's files (.dta), of version 8 (2003) and later.
//
// Registers and studies of hospitals come as such: a code for each step with its word beside it, times as milliseconds since 1960. The layout is
// the one Stata describes itself ("help dta"): until version 12 one part after the other, since 13 in tags with a list of where each begins.
import { type DataColumn, type DataTable, STATA_START, clockText, dayText, looseText, numberText, timesOrDays } from "./data-tables";
import { singleText } from "./access-file";

const DAMAGED = "this Stata file is damaged or ends in the middle. Save it in Stata once more, or write it there with “export delimited”, and open that file.";
const DAY = 86_400_000;
const TEXT = 2045, LONG_TEXT = 32768, DOUBLE = 65526, FLOAT = 65527, LONG = 65528, INT = 65529, BYTE = 65530;
const SIZE: Record<number, number> = { [LONG_TEXT]: 8, [DOUBLE]: 8, [FLOAT]: 4, [LONG]: 4, [INT]: 2, [BYTE]: 1 };

export const isStataHead = (bytes: Uint8Array): boolean => String.fromCharCode(...bytes.subarray(0, 11)) === "<stata_dta>";

export function stataTable(bytes: Uint8Array, name: string): DataTable {
  try { return read(bytes, name); } catch (cause) { if (cause instanceof RangeError) throw new Error(DAMAGED); throw cause; }
}

function read(bytes: Uint8Array, name: string): DataTable {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length), latin = new TextDecoder("latin1"), tagged = isStataHead(bytes);
  const version = tagged ? Number(/<release>(\d+)</.exec(latin.decode(bytes.subarray(0, 64)))?.[1]) : bytes[0];
  if (!(tagged ? version >= 117 && version <= 121 : version >= 113 && version <= 115)) throw new Error(!tagged && version >= 102 && version < 113 ? "this file is of a Stata from before 2003, which cannot be opened. Save it in Stata once more, or write it there with “export delimited”, and open that file." : DAMAGED);
  const western = new TextDecoder("windows-1252"), decode = looseText((piece) => western.decode(piece));
  const text = (from: number, most: number) => { const end = bytes.subarray(from, from + most).indexOf(0); return decode(bytes.subarray(from, from + (end < 0 ? most : end))); };
  let little: boolean, count: number, rows: number, data: number, strings = 0, words: number, types: number[];
  let names: number, formats: number, labels: number, nameSize = 33, formatSize = 49, labelSize = 33;
  if (tagged) {
    const head = latin.decode(bytes.subarray(0, 400)), tag = (what: string) => head.indexOf(`<${what}>`) + what.length + 2;
    little = head.startsWith("LSF", tag("byteorder"));
    count = version >= 119 && version !== 120 ? view.getUint32(tag("K"), little) : view.getUint16(tag("K"), little);
    rows = version === 117 ? view.getUint32(tag("N"), little) : Number(view.getBigUint64(tag("N"), little));
    if (version >= 118) { nameSize = labelSize = 129; formatSize = 57; }
    // The label and the time of saving come before it, and may hold any letter.
    const map = latin.decode(bytes.subarray(0, 2000)).indexOf("</header><map>") + 14, begins = (part: number, what: string) => Number(view.getBigUint64(map + part * 8, little)) + what.length + 2;
    if (map < 14) throw new Error(DAMAGED);
    const kinds = begins(2, "variable_types");
    types = Array.from({ length: count }, (_, index) => view.getUint16(kinds + index * 2, little));
    names = begins(3, "varnames"); formats = begins(5, "formats"); labels = begins(6, "value_label_names"); data = begins(9, "data"); strings = begins(10, "strls"); words = begins(11, "value_labels");
  } else {
    little = bytes[1] === 2; count = view.getUint16(4, little); rows = view.getUint32(6, little);
    types = Array.from(bytes.subarray(109, 109 + count), (kind) => kind <= 244 ? kind : 65781 - kind);
    if (version === 113) formatSize = 12;
    names = 109 + count; formats = names + 33 * count + 2 * (count + 1); labels = formats + formatSize * count;
    data = labels + (33 + 81) * count;
    // Notes of the program's own.
    for (;;) { const kind = bytes[data], size = view.getUint32(data + 1, little); data += 5; if (!kind && !size) break; data += size; if (data > bytes.length) throw new Error(DAMAGED); }
    words = 0;
  }
  const offsets: number[] = [];
  const wide = types.reduce((at, kind) => { offsets.push(at); const size = kind <= TEXT ? kind : SIZE[kind]; if (!size) throw new Error(DAMAGED); return at + size; }, 0);
  if (data + rows * wide > bytes.length) throw new Error(DAMAGED);
  if (!tagged) words = data + rows * wide;

  // The words of the codes, by the name of their list.
  const lists = new Map<string, Map<number, string>>();
  for (let at = words; at + 8 < bytes.length;) {
    if (tagged) { if (latin.decode(bytes.subarray(at, at + 5)) !== "<lbl>") break; at += 5; }
    const size = view.getInt32(at, little), called = text(at + 4, labelSize), from = at + 4 + labelSize + 3, each = view.getInt32(from, little), own = new Map<number, string>();
    if (from + 8 + each * 8 > bytes.length) break;
    for (let index = 0; index < each; index++) own.set(view.getInt32(from + 8 + (each + index) * 4, little), text(from + 8 + each * 8 + view.getInt32(from + 8 + index * 4, little), 32_000));
    lists.set(called, own);
    at = from + size + (tagged ? 6 : 0);
  }
  // Long texts stand by themselves, each under the column and row that had it first.
  const long = new Map<string, string>();
  if (strings) for (let at = strings; latin.decode(bytes.subarray(at, at + 3)) === "GSO";) {
    const row = version === 117 ? view.getUint32(at + 7, little) : Number(view.getBigUint64(at + 7, little)), next = at + (version === 117 ? 11 : 15), size = view.getUint32(next + 1, little);
    if (bytes[next] === 130) long.set(`${view.getUint32(at + 3, little)},${row}`, decode(bytes.subarray(next + 5, next + 5 + size - 1)));
    at = next + 5 + size;
  }
  const columns = types.map((kind, index): DataColumn => ({ name: text(names + index * nameSize, nameSize), at: shown(kind, offsets[index], text(formats + index * formatSize, formatSize), lists.get(text(labels + index * labelSize, labelSize))) }));
  return { name, rows, columns, skipped: [] };

  function shown(kind: number, offset: number, format: string, own: Map<number, string> | undefined): (row: number) => string {
    const place = (row: number) => data + row * wide + offset;
    if (kind <= TEXT) return (row) => text(place(row), kind);
    if (kind === LONG_TEXT) return (row) => {
      // Two numbers in eight bytes: the column in four, two or three of them.
      const from = place(row), first = version === 117 ? 4 : version === 118 || version === 120 ? 2 : 3, part = (at: number, size: number) => { let value = 0; for (let byte = 0; byte < size; byte++) value = value * 256 + bytes[little ? at + size - 1 - byte : at + byte]; return value; };
      return long.get(`${part(from, first)},${part(from + first, 8 - first)}`) ?? "";
    };
    // The greatest numbers of each kind stand for none.
    const number = (row: number): number | null => {
      const at = place(row);
      switch (kind) {
        case BYTE: { const value = view.getInt8(at); return value > 100 ? null : value; }
        case INT: { const value = view.getInt16(at, little); return value > 32_740 ? null : value; }
        case LONG: { const value = view.getInt32(at, little); return value > 2_147_483_620 ? null : value; }
        case FLOAT: { const value = view.getFloat32(at, little); return value > 1.7014e38 || Number.isNaN(value) ? null : value; }
        default: { const value = view.getFloat64(at, little); return value > 8.9884e307 || Number.isNaN(value) ? null : value; }
      }
    };
    const count = (write: (value: number) => string) => (row: number) => { const value = number(row); return value === null ? "" : write(value); };
    const unit = /^%-?(?:t([cCdwmqhy])|d)/.exec(format);
    if (unit) switch (unit[1] ?? "d") {
      case "d": return count((value) => dayText(value + STATA_START / DAY));
      case "c": case "C": {
        // Times of a day alone are kept as those of 1 January 1960.
        let clocks = true;
        for (let row = 0; clocks && row < rows; row++) { const value = number(row); if (value !== null && (value < 0 || value >= DAY)) clocks = false; }
        return clocks ? count((value) => clockText(value / 1000)) : timesOrDays((row) => { const value = number(row); return value === null ? null : value + STATA_START; }, rows);
      }
      case "m": return count((value) => `${1960 + Math.floor(value / 12)}-${String((value % 12 + 12) % 12 + 1).padStart(2, "0")}`);
      case "q": return count((value) => `${1960 + Math.floor(value / 4)}-Q${(value % 4 + 4) % 4 + 1}`);
      case "y": return count(String);
    }
    return count((value) => own?.get(value) ?? (kind === FLOAT ? singleText(value) : numberText(value)));
  }
}

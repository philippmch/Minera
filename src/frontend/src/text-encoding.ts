/**
 * Round LM-C84: which encoding a text that is not UTF-8 is written in. Excel's "CSV" saves the code page of the
 * country it runs in, so only Western files read right as Windows-1252: a Russian log opened with "Ïðîâåðêà" for
 * every "Проверка". Each encoding's reading of the file's own words is weighed by how its languages are spelled.
 */

/** One encoding a table can be read in: the name decoders know it by, and the one shown. */
export interface TextEncoding { id: string; label: string; }

export const TEXT_ENCODINGS: readonly TextEncoding[] = [
  { id: "utf-8", label: "Unicode (UTF-8)" },
  { id: "windows-1252", label: "Western European (Windows-1252)" },
  { id: "windows-1250", label: "Central European (Windows-1250)" },
  { id: "windows-1251", label: "Cyrillic (Windows-1251)" },
  { id: "windows-1253", label: "Greek (Windows-1253)" },
  { id: "windows-1254", label: "Turkish (Windows-1254)" },
  { id: "windows-1255", label: "Hebrew (Windows-1255)" },
  { id: "windows-1256", label: "Arabic (Windows-1256)" },
  { id: "windows-1257", label: "Baltic (Windows-1257)" },
  { id: "windows-874", label: "Thai (Windows-874)" },
  { id: "shift_jis", label: "Japanese (Shift JIS)" },
  { id: "euc-jp", label: "Japanese (EUC-JP)" },
  { id: "gb18030", label: "Simplified Chinese (GB 18030)" },
  { id: "big5", label: "Traditional Chinese (Big5)" },
  { id: "euc-kr", label: "Korean (EUC-KR)" },
  { id: "iso-8859-2", label: "Central European (ISO 8859-2)" },
  { id: "koi8-r", label: "Cyrillic (KOI8-R)" },
  { id: "ibm850", label: "Western European (DOS)" },
  { id: "ibm852", label: "Central European (DOS)" },
  { id: "ibm866", label: "Cyrillic (DOS)" },
  { id: "macintosh", label: "Western European (Mac)" },
];

/** UTF-8 read as Windows-1252 and saved again ("AktivitÃ¤t"). */
export const TWICE = "utf-8-twice";

export const encodingLabel = (id: string): string =>
  id === "utf-16le" || id === "utf-16be" ? "Unicode (UTF-16)" : TEXT_ENCODINGS.find((encoding) => encoding.id === id)?.label ?? id;

const picks = new WeakMap<File, string>();
/** The encoding a file is set to be read in, if one was chosen. */
export const encodingPick = (file: File): string | undefined => picks.get(file);
/** Sets a copy of `file` to be read as `file` is. */
export function keepEncodingPick(from: File, to: File, encoding = picks.get(from)): File {
  if (encoding !== undefined) picks.set(to, encoding);
  return to;
}

/** The upper halves of the DOS code pages Excel's "CSV (MS-DOS)" writes, which browsers do not know. */
const DOS_LETTERS: Record<string, string> = {
  ibm850: "ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜø£Ø×ƒáíóúñÑªº¿®¬½¼¡«»░▒▓│┤ÁÂÀ©╣║╗╝¢¥┐└┴┬├─┼ãÃ╚╔╩╦╠═╬¤ðÐÊËÈıÍÎÏ┘┌█▄¦Ì▀ÓßÔÒõÕµþÞÚÛÙýÝ¯´\u00ad±‗¾¶§÷¸°¨·¹³²■\u00a0",
  ibm852: "ÇüéâäůćçłëŐőîŹÄĆÉĹĺôöĽľŚśÖÜŤťŁ×čáíóúĄąŽžĘę¬źČş«»░▒▓│┤ÁÂĚŞ╣║╗╝Żż┐└┴┬├─┼Ăă╚╔╩╦╠═╬¤đĐĎËďŇÍÎě┘┌█▄ŢŮ▀ÓßÔŃńňŠšŔÚŕŰýÝţ´\u00ad˝˛ˇ˘§÷¸°¨˙űŘř■\u00a0",
};

/** The bytes Windows-1252 writes beyond Latin-1, to turn text read with it back into its bytes. */
let western: Map<string, number> | null = null;
function westernBytes(): Map<string, number> {
  if (!western) {
    const all = new TextDecoder("windows-1252").decode(Uint8Array.from({ length: 256 }, (_, byte) => byte));
    western = new Map([...all].map((char, byte) => [char, byte]));
  }
  return western;
}

/** A run of characters that may be one UTF-8 character read as two or three of Windows-1252. */
const GARBLED = /[\u00c2-\u00f4][\u0080-\u00bf\u0152\u0153\u0160\u0161\u0178\u017d\u017e\u0192\u02c6\u02dc\u2013-\u203a\u20ac\u2122]+/g;

/** "AktivitÃ¤t" as "Aktivität": each run that is UTF-8 read as Windows-1252 read right, the rest as it stands. */
export function ungarbled(text: string): string {
  const bytes = westernBytes(), utf8 = new TextDecoder("utf-8", { fatal: true });
  return text.replace(/[\u00c2-\u00f4\u0080-\u00bf\u0152\u0153\u0160\u0161\u0178\u017d\u017e\u0192\u02c6\u02dc\u2013-\u203a\u20ac\u2122]{2,}/g, (run) => {
    try { return utf8.decode(Uint8Array.from(run, (char) => bytes.get(char) ?? 0xff)); } catch { return run; }
  });
}

/** Whether UTF-8 text was read as Windows-1252 before it was saved: nearly every accented place in it says so. */
export function readsGarbled(text: string): boolean {
  const runs = text.match(GARBLED) ?? [];
  if (!runs.length) return false;
  const right = ungarbled(text), left = (value: string) => value.match(/[\u0080-\uffff]/g)?.length ?? 0;
  // What is read right makes fewer characters; text that only holds "Ã" somewhere stays as it is.
  return (right.match(GARBLED)?.length ?? 0) <= runs.length * 0.05 && left(right) <= left(text) * 0.62;
}

/** Splits a file's text into decoded pieces; `stream` keeps a character cut at the end of a piece for the next one. */
export function pieceDecoder(encoding: string): (bytes: Uint8Array, last: boolean) => string {
  const table = DOS_LETTERS[encoding];
  if (table) {
    const half = new TextDecoder("latin1");
    // Latin-1's names in a browser are Windows-1252: its upper half is told by its bytes, not by its characters.
    return (bytes) => {
      let text = "", from = 0;
      for (let i = 0; i < bytes.length; i++) if (bytes[i] >= 0x80) {
        if (i > from) text += half.decode(bytes.subarray(from, i));
        text += table[bytes[i] - 0x80];
        from = i + 1;
      }
      return from === 0 ? half.decode(bytes) : text + half.decode(bytes.subarray(from));
    };
  }
  if (encoding === TWICE) {
    const utf8 = new TextDecoder("utf-8");
    let kept = "";
    return (bytes, last) => {
      const text = kept + utf8.decode(bytes, { stream: !last });
      // A character may be cut between two pieces: whole lines only.
      const end = last ? text.length : text.lastIndexOf("\n") + 1;
      kept = text.slice(end);
      return ungarbled(text.slice(0, end));
    };
  }
  if (encoding === "utf-8") {
    // Two files put together ("copy old.csv+new.csv") can hold lines of both kinds.
    const strict = new TextDecoder("utf-8", { fatal: true }), loose = new TextDecoder("utf-8"), old = new TextDecoder("windows-1252");
    let kept = new Uint8Array(0);
    return (piece, last) => {
      let bytes = piece;
      if (kept.length) { bytes = new Uint8Array(kept.length + piece.length); bytes.set(kept); bytes.set(piece, kept.length); }
      const end = last ? bytes.length : bytes.lastIndexOf(10) + 1;
      kept = bytes.slice(end);
      const whole = bytes.subarray(0, end);
      try { return strict.decode(whole); } catch { /* line by line */ }
      let text = "";
      for (let at = 0; at < whole.length;) {
        const stop = whole.indexOf(10, at), line = whole.subarray(at, stop < 0 ? whole.length : stop + 1);
        at += line.length;
        try { text += strict.decode(line); } catch { const counts = utf8Counts(line); text += counts.whole ? loose.decode(line) : old.decode(line); }
      }
      return text;
    };
  }
  const decoder = new TextDecoder(encoding);
  return (bytes, last) => decoder.decode(bytes, { stream: !last });
}

/** How many characters of several bytes are whole in UTF-8, and how many bytes belong to none. */
export function utf8Counts(bytes: Uint8Array): { whole: number; broken: number } {
  let whole = 0, broken = 0;
  for (let i = 0; i < bytes.length; i++) {
    const byte = bytes[i];
    if (byte < 0x80) continue;
    const more = byte >= 0xc2 && byte < 0xe0 ? 1 : byte >= 0xe0 && byte < 0xf0 ? 2 : byte >= 0xf0 && byte < 0xf5 ? 3 : 0;
    let got = 0;
    while (got < more && (bytes[i + got + 1] & 0xc0) === 0x80) got++;
    if (more && got === more) whole++;
    else if (i + got + 1 < bytes.length) broken++;
    i += got;
  }
  return { whole, broken };
}

/** A language's own letters, the most frequent first, and the encodings its files come in. */
interface Spelling { encodings: readonly string[]; letters: string; script?: RegExp; }
const WEST = ["windows-1252", "ibm850", "macintosh"], EAST = ["windows-1250", "ibm852", "iso-8859-2"], RUSSIAN = ["windows-1251", "koi8-r", "ibm866"];
const CYRILLIC = /\p{Script=Cyrillic}/u;
const SPELLINGS: readonly Spelling[] = [
  { encodings: WEST, letters: "üäößé" }, // German
  { encodings: WEST, letters: "éèàêçûîïôùâœë" }, // French
  { encodings: WEST, letters: "óñáíéúü" }, // Spanish
  { encodings: WEST, letters: "èàùìòé" }, // Italian
  { encodings: WEST, letters: "ãçáêéíúõâóôàü" }, // Portuguese
  { encodings: WEST, letters: "ëïéöüèó" }, // Dutch
  { encodings: WEST, letters: "àóèïíçúòéü" }, // Catalan
  { encodings: WEST, letters: "äåöé" }, // Swedish, Finnish
  { encodings: WEST, letters: "øåæéòô" }, // Danish, Norwegian
  { encodings: WEST, letters: "ðíáóöúþæýé" }, // Icelandic
  { encodings: EAST, letters: "łąęśżćńóź" }, // Polish
  { encodings: EAST, letters: "íáěžéščřýůúňďťó" }, // Czech
  { encodings: EAST, letters: "áíéťščžýúľóňďôäĺŕ" }, // Slovak
  { encodings: EAST, letters: "áéóöíőüúű" }, // Hungarian
  { encodings: EAST, letters: "ščžćđ" }, // Croatian, Slovenian, Serbian
  { encodings: EAST, letters: "ăîţşâ" }, // Romanian
  { encodings: ["windows-1254"], letters: "ıçğüşöiâ" }, // Turkish: its capital "İ" is an "i" here
  { encodings: ["windows-1257"], letters: "ųšėžįąčūę" }, // Lithuanian
  { encodings: ["windows-1257"], letters: "āīēšūņļžķģč" }, // Latvian
  { encodings: ["windows-1257"], letters: "äõüöšž" }, // Estonian
  { encodings: RUSSIAN, letters: "оеаинтсрвлкмдпуяызьбгчйхжшюцщэфъё", script: CYRILLIC },
  { encodings: ["windows-1251"], letters: "аоніетивсрлкудпямьбзгйчцхжшєюїщфґ", script: CYRILLIC }, // Ukrainian
  { encodings: ["windows-1251"], letters: "аеиотнрсвлдпкмзбъугяйчцжшхфщюьјњљћђџќѓѕ", script: CYRILLIC }, // Bulgarian, Serbian, Macedonian
  { encodings: ["windows-1251"], letters: "анілякесрыпьдцзотмвубэчўгшйжюхфё", script: CYRILLIC }, // Belarusian
  { encodings: ["windows-1253"], letters: "αειοτνσκρηπμλςάίέυδγόθήωχφύβώζξψϊϋΐΰ", script: /\p{Script=Greek}/u },
  { encodings: ["windows-1255"], letters: "יוהלתרמאשנבדםעחקפסטכגצןזךףץ", script: /\p{Script=Hebrew}/u },
  { encodings: ["windows-1256"], letters: "اليرمتةنودبسحعكهفقشجأصخطإضغزذثءئىآؤظـپچگژ", script: /\p{Script=Arabic}/u },
  { encodings: ["windows-874"], letters: "านร่กอเี้ัลมสงิดวหยื์บไปตทคจุใู็ขผแชถซะโพธำณึฟฤษญภศฮฉๆฐฎฏฌฆฑฒ", script: /\p{Script=Thai}/u },
];

/** Signs that stand in tables beside words in any language. */
const SIGNS = new Set("€“”„‚‘’‹›–—…°§«»¿¡®©™·•²³±µªº№\u00a0´×");
const FLOOR = Math.log(5e-4), SIGN = Math.log(0.18), WESTERN_LETTERS = "éèàêçûîïôùâœëæüäößóñáíúìòãõøåðþý", MIXED = Math.log(1 / 80);

const odds = SPELLINGS.map(({ letters }) => {
  const weights = [...letters].map((_, rank) => 1 / (rank + 2)), sum = weights.reduce((a, b) => a + b, 0);
  return new Map([...letters].map((letter, rank) => [letter, Math.log(weights[rank] / sum)]));
});

const isLetter = (char: string) => /[\p{L}\p{M}]/u.test(char), isLower = (char: string) => char !== char.toUpperCase(), isUpper = (char: string) => char !== char.toLowerCase();

/** How well a word reads in a language, summed over its letters beyond ASCII; `mixed` allows any Western letter. */
function wordFit(chars: readonly string[], letters: ReadonlyMap<string, number>, script: RegExp | undefined, mixed: ReadonlySet<string> | null): number {
  let sum = 0;
  const capitals = !chars.some((char) => isLetter(char) && isLower(char) && char !== "ß");
  chars.forEach((char, at) => {
    if (char < "\u0080") return;
    const before = chars[at - 1], after = chars[at + 1];
    if (!isLetter(char)) { sum += SIGNS.has(char) && !(before && after && isLetter(before) && isLetter(after) && char !== "’" && char !== "\u00a0" && char !== "–") ? SIGN : 2 * FLOOR; return; }
    const lower = char === "İ" ? "i" : char.toLowerCase();
    let fit = letters.get(lower) ?? (mixed?.has(lower) ? MIXED : FLOOR);
    if (mixed) fit = Math.min(fit, MIXED);
    // A capital inside a word, or a letter of another alphabet beside one of this.
    if (isUpper(char) && !capitals && before && isLetter(before)) fit += FLOOR / 2;
    if (script) { if ([before, after].some((next) => next && /[A-Za-z]/.test(next))) fit += FLOOR / 2; }
    else if (isUpper(char) && !capitals) fit -= 0.7;
    sum += fit;
  });
  return sum;
}

/** The pairs of bytes of each East Asian encoding: whether a pair is a character of everyday text there. */
const PAIRS: readonly { id: string; everyday: (lead: number, trail: number) => boolean; single?: (byte: number) => boolean; needs?: (lead: number, trail: number) => boolean }[] = [
  { id: "shift_jis", everyday: (a, b) => a === 0x82 && b >= 0x4f || a === 0x83 && b <= 0x96 || a === 0x81 || a >= 0x88 && a <= 0x97, single: (byte) => byte >= 0xa1 && byte <= 0xdf },
  { id: "euc-jp", everyday: (a) => a === 0xa4 || a === 0xa5 || a === 0xa1 || a === 0xa3 || a >= 0xb0 && a <= 0xcf, needs: (a) => a === 0xa4 || a === 0xa5 },
  { id: "euc-kr", everyday: (a, b) => b >= 0xa1 && (a >= 0xb0 && a <= 0xc8 || a === 0xa1 || a === 0xa3) },
  { id: "gb18030", everyday: (a, b) => b >= 0xa1 && (a >= 0xb0 && a <= 0xd7 || a === 0xa1 || a === 0xa3) },
  { id: "big5", everyday: (a) => a >= 0xa4 && a <= 0xc6 || a >= 0xa1 && a <= 0xa3 },
];

/** How well the bytes read as pairs, per byte beyond ASCII as `wordFit` counts, or null where they do not. */
function pairFit(cells: readonly Uint8Array[], pairs: (typeof PAIRS)[number]): number | null {
  const strict = new TextDecoder(pairs.id, { fatal: true });
  let broken = 0, common = 0, all = 0, needed = 0, high = 0;
  for (const cell of cells) {
    try { strict.decode(cell); } catch { if (++broken > cells.length * 0.02) return null; continue; }
    for (let i = 0; i < cell.length; i++) {
      if (cell[i] < 0x80) continue;
      high++;
      if (pairs.single?.(cell[i])) { all++; common += 0.4; continue; }
      const lead = cell[i], trail = cell[++i];
      // Round LM-C223: also where the second byte is one of ASCII ("ライン"): counted as none, a factory's list in Shift JIS read worse than as Russian.
      high++;
      all++;
      if (pairs.everyday(lead, trail)) common++;
      if (pairs.needs?.(lead, trail)) needed++;
    }
  }
  if (!all || pairs.needs && needed < all * 0.08) return null;
  const share = common / all;
  // One of about 2,500 everyday characters, two bytes each; Hangul is a smaller set of its own.
  return (share * Math.log(1 / (pairs.id === "euc-kr" ? 700 : 2500)) + (1 - share) * 4 * FLOOR) * all / high;
}

const isWordByte = (byte: number) => byte >= 0x80 || byte >= 0x41 && byte <= 0x5a || byte >= 0x61 && byte <= 0x7a;

/** The distinct words with a byte beyond ASCII, and the distinct cells they stand in, up to a few thousand. */
function foreignWords(bytes: Uint8Array): { words: Uint8Array[]; cells: Uint8Array[] } {
  const words = new Map<string, Uint8Array>(), cells = new Map<string, Uint8Array>();
  const key = (part: Uint8Array) => String.fromCharCode(...part.subarray(0, 200));
  for (let i = 0; i < bytes.length && words.size < 3000; i++) {
    if (bytes[i] < 0x80) continue;
    let from = i, to = i + 1;
    while (from > 0 && isWordByte(bytes[from - 1]) && i - from < 200) from--;
    while (to < bytes.length && isWordByte(bytes[to]) && to - i < 200) to++;
    const word = bytes.subarray(from, to);
    words.set(key(word), word);
    // Pairs of bytes may hold any ASCII byte from "@" on: up to the end of the cell (a delimiter, a quote or a line's end).
    let start = i, end = i + 1;
    const stops = (byte: number) => byte < 0x30 && byte !== 0x20 || byte === 0x3b || byte === 0x7c && bytes[end - 1] < 0x80;
    while (start > 0 && bytes[start - 1] >= 0x80 && i - start < 400) start--;
    while (end < bytes.length && !stops(bytes[end]) && end - i < 400) end++;
    const cell = bytes.subarray(start, end);
    cells.set(key(cell), cell);
    i = Math.max(end, to) - 1;
  }
  return { words: [...words.values()], cells: [...cells.values()] };
}

/** The encoding the bytes of a text that is not UTF-8 are most likely written in. */
export function likelyEncoding(bytes: Uint8Array): string {
  const counts = utf8Counts(bytes);
  if (counts.whole > counts.broken * 2) return "utf-8";
  const { words, cells } = foreignWords(bytes);
  if (!words.length) return "windows-1252";
  let best = "windows-1252", most = Number.NEGATIVE_INFINITY;
  const offer = (id: string, fit: number) => { if (fit > most) { best = id; most = fit; } };
  const high = words.reduce((sum, word) => sum + word.reduce((count, byte) => count + (byte >= 0x80 ? 1 : 0), 0), 0), wide = new Set(WESTERN_LETTERS);
  for (const id of new Set(SPELLINGS.flatMap((spelling) => spelling.encodings))) {
    const decode = pieceDecoder(id), read = words.map((word) => [...decode(word, true)]);
    // The encoding most files come in unless another reads clearly better, the older ones least.
    const doubt = id === "windows-1252" ? 0 : id.startsWith("windows-") ? 0.5 : id === "iso-8859-2" ? 0.7 : 1.1;
    SPELLINGS.forEach((spelling, at) => {
      if (spelling.encodings.includes(id)) offer(id, read.reduce((sum, word) => sum + wordFit(word, odds[at], spelling.script, null), 0) / high - doubt);
    });
    if (WEST.includes(id)) offer(id, read.reduce((sum, word) => sum + wordFit(word, new Map(), undefined, wide), 0) / high - doubt);
  }
  for (const pairs of PAIRS) {
    const fit = pairFit(cells, pairs);
    if (fit !== null) offer(pairs.id, fit - 0.5);
  }
  return best;
}

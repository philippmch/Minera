// Round LM-C319: step names that stand in a table in several languages ("ACTIVITY_DE" beside "ACTIVITY_EN" of an event table made
// for Celonis). The first of them was taken, so an English log opened with "Bestellposition anlegen".

const LANGUAGE = /^(.*[^\p{L}\d])\(?([a-z]{2})\)?$/iu, KNOWN = new Set(["en", "de", "fr", "es", "it", "pt", "nl", "pl", "sv", "da", "no", "fi", "cs", "hu", "tr", "ru", "ja", "zh", "ko"]);
const parts = (name: string) => { const found = LANGUAGE.exec(name.trim()), language = found?.[2].toLowerCase() ?? ""; return KNOWN.has(language) ? { stem: found![1].replace(/[^\p{L}\d]+$/u, "").toLowerCase(), language } : null; };
/** Rows looked at for which both columns must say something, as a part of all. */
const FILLED = 0.95;

/** Of the columns that say the same as `column` in other languages, the one in the reader's; else the English one, else undefined. */
export function inOwnLanguage(names: readonly string[], rows: readonly (readonly string[])[], column: string, reads = typeof navigator === "undefined" ? "en" : navigator.language): string | undefined {
  const own = parts(column), at = names.indexOf(column);
  if (!own || at < 0) return undefined;
  const others = names.flatMap((name, place) => { const other = parts(name); return other && place !== at && other.stem === own.stem && other.language !== own.language && saysTheSame(rows, at, place) ? [{ name, language: other.language }] : []; });
  const wanted = [reads.slice(0, 2).toLowerCase(), "en"].find((language) => language === own.language || others.some((other) => other.language === language));
  return others.find(({ language }) => language === wanted)?.name;
}

/** Whether each text of the one column has one and the same text beside it, and the other way round. */
function saysTheSame(rows: readonly (readonly string[])[], a: number, b: number): boolean {
  const there = new Map<string, string>(), back = new Map<string, string>();
  let both = 0, filled = 0;
  for (const row of rows) {
    const one = (row[a] ?? "").trim(), other = (row[b] ?? "").trim();
    if (one || other) filled++;
    if (!one || !other) continue;
    both++;
    if ((there.get(one) ?? other) !== other || (back.get(other) ?? one) !== one) return false;
    there.set(one, other); back.set(other, one);
  }
  return filled > 0 && both >= FILLED * filled;
}

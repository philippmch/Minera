// Round OX: a column that only says how far a case has got.
//
//   Rx 7000012: fill 0, fill 1, fill 2        contract 36C21C000000: 0, P00001, P00002, …
//   Subject 114-0003: Screening, Baseline, Week 4
//
// A prescription with a fifth fill has had the four before it, so "Cases with FILL NUMBER 4 take longer: typically 122 days, the
// others 61" says that longer cases are longer. It stood among the first lines about a log, before what does make cases longer.
// Such a column is known by its values, not by its name: each case has them in the one order and without a gap, from the first on.

/** The part of the cases that must have them so, and that must get past the first of a number's, or to the third of a text's. */
const IN_ORDER = 0.95, GO_ON = 0.5;
/** Different values it can have: a text's stages are at least four (a handover to a second level tells of the case), and a few. */
const MOST_NUMBERS = 1000, FEWEST_STAGES = 4, MOST_STAGES = 40;
/** "3", "P00012", "Rev 2". */
const NUMBERED = /^(?:\p{L}{1,8}[ ._#-]?)?(\d{1,6})$/u;
/** Whether they are counted from the start on, by ones or tens: articles 471102 and 938841 are not, in whatever order all orders have them. */
const fromTheFirst = (texts: readonly string[]): boolean => { const numbers = texts.map((text) => Number(NUMBERED.exec(text.trim())?.[1] ?? NaN)), least = Math.min(...numbers); return least <= 10 && Math.max(...numbers) <= least + 10 * texts.length; };

/** Different numbers a column that climbs has at least: that a request got to the third level of support tells of it. */
const FEWEST_RUNGS = 6;
/**
 * Round OZ: a player's session begins at whatever level the one before ended with, and goes up by ones from there. "Cases with level of 15 or
 * more take 3 minutes less since January" says who had come how far by then, as only the most eager had got that high before.
 */
function climbs(codes: ArrayLike<number>, starts: ArrayLike<number>, texts: readonly string[]): boolean {
  if (texts.length < FEWEST_RUNGS || texts.length > MOST_NUMBERS || !texts.every((text) => /^\d{1,6}$/u.test(text.trim()))) return false;
  const numbers = texts.map(Number);
  let cases = 0, on = 0, off = 0;
  for (let c = 1; c < starts.length; c++) {
    let first = -1, before = -1, byOnes = true;
    for (let at = starts[c - 1]; at < starts[c] && byOnes; at++) {
      if (codes[at] === 0) continue;
      const number = numbers[codes[at] - 1];
      if (first < 0) first = number; else byOnes = number === before || number === before + 1;
      before = number;
    }
    if (first < 0) continue;
    cases++;
    if (!byOnes) off++; else if (before > first) on++;
  }
  return on >= GO_ON * cases && off <= (1 - IN_ORDER) * cases && cases > 0;
}

/**
 * Round LM-C312: a column called for the round of a case: a journal's "Revision Number" 0, 1, 2. Only a third of the papers come back, so
 * the values alone did not tell it from a level of support, and "Revision Number “3” on “Submitted”: typically 260 days, the others 43" was told.
 * Round LM-C332: or "RetryNo" 1, which goes "an unusual way in 100% of its cases": a second try is one.
 */
const ROUND_NAMED = /(?:^|[^\p{L}])(?:revisions?|versions?|versionen|rounds?|attempts?|iterations?|cycles?|runden?|versuche?|tours?|tentativas?|intentos?|retr(?:y|ies)|tr(?:y|ies)|wiederholung(?:en)?|reintentos?)(?:$|[^\p{L}])/iu, ROUNDS_GO_ON = 0.05;

/** `codes`: the number of each event's value, counted from 1 (0: none); `starts`: where each case's events begin; `name`: what the column is called. */
export function countsOn(codes: ArrayLike<number>, starts: ArrayLike<number>, texts: readonly string[], name = ""): boolean {
  if (climbs(codes, starts, texts)) return true;
  const size = texts.length, numbered = size > 1 && size <= MOST_NUMBERS && texts.every((text) => NUMBERED.test(text.trim())) && fromTheFirst(texts);
  if (!numbered && (size < FEWEST_STAGES || size > MOST_STAGES)) return false;
  const last = new Int32Array(size + 1), held = new Float64Array(size + 1), ranks = new Float64Array(size + 1), least = numbered ? 2 : 3;
  let cases = 0, on = 0;
  for (let c = 1; c < starts.length; c++) {
    let rank = 0;
    for (let at = starts[c - 1]; at < starts[c]; at++) {
      const code = codes[at];
      if (code === 0 || last[code] === c) continue;
      last[code] = c; held[code]++; ranks[code] += rank++;
    }
    if (rank) cases++;
    if (rank >= least) on++;
  }
  if (on < (numbered && ROUND_NAMED.test(name.replace(/([a-z])([A-Z])/g, "$1 $2")) ? ROUNDS_GO_ON : GO_ON) * cases) return false;
  // Where each case has them from the first on, the third is the third in every case that has it.
  const order = Array.from({ length: size }, (_, at) => at + 1).sort((a, b) => ranks[a] / held[a] - ranks[b] / held[b]), place = new Int32Array(size + 1);
  order.forEach((code, at) => { place[code] = at; });
  last.fill(0);
  let gone = 0;
  for (let c = 1; c < starts.length; c++) {
    let next = 0, inOrder = true;
    for (let at = starts[c - 1]; at < starts[c] && inOrder; at++) {
      const code = codes[at];
      if (code === 0 || last[code] === c) continue;
      last[code] = c;
      inOrder = place[code] === next++;
    }
    if (!inOrder && ++gone > (1 - IN_ORDER) * cases) return false;
  }
  return true;
}

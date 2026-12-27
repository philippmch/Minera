// Round OS: what the steps' codes mean, where another column of the log says it.
//
// A chip factory's operations are "1010", "1020" ... "3590", with "Dry Etch Poly" beside each. Several operations have the
// same words, so that these cannot be the steps (the way through the factory would be lost), and the Event log asked for a
// list of what the codes stand for though the log has it. Offered are the words; with the code before them where two
// steps have the same ("1010 Dry Etch Poly").
import { CODE_TEXT_HINT, hinted, looksLikeDate } from "./csv-column-guess";
import { holdsWords } from "./column-doubles";
import { cellAt } from "./lean-cases";
import { inChunks, type Slices } from "./slices";
import { stepsAreCodes } from "./step-name-list";
import type { Trace } from "./types";

export interface StepWords {
  column: string;
  /** Each step with the name it would have, in the steps' order; without those the column says nothing of. */
  named: [string, string][];
  /** How many steps that are. */
  silent: number;
}

/** Cases the columns are judged by, and how much of a step's events may say something else than the rest. */
const JUDGED = 1_500, OTHERWISE = 0.02;
/** A department has many steps: so many different words there are at least, by the steps. */
const TELL = 0.25;

/** The names the steps would have by the words another column has for them; null where the steps are no codes or no column says what they are. */
export function* stepWordSlices(traces: readonly Trace[], names: readonly string[]): Slices<StepWords | null> {
  if (!stepsAreCodes(names) || !traces.length) return null;
  const every = Math.max(1, Math.floor(traces.length / JUDGED)), judged = Math.ceil(traces.length / every), columns = new Map<string, Map<number, Map<string, number>>>();
  const seen = new Set<number>();
  yield* inChunks(judged, (from, to) => { for (let one = from; one < to; one++) for (const { activity, attributes } of traces[one * every].events) {
    seen.add(activity);
    for (const key in attributes) {
      const text = attributes[key]?.trim();
      if (!text) continue;
      let texts = columns.get(key);
      if (!texts) columns.set(key, texts = new Map());
      let of = texts.get(activity);
      if (!of) texts.set(activity, of = new Map());
      of.set(text, (of.get(text) ?? 0) + 1);
    }
  } });
  const said = [...columns].flatMap(([key, texts]) => {
    if (texts.size < 0.95 * seen.size) return [];
    const words: string[] = [];
    for (const of of texts.values()) {
      let all = 0, most = 0, word = "";
      for (const [text, times] of of) { all += times; if (times > most) { most = times; word = text; } }
      if (most < (1 - OTHERWISE) * all) return [];
      words.push(word);
    }
    const different = new Set(words), named = hinted(key, CODE_TEXT_HINT);
    if (different.size < 2 || different.size < (named ? TELL / 2 : TELL) * texts.size || !holdsWords([...different]) || words.some(looksLikeDate)) return [];
    return [{ key, named, different: different.size }];
  }).sort((a, b) => Number(b.named) - Number(a.named) || b.different - a.different);
  if (!said.length) return null;
  const [{ key }] = said, wordOf = new Map<number, string>();
  for (const [step, of] of columns.get(key)!) wordOf.set(step, [...of].reduce((best, one) => one[1] > best[1] ? one : best)[0]);
  // A step hardly a case has was in none of those.
  let missing = names.length - wordOf.size;
  if (missing > 0) yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to && missing > 0; index++) for (const event of traces[index].events) if (!wordOf.has(event.activity)) {
    const text = cellAt(event, key)?.trim();
    if (text) { wordOf.set(event.activity, text); missing--; }
  } });
  const plain = (text: string) => text.replace(/\s+/g, " ");
  const times = new Map<string, number>();
  for (const word of wordOf.values()) times.set(plain(word).toLowerCase(), (times.get(plain(word).toLowerCase()) ?? 0) + 1);
  const shared = [...times.values()].some((count) => count > 1);
  const named = names.flatMap((name, step): [string, string][] => {
    const word = wordOf.get(step);
    return word === undefined || plain(word) === name ? [] : [[name, shared && !plain(word).startsWith(name) ? `${name} ${plain(word)}` : plain(word)]];
  });
  return named.length ? { column: key, named, silent: names.length - wordOf.size } : null;
}

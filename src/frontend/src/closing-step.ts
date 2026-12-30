// Round LM-C199: how cases end in a log that closes them all.
//
// Complaints are paid back or refused, changes hold or are rolled back, and then each is "Closed". What comes of a case was
// asked of the step it ends with: "90% of the cases end with “Caso cerrado”" was all a log of complaints had to say of it, and
// neither which are refused nor since when, though a step tells it: the one before the closing. So where most cases end with
// a step that only closes them, a case ends with what it did before that.
import type { FlatCases } from "./flat-cases";
import { inChunks, type Slices } from "./slices";

/** Names of a step that closes a case, in the languages exports come in. "Completed" or "Delivered" is what became of a case. */
const CLOSES = new RegExp(String.raw`(?<!\p{L})(?:(?:auto)?clos(?:e|ed|es|ing|ure)|archiv(?:e|ed|ing|iert|ierung|é|ée|age|ado|ada|iato|iata|iazione)|(?:ge|abge|ver)schlossen|abschluss|schlie(?:ß|ss)en|schlie(?:ß|ss)ung|cerrad[oa]|cierre|cerrar|fechad[oa]|fechamento|encerrad[oa]|encerramento|arquivad[oa]|clos|clôtur(?:e|é|ée|er)|clotur(?:e|ee|er)|ferm(?:é|ée|er|eture)|chius[oa]|chiusura|(?:af)?gesloten|sluiten|afsluiting|gearchiveerd|zamkni(?:ęt[yae]|ęcie)|stängd|avslutad|lukket|afsluttet|avsluttet|uzavřen[oaý]?|lezárva)(?!\p{L})`, "iu");
/** Of a longer name closing is only a part ("Close valve on the second line"), what is not closed yet, or opened again, is not over, and "Closed won" says how. */
const WORDS = 4, OPENS = /(?<!\p{L})(?:not|un|re-?|nicht|no|non|request(?:ed)?|before|vor|won|lost)(?!\p{L})|reopen/iu;
export const closesCases = (name: string): boolean => CLOSES.test(name) && name.trim().split(/[\s_-]+/).length <= WORDS && !OPENS.test(name);

/** Round LM-C257: a stage a case is still at, in the languages of CLOSES: that a ticket was "Waiting" or "In progress" when it was closed is not what became of it. */
const STAGE = new RegExp(String.raw`(?<!\p{L})(?:wait(?:s|ing)?|awaiting|pending|on[ _-]hold|hold|in[ _-](?:progress|work|process|bearbeitung|arbeit|corso|behandeling|review)|work[ _-]in[ _-]progress|open(?:ed)?|new|assign(?:ed|ment)?|started|wart(?:et|en|end)|wartestellung|zugewiesen|offen|zurückgestellt|en (?:cours|attente|curso|espera|proceso)|em (?:andamento|espera)|pendiente|pendente|asignad[oa]|atribuíd[oa]|assigné[e]?|affecté[e]?|in attesa|assegnat[oa]|wachten|wacht|toegewezen|w toku|oczekuje|väntar|pågående|venter)(?!\p{L})`, "iu");
export const isStage = (name: string): boolean => STAGE.test(name) && name.trim().split(/[\s_-]+/).length <= WORDS;

/** The part of the cases that are over that must end with it; what is before it: how large each way is to count, how many there are at most, and how much of all they are. */
const MOST = 0.5, A_WAY = 0.02, WAYS = 6, NEARLY_ALL = 0.9;
/** Fewest cases of a way. */
const FEWEST = 8;
/** A way (nearly) all of the others have behind them too is where they went on from; two of these are steps in any order. */
const PASSED = 0.5;

/**
 * The step that closes most of the cases that are over (`over`), where what comes before it tells how they ended: two to six
 * ways that make up nearly all, of which no two are only steps done in either order, and most of them no mere stage.
 */
export function closingStep({ names, offsets, steps, ids }: Pick<FlatCases, "names" | "offsets" | "steps" | "ids">, over: (index: number) => boolean): number | null {
  if (!names.some(closesCases)) return null;
  const ended = new Int32Array(names.length);
  let all = 0;
  for (let index = 0; index < ids.length; index++) if (offsets[index + 1] > offsets[index] && over(index)) { all++; ended[steps[offsets[index + 1] - 1]]++; }
  const closing = ended.reduce((most, cases, step) => cases > ended[most] ? step : most, 0);
  if (!closesCases(names[closing]) || ended[closing] < MOST * all) return null;
  const ways = new Int32Array(names.length), closed = new Int32Array(names.length), passed = new Int32Array(names.length), seen = new Int32Array(names.length).fill(-1);
  let told = 0;
  for (let index = 0; index < ids.length; index++) {
    if (!over(index)) continue;
    const last = beforeClosing(offsets, steps, index, closing) - 1;
    if (last < offsets[index]) continue;
    const way = steps[last];
    told++; ways[way]++; seen[way] = index;
    if (last + 1 < offsets[index + 1]) closed[way]++;
    for (let at = offsets[index]; at < last; at++) if (seen[steps[at]] !== index) { seen[steps[at]] = index; passed[steps[at]]++; }
  }
  const listed = names.map((_, step) => step).filter((step) => ways[step] >= FEWEST && ways[step] >= A_WAY * told);
  // Changes that are done and closed, or else rejected and not closed, say it with their last step already.
  if (listed.filter((step) => closed[step] >= FEWEST).length < 2 || listed.length > WAYS || listed.reduce((sum, step) => sum + ways[step], 0) < NEARLY_ALL * told) return null;
  if (listed.reduce((sum, step) => sum + (isStage(names[step]) ? ways[step] : 0), 0) > MOST * told) return null;
  return listed.filter((step) => passed[step] >= PASSED * (told - ways[step])).length > 1 ? null : closing;
}

/** Where the steps of a case end when those that close it, at its very end, are left out. */
export function beforeClosing(offsets: ArrayLike<number>, steps: ArrayLike<number>, index: number, closing: number | null): number {
  let end = offsets[index + 1];
  if (closing !== null) while (end > offsets[index] && steps[end - 1] === closing) end--;
  return end;
}

const without = new WeakMap<FlatCases, { closing: number; table: FlatCases }>();
/** The same cases without the step that closes them at their end. */
export function* withoutClosingSlices(table: FlatCases, closing: number): Slices<FlatCases> {
  const known = without.get(table);
  if (known?.closing === closing) return known.table;
  const size = table.ids.length, offsets = new Int32Array(size + 1), kept = new Int32Array(table.steps.length);
  let at = 0;
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    const end = beforeClosing(table.offsets, table.steps, index, closing);
    for (let own = table.offsets[index]; own < end; own++) kept[at++] = own;
    offsets[index + 1] = at;
  } });
  const of = kept.subarray(0, at), { starts, people } = table;
  const made: FlatCases = { ...table, offsets, steps: Int32Array.from(of, (own) => table.steps[own]), ends: Float64Array.from(of, (own) => table.ends[own]), starts: starts && Float64Array.from(of, (own) => starts[own]), ...(people ? { people: { ...people, of: Int32Array.from(of, (own) => people.of[own]) } } : {}) };
  without.set(table, { closing, table: made });
  return made;
}

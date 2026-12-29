// Round LM-C279: lists whose rows each last from a start to an end, with no number to call them by.
//
// Absences ("Employee, Leave type, Start date, End date"), a school's register, room bookings, a machine's stops, outages: each row
// is one thing that lasts, and the next one of the same employee or machine has nothing to do with it. As no column names the row, the
// employee was the case and the kind of absence the step: "No two cases take the same path", "Cases spend most time between
// “Sick” and “Vacation”", and a list with a column "Days" had the number of days for its cases. The same list with a number for
// each row opened as one case a row, from its start to its end, and says where the days go to.
//
// Whether rows of one employee, one order or one patient are the steps of a way is seen in what follows what: along a way one step
// comes after another and hardly ever before it, or is never followed by itself. Along a list the kinds come as they are drawn.
import { numberComesAgain, measuresOnly } from "./csv-each-row";
import { caseNamed, looksLikeDate, personNamed, subjectNamed, surelyStep } from "./csv-column-guess";
import { tookName } from "./csv-durations";

const words = (name: string) => name.replace(/([a-z\d])([A-Z])/g, "$1 $2").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
/** From when, and until when: "Start date", "Von", "Down since", "Reported"; "End", "Bis", "Resolved", "Running again at". */
const STARTS = /(?:^|[^a-z])(?:start(?:s|ed|ing)?|beg[ia]n(?:s|ning)?|beginn(?:t)?|beginn(?=datum|zeit)|anfang|from|von|vom|ab|since|seit|depuis|du|debut|desde|inicio|inizio|dal|da|van|begin|aanvang|fra|fran|start(?=dat|zeit|tid|dag)|first day|down|opened|occurred|raised|stopped|out)(?:[^a-z]|$)|(?:^|[^a-z])(?:start|beginn?|anfangs?)(?:datum|zeit|tijd|tid|dato|dag|uhrzeit)/;
const ENDS = /(?:^|[^a-z])(?:end(?:s|ed|ing)?|until|till|to|thru|through|bis|ende|finish(?:ed)?|fin|au|jusqu.*|hasta|fim|fine|al|tot|einde?|til|slut|last day|up|(?:up|running|working|back) again|resolved|restored|recovered|closed|cleared|over|stop(?:ped)?|in|back)(?:[^a-z]|$)|(?:^|[^a-z])(?:end|eind|slut)e?(?:datum|zeit|tijd|tid|dato|dag|uhrzeit)/;
/** How a row went, or how it stands: no step, though such a name can be one's. */
const SAYS_HOW = /(^|[^a-z])(?:status|state|decision|result|outcome|approval|zustand|ergebnis|entscheidung|statut|resultat|estado|resultado|situacao|esito|stato|uitkomst|besluit)\??$/;
/** What a time sheet's rows are booked on: hours, and not one thing each. */
const BOOKED_ON = /(^|[^a-z])(?:project|projekt|projet|proyecto|progetto|projeto|matter|mandat|issue|billable|abrechenbar|task|aufgabe)([^a-z]|$)/;
/** Who goes a way from one stay or treatment to the next. */
const ON_A_WAY = /(^|[^a-z])(?:patient|paziente|paciente|resident|bewohner|shipment|sendung|container|order|auftrag|batch|charge|lot|parcel|paket)(?:en|in|s)?([^a-z]|$)/;

/** Rows a list has at least; rows that follow one of the same employee or machine, for their order to be seen; kinds of a column. */
const FEWEST = 12, FOLLOWED = 20, KINDS = 30;
/** Rows with an end, and of those the ones whose end is not before their start. */
const ENDED = 0.5, FORTH = 0.98;
/** How far one step comes after another rather than before it, or how seldom after itself, and how many times what chance does, to be a way. */
const ONE_WAY = 0.3, SELDOM = 0.4, SURE = 4;
/** How many more of the rows could go one way than by chance do, for it to be seen that they do not. */
const SEEN = 10;

/** How far apart heads and tails are on average after `times` tosses of a coin, and the variance of it. */
function apartByChance(times: number): { mean: number; variance: number } {
  let mean = 1;
  for (let half = 2; half <= Math.ceil(times / 2); half++) mean *= (2 * half - 1) / (2 * half - 2);
  return { mean, variance: times - mean * mean };
}

/** Whether what follows what goes one way, or hardly ever repeats, beyond chance; null where too little follows each other to see that it does not. */
export function goesOneWay(pairs: readonly (readonly [string, string])[], counts: ReadonlyMap<string, number>): boolean | null {
  let all = 0, same = 0, alike = 0;
  for (const count of counts.values()) all += count;
  for (const count of counts.values()) alike += (count / all) ** 2;
  const between = new Map<string, [number, number]>();
  for (const [from, to] of pairs) {
    if (from === to) { same++; continue; }
    const forth = from < to, key = forth ? `${from}\u0000${to}` : `${to}\u0000${from}`, own = between.get(key) ?? [0, 0];
    own[forth ? 0 : 1]++;
    between.set(key, own);
  }
  let apart = 0, chance = 0, variance = 0, total = 0;
  for (const [forth, back] of between.values()) {
    const luck = apartByChance(forth + back);
    apart += Math.abs(forth - back); total += forth + back; chance += luck.mean; variance += luck.variance;
  }
  if (apart - chance >= ONE_WAY * (total - chance) && apart - chance > SURE * Math.sqrt(variance) && total > chance) return true;
  const expected = alike * pairs.length;
  if (same <= SELDOM * expected && expected - same > SURE * Math.sqrt(expected)) return true;
  return total - chance < SEEN ? null : false;
}

/**
 * Whether each row is one thing that lasts from a start to an end, and nothing in the table says which rows belong together.
 * `span`: where each row's start and end stand; `dated`: every column that holds a date or a time.
 */
export function rowsLast(names: readonly string[], rows: readonly (readonly string[])[], span: { names: readonly [string, string]; times: readonly (readonly [number, number])[] }, dated: readonly number[]): boolean {
  if (rows.length < FEWEST || !STARTS.test(words(span.names[0])) || !ENDS.test(words(span.names[1]))) return false;
  const begun = span.times.filter(([from]) => Number.isFinite(from)).length, ended = span.times.filter(([from, to]) => Number.isFinite(from) && Number.isFinite(to));
  if (begun < 0.95 * rows.length || ended.length < ENDED * rows.length || ended.filter(([from, to]) => to >= from).length < FORTH * ended.length) return false;
  const columns = names.map((name, index) => {
    const cells = rows.map((row) => (row[index] ?? "").trim()), counts = new Map<string, number>();
    for (const cell of cells) if (cell) counts.set(cell, (counts.get(cell) ?? 0) + 1);
    let filled = 0;
    for (const count of counts.values()) filled += count;
    return { name, index, cells, counts, filled, plain: words(name) };
  }).filter(({ index, name, filled, cells }) => !dated.includes(index) && filled > 0 && !tookName(name) && !measuresOnly(names, rows, name) && !looksLikeDate(cells.find(Boolean)!));
  if (columns.some(({ plain, name, counts }) => counts.size > 1 && (surelyStep(name) && !SAYS_HOW.test(plain) || BOOKED_ON.test(plain) || ON_A_WAY.test(plain)))) return false;
  const byStart = rows.map((_, row) => row).filter((row) => Number.isFinite(span.times[row][0])).sort((a, b) => span.times[a][0] - span.times[b][0]);
  // The rows of whoever or whatever comes back, one after the other.
  let seen = false;
  for (const owner of columns) {
    if (owner.counts.size < 2 || owner.counts.size > 0.8 * owner.filled) {
      // A number that few of these rows share says that rows belong together, and too little of how.
      if (caseNamed(owner.name) && !personNamed(owner.name) && !subjectNamed(owner.name) && owner.counts.size > 1 && owner.counts.size < 0.98 * owner.filled) return false;
      continue;
    }
    const last = new Map<string, number>(), next: [number, number][] = [];
    for (const row of byStart) {
      const value = owner.cells[row], before = value ? last.get(value) : undefined;
      if (!value) continue;
      if (before !== undefined && span.times[before][0] < span.times[row][0]) next.push([before, row]);
      last.set(value, row);
    }
    const called = caseNamed(owner.name) && !personNamed(owner.name);
    if (next.length < FOLLOWED) { if (called) return false; continue; }
    let clear = false, unknown = false;
    for (const kind of columns) {
      if (kind === owner || kind.counts.size < 2 || kind.counts.size === kind.filled) continue;
      const pairs = next.flatMap(([before, row]) => kind.cells[before] && kind.cells[row] ? [[kind.cells[before], kind.cells[row]] as const] : []);
      // What stays the same for a pupil (the class, the name) is no step of theirs.
      if (!pairs.length || pairs.filter(([a, b]) => a === b).length >= 0.95 * pairs.length) continue;
      const way = kind.counts.size > KINDS ? null : goesOneWay(pairs, kind.counts);
      if (way) return false;
      if (way === false) clear = true; else if (kind.filled >= 0.8 * rows.length) unknown = true;
    }
    // A number like a case's own has to be seen to come again for something else.
    if (called && (!clear || unknown) && !numberComesAgain(rows, owner.index, dated, true)) return false;
    seen = true;
  }
  // Of a short list too little is seen: whose absences they are, or of what, has to be said by a name.
  return seen || columns.some(({ name, counts, filled }) => counts.size > 1 && counts.size < filled && personNamed(name));
}

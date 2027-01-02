// Round TH: what is said of cases that filters picked by how long they took or waited, and would not hold of the log as opened.
//
// Kept with a click were the 251 cases that lay after Elena Fuchs left on 14 August. Those begun in July had come as far as their interviews by then, those begun in August had just been screened, and the
// first thing said of them was "Since the week of 10 Aug 49% of the cases go through “Sent to department”, 99% before": nothing had changed, but which cases were picked. Nor is Aylin Kaya slow at phone
// interviews because she took over those that had lain for three weeks. Round TG asked the log as opened about set times; here it is asked about changed shares, about who keeps a step waiting, and about the
// few days a step comes on. What cannot be asked of it (a range of amounts, a target) is not said of such cases.
import type { SpanMeasure } from "./attribute-breakdown";
import type { CaseGroup } from "./case-groups";
import { NO_VALUE } from "./case-columns";
import type { FlatCases } from "./flat-cases";
import type { LogChanges } from "./log-changes";
import { clockOffset, wallToInstant, type LogClock } from "./log-clock";
import type { ResourceWaits, SlowHands } from "./resource-waits";
import type { SetDays } from "./set-days";
import { deedSlices, type CaseDeed, type ShareChange } from "./share-changes";
import { inChunks, type Slices } from "./slices";
import { inOrder } from "./sorted";
import { middleOf } from "./timing-overview";

const DAY = 86_400_000;
/** Of a difference among the cases picked, the part there must be of it in the log as opened; and the cases or times on either side it is asked of. */
const AS_MUCH = 0.5, FEWEST = 10;

/** The same of the cases as opened, by the words a group is called by; null where they do not say which these are. */
function inAll({ name: { words } }: CaseGroup, { columns, people, offsets }: FlatCases): ((index: number) => boolean) | null {
  const value = /^cases with (.+?) “(.+)”$/u.exec(words), worked = /^cases “(.+)” worked on$/u.exec(words);
  if (value) {
    for (const column of columns?.values() ?? []) { const at = column.label === value[1] ? column.values.indexOf(value[2]) : -1; if (at >= 0 && at !== NO_VALUE) return (index) => column.of[index] === at; }
    return null;
  }
  const who = worked && people ? people.names.indexOf(worked[1].trim().toLowerCase()) : -1;
  return who < 0 ? null : (index) => { for (let at = offsets[index]; at < offsets[index + 1]; at++) if (people!.of[at] === who) return true; return false; };
}

/** What the filters' pick alone brings about left out of what changed; `ids`: the cases picked. */
export function* changesInWhole(changes: LogChanges, names: readonly string[], ids: readonly string[], whole: FlatCases | null, clock: LogClock): Slices<LogChanges> {
  const shares = [changes.steps, changes.kinds, changes.ends ?? [], changes.onward ?? [], changes.order ?? []], { alone: _, busy: __, passed: ___, ...rest } = changes;
  const only = new Set<ShareChange>();
  if (whole && shares.some(({ length }) => length)) {
    const places = new Map(whole.names.map((name, at) => [name, at])), step = (at: number) => places.get(names[at]) ?? -1, size = whole.ids.length, { offsets, steps, ends } = whole;
    const picked = new Set(ids), began = new Float64Array(size).fill(NaN);
    let first = Infinity, last = -Infinity;
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
      const time = offsets[index] < offsets[index + 1] ? ends[offsets[index]] : NaN;
      began[index] = time;
      if (!picked.has(whole.ids[index])) continue;
      if (time < first) first = time;
      if (time > last) last = time;
    } });
    for (const change of new Set(shares.flat())) if (yield* holds(change)) only.add(change);

    /** Of the cases begun in the same time, whether as many more or fewer do it since then. */
    function* holds({ deed, group, from, cases, held, reached }: ShareChange): Slices<boolean> {
      const since = wallToInstant(clock, Date.parse(`${from.length > 10 ? from : `${from}T00:00`}:00Z`)), own = group ? inAll(group, whole!) : null, of = deed.kind === "of" ? inAll(deed.group, whole!) : null;
      if (Number.isNaN(since) || group && !own || deed.kind === "of" && !of || deed.kind === "alone" || deed.kind === "target") return false;
      const there: CaseDeed = deed.kind === "of" ? { ...deed, group: { ...deed.group, holds: of! } } : deed.kind === "next" ? { ...deed, step: step(deed.step), after: step(deed.after) } : deed.kind === "order" ? { ...deed, step: step(deed.step), then: step(deed.then) } : { ...deed, step: step(deed.step) };
      const does = yield* deedSlices(there, whole!), come = deed.kind === "next" ? yield* deedSlices({ kind: "through", step: step(deed.after) }, whole!) : null, second = there.kind === "order" ? yield* deedSlices({ kind: "through", step: there.then }, whole!) : null, third = there.kind === "order" ? yield* deedSlices({ kind: "through", step: there.step }, whole!) : null;
      const count = [0, 0], many = [0, 0], at = reached === undefined ? -1 : step(reached);
      yield* inChunks(size, (low, high) => { for (let index = low; index < high; index++) {
        if (!(began[index] >= first && began[index] <= last) || own && !own(index) || come && !come[index] || second && !(second[index] && third![index])) continue;
        let time = began[index];
        if (at >= 0) { time = NaN; for (let event = offsets[index]; event < offsets[index + 1]; event++) if (steps[event] === at) { time = ends[event]; break; } }
        if (Number.isNaN(time)) continue;
        const side = time < since ? 0 : 1;
        count[side]++; many[side] += does[index];
      } });
      const gap = held[1] / cases[1] - held[0] / cases[0];
      return Math.min(...count) >= FEWEST && (many[1] / count[1] - many[0] / count[0]) * Math.sign(gap) >= AS_MUCH * Math.abs(gap);
    }
  }
  const left = <T extends readonly ShareChange[] | undefined>(list: T): T => list?.filter((change) => only.has(change)) as unknown as T;
  return { ...rest, steps: left(changes.steps), kinds: left(changes.kinds), ...(changes.ends && { ends: left(changes.ends) }), ...(changes.onward && { onward: left(changes.onward) }), ...(changes.order && { order: left(changes.order) }) };
}

/** Who keeps a step waiting, or takes long over it, without those who do so only in the cases picked. */
export function* handsInWhole(hands: ResourceWaits | null, names: readonly string[], whole: FlatCases | null, measure: SpanMeasure): Slices<ResourceWaits | null> {
  if (!hands?.slow.length) return hands;
  const slow: SlowHands[] = [], people = whole?.people;
  for (const item of people ? hands.slow : []) {
    const { offsets, steps, ends, starts } = whole!, step = whole!.names.indexOf(names[item.step]), asked = item.people.map(({ name }) => people!.names.indexOf(name.trim().toLowerCase())), own = asked.map((): number[] => []), others: number[] = [];
    yield* inChunks(offsets.length - 1, (from, to) => { for (let index = from; index < to; index++) for (let at = offsets[index]; at < offsets[index + 1]; at++) {
      if (steps[at] !== step || people!.of[at] < 0) continue;
      const begins = starts && starts[at] <= ends[at] ? starts[at] : ends[at], took = item.work ? measure(begins, ends[at]) : at > offsets[index] ? measure(ends[at - 1], begins) : NaN;
      if (!(took >= 0)) continue;
      const place = asked.indexOf(people!.of[at]);
      (place < 0 ? others : own[place]).push(took);
    } });
    const usual = others.length >= FEWEST ? middleOf(inOrder(Float64Array.from(others))) : NaN;
    const left = item.people.filter(({ typical }, at) => own[at].length >= FEWEST && middleOf(inOrder(Float64Array.from(own[at]))) - usual >= AS_MUCH * (typical - item.others));
    if (left.length) slow.push(left.length === item.people.length ? item : { ...item, people: left });
  }
  return { ...hands, slow };
}

/** The steps that come on a few set days, without those that do so only in the cases picked: whoever lay until 7 September went on then. */
export function* setDaysInWhole(found: readonly SetDays[], names: readonly string[], whole: FlatCases | null, clock: LogClock): Slices<SetDays[]> {
  const kept: SetDays[] = [];
  for (const item of whole ? found : []) {
    const { steps, ends } = whole!, asked = new Set([item.step, ...item.beside].map((step) => whole!.names.indexOf(names[step]))), days = new Set(item.days.map(({ day }) => Date.parse(`${day}T00:00:00Z`) / DAY));
    let all = 0, on = 0;
    yield* inChunks(steps.length, (from, to) => { for (let at = from; at < to; at++) if (asked.has(steps[at]) && !Number.isNaN(ends[at])) { all++; if (days.has(Math.floor((ends[at] + 60_000 * clockOffset(clock, ends[at])) / DAY))) on++; } });
    if (on >= AS_MUCH * all * item.held / item.of) kept.push(item);
  }
  return kept;
}

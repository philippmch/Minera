// Round LM-C295: what somebody has set in the Filters panel and not applied yet, kept when the filters change from
// elsewhere (one taken off in the bar, Undo, Keep in a table). The panel starts anew from the filters then applied, and
// what stood in it was gone without a word.
import { FAMILIES, type AppliedOptions } from "./filter-parts";
import { filterFormSeed } from "./filter-form-seed";

export interface FormDraft {
  /** What the form asked for before the first change, as the form itself says it. */
  before: AppliedOptions;
  /** What it asks for now. */
  now: AppliedOptions;
}
type Loose = Record<string, unknown>;

/** One spelling for equal values, whatever the order of their keys and with nothing said of what is not set. */
function spelled(value: unknown): string {
  return JSON.stringify(value, (_, inner: unknown) => inner && typeof inner === "object" && !Array.isArray(inner)
    ? Object.fromEntries(Object.entries(inner).filter(([, entry]) => entry !== undefined).sort(([a], [b]) => a < b ? -1 : 1)) : inner) ?? "";
}

/** A list with what the draft added and without what it took out; the rest is as the filters now have it. */
function listed(before: readonly unknown[], now: readonly unknown[], next: readonly unknown[]): unknown[] {
  const [had, has, there] = [before, now, next].map((list) => new Set(list.map(spelled)));
  return [...next.filter((entry) => !had.has(spelled(entry)) || has.has(spelled(entry))), ...now.filter((entry) => !had.has(spelled(entry)) && !there.has(spelled(entry)))];
}

/** Values picked in a table as the form says them: Keep writes a column's values in fields of their own, the form in its list. */
function asFormSays(applied: AppliedOptions): AppliedOptions {
  const { seed, carried } = filterFormSeed(applied);
  if (!seed.attributeConditions) return applied;
  const list = FAMILIES.filter((keys) => keys[0] === "attributeKey" || keys[0] === "caseAttributeKey").flat();
  return { ...Object.fromEntries(Object.entries(applied).filter(([key]) => !(list as readonly string[]).includes(key) || key in carried)), attributeConditions: seed.attributeConditions } as AppliedOptions;
}

/**
 * The filters `applied` with the draft's own changes on top, for the form to start from. A filter (its options go together)
 * that the draft left alone is as they have it. The second is there while the form holds something that is not applied.
 */
export function withDraft(draft: FormDraft | null, applied: AppliedOptions): { form: AppliedOptions; applied?: AppliedOptions } {
  if (!draft) return { form: applied };
  const next = asFormSays(applied);
  const before = draft.before as Loose, now = draft.now as Loose, form = { ...next } as Loose;
  const known = new Set<string>(FAMILIES.flat());
  const single = [...new Set([...Object.keys(before), ...Object.keys(now)])].filter((key) => !known.has(key)).map((key) => [key]);
  for (const keys of [...FAMILIES, ...single] as readonly (readonly string[])[]) {
    if (keys.every((key) => spelled(before[key]) === spelled(now[key]))) continue;
    const lists = new Map<string, unknown[]>();
    for (const key of keys) {
      const values = [before[key], now[key], form[key]];
      if (values.some(Array.isArray) && values.every((value) => value === undefined || Array.isArray(value))) lists.set(key, listed(...values.map((value) => (value as unknown[] | undefined) ?? []) as [unknown[], unknown[], unknown[]]));
    }
    // A choice that only says how the list beside it is meant goes with that list.
    const left = [...lists.values()].some((list) => list.length > 0);
    for (const key of keys) {
      const list = lists.get(key), value = list ? list.length ? list : undefined : now[key] ?? (left ? form[key] : undefined);
      if (value === undefined) delete form[key]; else form[key] = value;
    }
  }
  return spelled(form) === spelled(next) ? { form: applied } : { form: form as AppliedOptions, applied: next };
}

/**
 * Round LM-C296: a step or a path kept on the Process map is set in the form, which then asked for (`next`) all that stood in it unapplied as well. What
 * was asked for alone, over the filters as they were, and the draft that stays: without a filter that has just been set another way.
 */
export function askedAlone(draft: FormDraft, next: AppliedOptions): { applied: AppliedOptions; draft: FormDraft } {
  const [before, now, asked] = [draft.before, draft.now, next].map((options) => options as Loose), left = { ...now };
  for (const keys of FAMILIES) if (keys.some((key) => !Array.isArray(asked[key] ?? now[key]) && spelled(asked[key]) !== spelled(now[key]))) for (const key of keys) { if (before[key] === undefined) delete left[key]; else left[key] = before[key]; }
  return { applied: withDraft({ before: draft.now, now: next }, draft.before).form, draft: { before: draft.before, now: left as AppliedOptions } };
}

/** What a form that started from `form` would ask for with `applied` alone, `now` being what it asks for as it starts. */
export function draftBefore(form: AppliedOptions, applied: AppliedOptions, now: AppliedOptions): AppliedOptions {
  const changed = [...new Set([...Object.keys(form), ...Object.keys(applied)])].filter((key) => spelled((form as Loose)[key]) !== spelled((applied as Loose)[key]));
  return { ...now, ...Object.fromEntries(changed.map((key) => [key, (applied as Loose)[key]])) } as AppliedOptions;
}

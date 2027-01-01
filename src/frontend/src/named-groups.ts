// Round SN: groups put together in Compare get a name of their own ("Partners": three vendors). The name is the value of a column
// of the reader's own (added-columns.ts), so it can be filtered, counted and compared by in every view, is kept in a saved
// analysis and goes on to the next export; and Compare calls the same groups by it from then on.
import { bareColumn, type AddedColumn } from "./added-columns";
import type { FilterOptions } from "./api";

export interface NamedGroup { /** The column of one's own it is a value of. */ column: string; name: string; values: readonly string[] }
/** The cases in none of the named groups. */
export const IN_NONE = "Others";

/** The values a rule goes by, where that is all it asks: whether a case has one of them in the column `key`. */
function valuesOf(rule: NonNullable<AddedColumn["rules"]>[number], key: string): readonly string[] | null {
  const only = rule.when.length === 1 && rule.when[0].length === 1 ? rule.when[0][0] : null;
  return only?.kind === "value" && only.key === key && !only.not && !only.step && only.values?.length ? only.values : null;
}
const ofGroups = (column: AddedColumn, key: string): boolean => column.kind === "rules" && !column.each && Boolean(column.otherwise && column.rules?.length) && column.rules!.every((rule) => valuesOf(rule, key));

/** The named groups of a column's values, by the key a filter gives it. */
export const namedGroups = (columns: readonly AddedColumn[], key: string): NamedGroup[] =>
  columns.filter((column) => ofGroups(column, key)).flatMap((column) => column.rules!.map((rule) => ({ column: column.name, name: rule.value, values: valuesOf(rule, key)! })));

let open: readonly AddedColumn[] = [];
/** The columns added to the open log: what Compare and the report call groups by. */
export const showNamedGroups = (columns: readonly AddedColumn[] | undefined): void => { open = columns ?? []; };
export const openGroups = (key: string | null): NamedGroup[] => key === null ? [] : namedGroups(open, key);
/** The name these values were given together. */
export function nameOfValues(key: string | null, values: readonly string[]): NamedGroup | undefined {
  const own = new Set(values);
  return openGroups(key).find((group) => group.values.length === own.size && group.values.every((value) => own.has(value)));
}

/** What the column of a column's named groups is called. */
export const groupsColumn = (key: string): string => key === "org:resource" ? "Worked on by" : `${bareColumn(key)} group`;

/**
 * The columns with these values of `key` called `name`: a further value of the column that holds its groups, or a new column.
 * A value is in one group only, the last one it was put in. `taken`: the names of the log's own columns. `column`: the one it is in.
 */
export function withNamedGroup(columns: readonly AddedColumn[], key: string, values: readonly string[], name: string, taken: readonly string[]): { columns: AddedColumn[]; column: string } {
  const own = new Set(values), rule = { value: name, when: [[{ kind: "value" as const, key, values: [...values] }]] }, into = columns.find((column) => ofGroups(column, key));
  if (into) {
    const others = into.rules!.flatMap((held) => {
      const left = held.value === name ? [] : valuesOf(held, key)!.filter((value) => !own.has(value));
      return left.length ? [{ ...held, when: [[{ ...held.when[0][0], values: left }]] }] : [];
    });
    return { column: into.name, columns: columns.map((column) => column === into ? { ...column, rules: [...others, rule] } : column) };
  }
  const used = new Set([...taken, ...columns.map((column) => column.name)].map((one) => bareColumn(one).toLowerCase())), first = groupsColumn(key);
  let column = first;
  for (let number = 2; used.has(column.toLowerCase()); number++) column = `${first} ${number}`;
  return { column, columns: [...columns, { name: column, kind: "rules", rules: [rule], otherwise: IN_NONE }] };
}

/** The filters with these values of `key` called `name` from now on, and the column that says so; filters that go by a name given before follow the new one. */
export function filtersWithGroup(filters: FilterOptions, key: string, values: readonly string[], name: string, taken: readonly string[]): { filters: FilterOptions; column: string } {
  const before = filters.addedColumns ?? [], { columns, column } = withNamedGroup(before, key, values, name, taken), own = new Set(values);
  const was = namedGroups(before, key).find((group) => group.column === column && group.values.length === own.size && group.values.every((value) => own.has(value)))?.name;
  const renamed = (list?: string[]) => list && [...new Set(list.map((value) => value === was ? name : value))];
  const conditions = was === undefined || was === name ? filters.attributeConditions : filters.attributeConditions?.map((held) => bareColumn(held.key) === column
    ? { ...held, ...(held.keep ? { keep: renamed(held.keep) } : {}), ...(held.remove ? { remove: renamed(held.remove) } : {}) } : held);
  return { column, filters: { ...filters, addedColumns: columns, ...(conditions ? { attributeConditions: conditions } : {}) } };
}

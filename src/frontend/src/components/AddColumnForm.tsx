// Round LM-C235: AddColumnDialog on the open log: what it holds, and the columns added before the one asked about.
import { useMemo } from "react";
import type { FilterOptions, MinerOptions } from "../api";
import type { AddedColumn } from "../added-columns";
import { asCaseAttributes, asEventAttributes, type AddedColumnStat } from "../added-column-stats";
import { holdsDates } from "../case-conditions";
import { numericAttributes } from "../numeric-attributes";
import { valuesAfterRenames } from "../step-names";
import type { Phase } from "../phases";
import type { CaseAttributeStat, EventAttributeStat } from "../types";
import { AddColumnDialog } from "./AddColumnDialog";
import { filterColumns } from "./ColumnValueFilter";

export function AddColumnForm({ column, suggested, filters, activities, attributes, caseAttributes, stats, resources, phases, withStarts, onDone, onCancel }: {
  column?: AddedColumn;
  /** Round LM-C347: what a new one opens with. */
  suggested?: AddedColumn;
  /** The filters applied: the renames and the columns already added. */
  filters: FilterOptions;
  activities: readonly string[];
  attributes: readonly EventAttributeStat[];
  caseAttributes: readonly CaseAttributeStat[];
  /** What the columns already added come to. */
  stats: readonly AddedColumnStat[];
  resources: readonly string[];
  /** Round LM-C237: the phases of the process, which a rule can ask for. */
  phases?: readonly Phase[];
  withStarts: (filters: FilterOptions & MinerOptions) => Promise<FilterOptions>;
  onDone: (column: AddedColumn) => void;
  onCancel: () => void;
}) {
  const columns = filters.addedColumns ?? [], at = column ? columns.findIndex(({ name }) => name === column.name) : -1;
  const base = useMemo((): FilterOptions => {
    const { renameActivities, renameResources, renameValues, activityWithLifecycle } = filters, before = at < 0 ? columns : columns.slice(0, at);
    return Object.fromEntries(Object.entries({ renameActivities, renameResources, renameValues, activityWithLifecycle, addedColumns: before.length ? before : undefined }).filter(([, value]) => value !== undefined));
  }, [filters, at]); // eslint-disable-line react-hooks/exhaustive-deps
  const { held, numeric, dated } = useMemo(() => {
    const named = <T extends { key: string; values: readonly { value: string; count: number }[] }>(listed: readonly T[]) => listed.map((own) => ({ ...own, values: valuesAfterRenames(own.values, filters.renameValues, own.key) }));
    const names = new Set((base.addedColumns ?? []).map(({ name }) => name)), before = stats.filter(({ name }) => names.has(name)), events = named([...attributes, ...asEventAttributes(before)]), cases = named([...caseAttributes, ...asCaseAttributes(before)]);
    const dates = (listed: readonly { key: string; values: readonly { value: string }[] }[], level: string) => listed.filter(({ values }) => holdsDates(values.map(({ value }) => value))).map(({ key }) => level + key);
    return {
      held: filterColumns(events, cases, [...new Set(resources.map((name) => filters.renameResources?.find(([from]) => from === name)?.[1] ?? name))]),
      numeric: new Set([...numericAttributes(events).map(({ key }) => key), ...numericAttributes(cases).map(({ key }) => `case:${key}`)]),
      dated: new Set([...dates(events, ""), ...dates(cases, "case:")]),
    };
  }, [attributes, caseAttributes, stats, resources, base, filters]);
  const steps = useMemo(() => [...new Set(activities.map((name) => filters.renameActivities?.find(([from]) => from === name)?.[1] ?? name))], [activities, filters]);
  return <AddColumnDialog column={column} suggested={suggested} filters={base} columns={columns} activities={steps} held={held} numeric={numeric} dated={dated} phases={phases} withStarts={withStarts} onDone={onDone} onCancel={onCancel} />;
}

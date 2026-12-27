import type { EventAttributeStat } from "./types";

const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;

/**
 * The attributes a numeric range can filter: those whose listed values are numbers (an offer's amount, a lab value),
 * with the smallest and largest listed value as a hint. A yes/no or text column (Accepted, Action) is left out, since a
 * range over it keeps or drops nothing the person expects.
 */
export function numericAttributes<T extends Pick<EventAttributeStat, "key"> & {values: readonly {value: string}[]}>(attributes: readonly T[]): Array<T & {min: number; max: number}> {
  return attributes.flatMap(attribute => {
    const values = attribute.values.map(item => item.value.trim()).filter(value => value !== "");
    if (!values.length || !values.every(value => NUMBER.test(value))) return [];
    const numbers = values.map(Number);
    return [{...attribute, min: Math.min(...numbers), max: Math.max(...numbers)}];
  });
}

// Round LM-C339: what a plant's time clock or its planning system writes down, a row for each operation of an order (from csv-column-guess.ts).
//
// "Fertigungsauftrag;Vorgang;Vorgangstext;Arbeitsplatz;...": "Vorgang" is the operation's number in the order, "0010", "0020". It was taken for the case, so
// 620 orders opened as 8 cases of 620 events each. In French and Spanish the machine was the case, and in English the step was "0010" and not "Milling".
import type { CsvRoleColumns } from "./app-logic";

const folded = (name: string) => name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/([a-z\d])([A-Z])/g, "$1 $2").toLowerCase().trim();
/** How such a number is headed: by the operation, whatever stands behind it ("Operation No.", "Vorgangsnr."). */
const OPERATION = /^(?:(?:arbeits)?vorgangs?|arbeitsgang|arbeitsfolge|avo|ag|operations?|opn?|operacion|operacao|operazione|bewerking|gamme|routing step)(?:[ ._-]*(?:nr|no|num|number|nummer|numero|seq|sequence|id|#))?\.?$/;
/** What the operations are of. */
const ORDER = /auftrag(?!geber|nehmer|s?(?:art|typ|menge|datum|status|position))|^aufnr$|(?:^|[^a-z])(?:orders?|ordres?|orden|ordem|ordine|opdracht|commessa|jobs?|mo|wo|fa|of|zlecenie)(?:$|[ ._-]*(?:nr|no|num|number|nummer|numero|id|#|de|di|da)(?:[^a-z]|$))/;
const TOLD = /text|bezeichnung|beschreibung|benennung|desc|libelle|designation|omschrijving|denominacao|name|operation|operacion|operacao|operazione|bewerking|arbeitsgang|tatigkeit/;

/** The order and the operation's own words, where a column numbers the operations of each order in tens or with noughts ahead; null for other tables. */
export function operationRoles(names: readonly string[], rows: readonly string[][]): Pick<CsvRoleColumns, "caseColumn" | "activityColumn"> | null {
  if (rows.length < 10) return null;
  const cells = (index: number) => rows.map((row) => (row[index] ?? "").trim()), kinds = (values: readonly string[]) => new Set(values.filter(Boolean)).size;
  const number = names.findIndex((name, index) => OPERATION.test(folded(name)) && numbered(cells(index)));
  if (number < 0) return null;
  const numbers = cells(number), many = kinds(numbers);
  // Each number stands in an order once or, where work goes on after a break, a few times.
  const order = names.findIndex((name, index) => {
    if (index === number || !ORDER.test(folded(name))) return false;
    const orders = cells(index);
    return orders.every(Boolean) && kinds(orders) < rows.length && kinds(orders.map((value, row) => JSON.stringify([value, numbers[row]]))) >= rows.length * 0.5;
  });
  if (order < 0) return null;
  const texts = names.map((name, index) => ({ name, index })).filter(({ name, index }) => {
    if (index === number || index === order || !TOLD.test(folded(name))) return false;
    const values = cells(index), said = values.filter(Boolean);
    // One number says much the same in every order: a text of the article differs by the order.
    return said.length >= rows.length * 0.9 && said.every((value) => /\p{L}/u.test(value)) && kinds(said) > 1 && kinds(said) <= many * 4 && kinds(values.map((value, row) => JSON.stringify([value, numbers[row]]))) <= Math.max(many * 4, rows.length * 0.2) && follows(values, numbers);
  });
  const own = folded(names[number]).slice(0, 4), text = texts.find(({ name }) => folded(name).startsWith(own)) ?? texts[0];
  return text ? { caseColumn: names[order], activityColumn: text.name } : { caseColumn: names[order] };
}

/** "0010", "0020" or 10, 20, 30: a few numbers again and again. */
function numbered(values: readonly string[]): boolean {
  const said = values.filter(Boolean), kinds = new Set(said);
  return said.length >= values.length * 0.9 && kinds.size > 1 && kinds.size <= 60 && kinds.size <= said.length * 0.5
    && said.every((value) => /^\d{1,4}$/.test(value)) && ([...kinds].every((value) => /^0\d+$/.test(value)) || [...kinds].filter((value) => Number(value) % 5 === 0).length >= kinds.size * 0.8);
}

/** Whether knowing the number tells the text most of the time. */
function follows(texts: readonly string[], numbers: readonly string[]): boolean {
  const by = new Map<string, Map<string, number>>();
  texts.forEach((text, row) => { const of = by.get(numbers[row]) ?? new Map<string, number>(); of.set(text, (of.get(text) ?? 0) + 1); by.set(numbers[row], of); });
  let most = 0;
  for (const of of by.values()) most += Math.max(...of.values());
  return most >= texts.length * 0.5;
}

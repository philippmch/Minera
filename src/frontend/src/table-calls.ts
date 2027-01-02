// Round LM-C227: what the other tables call a table whose file has a longer name.
//
// "loan_documents.csv" names its application by "application_id", and the applications are in loan_applications.csv: the two
// were not seen to belong together, so when an application was submitted was no step, and where no list of customers was there
// they were joined by the wrong numbers. A database writes its tables out as "shop_orders.csv", "crm_users.csv" or
// "stg_orders.csv", an export as "orders_2025-06.csv" or "orders (1).csv". The words before the last one, those every file has
// and those that say it is an export are left off here, as long as another table has a column for just that name and no other
// table could be meant.
import type { ParsedTable } from "./lookup-join";

const plain = (name: string) => name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
const singular = (word: string) => word.replace(/ies$/, "y").replace(/(ss|tus|x|ch|sh)es$/, "$1").replace(/(?<!s|i|tu)s$/, "");
const ID_WORD = /^(id|key|nr|no|num|number|code|ref|nummer)$/;
/** Words that say how a file came about, not what is in it. */
const OF_A_FILE = /^(?:export(?:s|ed|iert)?|extract|dump|backup|tables?|tabelle|tbl|dataset|data|daten|list|liste|full|final|new|copy|kopie|raw|clean(?:ed)?|dbo|public|dim|fact|stg|staging|src|source|prod|test|csv|tsv|json|api|view|vw|all|report|v?\d+\w?|q[1-4]|jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)$/;
/** A shorter name than this says too little ("po", "a"). */
const SHORTEST = 3;

export interface NamedTable { name: string; names: readonly string[]; called?: string }

const rawWords = (name: string): string[] => name.replace(/\.(csv|tsv|txt|xlsx|xlsm|xlsb|xls|ods|parquet|accdb|accde|mdb|mde|rds|rda|rdata|sav|zsav|dta|dbf|feather|arrow|json|jsonl|ndjson)(\.gz)?$/i, "").replace(/^.*[/\\]/, "")
  .replace(/([\p{Ll}\d])(\p{Lu})/gu, "$1 $2").split(/[^\p{L}\d]+/u).filter((word) => plain(word) !== "");
/** The words of a table's name without those that say how its file came about, or that `shared` says every table has at that end. */
function ownWords(name: string, shared: { first?: string; last?: string; lead?: number } = {}): string[] {
  const own = rawWords(name), read = own.map(plain);
  let from = 0, to = own.length;
  while (to - from > 1 && (from < (shared.lead ?? 0) || OF_A_FILE.test(read[from]) || from === 0 && read[from] === shared.first)) from++;
  while (to - from > 1 && (OF_A_FILE.test(read[to - 1]) || to === own.length && read[to - 1] === shared.last)) to--;
  return own.slice(from, to);
}
/** A table's name without the words that say how its file came about: "users" for "stg_users_2025-06-30.csv". */
export const plainName = (name: string): string => ownWords(name).join("_") || name;

/** The word every one of several names begins, or ends, with ("shop_orders", "shop_items"); not the thing they are all about ("order_items", "order_history" with an "order_id"). */
function sharedWords(tables: readonly NamedTable[]): { first?: string; last?: string; lead?: number } {
  const words = tables.map(({ name }) => rawWords(name).map(plain));
  if (words.length < 2 || words.some((own) => own.length < 2)) return {};
  const first = words[0][0], last = words[0][words[0].length - 1], about = tables.some(({ names }) => names.some((name) => plain(name).startsWith(singular(first))));
  // Round LM-C296: "Animal_Center_Intakes" and "Animal_Center_Outcomes" are a centre's intakes and outcomes; "sales_order_items" are an order's.
  let lead = 0;
  while (words.every((own) => own.length > lead + 1 && own[lead] === words[0][lead])) lead++;
  if (lead < 2 || tables.some(({ names }) => names.some((name) => plain(name).startsWith(singular(words[0][lead - 1]))))) lead = 0;
  return { ...(lead ? { lead } : {}), ...(!about && words.every((own) => own[0] === first) ? { first } : {}), ...(words.every((own) => own[own.length - 1] === last) ? { last } : {}) };
}

/** For each table what the columns of the others call it, or undefined where that is its whole name (or nothing does). */
export function callsOf(tables: readonly NamedTable[]): (string | undefined)[] {
  if (tables.length < 2) return tables.map(() => undefined);
  const shared = sharedWords(tables), whole = tables.map(({ name }) => singular(plain(rawWords(name).join(""))));
  const endings = tables.map(({ name }) => { const own = ownWords(name, shared).map(plain); return own.map((_, at) => singular(own.slice(at).join(""))); });
  const columns = tables.map(({ names }) => names.map((name) => ({ text: plain(withoutKeyMark(name)), marked: withoutKeyMark(name) !== name.trim(), words: keyWords(name) })));
  return tables.map(({ names }, at) => {
    const ids = [...new Set(names.map(plain).filter((name) => ID_WORD.test(name)))];
    if (!ids.length) return undefined;
    const others = columns.filter((_, other) => other !== at).flat();
    const said = (stem: string) => others.some(({ text, marked }) => marked && text === stem || ids.some((id) => text === stem + id || text === `${stem}s${id}` || text === id + stem));
    // "from_status_id" names the rows of "ticket_statuses", too.
    const ending = (stem: string) => others.some(({ words }) => ids.some((id) => words.endsWith(`_${stem}_${id}`)));
    if (said(whole[at])) return undefined;
    // Two tables that may be meant ("loan_applications" and "job_applications"), or one called just so ("items" beside "order_items").
    const alone = (stem: string, cut: number) => stem.length >= SHORTEST && stem !== whole[at] && !OF_A_FILE.test(stem)
      && tables.every((other, index) => index === at || !other.names.some((name) => ID_WORD.test(plain(name))) || whole[index] !== stem && (cut === 0 && endings[index][0] !== stem || !endings[index].includes(stem)));
    return endings[at].find((stem, cut) => said(stem) && alone(stem, cut)) ?? endings[at].find((stem, cut) => ending(stem) && alone(stem, cut));
  });
}

/** "fk_order", "order_fk": what the column names without the mark that it is a key of another table. */
export const withoutKeyMark = (name: string): string => name.trim().replace(/^fk[_ -]+|[_ -]+fk$/giu, "").replace(/(?<=\p{Ll})FK$/u, "") || name.trim();

/** A column's name in small letters, its words parted by "_" and what says that it is a key last: "id_from_status", "fk_from_status" and "FromStatusId" are "from_status_id". */
export function keyWords(name: string): string {
  const own = withoutKeyMark(name), words = own.replace(/([a-z\d])([A-Z])/g, "$1_$2").toLowerCase().replace(/[^a-z\d]+/g, "_").replace(/^_+|_+$/g, "");
  return /^id_./.test(words) ? `${words.slice(3)}_id` : own !== name.trim() && !/_id$/.test(words) ? `${words}_id` : words;
}

/** The tables with what the others call them; `beside` are more tables that may name them. The same objects where nothing is to say. */
export function calledTables(tables: readonly ParsedTable[], beside: readonly NamedTable[] = []): ParsedTable[] {
  const calls = callsOf([...tables, ...beside]), shared = sharedWords([...tables, ...beside]);
  return tables.map((table, at) => {
    const own = ownWords(table.name, shared), titled = own.length < rawWords(table.name).length ? own.join("_") : undefined;
    return table.called !== undefined || table.titled !== undefined || calls[at] === undefined && titled === undefined ? table
      : { ...table, ...(calls[at] === undefined ? {} : { called: calls[at] }), ...(titled === undefined ? {} : { titled }) };
  });
}

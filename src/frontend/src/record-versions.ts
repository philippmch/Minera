// Round LM-C229: tables that keep every version of a record.
//
// A database that never forgets writes the whole order once more for each change, with the time from which that version held
// and the time until which it did: SQL Server's temporal tables, PostgreSQL's "sys_period", Oracle's flashback queries, dbt's
// snapshots, the slowly changing tables of a warehouse. SharePoint numbers the versions, Debezium and Supabase say whether a
// row was inserted or updated. "ValidTo" was taken for the end of a step, so "Submitted" was something somebody had worked
// on for two days; and an order whose amount was corrected twice went through "Draft" three times. The state began when its
// version did, and a version that changes something else is no step.

/** "dbt_valid_from", "ValidFrom" and "VALID FROM" as "valid from". */
const plain = (name: string) => name.trim().replace(/([a-z\d])([A-Z])/g, "$1 $2").toLowerCase().replace(/ü/g, "u").replace(/ö/g, "o").replace(/[^a-z\d]+/g, " ").trim().replace(/^dbt /, "").replace(/ (?:date|time|datetime|dt|ts|timestamp|at|utc)$/, "");
const SPANS: ReadonlyArray<readonly [from: RegExp, to: RegExp]> = [
  [/^(?:row )?valid from$/, /^(?:row )?valid (?:to|until|till|thru|through)$/],
  [/^(?:row )?effective (?:from|start)$|^eff(?:ective)? from$/, /^(?:row )?effective (?:to|until|end|thru|through)$|^eff(?:ective)? to$/],
  [/^sys(?:tem)? ?start$/, /^sys(?:tem)? ?end$/],
  [/^row ?start$/, /^row ?end$/],
  [/^versions ?start(?:time)?$/, /^versions ?end(?:time)?$/],
  [/^(?:sys|system|validity|valid) (?:period|range) start$/, /^(?:sys|system|validity|valid) (?:period|range) end$/],
  [/^g(?:u|ue)ltig (?:von|ab|seit)$/, /^g(?:u|ue)ltig bis$/],
];
/** The columns that say from when and until when each version of a record held, or null. */
export function validityOf(names: readonly string[]): { from: string; to: string } | null {
  const plainly = names.map(plain);
  for (const [from, to] of SPANS) {
    const start = plainly.findIndex((name) => from.test(name)), end = plainly.findIndex((name) => to.test(name));
    if (start >= 0 && end >= 0) return { from: names[start], to: names[end] };
  }
  return null;
}

/** A column that holds a state, whose versions may repeat it; "Reviewed" twice in a column of actions was done twice. */
const STATE = /(?:^|[^a-z])(?:status|state|stage|phase|zustand|statut|estado|stato)(?:[ _-]?(?:name|code|id|text))?$/;
export const holdsState = (name: string): boolean => STATE.test(name.trim().replace(/([a-z\d])([A-Z])/g, "$1 $2").toLowerCase());

const NUMBERED = /^(?:(?:row|record|doc(?:ument)?) )?(?:version|revision|rev)(?: (?:no|nr|number|num|label))?$|^(?:history|lock version)(?: id)?$/, KIND = /^(?:op|operation|dml type|dml operation|versions operation|change type|cdc operation|event type|action|type|revtype)$/;
const CHANGES = /^(?:c|u|d|r|i|insert(?:ed)?|update(?:d)?|delete(?:d)?|upsert|read|update_(?:preimage|postimage))$/i;

/** Whether each row of a table is a version of its case's record, told by its names and what its first rows hold. */
export function keepsVersions(names: readonly string[], rows: readonly (readonly string[])[], roles: { id: string; step: string }): boolean {
  if (!holdsState(roles.step)) return false;
  if (validityOf(names)) return true;
  const id = names.indexOf(roles.id), cells = (at: number) => rows.map((row) => (row[at] ?? "").trim());
  return names.some((name, at) => {
    if (name === roles.step || name === roles.id) return false;
    const said = plain(name.replace(/^(?:after|payload)\./, "")), values = cells(at);
    if (KIND.test(said)) { const filled = values.filter(Boolean); return filled.length > 0 && filled.every((value) => CHANGES.test(value)); }
    // Each version of a record has a number of its own.
    return NUMBERED.test(said) && values.every((value) => /^v?\d+(?:\.\d+)?$/i.test(value)) && new Set(values).size > 1 && new Set(rows.map((row, r) => `${row[id] ?? ""}\n${values[r]}`)).size === rows.length;
  });
}

/** The time column of a table of versions whose end was taken for it: when the state began. */
export function versionTime(names: readonly string[], roles: { caseColumn?: string; activityColumn?: string; timestampColumn?: string }): string | null {
  const span = roles.activityColumn && roles.timestampColumn && roles.caseColumn && holdsState(roles.activityColumn) ? validityOf(names) : null;
  return span && roles.timestampColumn === span.to ? span.from : null;
}

/** Who wrote each version ("ModifiedBy") rather than whose record it is; today's versions, first in a table, name each case once and do not show that. */
export function versionAuthor(names: readonly string[], roles: { activityColumn?: string; resourceColumn?: string }): string | null {
  if (!roles.resourceColumn || !roles.activityColumn || !holdsState(roles.activityColumn) || !validityOf(names) || !/(?:^|[^a-z])owner(?:[ _]?(?:name|id))?$/i.test(roles.resourceColumn.trim())) return null;
  return names.find((name) => /^(?:last )?(?:modified|changed|updated|edited) by(?: (?:user|name|id))?$/.test(plain(name))) ?? null;
}

/** What is said of the rows left out. */
export function versionsReadText(step: string, kept: number, all: number): string {
  return `Each row is a version of its record, written whenever something in it changed; only those that change its “${step}” are steps (${kept.toLocaleString("en-US")} of ${all.toLocaleString("en-US")}).`;
}

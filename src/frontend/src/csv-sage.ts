// Round LM-C235: the transactions Sage 50 lists ("No, Type, Account, Date, Ref, Details, Net, Tax"), in its audit trail and
// in the activity of its customers and suppliers.
//
// Each has a running number, so the numbers were taken for cases, each with its date and the day of the bank's statement as
// its two steps. What belongs together is the invoice in "Ref": billed, credited, paid. The kind of a transaction is a code.
/** What the codes stand for, in Sage's own words. */
export const SAGE_TYPES: ReadonlyMap<string, string> = new Map([
  ["SI", "Sales invoice"], ["SC", "Sales credit"], ["SR", "Sales receipt"], ["SA", "Sales receipt on account"], ["SD", "Sales discount"], ["SP", "Sales refund"],
  ["PI", "Purchase invoice"], ["PC", "Purchase credit"], ["PP", "Purchase payment"], ["PA", "Purchase payment on account"], ["PD", "Purchase discount"], ["PR", "Purchase refund"],
  ["BP", "Bank payment"], ["BR", "Bank receipt"], ["CP", "Cash payment"], ["CR", "Cash receipt"], ["VP", "Credit card payment"], ["VR", "Credit card receipt"], ["JD", "Journal debit"], ["JC", "Journal credit"],
]);
const TYPE = /^(?:tran(?:saction)?[ ._-]?)?(?:type|tp)$/i, REF = /^(?:invoice |inv\.? )?ref(?:erence|\.)?$/i, ACCOUNT = /^(?:account|a\/c|acc(?:ount)?[ ._-]?(?:ref|no|code|number)\.?)$/i, DATE = /^(?:tran(?:saction)?[ ._-]?)?date$/i;

export interface SageColumns { caseColumn: string; activityColumn: string; timestampColumn: string }

/** The columns of a list of Sage's transactions; null for any other table. */
export function sageColumns(names: readonly string[], rows: readonly (readonly string[])[]): SageColumns | null {
  const at = (pattern: RegExp) => names.findIndex((name) => pattern.test(name.trim())), type = at(TYPE), ref = at(REF), account = at(ACCOUNT), date = at(DATE);
  if ([type, ref, account, date].includes(-1)) return null;
  const cell = (row: readonly string[], place: number) => (row[place] ?? "").trim(), types = new Set(rows.map((row) => cell(row, type)).filter(Boolean));
  if (types.size < 2 || !types.has("SI") && !types.has("PI") || ![...types].every((code) => SAGE_TYPES.has(code))) return null;
  // A payment may carry the bank's reference and not the invoice's: then only the account joins the two.
  const kinds = new Map<string, Set<string>>();
  for (const row of rows) if (cell(row, ref)) kinds.set(cell(row, ref), (kinds.get(cell(row, ref)) ?? new Set()).add(cell(row, type)));
  const joined = [...kinds.values()].filter((of) => of.size > 1).length;
  return { caseColumn: names[joined >= 0.2 * kinds.size && joined ? ref : account], activityColumn: names[type], timestampColumn: names[date] };
}

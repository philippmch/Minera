// Round LM-C324: what is asked for again under a number of its own.
//
//   work_reference_number  object_reference  event_type
//   OP19000001             OP19000001-01     PERMIT_SUBMITTED, PERMIT_REFUSED
//   OP19000001             OP19000001-02     PERMIT_SUBMITTED, PERMIT_GRANTED, WORK_START, WORK_STOP
//
// A permit that is refused is asked for once more, and the second application is numbered on. With a case for each application every refused one
// ended there, and nothing said what a refusal costs the works. The column beside it holds the number both have in common: that is the case, where the
// next one only begins once the one before is over. The lines of an order ("PO-100-10", "PO-100-20") go side by side and stay cases of their own.

/** Numbers with several tries at least in the rows looked at, and the part of these whose tries follow one another; most have a single one. */
const AGAIN = 3, IN_TURN = 0.95, MOST_TRIES = 1.6;
const TRY = /^[-_/. ]?(?:[a-z]{1,2})?\d{1,2}$/i;

/** The column that names what a case's number is a try of; undefined where there is none. `rows`: in the order they happened. */
export function wholeOfTries(names: readonly string[], rows: readonly (readonly string[])[], caseColumn: string | undefined): string | undefined {
  const at = caseColumn === undefined ? -1 : names.indexOf(caseColumn);
  if (at < 0) return undefined;
  return names.find((_, whole) => {
    if (whole === at) return false;
    const tries = new Map<string, Map<string, { first: number; last: number }>>();
    for (const [place, row] of rows.entries()) {
      const own = (row[at] ?? "").trim(), all = (row[whole] ?? "").trim();
      if (!own && !all) continue;
      if (all.length < 3 || !own.startsWith(all) || !TRY.test(own.slice(all.length))) return false;
      let of = tries.get(all);
      if (!of) tries.set(all, of = new Map());
      const seen = of.get(own);
      if (seen) seen.last = place; else of.set(own, { first: place, last: place });
    }
    const again = [...tries.values()].filter((of) => of.size > 1), all = [...tries.values()].reduce((sum, of) => sum + of.size, 0);
    if (again.length < AGAIN || all > MOST_TRIES * tries.size) return false;
    const inTurn = again.filter((of) => { const spans = [...of.values()].sort((a, b) => a.first - b.first); return spans.every(({ first }, next) => next === 0 || first > spans[next - 1].last); });
    return inTurn.length >= IN_TURN * again.length && again.some((of) => [...of.values()].some(({ first, last }) => last > first));
  });
}

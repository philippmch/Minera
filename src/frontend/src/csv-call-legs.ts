// Round LM-C244: what goes from place to place under one number: a call through a call centre, and one piece of an order through a line.

const folded = (name: string) => name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/([a-z\d])([A-Z])/g, "$1 $2").toLowerCase().replace(/[\s_-]+/g, " ").trim();
const cells = (rows: readonly string[][], index: number) => rows.map((row) => (row[index] ?? "").trim());

/** Whether a column has another value within some of the cases, and how many rows the cases have on average. */
function within(rows: readonly string[][], caseIndex: number, index: number): { moves: boolean; each: number } {
  const held = new Map<string, string>();
  let moves = false;
  for (const row of rows) {
    const id = (row[caseIndex] ?? "").trim(), value = (row[index] ?? "").trim(), before = held.get(id);
    if (before === undefined) held.set(id, value); else moves ||= before !== value;
  }
  return { moves, each: rows.length / Math.max(1, held.size) };
}

/** The columns only a list of calls has: two of them tell one. */
const OF_CALLS = /^(?:call(?:ing|ed|er|ee)?(?: ?(?:id|time|type|number|party|pty|name|line id))?|ani|dnis|callee type|talk(?:ing)?(?: ?time)?|ring(?:ing)?(?: ?time)?|queue ?time|hold ?time|acw ?time|answer time|disp ?(?:vdn|split)|seg ?(?:start|stop)|ucid)$/;
/** How a leg of a call went, of which kind it was or in which order it came. */
const HOW_IT_WENT = /^(?:(?:call|contact|last leg|leg) ?)?(?:status|answered|segment|leg(?: ?(?:id|no|number))?|type|kind|direction|disposition|outcome|result)(?: reason)?$/;
/** Where a call went, the surest first: the kind of place (a menu, a queue, a person), the group it waited for, then whoever was called. */
const PLACES: readonly RegExp[] = [/^(?:user|callee|destination|endpoint) type$/, /^(?:disp ?)?split(?: ?skill)?$|^(?:skill|queue|hunt group|ring group|csq)(?: ?names?)?$/, /^(?:to|callee|destination|called(?: ?(?:party|name|line id))?)(?: name)?$/, /^(?:called|destination) (?:number|dn)$/];
/** One call: who calls again is a case of another kind, whose steps are how each call ended. */
const ONE_CALL = /^(?:(?:call|contact|correlation|session|interaction|conversation|linked|master|global)(?: ?(?:call|contact))? ?(?:id|guid|key|no|number)|ucid)$/;
const ANSWERED_BY = /^(?:ans ?login|answered by|agent(?: ?(?:id|name|login))?)$/;

/**
 * The legs of a call (Avaya's segments, 3CX's call log, Webex' detailed history): each row says to which menu, queue or person the call
 * went on. They opened with "1", "2", "3" for steps, or with "Answered". Undefined where the steps say more than that.
 */
export function callWentTo(names: readonly string[], rows: readonly string[][], caseColumn: string | undefined, activityColumn: string | undefined): { place: string; agent?: string } | undefined {
  const at = caseColumn === undefined ? -1 : names.indexOf(caseColumn), known = names.map(folded);
  if (at < 0 || rows.length < 10 || !ONE_CALL.test(known[at]) || activityColumn !== undefined && !HOW_IT_WENT.test(folded(activityColumn)) || known.filter((name) => OF_CALLS.test(name)).length < 2) return undefined;
  for (const words of PLACES) {
    const place = names.findIndex((name, index) => {
      if (index === at || name === activityColumn || !words.test(known[index])) return false;
      const told = cells(rows, index), kinds = new Set(told.filter(Boolean)).size, { moves, each } = within(rows, at, index);
      // Whom a sales team calls is another number on each row: no place many calls go to.
      return told.filter(Boolean).length >= 0.8 * rows.length && kinds > 1 && kinds <= Math.min(60, 0.3 * rows.length) && moves && each >= 1.2;
    });
    if (place < 0) continue;
    const agent = names.findIndex((_, index) => index !== place && index !== at && ANSWERED_BY.test(known[index]) && 2 * cells(rows, index).filter(Boolean).length >= rows.length);
    return { place: names[place], ...(agent < 0 ? {} : { agent: names[agent] }) };
  }
  return undefined;
}

/** When a call was over, the surest first; "Answer time" ended nothing but its ringing. */
const OVER = /^(?:release|disconnect(?:ed)?|hang ?up|end|clear|seg ?stop)(?: ?time)?$/, BEGAN = /^(?:call )?(?:start|begin|setup|initiated?)(?: ?time)?$/;
const TAKEN = /^(?:answer(?:ed)?|connect(?:ed)?|pick ?up|ring(?:ing)?)(?: ?time)?$/, LASTED = /^(?:(?:call|talk) )?duration(?: ?\(?s(?:ec(?:onds)?)?\)?)?$/;

/**
 * The time of a call's leg where the picker took the one at which it was answered: the one at which it was over, else, where a column says how
 * long it lasted, the one at which it began.
 */
export function callTime(names: readonly string[], rows: readonly string[][], timestampColumn: string | undefined): string | undefined {
  const known = names.map(folded), at = timestampColumn === undefined ? -1 : names.indexOf(timestampColumn), filled = (index: number) => cells(rows, index).filter(Boolean).length >= 0.9 * rows.length;
  if (at < 0 || !TAKEN.test(known[at]) || known.filter((name) => OF_CALLS.test(name)).length < 2) return undefined;
  const over = known.findIndex((name, index) => OVER.test(name) && filled(index)), began = known.findIndex((name, index) => BEGAN.test(name) && filled(index));
  return over >= 0 ? names[over] : began >= 0 && known.some((name) => LASTED.test(name)) ? names[began] : undefined;
}

const ORDER = /^(?:(?:mfg|manufacturing|production|prod|work|shop|process|fertigungs?|produktions?) ?(?:order|auftrag)|mo|order|lot|batch|charge)(?: ?(?:id|no|nr|number|name|nummer))?$/;
const PIECE = /^(?:container|serial|sn|sfc|unit ?serial|panel|wafer|piece|seriennummer)(?: ?(?:id|no|nr|number|name|nummer))?$/;

/**
 * The pieces of a production order, each on its own way through the line (Siemens Opcenter's "Container" beside "Mfg Order"): an order of ten
 * was one case with every step ten times.
 */
export function pieceBeside(names: readonly string[], rows: readonly string[][], caseColumn: string | undefined): string | undefined {
  const at = caseColumn === undefined ? -1 : names.indexOf(caseColumn);
  if (at < 0 || rows.length < 10 || !ORDER.test(folded(caseColumn!))) return undefined;
  const orders = new Set(cells(rows, at)).size;
  return names.find((name, index) => {
    if (index === at || !PIECE.test(folded(name))) return false;
    const told = cells(rows, index), pieces = new Set(told).size;
    // Every piece of one order only, several of them in an order, and several steps for each.
    return told.every(Boolean) && pieces >= 1.5 * orders && pieces * 1.5 <= rows.length && !within(rows, index, at).moves;
  });
}

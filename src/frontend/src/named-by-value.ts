// Round LM-C316: steps called by a value of the column they are held to.
//
// A bill goes "Introduced in House → … → Received in Senate" where it began in the one chamber, and the other way round where it began in
// the other. "74% of the cases with organization “House” go through “Received in Senate”, none of the others" says this over again: the
// others are received in the House. A step that names one of the column's own values is laid out by it where one side never comes there.
const NEVER = 0.02, LETTERS = 3;
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Whether a step's name holds one of the values as words of its own. */
export function namesOneOf(step: string, values: readonly string[]): boolean {
  const own = values.map((value) => value.trim()).filter((value) => value.length >= LETTERS && /\p{L}{3}/u.test(value));
  return own.some((value) => new RegExp(`(?<![\\p{L}\\d])${escaped(value)}(?![\\p{L}\\d])`, "iu").test(step));
}

/** Whether that cases with a value come to a step, and (nearly) none of the others or the other way round, only says how the step is called. */
export const laidOutByName = (step: string, values: readonly string[], held: number, others: number): boolean => Math.min(held, others) <= NEVER && Math.max(held, others) > NEVER && namesOneOf(step, values);

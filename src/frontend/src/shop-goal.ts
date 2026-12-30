// Round LM-C309: how many of the visits to a shop end in a purchase.
//
// The first line about how a web shop's visits end was "21% end with “product_view”, 19% with “catalog”, 12% with “search”", which
// is where people happened to close the page. Whoever keeps a shop asks how many buy. That is a step its visits come to and often go on
// from (a review, another look around), so it is no end of them, and nothing named it.
import type { ComparisonText } from "./compare";
import { shareText } from "./share-words";

const plain = (name: string) => name.toLowerCase().replace(/([a-z])_?([0-9]+)$/u, "$1").replace(/[\s_\-./]+/gu, " ").trim();
const GOAL = /^(?:purchase[ds]?|buy|bought|transactions?|conver(?:sion|ted)|sign(?:ed)? ?up|subscribed?|(?:order|purchase|checkout|payment|booking|sign ?up|registration|subscription) (?:completed?|placed|confirmed|confirmation|success(?:ful)?|submitted|done|finished)|(?:completed?|placed?|submit(?:ted)?) (?:order|purchase|checkout|booking)|payment success|gekauft|kauf|bestellung (?:abgeschlossen|aufgegeben)|compra|achat)$/u;
const LOOKING = /(?:^| )(?:view(?:ed|s)?|page|home(?:page)?|search|catalog(?:ue)?|category|cart|basket|wishlist|product|landing|browse|click(?:ed)?|visit|session start|warenkorb|suche|panier|carrito)(?: |$)/u;
/** Steps of looking around for the log to be of visits; and the part of them that come to the step: a step nearly all or hardly any come to says nothing of that kind. */
const LOOKS = 3, NEARLY_ALL = 0.8, HARDLY_ANY = 0.002;

export interface ShopGoal { step: number; cases: number; of: number; }

/** The step that visits to a shop are for, and how many come to it; null in any other log. */
export function shopGoal({ activities, variants, trace_count: of }: { activities: readonly { name: string }[]; variants: readonly { activities: readonly number[]; count: number }[]; trace_count: number }): ShopGoal | null {
  const names = activities.map(({ name }) => plain(name)), goals = names.flatMap((name, step) => GOAL.test(name) ? [step] : []);
  if (!goals.length || names.filter((name, step) => !goals.includes(step) && LOOKING.test(name)).length < LOOKS) return null;
  const come = new Map(goals.map((step) => [step, 0]));
  let counted = 0;
  for (const { activities: path, count } of variants) { counted += count; for (const step of goals) if (path.includes(step)) come.set(step, come.get(step)! + count); }
  // A long list of paths may be cut short: then nothing is counted.
  if (counted !== of) return null;
  // Of "checkout completed" and "purchase" the one further on, which fewer come to.
  const [found] = [...come].filter(([, cases]) => cases > HARDLY_ANY * of && cases < NEARLY_ALL * of).sort((a, b) => a[1] - b[1]);
  return found ? { step: found[0], cases: found[1], of } : null;
}

/** "13% of the cases come to “purchase”: 470 of 3,605." */
export const shopGoalSentence = ({ step, cases, of }: ShopGoal, names: readonly string[]): ComparisonText[] =>
  [{ b: `${shareText(cases, of)} of the cases come to “${names[step]}”` }, `: ${cases.toLocaleString("en-US")} of ${of.toLocaleString("en-US")}.`];

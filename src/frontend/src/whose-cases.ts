// Round LM-C348: which columns say whose case it is: the customer, the patient, the machine (cases-again.ts).
import type { AttributeBreakdown } from "./attribute-breakdown";

/** Values one has at least, cases that are not the first of theirs, and cases each has on average at most: of a region with half of the cases there is always an earlier one. */
const FEWEST_VALUES = 30, FEWEST = 30, MOST_EACH = 12;
/** A number that names somebody, or something; any other one is the same twice by luck. */
const NAMES_ONE = /(^|[^\p{L}])(id|no|nr|num|nº|n°|number|nummer|numero|número|numéro|code|customer|client|kunde|cliente|patient|paciente|paziente|member|mitglied|user|account|konto|machine|maschine|equipment|asset|device|gerät|vehicle|fahrzeug|vin|serial|supplier|vendor|lieferant|employee|person|applicant|policy|contract|vertrag|subject|mrn|ssn|phone|msisdn)([^\p{L}]|$)|(id|nr|nummer|number|no)$/iu;
const spaced = (key: string): string => key.replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2").replace(/_+/gu, " ");

/** Whether a column holds one value a case that may name whose it is, and not an amount two of them share by luck. */
export const namesOne = ({ key, level, perCase, numeric, dates, list, restates }: AttributeBreakdown): boolean => (level === "case" || perCase) && !dates && !list && !restates && (!numeric || NAMES_ONE.test(spaced(key)));
/** And says whose case it is: a customer, a machine, each with a few of the cases and some with more than one. */
export const saysWhose = (entry: AttributeBreakdown): boolean =>
  namesOne(entry) && !entry.howFar && entry.distinct >= FEWEST_VALUES && entry.cases - entry.distinct >= FEWEST && entry.cases <= MOST_EACH * entry.distinct;

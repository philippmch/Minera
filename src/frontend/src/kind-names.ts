// Round LM-C305: columns whose name reads as what came of a case ("State", "Status") and whose values say what kind of case it is:
// the state a claim is from, what a library's user is, how a customer is ranked. "32% of the cases with State “FL” end with “Claim
// Denied”, 9% of the others" was said nowhere, as a "State" was how a case stands, whatever it held.

import { closesCases, isStage } from "./closing-step";
import { DONE_WITH, isVerdict, NOT_DONE, STILL_OPEN, WENT_RIGHT, WENT_WRONG } from "./verdict-words";

/** Whether a value reads as how a case stands or what came of it. */
const saysHowItStands = (value: string): boolean => { const text = value.trim(); return isVerdict(text) || closesCases(text) || isStage(text) || [WENT_WRONG, WENT_RIGHT, STILL_OPEN, DONE_WITH, NOT_DONE].some((said) => said.test(text)); };
const words = (label: string): string => label.replace(/^\w+:/u, "").replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2").replace(/[_\s./-]+/gu, " ").trim().toLowerCase();

/** The names that say either: a result, a decision or an outcome says no kind. */
const EITHER = /(?:^| )(?:status|state|states|estado|statut|stato|staat)(?: |$)/u;
/** Whose status it is: that of a person or a customer, as they are before their case begins. */
const OF_SOMEBODY = /(?:^| )(?:customer|client|patron|borrower|member|membership|student|employment|marital|civil|family|veteran|military|smok(?:ing|er)|loyalty|residen(?:cy|ce|t)|citizenship|immigration|vip|donor|household|housing|flyer) (?:status|state)$/u;

const split = (text: string) => text.toLowerCase().split("|");
/** The states and provinces exports name, by their codes and in full: of the United States, Canada, Australia, Brazil, Mexico and India. */
const PLACES = new Set([
  ...split("al|ak|az|ar|ca|co|ct|de|fl|ga|hi|id|il|in|ia|ks|ky|la|me|md|ma|mi|mn|ms|mo|mt|ne|nv|nh|nj|nm|ny|nc|nd|oh|ok|or|pa|ri|sc|sd|tn|tx|ut|vt|va|wa|wv|wi|wy|dc|pr|vi|gu|as|mp"),
  ...split("Alabama|Alaska|Arizona|Arkansas|California|Colorado|Connecticut|Delaware|Florida|Georgia|Hawaii|Idaho|Illinois|Indiana|Iowa|Kansas|Kentucky|Louisiana|Maine|Maryland|Massachusetts|Michigan|Minnesota|Mississippi|Missouri|Montana|Nebraska|Nevada|New Hampshire|New Jersey|New Mexico|New York|North Carolina|North Dakota|Ohio|Oklahoma|Oregon|Pennsylvania|Rhode Island|South Carolina|South Dakota|Tennessee|Texas|Utah|Vermont|Virginia|Washington|West Virginia|Wisconsin|Wyoming|District of Columbia|Washington DC|Puerto Rico"),
  ...split("ab|bc|mb|nb|nl|ns|nt|nu|on|pe|qc|sk|yt|Alberta|British Columbia|Manitoba|New Brunswick|Newfoundland and Labrador|Nova Scotia|Ontario|Prince Edward Island|Quebec|Québec|Saskatchewan|Yukon"),
  ...split("nsw|vic|qld|sa|tas|act|New South Wales|Victoria|Queensland|South Australia|Western Australia|Tasmania|Northern Territory|Australian Capital Territory"),
  ...split("ac|ap|am|ba|ce|df|es|go|ma|mt|ms|mg|pb|pr|pe|pi|rj|rn|rs|ro|rr|sc|sp|se|to|Acre|Alagoas|Amapá|Amazonas|Bahia|Ceará|Distrito Federal|Espírito Santo|Goiás|Maranhão|Mato Grosso|Mato Grosso do Sul|Minas Gerais|Pará|Paraíba|Paraná|Pernambuco|Piauí|Rio de Janeiro|Rio Grande do Norte|Rio Grande do Sul|Rondônia|Roraima|Santa Catarina|São Paulo|Sao Paulo|Sergipe|Tocantins"),
  ...split("Aguascalientes|Baja California|Baja California Sur|Campeche|Chiapas|Chihuahua|Ciudad de México|CDMX|Coahuila|Colima|Durango|Guanajuato|Guerrero|Hidalgo|Jalisco|Estado de México|México|Michoacán|Morelos|Nayarit|Nuevo León|Oaxaca|Puebla|Querétaro|Quintana Roo|San Luis Potosí|Sinaloa|Sonora|Tabasco|Tamaulipas|Tlaxcala|Veracruz|Yucatán|Zacatecas"),
  ...split("Andhra Pradesh|Arunachal Pradesh|Assam|Bihar|Chhattisgarh|Goa|Gujarat|Haryana|Himachal Pradesh|Jharkhand|Karnataka|Kerala|Madhya Pradesh|Maharashtra|Manipur|Meghalaya|Mizoram|Nagaland|Odisha|Punjab|Rajasthan|Sikkim|Tamil Nadu|Telangana|Tripura|Uttar Pradesh|Uttarakhand|West Bengal|Delhi"),
]);
/** The part of the cases whose value must be a place; the rest are abroad, or written wrongly. */
const IN_PLACES = 0.9;
/** The newest cases looked at, the fewest of them, and how far apart from the others' their values' shares may lie. */
const NEWEST = 0.05, FEWEST_NEW = 40, AS_BEFORE = 0.12;
/** A value whose cases do a step this much more, or less, often than the others says what became of them. */
const DECIDES = 0.6;

export interface NamedColumn { key: string; values: readonly { value: string; cases: number }[]; }
/** What the log says of a bare "Status": whether it says how far the cases have come, the share of each value among the newest cases and the others, and how far apart the values' cases are at any step. */
export interface KindEvidence { howFar: boolean; newest: () => { count: number; furthest: number }; widestStep: () => number; }

/** Whether a column named like a status says what kind of case each is. */
export function holdsKinds({ key, values }: NamedColumn, evidence: KindEvidence): boolean {
  const name = words(key);
  if (!EITHER.test(name) || values.length < 2) return false;
  const all = values.reduce((sum, { cases }) => sum + cases, 0), places = values.filter(({ value }) => PLACES.has(value.trim().toLowerCase()));
  // "OK" is Oklahoma, and what most parts are that are not "NOK".
  if (places.length > 1 && places.reduce((sum, { cases }) => sum + cases, 0) >= IN_PLACES * all) return true;
  if (evidence.howFar || values.some(({ value }) => saysHowItStands(value))) return false;
  if (OF_SOMEBODY.test(name)) return true;
  // A bare "Status": a case that has just begun has the value it will end with, and no value goes with a step of its own.
  const { count, furthest } = evidence.newest();
  return count >= FEWEST_NEW && furthest <= AS_BEFORE && evidence.widestStep() <= DECIDES;
}
export const newestOf = (size: number): number => Math.max(FEWEST_NEW, Math.round(NEWEST * size));

/** The columns known to say what kind of case each is, with the values they did so with: of a filtered log too, whose few cases may not tell. */
const known = new Map<string, Set<string>>();
/** Notes of a column of the open log what its values say. */
export function noteKinds({ key, values }: NamedColumn, kinds: boolean): void {
  if (!EITHER.test(words(key))) return;
  if (kinds) known.set(key, new Set(values.map(({ value }) => value)));
  else if (known.has(key) && !values.every(({ value }) => known.get(key)!.has(value))) known.delete(key);
}
/** Whether a column, by its name, is known to say what kind of case each is. */
export const namesKinds = (label: string): boolean => known.size > 0 && known.has(label);

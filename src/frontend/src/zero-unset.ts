// Round LM-C209: a 0 that stands for "not known".
//
// A bank's offers have a CreditScore of 0 where nobody asked for one, and one between 541 and 1,145 where somebody did. The
// zeros were numbers like the others: "8% of the cases with CreditScore under 1 and ...", "Cases with CreditScore under 750
// and OfferedAmount under 7,000 typically wait 5.9 days", of which most had no score at all. Where a column says how much
// somebody or something is (a score, an age, a weight, a year), and hardly any of its other numbers come near 0, the zeros
// are a row by themselves, and the ranges and limits are those of the others.
import { measureNamed } from "./measures";

/** What nobody and nothing has none of. An amount of money, a discount, a count or a time may well be 0. */
const HAS_ONE = /(?:^|[^\p{L}])(?:scores?|scoring|age|alter|âge|edad|leeftijd|età|idade|years?|baujahr|jahrgang|année|año|weight|gewicht|poids|peso|bmi|temperature|temperatur|température|temperatura|temp|pressure|druck|pulse|puls|heart rate|height|größe|taille|speed|geschwindigkeit|income|einkommen|salary|gehalt|salaire|salario)(?!\p{L})/iu;
/** Named so, a 0 is something: "Age (days)" of a ticket, "years of experience", the score of a match, a change. */
const MAY_BE_NONE = /(?:^|[^\p{L}])(?:experience|seniority|employed|days|hours|minutes|tage|stunden|minuten|change|difference|delta|loss|gain|goals?|errors?|fraud|risk|views|clicks|followers|downloads)(?!\p{L})/iu;
/** Cases with a 0 and with a number, and different numbers, before it is asked; how near to 0 the lowest of the others may come, as a part of the middle one. */
const FEWEST = 20, NUMBERS = 13, NEAR_NONE = 0.3;
const spaced = (name: string) => name.replace(/^\w+:/u, "").replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2").replace(/_/g, " ");

/** Whether the 0 of a column of numbers, each with its cases, stands for none given. */
export function zeroIsUnset(name: string, numbers: readonly (readonly [value: number, cases: number])[]): boolean {
  const zeros = numbers.reduce((sum, [value, cases]) => value === 0 ? sum + cases : sum, 0), words = spaced(name);
  if (zeros < FEWEST || !(HAS_ONE.test(words) || measureNamed(name)) || MAY_BE_NONE.test(words)) return false;
  // Round OT: put in order only where there are zeros: a big log has 400,000 different numbers in a column.
  const others = numbers.filter(([value]) => value !== 0).sort((a, b) => a[0] - b[0]);
  if (others.length < NUMBERS) return false;
  const cases = others.reduce((sum, [, own]) => sum + own, 0), at = (share: number) => { let passed = 0; for (const [value, own] of others) if ((passed += own) > share * cases) return value; return others[others.length - 1][0]; };
  return cases >= FEWEST && others[0][0] > 0 && at(0.02) >= NEAR_NONE * at(0.5);
}

/** A number of a column as it counts: NaN where there is none, or a 0 that says so. */
export const givenNumber = (value: string | null | undefined, unset: boolean | undefined): number => { const number = value ? Number(value) : NaN; return unset && number === 0 ? NaN : number; };

/** The numbers of a column, one a case, without the zeros that stand for none given. */
export function withoutUnset(name: string, values: Float64Array): Float64Array {
  if (!values.includes(0)) return values;
  const cases = new Map<number, number>();
  for (const value of values) if (!Number.isNaN(value)) cases.set(value, (cases.get(value) ?? 0) + 1);
  return zeroIsUnset(name, [...cases]) ? values.map((value) => value === 0 ? NaN : value) : values;
}

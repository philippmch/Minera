// Round LM-C353: the figures a sentence of "In short" sets side by side, for a chart below it.
//
// "52% of the cases with Channel “Phone” go through “Documents requested”, 12% of the others" is two bars. The findings
// come from some fifty places, each with figures of its own, but they say what they compare in a few ways, so it is read
// from the sentence. What is said in another way gets no bars rather than wrong ones.

export interface FindingBar {
  /** Who it is: "Cases with Channel “Phone”", "The others". */
  name: string;
  /** A share from 0 to 1, or seconds. */
  value: number;
  /** As the sentence has it: "12%", "none", "9.8 days". */
  words: string;
  /** What the finding is about, not what it is held against. */
  own: boolean;
}
export interface FindingBars { kind: "share" | "time" | "amount"; bars: FindingBar[]; }

const SHARE = "(?:(?:over |under )?\\d+(?:\\.\\d+)?%|[Nn]one|[Aa]ll|[Nn]early all)", TIME = "[\\d,]+(?:\\.\\d+)? (?:working )?(?:ms|seconds?|minutes?|hours?|days?|weeks?|months?|years?)";
const SECONDS: Readonly<Record<string, number>> = { ms: 0.001, second: 1, minute: 60, hour: 3600, day: 86_400, week: 604_800, month: 2_629_800, year: 31_557_600 };
const AMOUNT = "-?[\\d,]+(?:\\.\\d+)?(?: (?!days?|hours?|minutes?|seconds?|weeks?|months?|years?|ms|times)[\\p{L}€$£²³°/]{1,5})?";
const FIGURE = new RegExp(`^(?:${SHARE}|${TIME}|${AMOUNT})$`, "u");

function measured(words: string, dayHours?: number): { kind: FindingBars["kind"]; value: number } | null {
  const share = /^(?:over |under )?(\d+(?:\.\d+)?)%$/.exec(words);
  if (share) return { kind: "share", value: Number(share[1]) / 100 };
  if (/^none$/i.test(words)) return { kind: "share", value: 0 };
  if (/^(?:nearly )?all$/i.test(words)) return { kind: "share", value: 1 };
  const time = /^([\d,]+(?:\.\d+)?) (?:working )?(ms|[a-z]+?)s?$/.exec(words), size = time && SECONDS[time[2]];
  if (size) return { kind: "time", value: Number(time[1].replace(/,/g, "")) * (time[2] === "day" && dayHours ? dayHours * 3600 : size) };
  const amount = /^(-?[\d,]+(?:\.\d+)?)/.exec(words);
  return amount ? { kind: "amount", value: Number(amount[1].replace(/,/g, "")) } : null;
}

const upper = (text: string) => text.charAt(0).toLocaleUpperCase("en") + text.slice(1);
/** What follows the cases a sentence is about. */
const DOES = "(?<! that )(?:go|come|comes|goes|end|take|do|are|finish|begin|wait|typically|have|never|still|were|spend|stop)";
const QUOTE = "\u0001", QUOTED = `${QUOTE}\\d+${QUOTE}`;

/** Each with the names of its bars by place: text, or the number of the group that holds them. */
const SAID: readonly { as: RegExp; bars: (m: RegExpExecArray) => [name: string, figure: string, own?: boolean][] }[] = [
  // "17% of the cases with A and B end with “x”; with only the first of the two it is 3%, with only the second 4%."
  { as: new RegExp(`^(${SHARE}) of the (cases (?:with|whose|that|by) .+?) ${DOES} .*?; with only the first of the two it is (${SHARE}), with only the second (${SHARE})`), bars: (m) => [[m[2], m[1], true], ["With only the first of the two", m[3]], ["With only the second", m[4]]] },
  { as: new RegExp(`^(Cases (?:with|whose|that|by) .+?) typically (?:take|wait|spend) (${TIME})\\b.*?; with only the first of the two it is (${TIME}), with only the second (${TIME})`), bars: (m) => [[m[1], m[2], true], ["With only the first of the two", m[3]], ["With only the second", m[4]]] },
  { as: new RegExp(`^(${SHARE}) of the (cases (?:with|whose|that|by) .+?) ${DOES} .*?; with only one of the two it is (${SHARE})`), bars: (m) => [[m[2], m[1], true], ["With only one of the two", m[3]]] },
  { as: new RegExp(`^(Cases (?:with|whose|that|by) .+?) typically (?:take|wait|spend) (${TIME})\\b.*?; with only one of the two it is (${TIME})`), bars: (m) => [[m[1], m[2], true], ["With only one of the two", m[3]]] },
  // "42% of the cases that start on a Monday between 8:00 and 10:00 end with “x”; 3% of the others that start on a Monday, 3% of the others that start between …"
  { as: new RegExp(`^(${SHARE}) of the (cases .+?) ${DOES} [^;]*?; (${SHARE}) of the (others that [^,]+), (${SHARE}) of the (others that [^,.]+)`), bars: (m) => [[m[2], m[1], true], [`The ${m[4]}`, m[3]], [`The ${m[6]}`, m[5]]] },
  // "52% of the cases with A go through “x”, 12% of the others" and "…, otherwise 8%".
  { as: new RegExp(`^(${SHARE}) of the (cases (?:with|whose|that|by|started|where) .+?) ${DOES} [^;]*?, (?:and )?(${SHARE}) of (the others|those [^,.;]+|the other [^,.;]+|cases [^,.;]+)`), bars: (m) => [[m[2], m[1], true], [m[4], m[3]]] },
  // "24% of the cases where A does “x” between 16:00 and 20:00 go through “y”; 4% of the others where A does “x”, 5% of the others with “x” between …"
  { as: new RegExp(`^(${SHARE}) of the (cases where .+?) ${DOES} [^;]*?; (${SHARE}) of the (others [^,]+), (${SHARE}) of the (others [^,.]+)`), bars: (m) => [[m[2], m[1], true], [`The ${m[4]}`, m[3]], [`The ${m[6]}`, m[5]]] },
  // "9 cases with A are still at “x”, typically for 18.1 days now: 82% of those that came to it in that time, none of the others".
  { as: new RegExp(`^[\\d,]+ (cases with .+?) are still at [^:]*: (${SHARE}) of those that came to it in that time, (${SHARE}) of (the others)`), bars: (m) => [[m[1], m[2], true], [m[4], m[3]]] },
  // "When “Claim decided” comes more than 21 days after the start, 28% of the cases go on to “x”, otherwise 8%."
  { as: new RegExp(`^((?:When|Where|If) .+?), (${SHARE}) of (?:the cases|them) ${DOES} .*?, otherwise (${SHARE})`), bars: (m) => [[m[1], m[2], true], ["Otherwise", m[3]]] },
  // "Cases with A take longer: typically 17.9 days, the others 9.8 days." and "… typically wait 39 days from “a” to “b”, the others 10 days."
  { as: new RegExp(`^(Cases (?:with|whose|that|by|going|where) .+?) (?:take|need|wait|spend) (?:much |far )?(?:longer|less time)[^:.]*: typically (${TIME}), the others (${TIME})`), bars: (m) => [[m[1], m[2], true], ["The others", m[3]]] },
  { as: new RegExp(`^(Cases (?:with|whose|that|by|going|where) .+?) typically (?:take|wait|spend) (${TIME})\\b[^;.]*?, the others (${TIME})`), bars: (m) => [[m[1], m[2], true], ["The others", m[3]]] },
  // "Cases with A and B typically wait 18 hours from “a” to “b”; the others with A 4.3 hours."
  { as: new RegExp(`^(Cases (?:with|whose|that|by|going|where) .+?) typically (?:take|wait|spend) (${TIME})\\b[^;.]*?; (the others with .+?) (${TIME})\\.?$`), bars: (m) => [[m[1], m[2], true], [m[3], m[4]]] },
  // "43% of the cases (1,068 of 2,507) go through without a person, typically in 34 days; the others take 75 days."
  { as: new RegExp(`^${SHARE} of the (cases) \\([^)]*\\) go through (without .+?), typically in (${TIME}); (the others) take (${TIME})`), bars: (m) => [[`${m[1]} ${m[2]}`, m[3], true], [m[4], m[5]]] },
  // "Cases started in Aug 2025 took 2.8 days longer than those before and after: 13.1 days on average, not 10.4 days."
  { as: new RegExp(`^(Cases .*?started in .+?) took ${TIME} (?:longer|less) than (those before and after): (${TIME}) on average, not (${TIME})`), bars: (m) => [[m[2], m[4]], [m[1], m[3], true]] },
  // "Cases with A have higher Energy loss: typically 9,655 EUR, the others 1,585 EUR."
  { as: new RegExp(`^(Cases (?:with|whose|that|by|going|where) .+?) have (?:a )?(?:much |far )?(?:higher|lower) [^:]+: typically (${AMOUNT}), the others (${AMOUNT})\\.?$`, "u"), bars: (m) => [[m[1], m[2], true], ["The others", m[3]]] },
  // "From “a” to “b” it typically takes 3 days where “a” is on a Friday, 1 day on other days."
  { as: new RegExp(`^From ${QUOTED} to ${QUOTED} it typically takes (${TIME}) ((?:where|in cases|when|for|with) .+?), (?:otherwise (${TIME})|(${TIME}) ((?:at|on|in|for) [^.;]+))`), bars: (m) => [[m[2], m[1], true], [m[3] ? "Otherwise" : m[5], m[3] ?? m[4]]] },
  // "“x” waits longer for Ada (typically 3.1 minutes), Sam (3 minutes) and Nils (2.9 minutes) than for the others who do it (2 minutes)."
  { as: new RegExp(`^${QUOTED} (?:typically takes|takes|waits|typically waits) (?:much |far )?(?:longer|less time|less long|shorter) (for|with|by) ([^()]+ \\((?:typically )?${TIME}\\)(?:(?:, | and )[^()]+ \\(${TIME}\\))+) than (.+?) \\((?:typically )?(${TIME})\\)`), bars: (m) => [...[...m[2].matchAll(new RegExp(`(?:^|, | and )([^()]+?) \\((?:typically )?(${TIME})\\)`, "g"))].map((one): [string, string, boolean] => [`${m[1]} ${one[1]}`, one[2], true]), [m[3], m[4]]] },
  // "“x” typically takes longer with Region “North” (1.6 hours) than otherwise (50 minutes)", "“x” waits longer for A (typically 14 days) than for the others who do it (3.9 days)".
  { as: new RegExp(`^${QUOTED} (?:typically takes|takes|waits|typically waits) (?:much |far )?(?:longer|less time|less long|shorter) (.+?) \\((?:typically )?(${TIME})\\) than (.+?) \\((?:typically )?(${TIME})\\)`), bars: (m) => [[m[1], m[2], true], [m[3], m[4]]] },
  // "After “s” by W (27% of the cases), “t” comes next more often than after the others (15%)", "“t” is left out more often after “s” by W (57% of the cases) than after the others (5%)".
  { as: new RegExp(`^(After ${QUOTED} by .+?) \\((${SHARE}) of the (?:cases|times)\\), ${QUOTED} .*?(?:more|less) often than (.+?) \\((${SHARE})\\)`), bars: (m) => [[m[1], m[2], true], [m[3], m[4]]] },
  { as: new RegExp(`^${QUOTED} .*?(?:more|less) often (after .+?) \\((${SHARE}) of the (?:cases|times)\\) than (.+?) \\((${SHARE})\\)`), bars: (m) => [[m[1], m[2], true], [m[3], m[4]]] },
  // "After “issue” with category “Student”, “renew” comes next in 62% of the times, after the others in 22%."
  { as: new RegExp(`^(After ${QUOTED} .+?), ${QUOTED} comes next in (${SHARE}) of the (?:cases|times), (after .+?) in (${SHARE})`), bars: (m) => [[m[1], m[2], true], [m[3], m[4]]] },
  // "After “a” A does “b” in 39% of the cases, the others who decide there in 10%", "After “a” between 6:00 and 8:00, “b” comes next in 21% of the times, otherwise in 9%".
  { as: new RegExp(`^After ${QUOTED} (.+?) does ${QUOTED} in (${SHARE}) of the (?:cases|times), (the others[^.;]*?) in (${SHARE})`), bars: (m) => [[m[1], m[2], true], [m[3], m[4]]] },
  { as: new RegExp(`^(After ${QUOTED} .+?), ${QUOTED} comes next in (${SHARE}) of the (?:cases|times), otherwise in (${SHARE})`), bars: (m) => [[m[1], m[2], true], ["Otherwise", m[3]]] },
  // "“x” with Equipment “C3” takes 50 minutes on average, with others 23 minutes."
  { as: new RegExp(`^(${QUOTED} .+?) takes (${TIME}) on average, (with others|by others|otherwise) (${TIME})`), bars: (m) => [[m[1], m[2], true], [m[3], m[4]]] },
  // "“x” comes instead of “y” 29% of the times on a Monday, 8% at other times."
  { as: new RegExp(`^${QUOTED} comes instead of ${QUOTED} (${SHARE}) of the times (.+?), (${SHARE}) ((?:at|on|in|for|after|with) [^.;]+)`), bars: (m) => [[m[2], m[1], true], [m[4], m[3]]] },
  // "Since Sep 2025 11% of the cases go through “x”, under 1% before."
  { as: new RegExp(`^(Since (?:the week of )?(?:\\d{1,2} )?\\p{Lu}\\p{L}{2,}(?: \\d{4})?) (${SHARE}) of the cases [^;]*?, (${SHARE}) before`, "u"), bars: (m) => [["Before", m[3]], [m[1], m[2], true]] },
  // "Since Jul 2025 cases typically spend 10.3 days between “a” and “b”, 1.3 days before", "… take 4.3 days longer: 17.8 days on average, 13.5 days before".
  { as: new RegExp(`^(Since (?:the week of )?(?:\\d{1,2} )?\\p{Lu}\\p{L}{2,}(?: \\d{4})?) cases .*?typically (?:spend|take|wait) (${TIME}) [^;]*?, (${TIME}) before`, "u"), bars: (m) => [["Before", m[3]], [m[1], m[2], true]] },
  { as: new RegExp(`^(Since (?:the week of )?(?:\\d{1,2} )?\\p{Lu}\\p{L}{2,}(?: \\d{4})?) cases .*?take ${TIME} (?:longer|less): (${TIME}) on average, (${TIME}) before`, "u"), bars: (m) => [["Before", m[3]], [m[1], m[2], true]] },
  // "“Site visit” is more than 15 minutes later … . With District “North” that is 45%, with the others 16%."
  { as: new RegExp(`\\. ((?:With|Done by) .+?) that is (${SHARE}), ((?:with|by) the others) (${SHARE})`), bars: (m) => [[m[1], m[2], true], [m[3], m[4]]] },
  // "76% of the hours are billable: 6,671 of 8,822. Of Ben Ott’s it is 52%, of the others’ 82%."
  { as: new RegExp(`^${SHARE} of the hours are .+?\\. Of (.+?) it is (${SHARE}), of (the others’) (${SHARE})`), bars: (m) => [[m[1], m[2], true], [m[3], m[4]]] },
  // "43% of the times “Legal” is done with Category “Software” its Decision is “Rejected”, 6% of the other times."
  { as: new RegExp(`^(${SHARE}) of the times (${QUOTED}) is done (.+?) its .+? is ${QUOTED}, (${SHARE}) of (the other times)`), bars: (m) => [[`${m[2]} ${m[3]}`, m[1], true], [m[5], m[4]]] },
  // "“x” typically takes 49 minutes in cases with A and B; with only the first of the two it is 22 minutes, with only the second 12 minutes."
  { as: new RegExp(`^${QUOTED} typically takes (${TIME}) in (cases .+?); with only the first of the two it is (${TIME}), with only the second (${TIME})`), bars: (m) => [[m[2], m[1], true], ["With only the first of the two", m[3]], ["With only the second", m[4]]] },
  { as: new RegExp(`^${QUOTED} typically takes (${TIME}) in (cases .+?); with only one of the two it is (${TIME})`), bars: (m) => [[m[2], m[1], true], ["With only one of the two", m[3]]] },
  // "“x” typically takes 9.8 hours with A between 13:00 and 1:00, 5.3 hours at other times; with the others 2 hours then and 2.5 hours otherwise."
  { as: new RegExp(`^${QUOTED} typically takes (${TIME}) (with .+? (?:between|on|from|in) [^;]+?), (${TIME}) (at other times|on other days)(?:; (with the others) (${TIME}) then and (${TIME}) otherwise)?`), bars: (m) => [[m[2], m[1], true], [m[4], m[3], true], ...(m[5] ? [["The others then", m[6]], ["The others otherwise", m[7]]] as [string, string][] : [])] },
  // "From “a” to “b” with Department “Medicine” it takes 4 hours on average, with others 1.1 hours", "… it typically takes 46 days, otherwise 16.5 days".
  { as: new RegExp(`^From ${QUOTED}(?: (.+?))? to ${QUOTED}(?: (.+?))? it (?:takes|typically takes) (${TIME})(?: on average)?, (with others|by others|otherwise) (${TIME})`), bars: (m) => [[m[1] ?? m[2] ?? "", m[3], true], [m[4], m[5]]] },
  // "… “a” usually comes before “b”: T. Brandl leaves it out in 36% of the cases, the others in 3%."
  { as: new RegExp(`${QUOTED}: (.+?) leaves it out in (${SHARE}) of the (?:cases|times), (the others) in (${SHARE})`), bars: (m) => [[m[1], m[2], true], [m[3], m[4]]] },
  // "Without “a” before “b”, 62% of the cases go on to “x”, with it 23%."
  { as: new RegExp(`^((?:Without|With) ${QUOTED} (?:before|after) ${QUOTED}), (${SHARE}) of the cases ${DOES} .*?, (with it|without it) (${SHARE})`), bars: (m) => [[m[1], m[2], true], [m[3], m[4]]] },
  // "After “a” with category “Adult”, it is done again right away in 22% of the times, after the others in 57%."
  { as: new RegExp(`^(After ${QUOTED} .+?), it is done again .*?in (${SHARE}) of the (?:cases|times), (after .+?) in (${SHARE})`), bars: (m) => [[m[1], m[2], true], [m[3], m[4]]] },
  // "Since Aug 2025 cases with Machine “Press-2” make up 30% of all, 16% before."
  { as: new RegExp(`^(Since (?:the week of )?(?:\\d{1,2} )?\\p{Lu}\\p{L}{2,}(?: \\d{4})?) cases .+? make up (${SHARE}) of all, (${SHARE}) before`, "u"), bars: (m) => [["Before", m[3]], [m[1], m[2], true]] },
  // "Since Jul 2025 “a” comes before “b” in 80% of the cases with both steps, in 9% before."
  { as: new RegExp(`^(Since (?:the week of )?(?:\\d{1,2} )?\\p{Lu}\\p{L}{2,}(?: \\d{4})?) ${QUOTED} comes before ${QUOTED} in (${SHARE}) of the cases with both steps, in (${SHARE}) before`, "u"), bars: (m) => [["Before", m[3]], [m[1], m[2], true]] },
  // A step more come to than get done: "… those done last had typically waited 35 days, those before 14 days", "… the first ones 13 days".
  { as: new RegExp(`those done last had typically waited (${TIME}), (those before|the first ones) (${TIME})`), bars: (m) => [[m[2], m[3]], ["Those done last", m[1], true]] },
  // A step that stood still: "… 90 cases waited for it, typically 2.8 days instead of 20 minutes", "… typically for 9.3 days so far instead of 6.4 hours".
  { as: new RegExp(`[\\d,]+ (cases) (wait|waited) (?:for it|where it usually comes next), typically (?:for )?(${TIME})(?: so far)? instead of (${TIME})`), bars: (m) => [[`The ${m[1]} that ${m[2]}`, m[3], true], ["Usually", m[4]]] },
  { as: new RegExp(`\\. (With .+?) (${SHARE}) are late, (with the others) (${SHARE})`), bars: (m) => [[m[1], m[2], true], [m[3], m[4]]] },
];

/** The bars of a sentence; null where it sets nothing side by side, or in words not known here. */
export function findingBars(sentence: string, dayHours?: number): FindingBars | null {
  // Values may hold any words and figures ("Plan “50% off, the others 10%”"): a name in quotes is read as one.
  const held: string[] = [], text = sentence.replace(/“[^”]*”/gu, (value) => `${QUOTE}${held.push(value) - 1}${QUOTE}`), whole = (own: string) => own.replace(new RegExp(`${QUOTE}(\\d+)${QUOTE}`, "g"), (_, at: string) => held[Number(at)]);
  for (const { as, bars } of SAID) {
    const found = as.exec(text);
    if (!found) continue;
    const read = bars(found).map(([name, words, own = false]) => ({ name: upper(whole(name)), words, own, figure: FIGURE.test(words) ? measured(words, dayHours) : null })), kind = read[0].figure?.kind;
    if (!kind || read.some(({ figure }) => figure?.kind !== kind) || read.every(({ figure }) => !figure!.value)) return null;
    return { kind, bars: read.map(({ name, words, own, figure }) => ({ name, words, own, value: figure!.value })) };
  }
  return null;
}

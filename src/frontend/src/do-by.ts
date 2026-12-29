// Round LM-C276: "Exchange by", "Install by", "Vacate by": a date column named by what is to be done until then.
//
// Which verbs name a deadline was a list ("Decide by", "Ship by"), and a landlord's meters with an "Exchange by" had their cases of
// November told as longer ones, and never that so many came too late. Any verb says it where the column holds dates; whoever did
// something has names in it, and is named by what was done: "Approved by", "Sent by", "Written by".

/** Forms of a verb that say who did it. */
const DONE = String.raw`[a-z]*(?:ed|en|wn|ne|[eo]nt|ept|eld|elt|old|[ae]de|aid|ought|aught|ound|ood|ung|orn|et)|run|led|read|put|cut|made|user|owner|person|name|staff|group|sort|order|stand|work|near`;
/** A name (in small letters) of what is to be done until then. */
export const DO_BY = new RegExp(String.raw`(?:^|[^a-z])(?!(?:${DONE})[ _-]by)[a-z]{3,}[ _-]by(?:[ _-]date)?\s*$`);
/** Whether a column of dates is named by what is to be done until then. `name`: in small letters, words apart. */
export const namedDoBy = (name: string): boolean => DO_BY.test(name);

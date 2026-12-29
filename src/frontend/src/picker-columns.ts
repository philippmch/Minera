// Round LM-C295: the rows shown under the column picker begin with the columns that were chosen. They are there to check
// the choice by, and in a table of twenty columns the step, its time and who did it stood behind the edge.
/** The columns' places in the order to show them: first those that `rank` gives a place, lowest first, then the others as the file has them. */
export function columnsToCheck(names: readonly string[], rank: (name: string) => number | null): number[] {
  const places = names.map((name, at) => ({ at, rank: rank(name) ?? Infinity }));
  return places.sort((a, b) => a.rank === b.rank ? a.at - b.at : a.rank - b.rank).map(({ at }) => at);
}

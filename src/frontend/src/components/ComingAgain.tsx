// Round LM-C348: a column of customers, patients or machines has too many values to list. What can be told of it is how often they come back.
import type { ReactNode } from "react";
import type { AttributeBreakdown } from "../attribute-breakdown";
import { besideColumn } from "../beside-column";
import type { ComingAgain } from "../cases-again";
import type { Beside } from "../two-numbers";
import { AsColumnButton } from "./AddedColumns";

const count = (value: number) => value.toLocaleString("en-US");
const some = (many: number, of: string) => `${count(many)} ${many === 1 ? "has" : "have"} ${of}`;

export function ComingAgainLines({ entry: { key, values: listed }, coming, keyOf, keepCases, keepValue, duration }: {
  entry: Pick<AttributeBreakdown, "key" | "values">;
  coming: ComingAgain;
  /** The column as the reader's own columns name it. */
  keyOf: (key: string) => string;
  /** The Keep and Leave out of some cases, by their places; null where nothing can be filtered. */
  keepCases: (words: string, cases: Int32Array) => ReactNode;
  /** The Keep of the cases of one value; absent where nothing can be filtered. */
  keepValue?: (value: string, cases: number) => ReactNode;
  duration: (seconds: number) => string;
}) {
  const { values, cases, once, twice, more, most, again, whileOpen, typical, top } = coming, share = Math.round(100 * again.length / cases);
  const column = (by: NonNullable<Beside["again"]>["by"]) => <AsColumnButton column={besideColumn({ key, by: "again", above: false, limit: 0, again: { by, each: typical >= 172_800 || Number.isNaN(typical) ? "day" : typical >= 7200 ? "hour" : "minute" } }, [], keyOf)} />;
  const spread = [once && some(once, "one case"), twice && some(twice, "two"), more && `${some(more, "more")}${most > 3 ? ` (up to ${count(most)})` : ""}`].filter(Boolean);
  return <div className="attribute-breakdown-standout coming-again">
    <p><strong>{share < 1 ? "Less than 1" : share}% of the cases are not the first with their <bdi>{key}</bdi></strong> ({count(again.length)} of {count(cases)}).{keepCases(`cases that are not the first with their ${key}`, again)}{column("nth")}</p>
    <ul>
      <li>Of {count(values)} different values, {spread.length > 1 ? `${spread.slice(0, -1).join(", ")} and ${spread.at(-1)}` : spread[0]}.</li>
      {!Number.isNaN(typical) && <li>The next case typically begins {duration(typical)} after the last one ended.{column("ended")}</li>}
      {whileOpen.length > 0 && <li>{count(whileOpen.length)} begin{whileOpen.length === 1 ? "s" : ""} while another one with the same <bdi>{key}</bdi> is still open.{keepCases(`cases that begin while another one with the same ${key} is open`, whileOpen)}{column("open")}</li>}
      {!listed.length && <li>Most cases: {top.map(({ value, cases: own }, at) => <span key={value}>{at > 0 && " · "}<bdi>{value}</bdi> ({count(own.length)}){keepValue?.(value, own.length)}</span>)}</li>}
    </ul>
  </div>;
}

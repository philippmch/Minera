import { useEffect, useMemo, useState } from "react";
import { objectTypeColors } from "../object-type-colors";
import type { OcelInShort as Found, OcelLine } from "../ocel-in-short";
import { AT_ONCE_STEPS, askOcelInShort, stepsToRead, toldBefore, typesToTell } from "../ocel-in-short-help";
import type { OcelOverview } from "../ocel-overview";
import { withUnits } from "../unit-words";

const Line = ({ text }: { text: OcelLine }) => <li>{text.map((run, place) => typeof run === "string" ? withUnits(run) : <strong key={place}>{withUnits(run.b)}</strong>)}</li>;

/**
 * Round LM-C313: what stands out in an object-centric log, above its graph: what its objects wait for where they come
 * together, and of each kind of object what its own log would say first.
 */
export function OcelInShort({ file, overview, busy, onOpen }: { file: File | null; overview: OcelOverview | null; busy: boolean; onOpen?: (type: string) => void }) {
  // Another model of the same log brings the same types, or none for a while.
  const [of, setOf] = useState<{ file: File; types: ReturnType<typeof typesToTell>; all: string[] } | null>(null);
  useEffect(() => { if (file && overview?.types.length) setOf((now) => now?.file === file ? now : { file, types: typesToTell(overview), all: overview.types.map(({ type }) => type) }); }, [file, overview]);
  const mine = of && of.file === file ? of : null, large = mine !== null && stepsToRead(mine.types) > AT_ONCE_STEPS;
  const [asked, setAsked] = useState<File | null>(null), [found, setFound] = useState<{ file: File; said: Found; done: boolean; failed?: string } | null>(null);
  const wanted = mine !== null && mine.types.length > 0 && (!large || asked === file || toldBefore(mine.file) !== null);
  useEffect(() => {
    if (!wanted || !mine) return;
    const before = toldBefore(mine.file);
    if (before) { setFound({ file: mine.file, said: before, done: true }); return; }
    const controller = new AbortController();
    let said: Found = { between: [], types: [] };
    askOcelInShort(mine.file, mine.types, (now) => { said = now; if (!controller.signal.aborted) setFound({ file: mine.file, said, done: false }); }, controller.signal)
      .then(() => { if (!controller.signal.aborted) setFound({ file: mine.file, said, done: true }); })
      .catch((cause: unknown) => { if (!controller.signal.aborted) setFound({ file: mine.file, said, done: true, failed: cause instanceof Error ? cause.message : String(cause) }); });
    return () => controller.abort();
  }, [wanted, mine]);
  const colors = useMemo(() => objectTypeColors(mine?.all ?? []), [mine]);
  if (!mine || !mine.types.length) return null;
  const now = found?.file === file ? found : null, between = now?.said.between ?? [], types = now?.said.types ?? [];
  if (now?.done && !between.length && !types.length && !now.failed) return null;
  return (
    <section className="panel in-short ocel-in-short" aria-label="In short">
      <h2>In short</h2>
      {!wanted ? <p><button type="button" className="btn-ghost" onClick={() => setAsked(file)}>Find what stands out</button></p> : <>
        {between.length > 0 && <><h3 className="in-short-part">Where objects come together</h3><ul className="compare-sentences">{between.map((text, place) => <Line key={place} text={text} />)}</ul></>}
        {types.map(({ type, objects, lines }) => <div key={type} className="ocel-in-short-type">
          <h3 className="in-short-part"><span className="ocel-type-name"><i aria-hidden="true" style={{ background: colors.get(type) }} />{type}</span> <span className="panel-meta">{objects.toLocaleString("en-US")} {objects === 1 ? "case" : "cases"}</span>
            {onOpen && <button type="button" className="link-button" disabled={busy} title={`Open the ${type} as a regular event log, each of them a case: its map, timing, comparison and the other views`} onClick={() => onOpen(type)}>Open as an event log</button>}</h3>
          <ul className="compare-sentences">{lines.map(({ text }, place) => <Line key={place} text={text} />)}</ul>
        </div>)}
        {!now?.done && <p className="empty-note" role="status">{types.length ? "Looking for what else stands out…" : "Looking for what stands out…"}</p>}
        {now?.failed && <p className="empty-note" role="status">Could not look for {types.length ? "more" : "what stands out"}: {now.failed}</p>}
      </>}
    </section>
  );
}

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { ocelKnown, ocelQuestions, type OcelQuestion, type OcelTold } from "../ocel-ask";
import type { OcelInShort } from "../ocel-in-short";
import { ocelName } from "../ocel-report";
import { openOcelQuestions, typesToTell } from "../ocel-in-short-help";
import { useSystemMarks } from "../system-work";
import type { OcelDiscoveryResult } from "../types";
import { AskPanel, type Told } from "./AskPanel";
import { Advanced } from "./ui";
import { useOcelOverview } from "./OcelOverview";

/**
 * Round RG: a question about an object-centric log, with what Minera found in it. The page with every setting (`children`) sent
 * the first 10,000 characters of a list of events; it is folded below.
 */
export function OcelAsk({ result, file, name, busy, children }: { result: OcelDiscoveryResult; file: File; name: string; busy: boolean; children?: ReactNode }) {
  const { overview, source, error } = useOcelOverview(result, file);
  // The questions are asked of the same log whatever model is shown.
  const [of, setOf] = useState<{ overview: NonNullable<typeof overview>; changing: OcelDiscoveryResult["changing_values"] } | null>(null);
  useEffect(() => { if (overview) setOf((now) => now ?? { overview, changing: source?.changing_values }); }, [overview, source]);
  const types = useMemo(() => of ? typesToTell(of.overview) : [], [of]);
  const [opened, setOpened] = useState<{ found: OcelInShort; ask: (question: OcelQuestion) => Promise<OcelTold> } | null>(null), [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    if (!of) return;
    const stop = new AbortController();
    openOcelQuestions(file, types, stop.signal).then((own) => { if (!stop.signal.aborted) setOpened(own); }, (cause: unknown) => { if (!stop.signal.aborted) setFailed(cause instanceof Error ? cause.message : String(cause)); });
    return () => stop.abort();
  }, [of, types, file]);
  const [marks] = useSystemMarks(name);
  const known = useMemo(() => of && opened ? { ...ocelKnown({ name, overview: of.overview, found: opened.found, changing: of.changing, written: new Date() }), ask: opened.ask } : null, [of, opened, name]);
  const compose = useCallback(async (question: string, { named, before }: Pick<OcelQuestion, "named" | "before">): Promise<Told> => known!.ask({ question, about: known!.about, parts: known!.parts, named, before, marks }), [known, marks]);
  const wrong = failed ?? error;
  return <>
    <AskPanel name={name} fileBase={ocelName(file).replace(/[\\/:*?"<>|]+/g, " ")} known={known} compose={compose} questions={ocelQuestions(types.map(({ type }) => type))} thing={["object", "objects"]} busy={busy}
      tells="what each kind of object goes through, how long it takes, and where objects wait for each other"
      waitingFor={wrong ? <p className="pnml-error" role="alert">Could not look for what stands out: {wrong}</p> : <p className="empty-note" role="status">Looking for what stands out in the log…</p>} />
    {children && <Advanced title="With every setting" hint="What the model is told word by word, pictures, tokens and temperature">{children}</Advanced>}
  </>;
}

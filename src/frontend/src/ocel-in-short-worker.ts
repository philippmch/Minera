// Round LM-C313: the thread that finds what stands out in an object-centric log (ocel-in-short.ts). The findings go by what
// is shown of the log that is open (its end marks, its owners); here they are asked of others, and the page stays free.
// Round RG: it holds the logs of the types as long as questions are asked of them (ocel-ask.ts).
import { ocelAsked } from "./ocel-ask";
import { linesBetween, linesOfType, readFlatLog } from "./ocel-in-short";
import type { OcelInShortAsked, OcelInShortSaid } from "./ocel-in-short-help";

const thread = globalThis as unknown as { postMessage(message: OcelInShortSaid): void; onmessage: ((event: MessageEvent<OcelInShortAsked>) => void) | null };
const logs: ReturnType<typeof readFlatLog>[] = [];
thread.onmessage = ({ data }) => {
  try {
    if ("xes" in data) { const log = readFlatLog(data.type, data.xes); logs.push(log); thread.postMessage({ type: log.traces.length && !data.onlyRead ? linesOfType(log) : null }); }
    else if ("ask" in data) thread.postMessage({ told: ocelAsked(logs, data.ask) });
    else thread.postMessage({ between: linesBetween(logs) });
  } catch (cause) { thread.postMessage({ failed: cause instanceof Error ? cause.message : String(cause) }); }
};

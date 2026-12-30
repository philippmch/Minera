// Round LM-C313: the thread that finds what stands out in an object-centric log (ocel-in-short.ts). The findings go by what
// is shown of the log that is open (its end marks, its owners); here they are asked of others, and the page stays free.
// Round RG: it holds the logs of the types as long as questions are asked of them (ocel-ask.ts).
import { ocelAsked } from "./ocel-ask";
import { compareAll, compareKindSlices, plainKind, type OcelComparedAll } from "./ocel-compare";
import { foundObjects, objectStory, withWhatBelongs } from "./ocel-object";
import { linesBetween, linesOfType, readFlatLog } from "./ocel-in-short";
import type { OcelInShortAsked, OcelInShortSaid } from "./ocel-in-short-help";
import { wholly } from "./slices";

const thread = globalThis as unknown as { postMessage(message: OcelInShortSaid): void; onmessage: ((event: MessageEvent<OcelInShortAsked>) => void) | null };
const logs: ReturnType<typeof readFlatLog>[] = [], others: ReturnType<typeof readFlatLog>[] = [];
let all: OcelComparedAll | null = null;
thread.onmessage = ({ data }) => {
  try {
    if ("xes" in data) { const log = readFlatLog(data.type, data.xes); logs.push(log); thread.postMessage({ type: log.traces.length && !data.onlyRead ? linesOfType(log) : null }); }
    // Round RH: another log is read beside this one, and then held against it a kind at a time.
    else if ("other" in data) { others.push(readFlatLog(data.other, data.with)); thread.postMessage({ type: null }); }
    else if ("beside" in data) thread.postMessage({ all: all = compareAll(logs, others) });
    else if ("compare" in data) {
      const own = logs.find(({ type }) => type === data.compare)!, other = others.find(({ type }) => plainKind(type) === plainKind(own.type))!, turned = all!.otherFirst, [here, there] = data.names;
      thread.postMessage({ compared: { ...wholly(compareKindSlices({ type: own.type, names: turned ? [there, here] : [here, there], logs: turned ? [other, own] : [own, other], told: all!.only.flat() })), other: other.type } });
    }
    else if ("find" in data) thread.postMessage({ objects: foundObjects(logs, data.find) });
    else if ("object" in data) thread.postMessage({ story: objectStory(logs, data.object, data.aside) });
    else if ("belongs" in data) thread.postMessage({ own: withWhatBelongs(logs, data.belongs, data.aside) });
    else if ("ask" in data) thread.postMessage({ told: ocelAsked(logs, data.ask) });
    else thread.postMessage({ between: linesBetween(logs) });
  } catch (cause) { thread.postMessage({ failed: cause instanceof Error ? cause.message : String(cause) }); }
};

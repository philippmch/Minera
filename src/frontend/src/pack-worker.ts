// Round NM: a helper thread of pack.ts.
import { packAnswers, type PackAsked } from "./pack";

const thread = globalThis as unknown as { postMessage(message: unknown, handedOver: Transferable[]): void; onmessage: ((event: MessageEvent) => void) | null };
const answer = packAnswers((message, handedOver = []) => thread.postMessage(message, handedOver));
thread.onmessage = ({ data }) => answer(data as PackAsked);

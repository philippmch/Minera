// Round NH: a helper thread of finding-help.ts.
import { findingAnswers } from "./finding-jobs";

const thread = globalThis as unknown as { postMessage(message: unknown): void; onmessage: ((event: MessageEvent) => void) | null };
const answer = findingAnswers((message) => thread.postMessage(message));
thread.onmessage = ({ data }) => answer(data);

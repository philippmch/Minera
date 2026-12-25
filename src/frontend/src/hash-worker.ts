// Round NU: a helper thread of file-hash.ts.
import { hashHere } from "./file-hash";

const thread = globalThis as unknown as { postMessage(message: string | null): void; onmessage: ((event: MessageEvent) => void) | null };
thread.onmessage = ({ data }) => { hashHere(data as File).catch(() => null).then((hash) => thread.postMessage(hash)); };

// Round NO: a helper thread of workbook-work.ts.
import { workbookAnswer, type WorkbookAsked } from "./workbook-read";

const thread = globalThis as unknown as { postMessage(message: unknown): void; onmessage: ((event: MessageEvent) => void) | null };
thread.onmessage = ({ data }) => { void workbookAnswer(data as WorkbookAsked, (answer) => thread.postMessage(answer)); };

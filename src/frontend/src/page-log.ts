// Round LM-C148: the log this page shows, named with each request.
//
// The server answers from one open log. With two logs open in two tabs, the first tab's views and downloads came
// from the log of the second. Each request now says which log its page shows (X-Minera-Log, see page_logs.hpp):
// the server keeps the logs of other pages as long as they are few and small, and says so where one is gone. The
// app then opens it again by itself.

const PAGE_LOG_HEADER = "X-Minera-Log";
/** The server's words (kPageLogGone in page_logs.hpp). */
export const PAGE_LOG_GONE_MESSAGE = "The server no longer holds the log this page shows; open it again.";

let shown: string | undefined;
let gone: (() => void) | null = null;

/** Names the log this page shows from now on (null: none yet). `run` is the server run that mined it, where the answer told it. */
export function showPageLog(sourceId: string | null, run?: string): void {
  shown = sourceId === null ? "none" : run ? `${run}.${sourceId}` : sourceId;
}

/** The log this page shows, as its requests name it. */
export const pageLog = (): string | undefined => shown;

/** Forgets that the page has a log at all, so requests go out as they are (tests). */
export function forgetPageLog(): void {
  shown = undefined;
}

/** What is called when the server no longer holds this page's log. */
export function onPageLogGone(listener: (() => void) | null): void {
  gone = listener;
}

/** The request with the page's log named; unchanged while the page never said it has one, or for another address. */
export function withPageLog(input: Parameters<typeof fetch>[0], init?: RequestInit): { init: RequestInit | undefined; named: string | undefined } {
  if (shown === undefined || typeof input !== "string" || !input.startsWith("/api/")) return { init, named: undefined };
  const headers = new Headers(init?.headers);
  headers.set(PAGE_LOG_HEADER, shown);
  return { init: { ...init, headers }, named: shown };
}

/** Looks at the answer to a request that named `named`: where that log is gone, and still the one shown, the app is told. */
export function heardOfPageLog(response: Response, named: string | undefined): void {
  if (named === undefined || response.status !== 409 || typeof response.clone !== "function") return;
  void response.clone().json().then((body: unknown) => {
    if (named === shown && (body as { error?: unknown } | null)?.error === PAGE_LOG_GONE_MESSAGE) gone?.();
  }, () => undefined);
}

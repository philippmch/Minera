// Round LM-C298: the address of a view names its log.
//
// "…/#/view/timing" copied into a second tab, or kept as a bookmark, led to the start page: only the tab a log had been opened in knew which one
// it was. The logs of this browser are kept with an id (last-log.ts); it stands in the address now, so the same log opens there, on that view.
import { useEffect } from "react";
import { parseRoute } from "./routing";

const NAME = "log";

/** The id of the log an address speaks of, if it is the address of one of its views. */
export function addressedLog({ search, hash }: Pick<Location, "search" | "hash">): { id: string; route: string } | null {
  const id = new URLSearchParams(search).get(NAME);
  return id && /^[\w-]{1,64}$/.test(id) && parseRoute(hash).kind === "view" ? { id, route: hash } : null;
}

/** An address's part behind "?" with the log named in it, or without one (null). */
export function searchNaming(search: string, id: string | null): string {
  const asked = new URLSearchParams(search);
  if (id) asked.set(NAME, id); else asked.delete(NAME);
  const text = asked.toString();
  return text ? `?${text}` : "";
}

/** Keeps the open log's id in the page's address; `id` is null while none is kept, undefined while one is being opened again. */
export function useLogAddress(id: string | null | undefined, page: string): void {
  useEffect(() => {
    if (id === undefined) return;
    const { pathname, search, hash } = window.location, wanted = searchNaming(search, id);
    if (wanted !== search) window.history.replaceState(window.history.state, "", pathname + wanted + hash);
  }, [id, page]);
}

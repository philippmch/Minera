// Round LM-C297: a view printed with the browser's own Print; what stands on the paper is in print.css.
import { useEffect } from "react";

/** What a browser gives of a drawing, so that this can be tried without one. */
interface Drawing { getAttribute: (name: string) => string | null; setAttribute: (name: string, value: string) => void; getBBox?: () => { x: number; y: number; width: number; height: number }; }
const ROOM = 12;

/** Whether a drawing as shown whole is that much wider than high that a sheet on its side holds it larger. */
export const liesDown = (map: Drawing | null): boolean => { const [, , wide, high] = (map?.getAttribute("viewBox") ?? "").split(" ").map(Number); return wide > 1.2 * high; };

/** Shows each map whole, for all that it was moved or drawn nearer on the screen; gives what puts it back as it was. */
export function showWhole(maps: Iterable<Drawing>): () => void {
  const was: [Drawing, string][] = [];
  for (const map of maps) {
    const view = map.getAttribute("viewBox");
    let box: ReturnType<NonNullable<Drawing["getBBox"]>> | undefined;
    // Some browsers refuse to measure what is not on the screen.
    try { box = map.getBBox?.(); } catch { continue; }
    if (view === null || !box || !(box.width > 0) || !(box.height > 0)) continue;
    was.push([map, view]);
    map.setAttribute("viewBox", [box.x - ROOM, box.y - ROOM, box.width + 2 * ROOM, box.height + 2 * ROOM].join(" "));
  }
  return () => { for (const [map, view] of was) map.setAttribute("viewBox", view); };
}

export function usePrintPage(): void {
  useEffect(() => {
    let back = () => {};
    const before = () => {
      back();
      // Dark is for the screen: pale letters on white paper cannot be read.
      const root = document.documentElement, theme = root.dataset.theme, maps = showWhole(document.querySelectorAll<SVGSVGElement>(".shell-main .map-wrap > svg"));
      const page = document.querySelector<HTMLElement>(".shell-main");
      root.dataset.theme = "light";
      page?.classList.toggle("print-wide", liesDown(page.querySelector(".map-panel .map-wrap > svg")));
      back = () => { maps(); page?.classList.remove("print-wide"); if (theme === undefined) delete root.dataset.theme; else root.dataset.theme = theme; back = () => {}; };
    }, after = () => back();
    window.addEventListener("beforeprint", before); window.addEventListener("afterprint", after);
    return () => { back(); window.removeEventListener("beforeprint", before); window.removeEventListener("afterprint", after); };
  }, []);
}

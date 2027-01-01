import { copiesLater } from "./sheet-export";
import { prepareVisualizationDownload } from "./visualization-download";
import type { VisualizationTarget } from "./visualization-explanation";

// Round LM-C352: a chart goes into a slide, a mail or a chat by way of the clipboard; until now only by way of a file.

/** Whether this browser takes a picture onto the clipboard (not on a page served without https from another computer). */
export const copiesPictures = (): boolean => copiesLater() && (typeof ClipboardItem.supports !== "function" || ClipboardItem.supports("image/png"));

/**
 * Puts a picture of `target` on the clipboard. The clipboard is asked at once and handed the picture when it is done:
 * Safari takes nothing that comes later than the click.
 */
export async function copyPicture(target: VisualizationTarget, signal?: AbortSignal): Promise<void> {
  const picture = prepareVisualizationDownload(target, "png", signal).then(({ blob }) => blob);
  // Where the clipboard refuses at once nobody waits for the picture any more; why it failed is told below.
  picture.catch(() => undefined);
  try { await navigator.clipboard.write([new ClipboardItem({ "image/png": picture })]); }
  catch {
    await picture;
    signal?.throwIfAborted();
    throw new Error("The browser did not let Minera copy the picture. Save it as PNG instead.");
  }
}

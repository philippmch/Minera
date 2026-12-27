/** Whether the page is as narrow as a phone's: charts are drawn for its width there instead of scrolled. */
export const onPhone = (): boolean => typeof window !== "undefined" && !!window.matchMedia?.("(max-width: 600px)").matches;

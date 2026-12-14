// Labels drawn in SVG lose their line breaks: SVG's default whitespace
// handling drops newline characters, so a BPMN task named
// "Collapsed&#10;Sub-Process" in a modeler read "CollapsedSub-Process".
// Drawn labels go through oneLine, which turns each break into a space.

/** The label on one line: line breaks (and the spaces around them) become one space. */
export function oneLine(label: string): string {
  return /[\r\n]/.test(label) ? label.replace(/[ \t]*(?:\r\n|[\r\n])+[ \t]*/g, " ").trim() : label;
}

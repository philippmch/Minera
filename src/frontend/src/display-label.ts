// Labels drawn in SVG lose their line breaks: SVG's default whitespace
// handling drops newline characters, so a BPMN task named
// "Collapsed&#10;Sub-Process" in a modeler read "CollapsedSub-Process".
// Drawn labels go through oneLine, which turns each break into a space.

/** The label on one line: line breaks (and the spaces around them) become one space. */
export function oneLine(label: string): string {
  return /[\r\n]/.test(label) ? label.replace(/[ \t]*(?:\r\n|[\r\n])+[ \t]*/g, " ").trim() : label;
}

/** Round LM-C148: a name told by the way, of at most `letters` letters ("Back office checks whether the request is…"). */
export function cutName(name: string, letters = 48): string {
  const all = [...oneLine(name)];
  return all.length > letters ? `${all.slice(0, letters - 1).join("").trimEnd()}…` : all.join("");
}

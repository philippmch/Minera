// Round RO: from the line that tells the usual path to the list of how it should go (WrittenSteps.tsx).
//
// "59% of the cases take the most common path" says how it goes, and whoever reads it knows how it should go. That the one can be held
// against the other stood on Conformance only, behind a button among four.
let asked = false;
/** The next time Conformance opens, the steps are there to be written. */
export function askToWrite(): void { asked = true; }
export function takeAskToWrite(): boolean { const was = asked; asked = false; return was; }

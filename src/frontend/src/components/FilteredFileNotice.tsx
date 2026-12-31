import { useState } from "react";
import { filteredFileOf } from "../filtered-files";
import { withUnits } from "../unit-words";

/** Round LM-C343: that the open file is a filtered part of another log, and which one. */
export function FilteredFileNotice({ name, cases }: { name: string; cases: number }) {
  const file = filteredFileOf(name, cases), [closed, setClosed] = useState(false);
  if (!file || closed) return null;
  return (
    <div className="lifecycle-steps-notice filtered-file-notice" role="status">
      <p>This file holds <strong>{file.cases.toLocaleString("en-US")} of the {file.allCases.toLocaleString("en-US")} cases</strong> of {file.of}: {file.filters.map(withUnits).join(" · ")}. Shares and times on every view are of these cases alone.</p>
      <span className="carried-filters-actions"><button type="button" className="btn-ghost" onClick={() => setClosed(true)}>OK</button></span>
    </div>
  );
}

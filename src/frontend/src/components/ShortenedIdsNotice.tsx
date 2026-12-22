import {useEffect, useState} from "react";
import {fileShortenedIds, shortenedIdsText, type ShortenedIds} from "../csv-short-ids";
import {isDelimitedTextName} from "../app-logic";

/** Round LM-C82: says that the case ids (or steps) of the open log are numbers Excel cut short, so several cases are read as one. */
export function ShortenedIdsNotice({file, caseColumn, activityColumn}: {file: File; caseColumn?: string; activityColumn?: string}) {
  const [found, setFound] = useState<ShortenedIds[]>([]);
  useEffect(() => {
    let live = true;
    setFound([]);
    if (caseColumn && isDelimitedTextName(file.name)) void fileShortenedIds(file).then(ids => {if (live) setFound(ids.filter(({column}) => column === caseColumn || column === activityColumn));}).catch(() => undefined);
    return () => {live = false;};
  }, [file, caseColumn, activityColumn]);
  return found.length ? <div className="lifecycle-steps-notice" role="alert"><p>{shortenedIdsText(found)}</p></div> : null;
}

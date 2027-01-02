import { Fragment } from "react";

/** What a table or log is called without its ending: "payments_2025-06.csv.gz". */
const FILE = /\.(?:csv|tsv|txt|xes|xlsx?|xlsm|xlsb|ods|json|jsonl|parquet|accdb|accde|mdb|mde|rds|rda|rdata|sav|zsav|dta|dbf|feather|arrow|xml|zip|db|sqlite)(?:\.gz)?$/i;

/** Round QZ: the name of a group as the head of a column: a file's as it is written, without its ending, and broken after "_", "-" or "." where it has to be ("PQ_NEW.CS V" stood on a phone). */
export function HeadName({ name }: { name: string }) {
  if (!FILE.test(name)) return <>{name}</>;
  const parts = name.replace(FILE, "").split(/(?<=[_.\- ])/);
  return <span className="head-file" title={name}>{parts.map((part, at) => <Fragment key={at}>{at > 0 && <wbr />}{part}</Fragment>)}</span>;
}

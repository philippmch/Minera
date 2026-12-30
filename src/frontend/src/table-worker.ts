// Round NF: a helper thread of table-work.ts. The modules whose jobs it does are imported for them.
import "./csv-activity-join";
import "./csv-amounts";
import "./csv-date-order";
import "./csv-date-time";
import "./csv-each-row";
import "./csv-milestones";
import "./csv-step-texts";
import "./json-lines";
import "./mail-domains";
import "./csv-blank-steps";
import "./sales-lines";
import "./kinds-time";
import "./row-marks";
import "./step-details";
import "./step-lifecycle";
import "./xes-case-names";
import "./xes-status-steps";
import "./xes-step-marks";
import "./case-parts";
import "./log-rounds";
import "./log-pauses";
import "./ids-again";
import "./utf8-look";
import { helperAnswers } from "./table-jobs";

const thread = globalThis as unknown as { postMessage(message: unknown, handedOver: Transferable[]): void; onmessage: ((event: MessageEvent) => void) | null };
const answer = helperAnswers((message, handedOver) => thread.postMessage(message, handedOver));
thread.onmessage = ({ data }) => answer(data);

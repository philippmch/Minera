// Round LM-C70: an SAP table's steps are codes (movement types 101 and 261, the
// transactions ME21N and MIRO, the statuses I0001 and I0045), and a map of
// numbers is read by few. Where no column has their text, the Event log offers
// the words SAP's own documentation uses for the common ones; they are applied
// as the filters' step renames, so they can be changed or taken back there.

import { SAGE_TYPES } from "./csv-sage";
import type { LookalikeSteps } from "./step-names";

const table = (text: string): ReadonlyMap<string, string> => new Map(text.trim().split("\n").map((line) => { const at = line.trim().indexOf(" "); return [line.trim().slice(0, at), line.trim().slice(at + 1)] as const; }));

/** Movement types (BWART). */
const MOVEMENTS = table(`
101 Goods receipt
102 Goods receipt reversed
103 Goods receipt into blocked stock
105 Release from blocked stock
122 Return to vendor
123 Return to vendor reversed
161 Return for purchase order
201 Goods issue for cost center
202 Goods issue for cost center reversed
221 Goods issue for project
222 Goods issue for project reversed
261 Goods issue for order
262 Goods issue for order reversed
301 Transfer between plants
309 Transfer to another material
311 Transfer between storage locations
312 Transfer between storage locations reversed
321 Quality inspection to unrestricted stock
322 Unrestricted stock to quality inspection
343 Blocked to unrestricted stock
344 Unrestricted to blocked stock
351 Goods issue for stock transport order
501 Receipt without purchase order
531 Receipt of by-product
541 Transfer to subcontractor
543 Consumption at subcontractor
551 Scrapping
552 Scrapping reversed
561 Initial stock entry
601 Goods issue for delivery
602 Goods issue for delivery reversed
641 Goods issue to stock in transit
651 Customer return
701 Inventory gain
702 Inventory loss`);

/** The kinds of a purchase order's history (EKBE's VGABE and BEWTP). */
const ORDER_HISTORY = table(`
1 Goods receipt
2 Invoice receipt
3 Subsequent debit or credit
4 Down payment
6 Goods issue for stock transfer
9 Service entry sheet`);
const HISTORY_CATEGORIES = table(`
E Goods receipt
Q Invoice receipt
D Service entry sheet
L Delivery note
U Goods issue for stock transfer
A Down payment
K Account maintenance`);

/** Round LM-C238: what a patient's movement was, in SAP's hospital tables (NBEW's BEWTY). */
const PATIENT_MOVEMENTS = table(`
1 Admission
2 Discharge
3 Transfer
4 Outpatient visit
6 Start of absence
7 End of absence`);

/** The statuses the system sets on an order (JEST, JCDS). */
const STATUSES = table(`
I0001 Created
I0002 Released
I0009 Confirmed
I0010 Partially confirmed
I0012 Delivered
I0045 Technically completed
I0046 Closed
I0074 Partially delivered
I0076 Deletion flag set
I0321 Goods movement posted`);

/** Round LM-C234: what a lead did or got, in the activity log of Marketo. */
const MARKETO = table(`
1 Visit web page
2 Fill out form
3 Click link
6 Send email
7 Email delivered
8 Email bounced
9 Unsubscribe email
10 Open email
11 Click email
12 New lead
13 Change data value
21 Convert lead
22 Change score
24 Add to list
25 Remove from list
27 Email bounced soft
32 Merge leads
34 Add to opportunity
35 Remove from opportunity
36 Update opportunity
46 Interesting moment
104 Change status in program`);

/** Transactions (TCODE). */
const TRANSACTIONS = table(`
ME51N Create purchase requisition
ME52N Change purchase requisition
ME53N Display purchase requisition
ME54N Release purchase requisition
ME55 Release purchase requisitions together
ME41 Create request for quotation
ME47 Enter quotation
ME31K Create contract
ME31L Create scheduling agreement
ME21N Create purchase order
ME21 Create purchase order (ME21)
ME22N Change purchase order
ME22 Change purchase order (ME22)
ME23N Display purchase order
ME28 Release purchase orders together
ME29N Release purchase order
ME59N Create purchase orders automatically
MIGO Post goods movement
MIGO_GR Post goods receipt
MB01 Post goods receipt for purchase order
MB1A Post goods withdrawal
MB1B Post stock transfer
MB1C Post other goods receipt
MB31 Post goods receipt for order
MBST Cancel material document
ML81N Enter service entry sheet
MIRO Enter invoice
MIR7 Park invoice
MR8M Cancel invoice
MRBR Release blocked invoices
FB60 Enter vendor invoice
FV60 Park vendor invoice
FB65 Enter vendor credit memo
FB70 Enter customer invoice
FB75 Enter customer credit memo
FB01 Post document
FB02 Change document
FB03 Display document
FB08 Reverse document
FBV0 Post parked document
FBRA Reset cleared items
F110 Payment run
F-28 Post incoming payment
F-32 Clear customer account
F-44 Clear vendor account
F-53 Post outgoing payment
F-58 Post payment and print form
VA11 Create inquiry
VA21 Create quotation
VA22 Change quotation
VA01 Create sales order
VA02 Change sales order
VA03 Display sales order
VKM3 Release credit block
VL01N Create delivery
VL02N Change delivery
VL03N Display delivery
VL09 Reverse goods issue
VT01N Create shipment
LT01 Create transfer order
LT03 Create transfer order for delivery
LT12 Confirm transfer order
VF01 Create billing document
VF02 Change billing document
VF04 Work through billing due list
VF11 Cancel billing document
CO01 Create production order
CO02 Change production order
CO11N Confirm production operation
CO15 Confirm production order
IW21 Create maintenance notification
IW22 Change maintenance notification
IW31 Create maintenance order
IW32 Change maintenance order
IW41 Confirm maintenance order
QA11 Record usage decision
QM01 Create quality notification
QM02 Change quality notification`);

/** The document categories of a sales document's flow (VBFA's VBTYP_N). */
const FLOW_CATEGORIES = table(`
A Inquiry
B Quotation
C Sales order
G Contract
H Return
J Delivery
K Credit memo request
L Debit memo request
M Invoice
N Invoice canceled
O Credit memo
P Debit memo
Q Transfer order
R Goods issue
S Credit memo canceled
T Returns delivery
U Pro forma invoice
h Goods issue canceled`);

/** Round LM-C74: what a row of an SAP table is, by the table's name. */
const DOCUMENTS = table(`
EBAN Purchase requisition
EKKO Purchase order
EKPO Purchase order item
EKBE Purchase order history
EKES Order confirmation
RBKP Invoice receipt
RSEG Invoice item
MKPF Material document
MSEG Material document item
MATDOC Material document
BKPF Accounting document
BSEG Accounting item
BSAK Cleared vendor item
BSIK Open vendor item
BSAD Cleared customer item
BSID Open customer item
VBAK Sales order
VBAP Sales order item
VBFA Follow-on document
LIKP Delivery
LIPS Delivery item
VBRK Invoice
VBRP Invoice item
VTTK Shipment
AUFK Order
AFKO Production order
AFRU Order confirmation
QMEL Notification
CDHDR Change
LTAK Transfer order`);
/** "Purchase order" for "EKKO", "ekko_2024.csv" or "SAP EKKO export"; undefined for a table that is none of SAP's. */
export function sapDocument(name: string): string | undefined {
  for (const word of name.toUpperCase().split(/[^A-Z]+/)) { const found = DOCUMENTS.get(word); if (found) return found; }
  return undefined;
}
/** Round LM-C225: the fields of purchasing, sales and invoices that change documents (CDPOS) tell of most, by FNAME. */
const FIELDS = table(`
NETPR Price
EFFPR Price
NETWR Net value
BRTWR Gross value
KTMNG Target quantity
MENGE Quantity
KWMENG Quantity
WMENG Quantity
EINDT Delivery date
SLFDT Delivery date
EDATU Delivery date
VDATU Requested delivery date
LFDAT Delivery date
ELIKZ Delivery completed flag
EREKZ Final invoice flag
LOEKZ Deletion flag
MATNR Material
WERKS Plant
LGORT Storage location
LIFNR Vendor
KUNNR Customer
EKGRP Purchasing group
EKORG Purchasing organization
ZTERM Payment terms
ZLSPR Payment block
ZLSCH Payment method
ZFBDT Baseline date
FRGKE Release status
FRGZU Release status
FRGRL Release status
PROCSTAT Processing status
LIFSK Delivery block
FAKSK Billing block
CMGST Credit status
ABGRU Rejection reason
KNUMV Conditions
KBETR Condition amount
INCO1 Incoterms
TXZ01 Description
WAERS Currency`);
/** What was done, for a field of a change document: "Price changed"; "Item added" for a whole row that was. */
export function sapChange(field: string, kind: string, sheet: string): string {
  const name = field.trim().toUpperCase(), what = FIELDS.get(name);
  if (name === "KEY") return /p$|po$/i.test(sheet.trim()) ? kind.trim() === "I" ? "Item added" : "Item removed" : kind.trim() === "I" ? "Entry added" : "Entry removed";
  return `${what ?? name} changed`;
}
/** What a date of an SAP table says of its document: "" is the document's own date. */
const DATES: Readonly<Record<string, string>> = { BEDAT: "", BUDAT: "", BLDAT: "", AUDAT: "", FKDAT: "", WADAT_IST: "goods issue", ERDAT: "created", AEDAT: "changed", BADAT: "", CPUDT: "entered", AUGDT: "cleared", KODAT: "picked", GSTRI: "started", GLTRI: "finished", UDATE: "", IDAT1: "released", IDAT2: "technically completed", QMDAT: "", ERSDA: "created" };
/** A purchase order's header (EKKO) has the day it was created in the field others keep their last change in. */
export const sapDate = (column: string, document?: string): string | undefined => document === "Purchase order" && /^aedat$/i.test(column.trim()) ? "created" : DATES[column.trim().toUpperCase()];
const DATE_NAMES: Readonly<Record<string, string>> = { BUDAT: "posting date", BLDAT: "document date", BEDAT: "order date", AUDAT: "document date", FKDAT: "billing date", BADAT: "request date" };
/** What SAP calls a date of the document itself, where a table has two of them. */
export const sapDateName = (column: string): string | undefined => DATE_NAMES[column.trim().toUpperCase()];
/** The words of an SAP column that says in a code what each row was; undefined for a column that is none. */
export function sapStepWords(column: string): ((code: string) => string) | undefined {
  const name = column.trim();
  const words = /^vbtyp_n$/i.test(name) ? FLOW_CATEGORIES : /^tcode$/i.test(name) ? undefined : TABLES.find((entry) => entry.column && /^[a-z]+$/i.test(name) && entry.column.test(name))?.words;
  return words && ((code) => words.get(code.trim()) ?? code.trim());
}

/** Round LM-C314: the status codes of air cargo's messages (FSU), the same at every airline. */
const AIR_CARGO = table(`
BKD Booked
FOH Freight on hand
RCS Received from shipper
RCT Received from another airline
PRE Prepared for loading
MAN Manifested
DEP Departed
ARR Arrived
RCF Received from flight
AWR Documents arrived
NFD Consignee notified
AWD Documents handed over
CRC Reported to customs
CCD Cleared by customs
TGC Handed to customs
TRM To be transferred
TFD Transferred to another airline
DLV Delivered
DDL Delivered to the door
DIS Discrepancy`);

/** Round LM-C315: what became of a payment, as banks tell each other (ISO 20022's TransactionIndividualStatus). */
const PAYMENTS = table(`
RCVD Received
ACTC Technically accepted
ACCP Customer checked
ACFC Funds checked
ACWC Accepted with change
ACWP Accepted, not yet credited
ACSP Settlement in process
ACSC Settled
ACCC Credited to the payee
PATC Partly authorised
PART Partly accepted
PDNG Pending
CANC Cancelled
RJCT Rejected`);

/** Round LM-C315: the tag of a release in the Open Contracting Data Standard, the stage of a tender it tells of. */
const CONTRACTING = table(`
PLANNING Planned
PLANNINGUPDATE Plan updated
TENDER Tender published
TENDERAMENDMENT Tender amended
TENDERUPDATE Tender updated
TENDERCANCELLATION Tender cancelled
AWARD Awarded
AWARDUPDATE Award updated
AWARDCANCELLATION Award cancelled
CONTRACT Contract signed
CONTRACTUPDATE Contract updated
CONTRACTAMENDMENT Contract amended
IMPLEMENTATION Implementation reported
IMPLEMENTATIONUPDATE Implementation updated
CONTRACTTERMINATION Contract ended`);

/** Round LM-C323: how many payments a loan is behind, as Fannie Mae's and Freddie Mac's files of loans write it each month ("00", "01", or "0", "1"). */
const BEHIND: ReadonlyMap<string, string> = new Map([...Array.from({ length: 100 }, (_, months): [string, string][] => { const words = months ? `${months * 30} days behind` : "Paid up to date"; return [[String(months), words], [String(months).padStart(2, "0"), words]]; }).flat(), ["XX", "Not known"], ["RA", "Taken over by the lender"]]);

/** Round LM-C326: what became of an order on an exchange, as the FIX protocol writes it: OrdStatus (tag 39) and ExecType (tag 150). */
const ORDER_STATES = `
0 New
1 Partially filled
2 Filled
3 Done for the day
4 Cancelled
5 Replaced
6 Cancel requested
7 Stopped
8 Rejected
9 Suspended
A Being checked
B Calculated
C Expired
E Replace requested`;
const ORDER_STATUS = table(ORDER_STATES), EXECUTIONS = table(`${ORDER_STATES}
D Restated
F Traded
G Trade corrected
H Trade cancelled
I Status asked for`);

/** Round LM-C326: what an alarm of a plant did, in the journal of Ignition. */
const ALARMS = table(`
0 Active
1 Cleared
2 Acknowledged`);

/** The names SAP gives the column of movement types, in its tables and above its lists (MB51, MB52). */
export const MOVEMENT_TYPE = /^bwart$|^mvt$|^bwa$|^mvmt[ ._-]?type$|movement[ _-]?type|bewegungsart/i;

/** Each table with the names its column goes by; null: its codes are told by themselves. */
const TABLES: readonly { what: string; column: RegExp | null; words: ReadonlyMap<string, string>; /** Codes one of which must be among the steps: a list of 1, 2 and 3 can be anybody's. */ with?: readonly string[]; /** A column that must stand beside it, where the name is anybody's too. */ beside?: RegExp }[] = [
  { what: "SAP transactions", column: null, words: TRANSACTIONS },
  { what: "SAP order statuses", column: null, words: STATUSES },
  { what: "air cargo's status codes", column: null, words: AIR_CARGO, with: ["RCS", "RCF", "DLV"] },
  { what: "the banks' status codes (ISO 20022)", column: null, words: PAYMENTS, with: ["ACSP", "ACSC", "ACCC"] },
  { what: "the stages of the Open Contracting standard", column: /^tags?$/i, words: CONTRACTING, with: ["TENDER", "AWARD"] },
  { what: "SAP movement types", column: MOVEMENT_TYPE, words: MOVEMENTS },
  { what: "SAP history types", column: /^vgabe$/i, words: ORDER_HISTORY },
  { what: "SAP history categories", column: /^bewtp$/i, words: HISTORY_CATEGORIES },
  { what: "SAP patient movements", column: /^bewty$/i, words: PATIENT_MOVEMENTS },
  { what: "activity types of Marketo", column: /^activity ?type ?id$/i, words: MARKETO, with: ["12"] },
  { what: "Sage's types of transactions", column: /^(?:tran(?:saction)?[ ._-]?)?(?:type|tp)$/i, words: SAGE_TYPES, with: ["SI", "PI"] },
  { what: "the order statuses of the FIX protocol", column: /^(?:ord(?:er)?[ _-]?status|tag[ _-]?39|39)$/i, words: ORDER_STATUS, with: ["0", "2", "8", "A"], beside: /^(?:cl[ _-]?ord[ _-]?id|exec[ _-]?(?:id|type)|cum[ _-]?qty|leaves[ _-]?qty|11|17)$/i },
  { what: "the execution types of the FIX protocol", column: /^(?:exec[ _-]?type|tag[ _-]?150|150)$/i, words: EXECUTIONS, with: ["0", "2", "8", "A", "F"], beside: /^(?:cl[ _-]?ord[ _-]?id|exec[ _-]?id|ord[ _-]?status|11|17|39)$/i },
  { what: "the event types of Ignition's alarm journal", column: /^event[ _-]?type$/i, words: ALARMS, with: ["0"], beside: /^(?:event[ _-]?flags|ack[ _-]?user|display[ _-]?path)$/i },
  { what: "the months a loan is behind", column: /^(?:current[ _-]?)?(?:loan[ _-]?)?delinquency[ _-]?(?:status|sts)$/i, words: BEHIND },
];

export interface CodedSteps {
  /** "SAP movement types". */
  what: string;
  /** Each known code with its words, as a rename. */
  groups: LookalikeSteps[];
  /** Steps whose code is not known: they keep it. */
  unknown: string[];
}

/** A code as a cell has it: "[tender]" of a list read from JSON is "tender". */
const codesIn = (cell: string): string[] => cell.trim().replace(/^\[(.*)\]$/, "$1").split(/\s*,\s*/).filter(Boolean);
/** The words of the codes called so (`what` of surelyCoded). */
export function wordsKnownAs(what: string): (cell: string) => string {
  const words = TABLES.find((entry) => entry.what === what)?.words;
  return (cell) => words ? codesIn(cell).map((code) => words.get(code.toUpperCase()) ?? code).join(", ") : cell;
}
/** Round LM-C315: the words of a column that is surely one of these: known by its name or by a code nothing else has, and nearly each value known; else null. `names`: the table's columns. */
export function surelyCoded(name: string, values: readonly string[], names: readonly string[] = []): { what: string; words: (cell: string) => string } | null {
  const kinds = new Set(values.flatMap(codesIn).map((code) => code.toUpperCase()));
  for (const { what, column, words, with: sure, beside } of TABLES) {
    if (beside && !names.some((other) => beside.test(other.trim()))) continue;
    if (column ? !column.test(name.trim()) : words === TRANSACTIONS || words === STATUSES) continue;
    if (sure && !sure.some((code) => kinds.has(code)) || kinds.size < 2) continue;
    if ([...kinds].filter((code) => words.has(code)).length < kinds.size * SURELY) continue;
    return { what, words: wordsKnownAs(what) };
  }
  return null;
}
/** Of a column's codes, how many have to be known for it to be read in words by itself. */
const SURELY = 0.8;

/** The steps' codes in words, when at least half of the steps are codes known here; `column` is the one they came from. */
export function codedSteps(names: readonly string[], column: string | undefined): CodedSteps | null {
  const taken = new Set(names);
  for (const { what, column: named, words, with: sure, beside } of TABLES) {
    // What stands beside the steps is not known here: a name that is anybody's says nothing.
    if (beside) continue;
    if (sure && !sure.some((code) => taken.has(code))) continue;
    if (named && !(column !== undefined && named.test(column.trim()))) continue;
    const known = names.flatMap((name) => { const word = words.get(name.trim().toUpperCase()); return word && !taken.has(word) ? [{ names: [name], target: word, others: 0 }] : []; });
    if (!known.length || 2 * known.length < names.length) continue;
    return { what, groups: known, unknown: names.filter((name) => !words.has(name.trim().toUpperCase())) };
  }
  return null;
}

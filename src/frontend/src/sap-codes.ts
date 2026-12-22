// Round LM-C70: an SAP table's steps are codes (movement types 101 and 261, the
// transactions ME21N and MIRO, the statuses I0001 and I0045), and a map of
// numbers is read by few. Where no column has their text, the Event log offers
// the words SAP's own documentation uses for the common ones; they are applied
// as the filters' step renames, so they can be changed or taken back there.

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

/** Each table with the names its column goes by; null: its codes are told by themselves. */
const TABLES: readonly { what: string; column: RegExp | null; words: ReadonlyMap<string, string> }[] = [
  { what: "SAP transactions", column: null, words: TRANSACTIONS },
  { what: "SAP order statuses", column: null, words: STATUSES },
  { what: "SAP movement types", column: /^bwart$|movement[ _-]?type|bewegungsart/i, words: MOVEMENTS },
  { what: "SAP history types", column: /^vgabe$/i, words: ORDER_HISTORY },
  { what: "SAP history categories", column: /^bewtp$/i, words: HISTORY_CATEGORIES },
];

export interface CodedSteps {
  /** "SAP movement types". */
  what: string;
  /** Each known code with its words, as a rename. */
  groups: LookalikeSteps[];
  /** Steps whose code is not known: they keep it. */
  unknown: string[];
}

/** The steps' codes in words, when at least half of the steps are codes known here; `column` is the one they came from. */
export function codedSteps(names: readonly string[], column: string | undefined): CodedSteps | null {
  const taken = new Set(names);
  for (const { what, column: named, words } of TABLES) {
    if (named && !(column !== undefined && named.test(column.trim()))) continue;
    const known = names.flatMap((name) => { const word = words.get(name.trim().toUpperCase()); return word && !taken.has(word) ? [{ names: [name], target: word, others: 0 }] : []; });
    if (!known.length || 2 * known.length < names.length) continue;
    return { what, groups: known, unknown: names.filter((name) => !words.has(name.trim().toUpperCase())) };
  }
  return null;
}

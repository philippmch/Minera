// Round LM-C101: EPCIS, the standard (GS1, ISO/IEC 19987) in which supply chains write what happened to each item.
//
// An event names the items it is about in a list ("epcList"), a pallet's packing those on it, and says in "bizStep" what
// was done. Opened as plain records, "OBSERVE" was the step and the place the case. Here each item has its own way:
// an event about forty of them is a step of each. JSON (2.0) and XML (1.x) say the same.
import { inner, inWords, isObject, known, objects, word, type Json, type JsonFeed, type JsonObject } from "./json-values";

const KINDS = ["ObjectEvent", "AggregationEvent", "TransactionEvent", "TransformationEvent", "AssociationEvent", "QuantityEvent"];
/** Rows at most: a container's events name thousands of items each. */
const MOST_ROWS = 2_000_000;

/** The ids in a list of JSON, or in one of XML ({"epc": [...]}), or a single one. */
const ids = (value: Json | undefined): string[] => Array.isArray(value) ? value.flatMap(ids) : isObject(value) ? ids(value.epc ?? value.id ?? value["#text"]) : word(value) ? [word(value)] : [];
/** "urn:epc:id:sgtin:0614141.107346.2017" and "https://id.gs1.org/01/…/21/2017" without what all of them begin with. */
const short = (id: string) => id.replace(/^urn:epc:(?:id|class|idpat):[a-z]+:|^https?:\/\/[^/]+\//i, "");
/** "urn:epcglobal:cbv:bizstep:shipping", "https://ref.gs1.org/cbv/BizStep-shipping" and "shipping" in words. */
const said = (value: Json | undefined) => { const text = word(value); return text && inWords(text.replace(/^.*[:/]/, "").replace(/^(?:BizStep|Disp)-/i, "")); };
const place = (value: Json | undefined) => short(ids(value)[0] ?? "");

/** The events of a document, whatever they are wrapped in; an XML's lists stand under the kind of event. */
function eventsOf(value: Json, depth = 0): JsonObject[] {
  if (!isObject(value) || depth > 5) return [];
  const list = value.eventList ?? value.EventList;
  if (Array.isArray(list)) return objects(list).filter((event) => KINDS.includes(word(event.type)));
  const listed = isObject(list) ? list : KINDS.some((type) => objects([value[type]].flat() as Json[]).some((event) => "eventTime" in event)) ? value : null;
  if (listed) return Object.entries({ ...listed, ...(isObject(listed.extension) ? listed.extension : {}) }).flatMap(([type, held]) => KINDS.includes(type) ? objects(Array.isArray(held) ? held : [held]).map((event) => ({ type, ...event })) : []);
  for (const held of Object.values(value)) { const found = eventsOf(held, depth + 1); if (found.length) return found; }
  return [];
}

function epcis(value: Json): JsonFeed | null {
  const events = eventsOf(value);
  if (!events.length || !events.some((event) => word(event.eventTime))) return null;
  const records: JsonObject[] = [], items = new Set<string>();
  let without = 0;
  for (const event of events) {
    const extension = event.extension, own = (key: string) => event[key] ?? inner(extension, key);
    let about = [event.epcList, own("childEPCs"), own("inputEPCList"), own("outputEPCList")].flatMap(ids);
    // A pallet or a lot stands for itself where its items are not named.
    if (!about.length) about = [ids(event.parentID ?? event.epcClass), objects(own("quantityList") ?? inner(own("quantityList"), "quantityElement")).flatMap((element) => ids(element.epcClass))].flat();
    if (!about.length) { without++; continue; }
    if (records.length + about.length > MOST_ROWS) break;
    const activity = said(event.bizStep) || inWords(`${word(event.type).replace(/Event$/, "")} ${word(event.action).toLowerCase()}`);
    const shared = { activity, timestamp: word(event.eventTime), disposition: said(event.disposition), place: place(event.readPoint) || place(event.bizLocation), location: place(event.bizLocation), action: word(event.action), parent: short(ids(event.parentID)[0] ?? ""), items: about.length > 1 ? about.length : undefined };
    for (const id of new Set(about)) { items.add(id); records.push(known({ case_id: short(id), ...shared })); }
  }
  if (!records.length) return null;
  return { records, text: `Read as EPCIS, the supply chain's standard: a case is an item, pallet or lot (${items.size.toLocaleString("en-US")} of them), a step what was done with it. An event about several items is a step of each: ${events.length.toLocaleString("en-US")} events became ${records.length.toLocaleString("en-US")} steps.${without ? ` ${without.toLocaleString("en-US")} that ${without === 1 ? "names" : "name"} no item ${without === 1 ? "is" : "are"} left out.` : ""}` };
}

export const supplyFeeds = [epcis];

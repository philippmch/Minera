// Round LM-C80: JSON that well-known systems write opens by what it says.
//
// The answer of Jira's API, a Trello board's export, Stripe's events, the
// events of a Kubernetes cluster, a Zendesk ticket's audits and the traces of
// OpenTelemetry or Zipkin are lists of records like any other, and opened as such: with
// "listBefore.name" as the step, a request id nobody shares as the case, or a
// column of nested JSON and no step at all. Each is known by its own keys and
// read into records with a case, a step, a time and who did it.

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type JsonObject = { [key: string]: Json };

export interface JsonFeed {
  /** One record an event: "case_id", "activity", "timestamp", "resource" and what else is known of it. */
  records: JsonObject[];
  /** What was read and how, for the note on the log. */
  text: string;
  /** Where the records are, to open them as a plain table instead; undefined where a table of them says nothing. */
  plain?: string;
}

const isObject = (value: Json | undefined): value is JsonObject => typeof value === "object" && value !== null && !Array.isArray(value);
const objects = (value: Json | undefined): JsonObject[] => Array.isArray(value) ? value.filter(isObject) : [];
const inner = (value: Json | undefined, ...path: string[]): Json | undefined => path.reduce<Json | undefined>((at, key) => isObject(at) ? at[key] : undefined, value);
const word = (value: Json | undefined): string => typeof value === "string" ? value : typeof value === "number" || typeof value === "boolean" ? String(value) : "";
const count = (n: number, one: string, more = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : more}`;
const listed = (items: Iterable<string>, most = 4) => { const all = [...new Set(items)]; return all.length > most ? `${all.slice(0, most).join(", ")} and ${all.length - most} more` : all.join(", ").replace(/, ([^,]*)$/, " and $1"); };
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
/** "addMemberToCard" and "due_date" in words: "Add member to card", "Due date". */
const inWords = (name: string) => capital(name.replace(/([a-z\d])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").trim().toLowerCase());
/** Most of the first records have what makes them that system's. */
const most = (items: readonly JsonObject[], is: (item: JsonObject) => boolean) => { const first = items.slice(0, 50); return first.length > 0 && first.filter(is).length >= first.length * 0.8; };
/** A record without the fields nothing is known of. */
const known = (record: { [key: string]: Json | undefined }): JsonObject => Object.fromEntries(Object.entries(record).filter((entry): entry is [string, Json] => entry[1] !== undefined && entry[1] !== null && entry[1] !== ""));

/** The records of `value`, itself a list or one under `key`, and where they are. */
function under(value: Json, key: string): { items: JsonObject[]; path: string } | null {
  if (Array.isArray(value)) return { items: objects(value), path: "" };
  return isObject(value) && Array.isArray(value[key]) ? { items: objects(value[key]), path: key } : null;
}

/** Jira's search or issue API with "expand=changelog": the statuses each issue went through. */
function jira(value: Json): JsonFeed | null {
  const found = under(value, "issues") ?? (isObject(value) && isObject(value.changelog) ? { items: [value], path: "" } : null);
  if (!found || !most(found.items, (issue) => typeof issue.key === "string" && isObject(issue.fields) && Array.isArray(inner(issue, "changelog", "histories")))) return null;
  const records: JsonObject[] = [], left = new Map<string, number>();
  let cut = 0;
  for (const issue of found.items) {
    const fields = issue.fields, name = (key: string) => word(inner(fields, key, "name")) || word(inner(fields, key, "displayName")) || word(inner(fields, key));
    const about = { summary: word(inner(fields, "summary")), type: name("issuetype"), priority: name("priority"), assignee: name("assignee"), project: name("project"), resolution: name("resolution") };
    const add = (activity: string, timestamp: string, resource: string, from?: string) => { if (timestamp) records.push(known({ case_id: word(issue.key), activity, timestamp, resource, from, ...about })); };
    add("Created", word(inner(fields, "created")), name("reporter") || name("creator"));
    const histories = objects(inner(issue, "changelog", "histories")).sort((a, b) => Date.parse(word(a.created)) - Date.parse(word(b.created)));
    if (Number(inner(issue, "changelog", "total")) > histories.length) cut++;
    for (const history of histories) for (const item of objects(history.items)) {
      if (item.field === "status") add(word(item.toString as unknown as Json), word(history.created), word(inner(history, "author", "displayName")) || word(inner(history, "author", "name")), word(item.fromString));
      else left.set(word(item.field), (left.get(word(item.field)) ?? 0) + 1);
    }
  }
  if (!records.length) return null;
  const others = [...left.values()].reduce((sum, times) => sum + times, 0);
  return { records, text: `Read as Jira's issues: a case is an issue (${found.items.length.toLocaleString("en-US")} of them), its steps are when it was created and each status it was given, with who gave it.${others ? ` ${capital(count(others, "change"))} of other fields (${listed([...left].sort((a, b) => b[1] - a[1]).map(([field]) => field))}) ${others === 1 ? "is" : "are"} left out.` : ""}${cut ? ` ${count(cut, "issue has", "issues have")} more history than the file holds; Jira gives only part of it in a search.` : ""}` };
}

const TRELLO: Record<string, string> = {
  createCard: "Card created", copyCard: "Card created", emailCard: "Card created", convertToCardFromCheckItem: "Card created", moveCardToBoard: "Moved to this board", moveCardFromBoard: "Moved to another board",
  commentCard: "Commented", addMemberToCard: "Member added", removeMemberFromCard: "Member removed", addAttachmentToCard: "File attached", deleteAttachmentFromCard: "Attachment deleted", addChecklistToCard: "Checklist added",
  deleteCard: "Card deleted", updateCheckItemStateOnCard: "Checklist item ticked",
};
/** The actions Trello writes into an export at most. */
const TRELLO_ACTIONS = 1000;

/** A Trello board's "Export as JSON": what was done with each card. */
function trello(value: Json): JsonFeed | null {
  const found = under(value, "actions");
  if (!found || !most(found.items, (action) => typeof action.type === "string" && typeof action.date === "string" && isObject(action.data) && ("idMemberCreator" in action || "memberCreator" in action))) return null;
  const cards = new Map(objects(isObject(value) ? value.cards : undefined).map((card) => [word(card.id), card])), lists = new Map(objects(isObject(value) ? value.lists : undefined).map((list) => [word(list.id), word(list.name)])), people = new Map(objects(isObject(value) ? value.members : undefined).map((member) => [word(member.id), word(member.fullName) || word(member.username)]));
  const names = new Map<string, string>(), numbers = new Map<string, string>();
  // The latest action comes first: a card goes by the name it has now.
  for (const { data } of found.items) { const card = inner(data, "card"), id = word(inner(card, "id")); if (!id) continue; if (!names.has(id)) names.set(id, word(cards.get(id)?.name) || word(inner(card, "name"))); if (!numbers.has(id)) numbers.set(id, word(inner(card, "idShort"))); }
  const times = new Map<string, number>();
  for (const name of names.values()) times.set(name, (times.get(name) ?? 0) + 1);
  const records: JsonObject[] = [];
  for (const { type, date, data, memberCreator, idMemberCreator } of found.items) {
    const id = word(inner(data, "card", "id")), old = inner(data, "old"), now = inner(data, "card"), kind = word(type);
    if (!id) continue;
    const moved = word(inner(data, "listAfter", "name"));
    const activity = kind !== "updateCard" ? (kind === "updateCheckItemStateOnCard" && inner(data, "checkItem", "state") === "incomplete" ? "Checklist item unticked" : TRELLO[kind] ?? inWords(kind))
      : moved ? `Moved to ${moved}` : isObject(old) && "closed" in old ? inner(now, "closed") === true ? "Archived" : "Back from the archive"
        : isObject(old) && "dueComplete" in old ? inner(now, "dueComplete") === true ? "Due date met" : "Due date open again" : isObject(old) && "due" in old ? "Due date changed" : null;
    // A card moved up or down its list, or reworded, is no step.
    if (activity === null) continue;
    const name = names.get(id)!, card = cards.get(id), number = numbers.get(id);
    records.push(known({
      case_id: !name ? number || id : times.get(name)! > 1 && number ? `${name} (#${number})` : name, activity, timestamp: word(date), resource: word(inner(memberCreator, "fullName")) || people.get(word(idMemberCreator)) || word(inner(memberCreator, "username")),
      "card number": number, "list now": lists.get(word(card?.idList)), labels: card && objects(card.labels).map((label) => word(label.name) || word(label.color)).join(", "),
      members: card && Array.isArray(card.idMembers) ? card.idMembers.map((member) => people.get(word(member)) ?? "").filter(Boolean).join(", ") : undefined, comment: word(inner(data, "text")).slice(0, 500),
    }));
  }
  if (!records.length) return null;
  const board = isObject(value) ? word(value.name) : "", full = found.items.length === TRELLO_ACTIONS;
  return { records, plain: found.path, text: `Read as the Trello board${board ? ` “${board}”` : ""}: a case is a card (${new Set(records.map((record) => record.case_id)).size.toLocaleString("en-US")} of them), a step what was done with it.${full ? " Trello writes only its latest 1,000 actions into an export, so older cards begin in the middle." : ""}` };
}

/** Currencies that have no hundredths: Stripe writes their amounts whole. */
const WHOLE_MONEY = /^(bif|clp|djf|gnf|jpy|kmf|krw|mga|pyg|rwf|ugx|vnd|vuv|xaf|xof|xpf)$/i;

/** Stripe's events: what happened to each payment, invoice or subscription. */
function stripe(value: Json): JsonFeed | null {
  const found = under(value, "data");
  if (!found || !most(found.items, (event) => event.object === "event" && typeof event.type === "string" && typeof event.created === "number" && isObject(inner(event, "data", "object")))) return null;
  const things = found.items.map((event) => inner(event, "data", "object") as JsonObject), paymentOf = new Map<string, string>();
  const reference = (thing: Json | undefined) => typeof thing === "string" ? thing : word(inner(thing, "id"));
  for (const thing of things) if (thing.object === "charge" && reference(thing.payment_intent)) paymentOf.set(word(thing.id), reference(thing.payment_intent));
  const caseOf = (thing: JsonObject) => (thing.object === "payment_intent" ? word(thing.id) : reference(thing.payment_intent) || paymentOf.get(reference(thing.charge))) || (/^(invoice|subscription)$/.test(word(thing.object)) ? word(thing.id) : reference(thing.invoice) || reference(thing.subscription) || reference(thing.charge) || word(thing.id));
  const records = found.items.map((event, index) => {
    const thing = things[index], amount = typeof thing.amount === "number" ? thing.amount : typeof thing.amount_due === "number" ? thing.amount_due : undefined, currency = word(thing.currency);
    return known({ case_id: caseOf(thing), activity: word(event.type), timestamp: new Date((event.created as number) * 1000).toISOString(), amount: amount === undefined ? undefined : currency && !WHOLE_MONEY.test(currency) ? amount / 100 : amount, currency: currency.toUpperCase(), customer: reference(thing.customer), status: word(thing.status), reason: word(inner(thing, "last_payment_error", "code")) || word(thing.failure_code) || word(thing.reason), object: word(thing.object), object_id: word(thing.id) });
  });
  return { records, plain: found.path, text: `Read as Stripe's events: a case is a payment, or the invoice or subscription where there is none (${new Set(records.map((record) => record.case_id)).size.toLocaleString("en-US")} of them), a step the type of the event.` };
}

/** "kubectl get events -o json": what happened to each pod, job or node. */
function kubernetes(value: Json): JsonFeed | null {
  const found = under(value, "items"), about = (event: JsonObject) => isObject(event.involvedObject) ? event.involvedObject : event.regarding;
  if (!found || !most(found.items, (event) => typeof event.reason === "string" && isObject(about(event)) && typeof inner(about(event), "name") === "string")) return null;
  const records = found.items.map((event) => {
    const thing = about(event);
    return known({ case_id: word(inner(thing, "name")), activity: word(event.reason), timestamp: word(event.eventTime) || word(event.lastTimestamp) || word(event.firstTimestamp) || word(event.deprecatedLastTimestamp) || word(inner(event, "metadata", "creationTimestamp")), resource: word(inner(event, "source", "component")) || word(event.reportingComponent) || word(event.reportingController), kind: word(inner(thing, "kind")), namespace: word(inner(thing, "namespace")), host: word(inner(event, "source", "host")), type: word(event.type), times: typeof event.count === "number" ? event.count : undefined, message: (word(event.message) || word(event.note)).slice(0, 500) });
  }).filter((record) => record.timestamp);
  return records.length ? { records, plain: found.path, text: `Read as a Kubernetes cluster's events: a case is the pod, job or node an event is about (${new Set(records.map((record) => record.case_id)).size.toLocaleString("en-US")} of them), a step the event's reason.` } : null;
}

/** Zendesk's ticket audits: each status a ticket was given and each comment on it. */
function zendesk(value: Json): JsonFeed | null {
  const found = under(value, "audits");
  if (!found || !most(found.items, (audit) => "ticket_id" in audit && typeof audit.created_at === "string" && Array.isArray(audit.events))) return null;
  const people = new Map(objects(isObject(value) ? value.users : undefined).map((user) => [word(user.id), word(user.name)])), records: JsonObject[] = [], left = new Map<string, number>();
  for (const audit of found.items) for (const event of objects(audit.events)) {
    const change = event.type === "Create" || event.type === "Change", field = word(event.field_name), who = word(event.type === "Comment" && event.author_id ? event.author_id : audit.author_id);
    const activity = event.type === "Comment" ? event.public === false ? "Internal note" : "Comment" : change && field === "status" ? inWords(word(event.value)) : null;
    if (activity === null) { if (change && event.type === "Change") left.set(field, (left.get(field) ?? 0) + 1); continue; }
    records.push(known({ case_id: word(audit.ticket_id), activity, timestamp: word(audit.created_at), resource: people.get(who) || who, channel: word(inner(audit, "via", "channel")), comment: word(event.body).slice(0, 500) }));
  }
  if (!records.length) return null;
  const others = [...left.values()].reduce((sum, times) => sum + times, 0);
  return { records, plain: found.path, text: `Read as Zendesk's ticket audits: a case is a ticket (${new Set(records.map((record) => record.case_id)).size.toLocaleString("en-US")} of them), its steps are each status it was given and each comment.${others ? ` ${capital(count(others, "change"))} of other fields (${listed([...left].sort((a, b) => b[1] - a[1]).map(([name]) => name))}) ${others === 1 ? "is" : "are"} left out.` : ""}` };
}

/** Nanoseconds since 1970, written as a text because no number of JSON holds them, as ISO in microseconds. */
function nanoTime(value: Json | undefined): string {
  const digits = word(value);
  if (!/^\d{17,19}$/.test(digits)) return "";
  const micros = digits.slice(0, -3);
  return `${new Date(Number(micros.slice(0, -3))).toISOString().slice(0, -1)}${micros.slice(-3)}Z`;
}
/** An OpenTelemetry attribute's value, which stands under the name of its type. */
const attributeText = (value: Json | undefined): string => isObject(value) ? Object.values(value).map((own) => word(own) || (own && typeof own === "object" ? JSON.stringify(own) : "")).join("") : word(value);
const attributes = (value: Json | undefined) => objects(value).map((own) => [word(own.key), attributeText(own.value)] as const);
/** Attributes that say the same of every span of a service, or nothing of the process. */
const OF_THE_PROGRAM = /^(telemetry|process|os|host|container|k8s|cloud|service|thread|code|library|otel)\./;

const traceText = (system: string, cases: number, services: ReadonlySet<string>) => `Read as traces of ${system}: a case is a trace (${cases.toLocaleString("en-US")} of them), a step an operation with its start and end, done by a service${services.size ? ` (${listed(services)})` : ""}.`;

/** OpenTelemetry's traces as its file exporter and collectors write them, one document or several. */
function openTelemetry(value: Json): JsonFeed | null {
  const documents = Array.isArray(value) ? objects(value) : isObject(value) ? [value] : [];
  if (!most(documents, (document) => Array.isArray(document.resourceSpans))) return null;
  const records: JsonObject[] = [], services = new Set<string>(), traces = new Set<string>();
  for (const document of documents) for (const resource of objects(document.resourceSpans)) {
    const service = attributes(inner(resource, "resource", "attributes")).find(([key]) => key === "service.name")?.[1] ?? "";
    if (service) services.add(service);
    for (const scope of objects(resource.scopeSpans ?? resource.instrumentationLibrarySpans)) for (const span of objects(scope.spans)) {
      const start = nanoTime(span.startTimeUnixNano), end = nanoTime(span.endTimeUnixNano) || start, code = word(inner(span, "status", "code"));
      if (!end) continue;
      traces.add(word(span.traceId));
      records.push(known({ case_id: word(span.traceId), activity: word(span.name), timestamp: end, start_timestamp: start, resource: service, failed: code === "2" || code === "STATUS_CODE_ERROR" ? "yes" : undefined, ...Object.fromEntries(attributes(span.attributes).filter(([key]) => !OF_THE_PROGRAM.test(key) && !/^(case_id|activity|timestamp|start_timestamp|resource|failed)$/.test(key))), span: word(span.spanId), parent_span: word(span.parentSpanId) }));
    }
  }
  return records.length ? { records, text: traceText("OpenTelemetry", traces.size, services) } : null;
}

/** Zipkin's spans: a list, or a list of traces. */
function zipkin(value: Json): JsonFeed | null {
  if (!Array.isArray(value)) return null;
  const spans = objects(Array.isArray(value[0]) ? (value as Json[]).flatMap((trace) => Array.isArray(trace) ? trace : []) : value);
  if (!most(spans, (span) => typeof span.traceId === "string" && typeof span.id === "string" && typeof span.timestamp === "number" && ("localEndpoint" in span || "duration" in span))) return null;
  const services = new Set<string>(), iso = (micros: number) => `${new Date(Math.floor(micros / 1000)).toISOString().slice(0, -1)}${String(Math.floor(micros) % 1000).padStart(3, "0")}Z`;
  const records = spans.flatMap((span) => {
    if (typeof span.timestamp !== "number") return [];
    const service = word(inner(span, "localEndpoint", "serviceName")), duration = typeof span.duration === "number" ? span.duration : 0;
    if (service) services.add(service);
    return [known({ case_id: word(span.traceId), activity: word(span.name) || word(span.kind) || "(no name)", timestamp: iso(span.timestamp + duration), start_timestamp: iso(span.timestamp), resource: service, kind: word(span.kind), failed: isObject(span.tags) && "error" in span.tags ? "yes" : undefined, span: word(span.id), parent_span: word(span.parentId) })];
  });
  return { records, text: traceText("Zipkin", new Set(records.map((record) => record.case_id)).size, services) };
}

/** Round LM-C82: a request's own words for the thing it is about ("bucketName", "instanceId", "dBInstanceIdentifier"), not for a page or a token. */
const THING = /(?:name|id|identifier|arn)$/i, NO_THING = /token|marker|version|session|request|policy|account|owner|client|source|image|region|key/i;
/** The thing a call of AWS was about, by its request, what it made or the resources named; empty where none is. */
function awsThing(event: JsonObject): string {
  const said = (value: Json | undefined, depth = 0): string => {
    if (!isObject(value) || depth > 3) return "";
    for (const [key, held] of Object.entries(value)) if (typeof held === "string" && held && THING.test(key) && !NO_THING.test(key)) return held.replace(/^arn:.*[:/]/, "");
    // Lists of instances stand in "instancesSet": {"items": [{"instanceId": …}]}.
    for (const held of Object.values(value)) { const found = said(Array.isArray(held) ? held[0] : held, depth + 1); if (found) return found; }
    return "";
  };
  const named = objects(event.resources).map((resource) => word(resource.ARN)).find(Boolean) ?? "";
  return said(event.requestParameters) || said(event.responseElements) || named.replace(/^arn:.*?:::?|^arn:.*:/, "").replace(/^[a-z-]+\//, "");
}

/** AWS CloudTrail's records: the calls made on each bucket, instance or role. */
function cloudTrail(value: Json): JsonFeed | null {
  const found = under(value, "Records");
  if (!found || !most(found.items, (event) => typeof event.eventName === "string" && typeof event.eventSource === "string" && typeof event.eventTime === "string" && isObject(event.userIdentity))) return null;
  let without = 0;
  const things = new Set<string>(), records = found.items.map((event) => {
    const who = event.userIdentity, user = word(inner(who, "userName")) || word(inner(who, "sessionContext", "sessionIssuer", "userName")) || word(inner(who, "invokedBy")) || word(inner(who, "arn")).replace(/^.*[:/]/, "") || word(inner(who, "principalId")) || word(inner(who, "type"));
    const thing = awsThing(event);
    if (thing) things.add(thing); else without++;
    return known({ case_id: thing || user || word(event.eventID), activity: word(event.eventName), timestamp: word(event.eventTime), resource: user, service: word(event.eventSource).replace(/\.amazonaws\.com$/, ""), region: word(event.awsRegion), error: word(event.errorCode), "read only": word(event.readOnly), "source ip": word(event.sourceIPAddress) });
  });
  // Calls that name nothing (lists, sign-ins) are no reason to put every one under its caller.
  if (without > records.length * 0.7) return null;
  return { records, plain: found.path, text: `Read as AWS CloudTrail: a case is what the calls were about, such as a bucket, an instance or a role (${things.size.toLocaleString("en-US")} of them), a step the call.${without ? ` ${count(without, "call")} that ${without === 1 ? "names" : "name"} none ${without === 1 ? "is" : "are"} under who made ${without === 1 ? "it" : "them"}.` : ""}` };
}

/** The records from the first to the last: of those at one time, the lower one of a list with the latest on top is the earlier. */
function inOrder(records: readonly JsonObject[]): JsonObject[] {
  const timed = records.map((record) => ({ record, at: Date.parse(word(record.timestamp)) }));
  if (timed.length > 1 && timed[0].at > timed[timed.length - 1].at) timed.reverse();
  return timed.sort((a, b) => a.at - b.at || 0).map(({ record }) => record);
}

/** What a parsed document says when it is one of these systems'; null for any other. */
export function jsonFeed(value: unknown): JsonFeed | null {
  for (const read of [jira, trello, stripe, kubernetes, zendesk, openTelemetry, zipkin, cloudTrail]) {
    const feed = read(value as Json);
    if (feed) return { ...feed, records: inOrder(feed.records) };
  }
  return null;
}

/** Whether JSON Lines are one of these systems', told by their first records (OpenTelemetry's file exporter, "stripe events … | jq -c"). */
export const isJsonFeed = (first: readonly unknown[]): boolean => jsonFeed(first) !== null;

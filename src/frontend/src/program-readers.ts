// Round LM-C229: more programs whose databases are read by what their tables mean (program-logs.ts).
//
// Opened as mere tables, GitLab's issues came out as eight cases, one a person who wrote them, ERPNext's as one a line of an
// order with "Version created" among the steps, Shopware's orders without any of their states, SAP Business One's papers as
// two cases with the steps "C" and "O", OpenProject's with the persons as steps, and a Moodle course's log as three cases
// at the day the course began. What happened to an order stands in the papers that name it, two tables further on, and what
// happened to a ticket in numbered kinds of notes.
import { MADE_UP_DAY } from "./made-up-day";
import { ASSIGNED, asStep, CUSTOMER, FROM_CUSTOMER, INTERNAL, Log, moment, REPLY, Tables, type Get, type Reader } from "./program-tables";
import type { Slices } from "./slices";

const yes = (value: string) => /^(1|t|true|y|yes)$/i.test(value);
const words = (name: string) => asStep(name.replace(/_/g, " ").trim().toLowerCase());

/** Papers that follow from each other, as a quotation, its order, its delivery and its invoice do: which sale each belongs to. */
class Papers {
  private readonly sources = new Map<string, Set<string>>();
  private readonly found = new Map<string, readonly string[]>();
  follows(paper: string, source: string): void { let own = this.sources.get(paper); if (!own) this.sources.set(paper, own = new Set()); own.add(source); }
  /** The first papers it goes back to, itself where it follows from none. */
  sales(paper: string, on: ReadonlySet<string> = new Set()): readonly string[] {
    const known = this.found.get(paper);
    if (known) return known;
    const own = [...this.sources.get(paper) ?? []].filter((source) => !on.has(source)), first = own.length ? [...new Set(own.flatMap((source) => this.sales(source, new Set([...on, paper]))))] : [paper];
    this.found.set(paper, first);
    return first;
  }
}
/** A sale opened at its first paper, and a step for each of its papers. */
interface Paper { key: string; label: string; about: readonly (string | undefined)[]; steps: ReadonlyArray<readonly [step: string, time: string, who: string]> }
function writePapers(log: Log, papers: readonly Paper[], links: Papers): void {
  const known = new Set(papers.map(({ key }) => key));
  for (const { key, label, about } of papers) if (links.sales(key).includes(key)) log.open(key, label, about);
  papers.forEach(({ key, steps }, order) => { for (const sale of links.sales(key)) if (known.has(sale)) for (const [step, time, who] of steps) log.add(sale, step, time, who, "", order); });
}

/** SAP Business One's papers of a sale or a purchase: the table of each, that of its lines, its number as a "BaseType". */
const sapPapers = (kinds: ReadonlyArray<readonly [table: string, lines: string, type: string, step: string]>, paid: readonly [table: string, lines: string, step: string]) => function* (tables: Tables, log: Log): Slices<void> {
  const people = yield* tables.names("ousr", "userid", "u_name"), sellers = yield* tables.names("oslp", "slpcode", "slpname"), links = new Papers(), papers: Paper[] = [];
  const clock = (get: Get) => { const day = get("createdate").slice(0, 10), said = get("createts") || get("doctime"); if (!day || !/^\d{1,6}$/.test(said)) return get("createdate") || get("docdate"); const time = get("createts") ? said.padStart(6, "0") : `${said.padStart(4, "0")}00`; return `${day} ${time.slice(0, 2)}:${time.slice(2, 4)}:${time.slice(4)}`; };
  for (const [table, lines, type, step] of kinds) {
    yield* tables.each(table, (get) => { if (!/^[YC]$/i.test(get("canceled"))) papers.push({ key: `${type} ${get("docentry")}`, label: get("docnum"), about: [step.split(" ")[0], get("cardname") || get("cardcode"), sellers.get(get("slpcode")), get("doctotal")], steps: [[step, clock(get), people.get(get("usersign")) ?? ""]] }); });
    yield* tables.each(lines, (get) => { if (kinds.some(([, , other]) => other === get("basetype")) && get("baseentry")) links.follows(`${type} ${get("docentry")}`, `${get("basetype")} ${get("baseentry")}`); });
  }
  const [table, lines, step] = paid;
  yield* tables.each(lines, (get) => { if (kinds.some(([, , other]) => other === get("invtype"))) links.follows(`paid ${get("docnum")}`, `${get("invtype")} ${get("docentry")}`); });
  // A payment that settles no invoice of these is no sale.
  yield* tables.each(table, (get) => { const key = `paid ${get("docentry")}`; if (!yes(get("canceled")) && links.sales(key)[0] !== key) papers.push({ key, label: "", about: [], steps: [[step, clock(get), people.get(get("usersign")) ?? ""]] }); });
  // A quotation's number may be an order's too.
  const first = papers.filter(({ key }) => links.sales(key).includes(key)), numbers = new Set(first.map(({ label }) => label));
  writePapers(log, numbers.size === first.length ? papers : papers.map((paper) => ({ ...paper, label: `${paper.about[0] ?? ""} ${paper.label}`.trim() })), links);
};

/** An ERPNext order and the papers whose lines name it. */
const erpOrders = (noun: string, party: string, papers: ReadonlyArray<readonly [name: string, column: string, step: string]>, paid: string) => function* (tables: Tables, log: Log): Slices<void> {
  const people = yield* tables.names("tabuser", "name", "full_name"), person = (id: string) => people.get(id) ?? id, order = noun.toLowerCase();
  yield* tables.each(`tab${order}`, (get) => {
    log.open(get("name"), "", [get(party), get("status"), get("territory"), get("company"), get("grand_total")]);
    log.add(get("name"), `${asStep(order)} created`, get("creation"), person(get("owner")));
  });
  yield* tables.each("tabversion", (get) => {
    if (get("ref_doctype") !== noun) return;
    for (const [field, , to] of versionChanges(get("data"))) {
      const step = field === "docstatus" ? to === "1" ? "Submitted" : to === "2" ? "Cancelled" : "" : field === "workflow_state" || field === "status" && /hold|closed/i.test(to) ? to : "";
      log.add(get("docname"), step, get("creation"), person(get("owner")));
    }
  });
  const invoices = new Map<string, Set<string>>();
  for (const [name, column, step] of papers) {
    const of = new Map<string, Set<string>>();
    yield* tables.each(`tab${name} item`, (get) => { if (!get(column)) return; let own = of.get(get("parent")); if (!own) of.set(get("parent"), own = new Set()); own.add(get(column)); });
    // Drafts and cancelled papers are none.
    yield* tables.each(`tab${name}`, (get) => { if (get("docstatus") === "1") for (const id of of.get(get("name")) ?? []) log.add(id, yes(get("is_return")) ? "Returned" : step, get("creation"), person(get("owner"))); });
    if (name.endsWith("invoice")) for (const [invoice, orders] of of) invoices.set(invoice, orders);
  }
  const settled = new Map<string, Set<string>>();
  yield* tables.each("tabpayment entry reference", (get) => { const orders = invoices.get(get("reference_name")) ?? (get("reference_doctype") === noun ? [get("reference_name")] : []); let own = settled.get(get("parent")); if (!own) settled.set(get("parent"), own = new Set()); for (const id of orders) own.add(id); });
  yield* tables.each("tabpayment entry", (get) => { if (get("docstatus") === "1") for (const id of settled.get(get("name")) ?? []) log.add(id, paid, get("creation"), person(get("owner"))); });
};
/** The fields Frappe says were changed: {"changed": [["status", "Open", "Closed"]]}. */
function versionChanges(data: string): Array<[field: string, from: string, to: string]> {
  try { const { changed } = JSON.parse(data) as { changed?: unknown }; return Array.isArray(changed) ? changed.filter((one): one is unknown[] => Array.isArray(one) && one.length === 3).map(([field, from, to]) => [String(field), String(from ?? ""), String(to ?? "")]) : []; } catch { return []; }
}

/** Shopware's own language, by the number it has in every shop. */
const SYSTEM_LANGUAGE = "2fbb5fe2e29a4d70aa5854ce7ce3e20b";
/** A number written in hexadecimal by any tool: "0x2FBB…", "2fbb-…". */
const plainId = (id: string) => id.replace(/^(?:0x|\\x)/i, "").replace(/-/g, "").toLowerCase();

const MOODLE_PART: Record<string, string> = { assign: "Assignment", assignsubmission_file: "Assignment", assignsubmission_onlinetext: "Assignment", quiz: "Quiz", url: "Link", lti: "External tool", scorm: "SCORM package", h5pactivity: "H5P" };
/** "\mod_quiz\event\attempt_started" as "Quiz attempt started". */
function moodleStep(event: string): string {
  const [component, name] = event.replace(/^\\/, "").split("\\event\\");
  if (!name) return words(event.replace(/\\/g, " "));
  const plain = component.replace(/^mod_/, ""), part = component === "core" ? "" : MOODLE_PART[plain] ?? words(plain), said = name.replace(/^(course_module|assessable)_/, "").replace(/_/g, " ");
  return component === "core" && name.startsWith("course_module_") ? `Course module ${said}` : part ? `${part} ${said}` : asStep(said);
}

const KIND_OF_ROUTE: Record<string, string> = { 0: "Tram", 1: "Subway", 2: "Rail", 3: "Bus", 4: "Ferry", 5: "Cable tram", 6: "Aerial lift", 7: "Funicular", 11: "Trolleybus", 12: "Monorail" };
/** What is said of each trip whatever the timetable; by them one is known again (watched-until.ts). */
export const TIMETABLE_COLUMNS = ["Route", "Service id"];
/** "25:10:00" in seconds: a timetable goes on counting past midnight. NaN for an empty cell. */
const timetableSeconds = (value: string): number => { const said = /^\s*(\d{1,2}):(\d\d)(?::(\d\d))?\s*$/.exec(value); return said ? Number(said[1]) * 3600 + Number(said[2]) * 60 + Number(said[3] ?? 0) : NaN; };
const DAY_MS = 86_400_000, WEEK_FROM_SUNDAY = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const gtfsDay = (value: string): number => /^\d{8}$/.test(value.trim()) ? Date.UTC(Number(value.slice(0, 4)), Number(value.slice(4, 6)) - 1, Number(value.slice(6, 8))) : NaN;
/** Two stops of one name further apart than this (about a kilometre) are two places: the four "86 St" of New York. */
const FAR_APART = 0.01;

/**
 * Round LM-C310: a timetable as transport companies publish it (GTFS): which stop each trip calls at, when. Its zip opened by the
 * two lines that say on which holidays a service does not run.
 */
function* timetable(tables: Tables, log: Log): Slices<void> {
  // The first day each service runs: of its weekdays, or added by itself.
  const first = new Map<string, number>(), off = new Set<string>();
  yield* tables.each("calendar_dates", (get) => { if (get("exception_type") === "2") off.add(`${get("service_id")} ${gtfsDay(get("date"))}`); });
  yield* tables.each("calendar", (get) => {
    const service = get("service_id"), from = gtfsDay(get("start_date")), to = gtfsDay(get("end_date"));
    for (let day = from; day <= to && day < from + 400 * DAY_MS; day += DAY_MS) if (get(WEEK_FROM_SUNDAY[new Date(day).getUTCDay()]) === "1" && !off.has(`${service} ${day}`)) { first.set(service, day); break; }
  });
  yield* tables.each("calendar_dates", (get) => { const day = gtfsDay(get("date")), service = get("service_id"); if (get("exception_type") === "1" && !((first.get(service) ?? Infinity) <= day)) first.set(service, day); });
  const operators = yield* tables.names("agency", "agency_id", "agency_name"), routes = new Map<string, readonly [name: string, long: string, kind: string, operator: string]>();
  yield* tables.each("routes", (get) => routes.set(get("route_id"), [get("route_short_name") || get("route_long_name") || get("route_id"), get("route_short_name") ? get("route_long_name") : "", KIND_OF_ROUTE[get("route_type")] ?? "", operators.get(get("agency_id")) ?? ""]));
  const places = new Map<string, Array<{ name: string; lat: number; lon: number }>>(), stops = new Map<string, string>();
  yield* tables.each("stops", (get) => {
    const name = get("stop_name").trim() || get("stop_id"), lat = Number(get("stop_lat")), lon = Number(get("stop_lon")), known = places.get(name) ?? [];
    let place = known.find((one) => !(Math.abs(one.lat - lat) > FAR_APART || Math.abs(one.lon - lon) > FAR_APART));
    if (!place) known.push(place = { name: known.length ? `${name} (${get("parent_station") || get("stop_id")})` : name, lat, lon });
    places.set(name, known);
    stops.set(get("stop_id"), place.name);
  });
  const day = new Map<string, number>();
  yield* tables.each("trips", (get) => {
    const route = routes.get(get("route_id")), service = first.get(get("service_id"));
    if (service !== undefined) day.set(get("trip_id"), service);
    log.open(get("trip_id"), "", [route?.[0] ?? get("route_id"), route?.[1], get("trip_headsign"), get("direction_id"), get("service_id"), route?.[2], route?.[3]]);
  });
  let calls: Array<{ order: number; stop: string; from: number; to: number }> = [], trip = "";
  /** A trip's stops; those between two with a time are said to be served evenly. */
  const written = () => {
    calls.sort((a, b) => a.order - b.order);
    let before = -1;
    calls.forEach((call, at) => {
      if (!Number.isNaN(call.to)) { before = at; return; }
      const after = calls.findIndex(({ from }, place) => place > at && !Number.isNaN(from));
      if (before >= 0 && after > 0) call.from = call.to = Math.round(calls[before].to + (calls[after].from - calls[before].to) * (at - before) / (after - before));
      if (!Number.isNaN(call.to)) before = at;
    });
    const base = day.get(trip) ?? Date.parse(`${MADE_UP_DAY}T00:00:00Z`), at = (time: number) => Number.isNaN(time) ? "" : new Date(base + time * 1000).toISOString().slice(0, 19).replace("T", " ");
    for (const { order, stop, from, to } of calls) log.add(trip, stop, at(to), "", from < to ? at(from) : "", order);
    calls = [];
  };
  // Nearly always written trip by trip; one that comes back is put in order as the log is written.
  yield* tables.each("stop_times", (get) => {
    if (get("trip_id") !== trip) { written(); trip = get("trip_id"); }
    const from = timetableSeconds(get("arrival_time")), to = timetableSeconds(get("departure_time"));
    calls.push({ order: Number(get("stop_sequence")), stop: stops.get(get("stop_id")) ?? get("stop_id"), from: Number.isNaN(from) ? to : from, to: Number.isNaN(to) ? from : to });
  });
  written();
}

export const MORE_READERS: readonly Reader[] = [
  {
    program: "a transport timetable (GTFS)", told: "Each trip is a case; its steps are the stops it calls at, by the timetable, on the first day it runs.",
    about: ["Route", "Route name", "Destination", "Direction", "Service id", "Vehicle", "Operator"],
    needs: [["stop_times", "trip_id", "stop_id", "arrival_time", "stop_sequence"], ["trips", "trip_id", "route_id", "service_id"], ["stops", "stop_id", "stop_name"]],
    read: timetable,
  },
  {
    program: "GitLab", told: "Each issue or merge request is a case; its steps are when it was opened, assigned, commented and reviewed, the columns of the board it was moved to, and when it was merged, closed or opened again.",
    about: ["Project", "Kind", "Labels", "Title"],
    needs: [["issues", "id", "iid", "project_id", "author_id", "created_at"], ["merge_requests", "id", "iid", "target_project_id"], ["notes", "noteable_type", "noteable_id", "system", "created_at"]],
    *read(tables, log) {
      const STATE: Record<string, string> = { 1: "Reopened", 2: "Closed", 3: "Merged", 5: "Reopened", closed: "Closed", merged: "Merged", reopened: "Reopened" };
      const people = yield* tables.names("users", "id", "name"), projects = yield* tables.names("projects", "id", "name"), labels = yield* tables.names("labels", "id", "title"), person = (id: string) => people.get(id) ?? id;
      const board = new Set<string>(), worn = new Map<string, string[]>();
      yield* tables.each("lists", (get) => { if (get("label_id")) board.add(get("label_id")); });
      yield* tables.each("label_links", (get) => { const key = `${get("target_type")} ${get("target_id")}`, name = labels.get(get("label_id")); if (name && !board.has(get("label_id"))) worn.set(key, [...worn.get(key) ?? [], name]); });
      for (const [table, type, sign, step] of [["issues", "Issue", "#", "Issue opened"], ["merge_requests", "MergeRequest", "!", "Merge request opened"]] as const) yield* tables.each(table, (get) => {
        const id = `${type} ${get("id")}`, project = projects.get(get("project_id") || get("target_project_id")) ?? (get("project_id") || get("target_project_id"));
        log.open(id, `${project}${sign}${get("iid")}`, [project, type === "Issue" ? "Issue" : "Merge request", worn.get(id)?.join("; "), get("title")]);
        log.add(id, step, get("created_at"), person(get("author_id")));
      });
      const of = (get: Get) => get("issue_id") ? `Issue ${get("issue_id")}` : `MergeRequest ${get("merge_request_id")}`, kept = (tables.find("resource_state_events")?.count ?? 0) > 0;
      yield* tables.each("resource_state_events", (get) => log.add(of(get), STATE[get("state")] ?? "", get("created_at"), person(get("user_id"))));
      yield* tables.each("resource_label_events", (get) => { if (/^(1|add)$/.test(get("action")) && board.has(get("label_id"))) log.add(of(get), labels.get(get("label_id")) ?? `Label ${get("label_id")}`, get("created_at"), person(get("user_id"))); });
      // What the program itself wrote below an issue; before version 13 its closing too.
      yield* tables.each("notes", (get) => {
        const said = get("note").toLowerCase(), step = !yes(get("system")) ? "Commented" : /^assigned to/.test(said) ? ASSIGNED : /^requested review/.test(said) ? "Review requested" : /^approved/.test(said) ? "Approved" : !kept ? STATE[/^(closed|merged|reopened)/.exec(said)?.[1] ?? ""] ?? "" : "";
        log.add(`${get("noteable_type")} ${get("noteable_id")}`, step, get("created_at"), person(get("author_id")));
      });
    },
  },
  {
    program: "OpenProject", told: "Each work package is a case; its steps are when it was created, assigned and moved to another status.",
    about: ["Project", "Type", "Priority", "Assigned to", "Due date", "Subject"], steps: "statuses",
    needs: [["work_packages", "id", "status_id", "created_at"], ["journals", "journable_id", "journable_type", "data_id", "created_at"], ["work_package_journals", "id", "status_id"]],
    *read(tables, log) {
      const people = yield* tables.names("users", "id", "firstname", "lastname"), statuses = yield* tables.names("statuses", "id", "name"), projects = yield* tables.names("projects", "id", "name"), types = yield* tables.names("types", "id", "name"), priorities = yield* tables.names("enumerations", "id", "name"), person = (id: string) => people.get(id) ?? id;
      yield* tables.each("work_packages", (get) => log.open(get("id"), "", [projects.get(get("project_id")) ?? get("project_id"), types.get(get("type_id")), priorities.get(get("priority_id")), person(get("assigned_to_id")), get("due_date"), get("subject")]));
      const states = new Map<string, readonly [status: string, assigned: string]>(), rows: Array<{ id: string; version: number; data: string; time: string; who: string }> = [];
      yield* tables.each("work_package_journals", (get) => states.set(get("id"), [get("status_id"), get("assigned_to_id")]));
      yield* tables.each("journals", (get) => { if (get("journable_type") === "WorkPackage") rows.push({ id: get("journable_id"), version: Number(get("version")), data: get("data_id"), time: get("created_at"), who: person(get("user_id")) }); });
      const before = new Map<string, readonly [string, string]>();
      for (const { id, data, time, who, version } of rows.sort((a, b) => a.version - b.version)) {
        const now = states.get(data), was = before.get(id);
        if (!now) continue;
        before.set(id, now);
        log.add(id, !was ? "Work package created" : now[0] !== was[0] ? statuses.get(now[0]) ?? `Status ${now[0]}` : now[1] && now[1] !== was[1] ? ASSIGNED : "", time, who, "", version);
      }
    },
  },
  {
    program: "ERPNext", told: "Each sales order is a case; its steps are when it was created, submitted, delivered, invoiced and paid.",
    about: ["Customer", "Status", "Territory", "Company", "Total"],
    needs: [["tabsales order", "name", "creation", "docstatus", "customer"], ["tabsales invoice item", "parent", "sales_order"], ["tabsales invoice", "name", "creation", "docstatus"]],
    read: erpOrders("Sales Order", "customer", [["delivery note", "against_sales_order", "Delivered"], ["sales invoice", "sales_order", "Invoiced"]], "Paid"),
  },
  {
    program: "ERPNext", told: "Each purchase order is a case; its steps are when it was created, submitted, received, invoiced and paid.",
    about: ["Supplier", "Status", "Territory", "Company", "Total"],
    needs: [["tabpurchase order", "name", "creation", "docstatus", "supplier"], ["tabpurchase invoice item", "parent", "purchase_order"], ["tabpurchase invoice", "name", "creation", "docstatus"]],
    read: erpOrders("Purchase Order", "supplier", [["purchase receipt", "purchase_order", "Goods received"], ["purchase invoice", "purchase_order", "Invoice received"]], "Paid"),
  },
  {
    program: "Dolibarr", told: "Each sale is a case, from its proposal on, or from its order or invoice where there was none before; its steps are when each of its papers was made, validated, signed, shipped and paid.",
    about: ["Customer", "Begins with", "Total"],
    needs: [["commande", "rowid", "ref", "fk_soc", "date_creation"], ["facture", "rowid", "ref", "fk_soc", "datec"], ["element_element", "fk_source", "sourcetype", "fk_target", "targettype"]],
    *read(tables, log) {
      const people = yield* tables.names("user", "rowid", "firstname", "lastname"), customers = yield* tables.names("societe", "rowid", "nom"), person = (id: string) => people.get(id) ?? "", links = new Papers(), papers: Paper[] = [];
      const add = (type: string, noun: string, get: Get, steps: Paper["steps"]) => papers.push({ key: `${type} ${get("rowid")}`, label: get("ref"), about: [customers.get(get("fk_soc")), noun, get("total_ttc")], steps });
      yield* tables.each("propal", (get) => { const end = get("fk_statut"); add("propal", "Proposal", get, [["Proposal created", get("datec"), person(get("fk_user_author"))], ["Proposal validated", get("date_valid"), person(get("fk_user_valid"))], [end === "3" ? "Proposal refused" : "Proposal signed", /^[234]$/.test(end) ? get("date_signature") || get("date_cloture") : "", person(get("fk_user_signature") || get("fk_user_cloture"))]]); });
      yield* tables.each("commande", (get) => add("commande", "Order", get, [["Order created", get("date_creation"), person(get("fk_user_author"))], ["Order validated", get("date_valid"), person(get("fk_user_valid"))]]));
      yield* tables.each("expedition", (get) => add("shipping", "Shipment", get, [["Shipped", get("date_valid") || get("date_expedition"), person(get("fk_user_valid"))]]));
      yield* tables.each("facture", (get) => add("facture", "Invoice", get, [["Invoice created", get("datec"), person(get("fk_user_author"))], ["Invoice validated", get("date_valid").length > 10 ? get("date_valid") : "", person(get("fk_user_valid"))]]));
      yield* tables.each("element_element", (get) => links.follows(`${get("targettype")} ${get("fk_target")}`, `${get("sourcetype")} ${get("fk_source")}`));
      yield* tables.each("paiement_facture", (get) => links.follows(`paid ${get("fk_paiement")}`, `facture ${get("fk_facture")}`));
      // The day of a payment is written with noon; the hour it was entered at is that of the row, where that is the same day.
      yield* tables.each("paiement", (get) => { const key = `paid ${get("rowid")}`; if (links.sales(key)[0] !== key) papers.push({ key, label: "", about: [], steps: [["Paid", get("datec").slice(0, 10) === get("datep").slice(0, 10) ? get("datec") : get("datep"), person(get("fk_user_creat"))]] }); });
      writePapers(log, papers, links);
    },
  },
  {
    program: "SAP Business One", told: "Each sale is a case, from its quotation on, or from its order, delivery or invoice where there was none before; its steps are its papers and its payments.",
    about: ["Begins with", "Customer", "Sales employee", "Total"],
    needs: [["ordr", "docentry", "docnum", "cardcode", "docdate"], [["dln1", "inv1"], "docentry", "baseentry", "basetype"], [["odln", "oinv"], "docentry", "docnum", "cardcode"]],
    read: sapPapers([["oqut", "qut1", "23", "Quotation created"], ["ordr", "rdr1", "17", "Order created"], ["odln", "dln1", "15", "Delivery created"], ["ordn", "rdn1", "16", "Return created"], ["oinv", "inv1", "13", "Invoice created"], ["orin", "rin1", "14", "Credit note created"]], ["orct", "rct2", "Payment received"]),
  },
  {
    program: "SAP Business One", told: "Each purchase is a case, from its request or quotation on, or from its order, receipt or invoice where there was none before; its steps are its papers and its payments.",
    about: ["Begins with", "Supplier", "Buyer", "Total"],
    needs: [["opor", "docentry", "docnum", "cardcode", "docdate"], [["pdn1", "pch1"], "docentry", "baseentry", "basetype"], [["opdn", "opch"], "docentry", "docnum", "cardcode"]],
    read: sapPapers([["oprq", "prq1", "1470000113", "Request created"], ["opqt", "pqt1", "540000006", "Quotation asked for"], ["opor", "por1", "22", "Order created"], ["opdn", "pdn1", "20", "Goods received"], ["orpd", "rpd1", "21", "Return created"], ["opch", "pch1", "18", "Invoice received"], ["orpc", "rpc1", "19", "Credit note received"]], ["ovpm", "vpm2", "Payment made"]),
  },
  {
    program: "Moodle", told: "Each student in a course is a case; its steps are what they did there, with the quiz, assignment or page it was about beside it.",
    about: ["Student", "Course"],
    needs: [["logstore_standard_log", "eventname", "courseid", "userid", "timecreated"], ["course", "id", "fullname"]],
    *read(tables, log) {
      const people = yield* tables.names("user", "id", "firstname", "lastname"), courses = yield* tables.names("course", "id", "fullname"), short = yield* tables.names("course", "id", "shortname"), kinds = yield* tables.names("modules", "id", "name"), places = new Map<string, string>();
      const parts = new Map<string, readonly [module: string, instance: string]>();
      yield* tables.each("course_modules", (get) => parts.set(get("id"), [kinds.get(get("module")) ?? "", get("instance")]));
      for (const kind of new Set([...parts.values()].map(([module]) => module))) if (kind) for (const [id, name] of yield* tables.names(kind, "id", "name")) places.set(`${kind} ${id}`, name);
      log.detail = "Part of the course";
      let several = "";
      yield* tables.each("logstore_standard_log", (get) => {
        const course = get("courseid"), who = get("userid"), about = get("relateduserid"), student = about && about !== "0" ? about : who;
        // The site itself is course 1; who logs in or turns pages there is in none.
        if (!courses.has(course) || course === "1" || course === "0" || !student || student === "0") return;
        if (!several) several = course; else if (several !== course) several = "more";
        const id = `${student} ${course}`, part = get("contextlevel") === "70" ? parts.get(get("contextinstanceid")) ?? parts.get(get("objectid")) : undefined;
        if (!log.has(id)) log.open(id, id, [people.get(student), courses.get(course)]);
        log.add(id, moodleStep(get("eventname")), get("timecreated"), who === student ? "" : people.get(who) ?? who, "", Number(get("id")), part ? places.get(`${part[0]} ${part[1]}`) : "");
      });
      for (const [id, one] of log.cases) { const [student, course] = id.split(" "); one.label = several === "more" ? `${student} in ${short.get(course) ?? course}` : student; }
    },
  },
  {
    program: "Shopware 6", told: "Each order is a case; its steps are when it was placed and the states its order, payment and delivery came to.",
    about: ["Customer", "Total"],
    needs: [["state_machine_history", "entity_name", "to_state_id", "created_at"], ["order", "id", "order_number", "order_date_time"], ["state_machine_state", "id", "technical_name"]],
    *read(tables, log) {
      const WHAT: Record<string, string> = { order: "Order", order_transaction: "Payment", order_delivery: "Delivery", order_transaction_capture: "Payment", order_transaction_capture_refund: "Refund" };
      const said = new Map<string, string>(), of = new Map<string, string>(), buyers = new Map<string, string>(), people = new Map<string, string>(), login = new Map<string, string>();
      yield* tables.each("state_machine_state", (get) => said.set(plainId(get("id")), words(get("technical_name"))));
      yield* tables.each("state_machine_state_translation", (get) => { if (plainId(get("language_id")) === SYSTEM_LANGUAGE && get("name")) said.set(plainId(get("state_machine_state_id")), get("name")); });
      yield* tables.each("user", (get) => { people.set(plainId(get("id")), `${get("first_name")} ${get("last_name")}`.trim()); login.set(plainId(get("id")), get("username")); });
      yield* tables.each("order_customer", (get) => buyers.set(plainId(get("order_id")), get("customer_number") || get("email")));
      yield* tables.each("order", (get) => {
        const id = plainId(get("id"));
        if (log.has(id)) return;
        log.open(id, get("order_number"), [buyers.get(id), get("amount_total")]);
        log.add(id, "Order placed", get("order_date_time"), CUSTOMER);
        of.set(id, id);
      });
      for (const table of ["order_transaction", "order_delivery"]) yield* tables.each(table, (get) => of.set(plainId(get("id")), plainId(get("order_id"))));
      yield* tables.each("state_machine_history", (get) => {
        // Until version 6.5 the number stood in a piece of JSON.
        const id = plainId(get("referenced_id") || /"id"\s*:\s*"([^"]+)"/.exec(get("entity_id"))?.[1] || ""), state = said.get(plainId(get("to_state_id"))), who = plainId(get("user_id"));
        if (state && get("from_state_id") !== get("to_state_id")) log.add(of.get(id) ?? "", `${WHAT[get("entity_name")] ?? words(get("entity_name"))}: ${state}`, get("created_at"), people.get(who) || login.get(who) || "");
      });
    },
  },
  {
    program: "Saleor", told: "Each order is a case; its steps are what happened to it: placed, paid, fulfilled, refunded.",
    about: ["Channel", "Status", "Total"],
    needs: [["order_order", "id", "status"], ["order_orderevent", "order_id", "type", "date"]],
    *read(tables, log) {
      const STEP: Record<string, string> = { placed: "Order placed", placed_from_draft: "Order placed", confirmed: "Order confirmed", canceled: "Order cancelled", expired: "Order expired", order_fully_paid: "Fully paid", fulfillment_fulfilled_items: "Items fulfilled", fulfillment_canceled: "Fulfilment cancelled", fulfillment_refunded: "Refunded", fulfillment_returned: "Returned", fulfillment_replaced: "Replaced", tracking_updated: "Tracking number given", note_added: INTERNAL, email_sent: "" };
      const people = yield* tables.names("account_user", "id", "first_name", "last_name"), mail = yield* tables.names("account_user", "id", "email"), channels = yield* tables.names("channel_channel", "id", "name");
      yield* tables.each("order_order", (get) => log.open(plainId(get("id")), get("number"), [get("channel_slug") || channels.get(get("channel_id")), words(get("status")), get("total_gross_amount")]));
      yield* tables.each("order_orderevent", (get) => log.add(plainId(get("order_id")), STEP[get("type")] ?? words(get("type")), get("date"), people.get(get("user_id")) ?? mail.get(get("user_id")) ?? "", "", Number(get("id")) || 0));
    },
  },
  {
    program: "Spree or Solidus", told: "Each order is a case; its steps are how far the checkout got and the states its payment and shipment came to.",
    about: ["Channel", "Status", "Total"],
    needs: [["state_changes", "stateful_id", "stateful_type", "next_state", "created_at"], ["orders", "id", "number", "state", "completed_at"]],
    *read(tables, log) {
      const people = yield* tables.names("users", "id", "email");
      yield* tables.each("orders", (get) => { log.open(get("id"), get("number"), [get("channel"), words(get("state")), get("total")]); log.add(get("id"), "Cart created", get("created_at"), CUSTOMER); });
      yield* tables.each("state_changes", (get) => {
        if (!get("stateful_type").endsWith("Order")) return;
        const to = get("next_state"), what = get("name");
        log.add(get("stateful_id"), what === "order" ? /^complete$/.test(to) ? "Order placed" : /^cancell?ed$/.test(to) ? "Order cancelled" : /^(address|delivery|payment|confirm)$/.test(to) ? `Checkout: ${to}` : words(to) : `${words(what)}: ${words(to).toLowerCase()}`, get("created_at"), people.get(get("user_id")) ?? "", "", Number(get("id")) || 0);
      });
    },
  },
  {
    program: "FreeScout", told: "Each conversation is a case; its steps are its messages, replies and notes and when it was assigned or changed its status.",
    about: ["Mailbox", "Assigned to", "Subject"],
    needs: [["conversations", "id", "number", "mailbox_id", "created_at"], ["threads", "conversation_id", "type", "action_type", "created_at"]],
    *read(tables, log) {
      const STATUS: Record<string, string> = { 1: "Set to active", 2: "Set to pending", 3: "Closed", 4: "Marked as spam" }, SAID: Record<string, string> = { 1: FROM_CUSTOMER, 2: REPLY, 3: INTERNAL };
      const people = yield* tables.names("users", "id", "first_name", "last_name"), boxes = yield* tables.names("mailboxes", "id", "name"), person = (id: string) => people.get(id) ?? "", begun = new Set<string>();
      yield* tables.each("conversations", (get) => { log.open(get("id"), get("number"), [boxes.get(get("mailbox_id")), person(get("user_id")), get("subject")]); log.add(get("id"), "Conversation created", get("created_at"), get("created_by_user_id") ? person(get("created_by_user_id")) : CUSTOMER, "", -1); });
      yield* tables.each("threads", (get) => {
        const id = get("conversation_id"), type = get("type"), first = !begun.has(id);
        // The first message is what the conversation was made with.
        if (type !== "4") begun.add(id);
        if (type === "4") log.add(id, get("action_type") === "1" ? STATUS[get("status")] ?? "" : get("action_type") === "2" ? ASSIGNED : get("action_type") === "4" ? "Merged" : "", get("created_at"), person(get("created_by_user_id")), "", Number(get("id")));
        else if (!first) log.add(id, SAID[type] ?? "", get("created_at"), type === "1" ? CUSTOMER : person(get("created_by_user_id") || get("user_id")), "", Number(get("id")));
      });
    },
  },
  {
    program: "Chatwoot", told: "Each conversation is a case; its steps are its messages and replies and when it was assigned, resolved or opened again.",
    about: ["Inbox", "Team", "Assigned to"],
    needs: [["conversations", "id", "inbox_id", "display_id", "created_at"], ["messages", "conversation_id", "message_type", "sender_type", "created_at"]],
    *read(tables, log) {
      const people = yield* tables.names("users", "id", "name"), boxes = yield* tables.names("inboxes", "id", "name"), teams = yield* tables.names("teams", "id", "name"), person = (id: string) => people.get(id) ?? "", begun = new Set<string>();
      yield* tables.each("conversations", (get) => { log.open(get("id"), get("display_id"), [boxes.get(get("inbox_id")), teams.get(get("team_id")), person(get("assignee_id"))]); log.add(get("id"), "Conversation opened", get("created_at"), CUSTOMER, "", -1); });
      yield* tables.each("messages", (get) => {
        const id = get("conversation_id"), type = get("message_type"), order = Number(get("id")), first = !begun.has(id);
        begun.add(id);
        if (type === "0" && !first) log.add(id, FROM_CUSTOMER, get("created_at"), CUSTOMER, "", order);
        else if (type === "1") log.add(id, yes(get("private")) ? INTERNAL : REPLY, get("created_at"), get("sender_type") === "User" ? person(get("sender_id")) : words(get("sender_type").replace(/.*::/, "")), "", order);
        else if (type === "2") {
          const said = get("content"), step = /resolved/i.test(said) ? "Resolved" : /reopened/i.test(said) ? "Reopened" : /snoozed/i.test(said) ? "Snoozed" : /marked as pending/i.test(said) ? "Set to pending" : /(?<!un)assigned/i.test(said) ? ASSIGNED : "";
          log.add(id, step, get("created_at"), / by (.+?)\.?$/.exec(said)?.[1] ?? "", "", order);
        }
      });
    },
  },
  {
    program: "OpenMRS", told: "Each visit is a case; its steps are the encounters in it, by their type, with who saw the patient.",
    about: ["Patient", "Visit type", "Location"], steps: "encounter_type",
    needs: [["encounter", "encounter_id", "encounter_type", "patient_id", "encounter_datetime"], ["visit", "visit_id", "patient_id", "date_started"]],
    *read(tables, log) {
      const types = yield* tables.names("encounter_type", "encounter_type_id", "name"), kinds = yield* tables.names("visit_type", "visit_type_id", "name"), places = yield* tables.names("location", "location_id", "name"), named = yield* tables.names("person_name", "person_id", "given_name", "family_name"), staff = yield* tables.names("provider", "provider_id", "name"), behind = yield* tables.names("provider", "provider_id", "person_id"), saw = new Map<string, string>(), of = new Map<string, string>();
      const provider = (id: string) => staff.get(id) ?? named.get(behind.get(id) ?? "") ?? id;
      yield* tables.each("encounter_provider", (get) => { if (!yes(get("voided")) && !saw.has(get("encounter_id"))) saw.set(get("encounter_id"), provider(get("provider_id"))); });
      const ends: Array<readonly [string, string]> = [];
      yield* tables.each("visit", (get) => {
        if (yes(get("voided"))) return;
        log.open(get("visit_id"), "", [get("patient_id"), kinds.get(get("visit_type_id")), places.get(get("location_id"))]);
        ends.push([get("visit_id"), get("date_stopped")]);
      });
      yield* tables.each("encounter", (get) => { if (!yes(get("voided"))) of.set(get("encounter_id"), get("visit_id")), log.add(get("visit_id"), types.get(get("encounter_type")) ?? `Encounter type ${get("encounter_type")}`, get("encounter_datetime"), saw.get(get("encounter_id")) ?? ""); });
      for (const [id, time] of ends) log.add(id, "Visit ended", time, "", "", 1);
    },
  },
  {
    program: "Snipe-IT", told: "Each asset is a case; its steps are when it was entered, checked out to somebody, checked in, audited or deleted.",
    about: ["Name", "Model", "Status"],
    needs: [["action_logs", "action_type", "item_type", "item_id", "created_at"], ["assets", "id", "asset_tag", "model_id"]],
    *read(tables, log) {
      const STEP: Record<string, string> = { create: "Asset entered", "add new": "Asset entered", checkout: "Checked out", "checkin from": "Checked in", checkin: "Checked in", audit: "Audited", delete: "Deleted", restore: "Restored", requested: "Requested", accepted: "Accepted", declined: "Declined", uploaded: "", update: "" };
      const people = yield* tables.names("users", "id", "first_name", "last_name"), models = yield* tables.names("models", "id", "name"), states = yield* tables.names("status_labels", "id", "name");
      yield* tables.each("assets", (get) => log.open(get("id"), get("asset_tag"), [get("name"), models.get(get("model_id")), states.get(get("status_id"))]));
      log.detail = "Given to";
      yield* tables.each("action_logs", (get) => { if (/Asset$/.test(get("item_type"))) log.add(get("item_id"), STEP[get("action_type")] ?? words(get("action_type")), moment(get("created_at")), people.get(get("user_id") || get("created_by")) ?? "", "", Number(get("id")) || 0, /User$/.test(get("target_type")) ? people.get(get("target_id")) ?? "" : ""); });
    },
  },
];

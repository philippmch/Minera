// Round LM-C228: the databases of programs many offices run, read by what their tables mean.
//
// A database copied out of Redmine, Jira, osTicket, GLPI, PrestaShop, Magento, WooCommerce, Odoo and the like (its SQLite
// file, a dump, or its tables saved as CSV files) was put together by the names of its columns alone. Redmine's issues came
// out as four cases, one a project, Jira's as four, one a status, GLPI's as a single one, Odoo's as one a salesperson, and a
// shop's order had the steps "Order history: Date add" and "Date upd": when an issue moved to which status stands two tables
// further on, by number. Where the tables of such a program are there, they are told by their columns, and each issue, order
// or ticket is a case with the steps the program itself shows in its history.
import { ASSIGNED, asStep, CUSTOMER, holds, Log, moment, seconds, spoken, tableName, Tables, type Get, type ProgramTable, type Reader } from "./program-tables";
import { MORE_READERS } from "./program-readers";
import { recordHistories, severalOf } from "./record-histories";
import { wholly, type Slices } from "./slices";

export interface ProgramNote {
  /** "Redmine". */
  program: string;
  /** What a case is, and its steps, in words. */
  told: string;
  cases: number;
  /** The tables with its cases and their history, those that may be wanted by themselves. */
  main: string[];
  /** The table that says what the steps' numbers mean, where it is not there: "issue_statuses". */
  unnamed?: string;
  /** Round LM-C229: the other processes in the same tables, "purchase orders" beside the sales orders read. */
  also?: ProcessKind[];
}
/** What the cases of a process are, by the name it is asked for and as many of them are called. */
export interface ProcessKind { kind: string; many: string; }
export interface ProgramLog extends ProgramNote {
  /** The log as CSV, piece by piece, and its rows. */
  parts: string[];
  rows: number;
  /** The tables read. */
  used: string[];
}

/** Rows of the tables read; more are left to the ways that write a log out piece by piece. */
const MOST_ROWS = 3_000_000;

/** A shop's orders with a history of numbered states, each named in every language of the shop: PrestaShop's and OpenCart's. */
function* shopHistory(tables: Tables, log: Log, history: string, names: string, order: string, state: string, language: string, at: string, own: string | undefined, who: (get: Get) => string): Slices<void> {
  const said = new Map<string, Map<string, string>>();
  yield* tables.each(names, (get) => { let one = said.get(get(language)); if (!one) said.set(get(language), one = new Map()); one.set(get(state), get("name")); });
  const shown = said.get(own ?? "") ?? said.get([...said.keys()].sort((a, b) => Number(a) - Number(b))[0] ?? "");
  yield* tables.each(history, (get) => log.add(get(order), shown?.get(get(state)) ?? `State ${get(state)}`, get(at), who(get)));
}

const ODOO: ReadonlyArray<readonly [table: string, model: string, made: string, noun: string]> = [["sale_order", "sale.order", "Quotation created", "sales order"], ["purchase_order", "purchase.order", "Request for quotation created", "purchase order"], ["helpdesk_ticket", "helpdesk.ticket", "Ticket created", "ticket"], ["crm_lead", "crm.lead", "Lead created", "lead"], ["project_task", "project.task", "Task created", "task"], ["maintenance_request", "maintenance.request", "Request created", "maintenance request"], ["account_move", "account.move", "Invoice created", "invoice"]];

const READERS: readonly Reader[] = [
  {
    program: "Redmine", told: "Each issue is a case; its steps are when it was created, assigned and moved to another status.",
    about: ["Project", "Tracker", "Priority", "Assigned to", "Due date", "Subject"],
    steps: "issue_statuses", needs: [["issues", "id", "status_id", "created_on"], ["journals", "id", "journalized_id", "created_on"], ["journal_details", "journal_id", "prop_key", "value"]],
    *read(tables, log) {
      const people = yield* tables.names("users", "id", "firstname", "lastname"), statuses = yield* tables.names("issue_statuses", "id", "name"), projects = yield* tables.names("projects", "id", "name"), trackers = yield* tables.names("trackers", "id", "name"), priorities = yield* tables.names("enumerations", "id", "name");
      const person = (id: string) => people.get(id) ?? id;
      yield* tables.each("issues", (get) => {
        log.open(get("id"), "", [projects.get(get("project_id")) ?? get("project_id"), trackers.get(get("tracker_id")), priorities.get(get("priority_id")), person(get("assigned_to_id")), get("due_date"), get("subject")]);
        log.add(get("id"), "Issue created", get("created_on"), person(get("author_id")));
      });
      const changed = new Map<string, string>();
      yield* tables.each("journal_details", (get) => {
        if (get("prop_key") === "status_id") changed.set(get("journal_id"), statuses.get(get("value")) ?? `Status ${get("value")}`);
        else if (get("prop_key") === "assigned_to_id" && get("value") && !changed.has(get("journal_id"))) changed.set(get("journal_id"), ASSIGNED);
      });
      yield* tables.each("journals", (get) => { const step = changed.get(get("id")); if (step && /^(issue)?$/i.test(get("journalized_type"))) log.add(get("journalized_id"), step, get("created_on"), person(get("user_id"))); });
    },
  },
  {
    program: "Jira", told: "Each issue is a case; its steps are when it was created, assigned and moved to another status.",
    about: ["Project", "Type", "Priority", "Assignee", "Resolution", "Due date", "Summary"],
    needs: [["jiraissue", "id", "issuestatus", "created"], ["changegroup", "id", "issueid", "created"], ["changeitem", "groupid", "field", "newstring"]],
    *read(tables, log) {
      const shown = yield* tables.names("cwd_user", "lower_user_name", "display_name"), keys = yield* tables.names("app_user", "user_key", "lower_user_name"), person = (key: string) => { const name = keys.get(key) ?? key; return shown.get(name) ?? name; };
      const projects = yield* tables.names("project", "id", "pname"), short = yield* tables.names("project", "id", "pkey"), types = yield* tables.names("issuetype", "id", "pname"), priorities = yield* tables.names("priority", "id", "pname"), ends = yield* tables.names("resolution", "id", "pname");
      yield* tables.each("jiraissue", (get) => {
        const id = get("id"), project = short.get(get("project"));
        log.open(id, get("pkey") || (project && get("issuenum") ? `${project}-${get("issuenum")}` : ""), [projects.get(get("project")) ?? get("project"), types.get(get("issuetype")), priorities.get(get("priority")), person(get("assignee")), ends.get(get("resolution")), get("duedate"), get("summary")]);
        log.add(id, "Issue created", get("created"), person(get("creator") || get("reporter")));
      });
      const changed = new Map<string, string>();
      yield* tables.each("changeitem", (get) => {
        const field = get("field").toLowerCase();
        if (field === "status") changed.set(get("groupid"), get("newstring")); else if (field === "assignee" && get("newvalue") && !changed.has(get("groupid"))) changed.set(get("groupid"), ASSIGNED);
      });
      yield* tables.each("changegroup", (get) => { const step = changed.get(get("id")); if (step) log.add(get("issueid"), step, get("created"), person(get("author"))); });
    },
  },
  {
    program: "Trac", told: "Each ticket is a case; its steps are when it was created, given to somebody else and moved to another status.",
    about: ["Type", "Component", "Priority", "Owner", "Milestone", "Resolution", "Summary"],
    needs: [["ticket", "id", "changetime", "reporter", "status"], ["ticket_change", "ticket", "time", "field", "newvalue"]],
    *read(tables, log) {
      yield* tables.each("ticket", (get) => { log.open(get("id"), "", [get("type"), get("component"), get("priority"), get("owner"), get("milestone"), get("resolution"), get("summary")]); log.add(get("id"), "Ticket created", get("time"), get("reporter")); });
      const at = (get: Get) => `${get("ticket")} ${get("time")}`, moved = new Set<string>();
      yield* tables.each("ticket_change", (get) => { if (get("field") === "status") { moved.add(at(get)); log.add(get("ticket"), asStep(get("newvalue")), get("time"), get("author")); } });
      yield* tables.each("ticket_change", (get) => { if (get("field") === "owner" && get("newvalue") && !moved.has(at(get))) log.add(get("ticket"), ASSIGNED, get("time"), get("author")); });
    },
  },
  {
    program: "MantisBT", told: "Each issue is a case; its steps are when it was reported, assigned and moved to another status.",
    about: ["Project", "Category", "Priority", "Severity", "Assigned to", "Resolution", "Summary"],
    needs: [[["bug_table", "bug"], "id", "handler_id", "date_submitted"], [["bug_history_table", "bug_history"], "bug_id", "field_name", "new_value", "date_modified"]],
    *read(tables, log) {
      const STATUS: Record<string, string> = { 10: "New", 20: "Feedback", 30: "Acknowledged", 40: "Confirmed", 50: "Assigned", 80: "Resolved", 90: "Closed" }, PRIORITY: Record<string, string> = { 10: "none", 20: "low", 30: "normal", 40: "high", 50: "urgent", 60: "immediate" };
      const SEVERITY: Record<string, string> = { 10: "feature", 20: "trivial", 30: "text", 40: "tweak", 50: "minor", 60: "major", 70: "crash", 80: "block" }, END: Record<string, string> = { 20: "fixed", 30: "reopened", 40: "unable to reproduce", 50: "not fixable", 60: "duplicate", 70: "no change required", 80: "suspended", 90: "won't fix" };
      const real = yield* tables.names(["user_table", "user"], "id", "realname"), login = yield* tables.names(["user_table", "user"], "id", "username"), person = (id: string) => id === "0" ? "" : real.get(id) ?? login.get(id) ?? id;
      const projects = yield* tables.names(["project_table", "project"], "id", "name"), categories = yield* tables.names(["category_table", "category"], "id", "name");
      yield* tables.each(["bug_table", "bug"], (get) => {
        log.open(get("id"), "", [projects.get(get("project_id")) ?? get("project_id"), categories.get(get("category_id")) ?? get("category"), PRIORITY[get("priority")] ?? get("priority"), SEVERITY[get("severity")] ?? get("severity"), person(get("handler_id")), END[get("resolution")], get("summary")]);
        log.add(get("id"), "Issue reported", get("date_submitted"), person(get("reporter_id")));
      });
      const at = (get: Get) => `${get("bug_id")} ${get("date_modified")}`, moved = new Set<string>(), history = ["bug_history_table", "bug_history"];
      yield* tables.each(history, (get) => { if (get("field_name") === "status") { moved.add(at(get)); log.add(get("bug_id"), STATUS[get("new_value")] ?? `Status ${get("new_value")}`, get("date_modified"), person(get("user_id"))); } });
      yield* tables.each(history, (get) => { if (get("field_name") === "handler_id" && person(get("new_value")) && !moved.has(at(get))) log.add(get("bug_id"), ASSIGNED, get("date_modified"), person(get("user_id"))); });
    },
  },
  {
    program: "Bugzilla", told: "Each bug is a case; its steps are when it was reported, assigned and moved to another status.",
    about: ["Product", "Component", "Priority", "Severity", "Assigned to", "Resolution", "Summary"],
    needs: [["bugs", "bug_id", "bug_status", "creation_ts"], ["bugs_activity", "bug_id", "bug_when", "fieldid", "added"], ["fielddefs", "id", "name"]],
    *read(tables, log) {
      const fields = yield* tables.names("fielddefs", "id", "name"), real = yield* tables.names("profiles", "userid", "realname"), login = yield* tables.names("profiles", "userid", "login_name"), person = (id: string) => real.get(id) ?? login.get(id) ?? id;
      const products = yield* tables.names("products", "id", "name"), components = yield* tables.names("components", "id", "name");
      yield* tables.each("bugs", (get) => {
        log.open(get("bug_id"), "", [products.get(get("product_id")), components.get(get("component_id")), get("priority"), get("bug_severity"), person(get("assigned_to")), get("resolution"), get("short_desc")]);
        log.add(get("bug_id"), "Bug reported", get("creation_ts"), person(get("reporter")));
      });
      const at = (get: Get) => `${get("bug_id")} ${get("bug_when")}`, moved = new Set<string>();
      yield* tables.each("bugs_activity", (get) => { if (fields.get(get("fieldid")) === "bug_status") { moved.add(at(get)); const to = get("added"); log.add(get("bug_id"), to.charAt(0) + to.slice(1).toLowerCase().replace(/_/g, " "), get("bug_when"), person(get("who"))); } });
      yield* tables.each("bugs_activity", (get) => { if (fields.get(get("fieldid")) === "assigned_to" && get("added") && !moved.has(at(get))) log.add(get("bug_id"), ASSIGNED, get("bug_when"), person(get("who"))); });
    },
  },
  {
    program: "Gitea or Forgejo", told: "Each issue or pull request is a case; its steps are what its page shows: opened, commented, reviewed, assigned, merged, closed.",
    about: ["Repository", "Kind", "Title"],
    needs: [["issue", "id", "repo_id", "index", "is_pull", "created_unix"], ["comment", "type", "issue_id", "poster_id", "created_unix"]],
    *read(tables, log) {
      const STEP: Record<string, string> = { 0: "Commented", 1: "Reopened", 2: "Closed", 9: ASSIGNED, 22: "Reviewed", 27: "Review requested", 28: "Merged" };
      const people = yield* tables.names("user", "id", "name"), places = yield* tables.names("repository", "id", "name"), person = (id: string) => people.get(id) ?? id;
      yield* tables.each("issue", (get) => {
        const pull = /^(1|t|true)$/i.test(get("is_pull")), place = places.get(get("repo_id")) ?? get("repo_id");
        log.open(get("id"), `${place}#${get("index")}`, [place, pull ? "Pull request" : "Issue", get("name")]);
        log.add(get("id"), pull ? "Pull request opened" : "Issue opened", get("created_unix"), person(get("poster_id")));
      });
      yield* tables.each("comment", (get) => log.add(get("issue_id"), STEP[get("type")] ?? "", get("created_unix"), person(get("poster_id"))));
    },
  },
  {
    program: "Kanboard", told: "Each task is a case; its steps are when it was created, the columns it was moved to and when it was closed.",
    about: ["Project", "Category", "Assigned to", "Priority", "Due date", "Title"],
    steps: "columns", needs: [["tasks", "id", "date_creation", "column_id"], ["transitions", "task_id", "dst_column_id", "date"]],
    *read(tables, log) {
      const columns = yield* tables.names("columns", "id", "title"), projects = yield* tables.names("projects", "id", "name"), categories = yield* tables.names("project_has_categories", "id", "name"), real = yield* tables.names("users", "id", "name"), login = yield* tables.names("users", "id", "username"), person = (id: string) => id === "0" ? "" : real.get(id) ?? login.get(id) ?? id;
      const closed: Array<[string, string]> = [];
      yield* tables.each("tasks", (get) => {
        log.open(get("id"), "", [projects.get(get("project_id")) ?? get("project_id"), categories.get(get("category_id")), person(get("owner_id")), get("priority"), moment(get("date_due")), get("title")]);
        log.add(get("id"), "Task created", get("date_creation"), person(get("creator_id")));
        closed.push([get("id"), get("date_completed")]);
      });
      yield* tables.each("transitions", (get) => log.add(get("task_id"), columns.get(get("dst_column_id")) ?? `Column ${get("dst_column_id")}`, get("date"), person(get("user_id"))));
      for (const [id, time] of closed) log.add(id, "Task closed", time);
    },
  },
  {
    program: "osTicket", told: "Each ticket is a case; its steps are its messages and replies and when it was assigned, transferred, overdue, closed or opened again.",
    about: ["Department", "Help topic", "Source", "Assigned to", "Status", "Due date"],
    needs: [["ticket", "ticket_id", "number", "dept_id", "created"], ["thread", "id", "object_id", "object_type"], ["thread_event", "thread_id", "staff_id", "timestamp"]],
    *read(tables, log) {
      const STEP: Record<string, string> = { closed: "Closed", reopened: "Reopened", assigned: ASSIGNED, transferred: "Transferred", overdue: "Overdue", referred: "Referred", merged: "Merged" }, SAID: Record<string, string> = { M: "Message from customer", R: "Reply", N: "Internal note" };
      const people = yield* tables.names("staff", "staff_id", "firstname", "lastname"), places = yield* tables.names("department", "id", "name"), topics = yield* tables.names("help_topic", "topic_id", "topic"), states = yield* tables.names("ticket_status", "id", "name"), events = yield* tables.names("event", "id", "name");
      const person = (id: string) => id === "0" ? "" : people.get(id) ?? id;
      yield* tables.each("ticket", (get) => {
        log.open(get("ticket_id"), get("number"), [places.get(get("dept_id")), topics.get(get("topic_id")), get("source"), person(get("staff_id")), states.get(get("status_id")), moment(get("duedate")) || moment(get("est_duedate"))]);
        log.add(get("ticket_id"), "Ticket created", get("created"), CUSTOMER);
      });
      const of = new Map<string, string>(), begun = new Set<string>();
      yield* tables.each("thread", (get) => { if (get("object_type") === "T") of.set(get("id"), get("object_id")); });
      yield* tables.each("thread_event", (get) => log.add(of.get(get("thread_id")) ?? "", STEP[get("state") || events.get(get("event_id")) || ""] ?? "", get("timestamp"), person(get("staff_id"))));
      yield* tables.each("thread_entry", (get) => {
        const id = of.get(get("thread_id")) ?? "", kind = get("type"), first = !begun.has(id);
        begun.add(id);
        // The first message is what the ticket was made with.
        if (!(first && kind === "M")) log.add(id, SAID[kind] ?? "", get("created"), kind === "M" ? CUSTOMER : person(get("staff_id")));
      });
    },
  },
  {
    program: "GLPI", told: "Each ticket is a case; its steps are when it was created, assigned and moved to another status, its follow-ups and its tasks.",
    about: ["Type", "Category", "Priority", "Due date", "Title"],
    needs: [["tickets", "id", "itilcategories_id", "solvedate", "closedate"], ["logs", "itemtype", "items_id", "id_search_option", "new_value"]],
    *read(tables, log) {
      const STATUS: Record<string, string> = { 1: "New", 2: "Processing", 3: "Planned", 4: "Pending", 5: "Solved", 6: "Closed" }, PRIORITY: Record<string, string> = { 1: "Very low", 2: "Low", 3: "Medium", 4: "High", 5: "Very high", 6: "Major" }, WORK: Record<string, string> = { tickettasks: "Task" };
      const people = yield* tables.names("users", "id", "firstname", "realname"), categories = yield* tables.names("itilcategories", "id", "completename"), person = (id: string) => people.get(id) ?? id;
      const ends: Array<[string, string, string]> = [], solved = new Set<string>(), closed = new Set<string>();
      yield* tables.each("tickets", (get) => {
        if (get("is_deleted") === "1") return;
        log.open(get("id"), "", [get("type") === "2" ? "Request" : get("type") === "1" ? "Incident" : "", categories.get(get("itilcategories_id")), PRIORITY[get("priority")], get("time_to_resolve"), get("name")]);
        log.add(get("id"), "Ticket created", get("date") || get("date_creation"), person(get("users_id_recipient")));
        ends.push([get("id"), get("solvedate"), get("closedate")]);
      });
      yield* tables.each("logs", (get) => {
        if (get("itemtype") !== "Ticket") return;
        const id = get("items_id"), number = /\((\d+)\)\s*$/.exec(get("user_name"))?.[1], who = number ? people.get(number) ?? get("user_name").replace(/\s*\(\d+\)\s*$/, "") : "";
        if (get("id_search_option") === "12") {
          const to = get("new_value");
          if (to === "5") solved.add(id);
          if (to === "6") closed.add(id);
          log.add(id, STATUS[to] ?? "", get("date_mod"), who);
        } else if (get("id_search_option") === "5" && get("new_value")) log.add(id, ASSIGNED, get("date_mod"), who);
      });
      // The history is emptied from time to time; the ticket still has these two.
      for (const [id, solve, close] of ends) { if (!solved.has(id)) log.add(id, STATUS[5], solve); if (!closed.has(id)) log.add(id, STATUS[6], close); }
      yield* tables.each("itilfollowups", (get) => { if (get("itemtype") === "Ticket") log.add(get("items_id"), "Follow-up", get("date"), person(get("users_id"))); });
      for (const [table, step] of Object.entries(WORK)) yield* tables.each(table, (get) => log.add(get("tickets_id"), step, get("date"), person(get("users_id_tech") || get("users_id"))));
    },
  },
  {
    program: "OTRS or Znuny", told: "Each ticket is a case; its steps are its messages and answers and when it changed its state, its owner or its queue.",
    about: ["Queue", "Priority", "Type", "Service", "Owner", "State", "Title"],
    needs: [["ticket", "id", "tn", "ticket_state_id", "create_time"], ["ticket_history", "ticket_id", "history_type_id", "state_id", "create_time"], ["ticket_history_type", "id", "name"]],
    *read(tables, log) {
      const STEP: Record<string, string> = { FollowUp: "Message from customer", EmailCustomer: "Message from customer", PhoneCallCustomer: "Message from customer", WebRequestCustomer: "Message from customer", SendAnswer: "Answer", EmailAgent: "Answer", PhoneCallAgent: "Answer", Move: "Moved to another queue", OwnerUpdate: "Owner changed", Merged: "Merged" };
      const people = yield* tables.names("users", "id", "first_name", "last_name"), kinds = yield* tables.names("ticket_history_type", "id", "name"), states = yield* tables.names("ticket_state", "id", "name"), queues = yield* tables.names("queue", "id", "name"), priorities = yield* tables.names("ticket_priority", "id", "name"), types = yield* tables.names("ticket_type", "id", "name"), services = yield* tables.names("service", "id", "name"), person = (id: string) => people.get(id) ?? id;
      const created = new Map<string, string>();
      yield* tables.each("ticket", (get) => {
        log.open(get("id"), get("tn"), [queues.get(get("queue_id")), priorities.get(get("ticket_priority_id")), types.get(get("type_id")), services.get(get("service_id")), person(get("user_id")), states.get(get("ticket_state_id")), get("title")]);
        log.add(get("id"), "Ticket created", get("create_time"), person(get("create_by")));
        created.set(get("id"), get("create_time"));
      });
      yield* tables.each("ticket_history", (get) => {
        const kind = kinds.get(get("history_type_id")) ?? "", id = get("ticket_id"), time = get("create_time"), step = kind === "StateUpdate" ? asStep(states.get(get("state_id")) ?? "") : STEP[kind] ?? "";
        // What the ticket was made with is put down once more in its first seconds.
        if (!(/Customer$|^OwnerUpdate$|^StateUpdate$/.test(kind) && seconds(created.get(id) ?? "", time) <= 2)) log.add(id, step, time, step === STEP.FollowUp ? CUSTOMER : person(get("create_by")));
      });
    },
  },
  {
    program: "Zammad", told: "Each ticket is a case; its steps are its messages and replies and when it was assigned or changed its state.",
    about: ["Group", "Priority", "Owner", "State", "Title"],
    needs: [["tickets", "id", "number", "state_id", "created_at"], ["histories", "history_type_id", "history_object_id", "o_id", "value_to"], ["history_objects", "id", "name"], ["history_attributes", "id", "name"]],
    *read(tables, log) {
      const people = yield* tables.names("users", "id", "firstname", "lastname"), objects = yield* tables.names("history_objects", "id", "name"), fields = yield* tables.names("history_attributes", "id", "name"), kinds = yield* tables.names("history_types", "id", "name"), groups = yield* tables.names("groups", "id", "name"), priorities = yield* tables.names("ticket_priorities", "id", "name"), states = yield* tables.names("ticket_states", "id", "name"), senders = yield* tables.names("ticket_article_senders", "id", "name");
      // The first account is the program's own.
      const person = (id: string) => id === "1" ? "" : people.get(id) ?? id, begun = new Set<string>();
      yield* tables.each("tickets", (get) => {
        log.open(get("id"), get("number"), [groups.get(get("group_id")), priorities.get(get("priority_id")), person(get("owner_id")), states.get(get("state_id")), get("title")]);
        log.add(get("id"), "Ticket created", get("created_at"), person(get("created_by_id")));
      });
      yield* tables.each("histories", (get) => {
        if (objects.get(get("history_object_id")) !== "Ticket" || kinds.size && kinds.get(get("history_type_id")) !== "updated") return;
        const field = fields.get(get("history_attribute_id"));
        if (field === "state") log.add(get("o_id"), asStep(get("value_to")), get("created_at"), person(get("created_by_id")));
        else if (field === "owner" && get("id_to") !== "1") log.add(get("o_id"), ASSIGNED, get("created_at"), person(get("created_by_id")));
      });
      yield* tables.each("ticket_articles", (get) => {
        const id = get("ticket_id"), sender = senders.get(get("sender_id")), first = !begun.has(id);
        begun.add(id);
        if (!first && !/^(1|t|true)$/i.test(get("internal"))) log.add(id, sender === "Customer" ? "Message from customer" : sender === "Agent" ? "Reply" : "", get("created_at"), sender === "Customer" ? CUSTOMER : person(get("created_by_id")));
      });
    },
  },
  {
    program: "Request Tracker", told: "Each ticket is a case; its steps are when it was created, answered, taken by somebody and moved to another status.",
    about: ["Queue", "Priority", "Owner", "Status", "Due date", "Subject"],
    needs: [["tickets", "id", "queue", "status", "created", "resolved"], ["transactions", "objecttype", "objectid", "type", "newvalue", "created"]],
    *read(tables, log) {
      const real = yield* tables.names("users", "id", "realname"), login = yield* tables.names("users", "id", "name"), person = (id: string) => real.get(id) ?? login.get(id) ?? id, queues = yield* tables.names("queues", "id", "name");
      yield* tables.each("tickets", (get) => { log.open(get("id"), "", [queues.get(get("queue")) ?? get("queue"), get("priority"), person(get("owner")), get("status"), /^1970/.test(get("due")) ? "" : get("due"), get("subject")]); log.add(get("id"), "Ticket created", get("created"), person(get("creator"))); });
      yield* tables.each("transactions", (get) => {
        if (get("objecttype") !== "RT::Ticket") return;
        const kind = get("type");
        log.add(get("objectid"), kind === "Status" ? asStep(get("newvalue")) : kind === "Correspond" ? "Reply" : /^(Take|Give|Steal|SetOwner)$/.test(kind) || kind === "Set" && get("field") === "Owner" ? ASSIGNED : "", get("created"), person(get("creator")));
      });
    },
  },
  {
    program: "PrestaShop", told: "Each order is a case; its steps are when it was placed and the states it came to.",
    about: ["Payment", "Carrier", "Total paid", "Customer"],
    steps: "order_state_lang", needs: [["orders", "id_order", "current_state", "date_add"], ["order_history", "id_order", "id_order_state", "date_add"]],
    *read(tables, log) {
      const people = yield* tables.names("employee", "id_employee", "firstname", "lastname"), carriers = yield* tables.names("carrier", "id_carrier", "name"), settings = yield* tables.names("configuration", "name", "value");
      yield* tables.each("orders", (get) => { log.open(get("id_order"), "", [get("payment"), carriers.get(get("id_carrier")), get("total_paid"), get("id_customer")]); log.add(get("id_order"), "Order placed", get("date_add"), CUSTOMER); });
      yield* shopHistory(tables, log, "order_history", "order_state_lang", "id_order", "id_order_state", "id_lang", "date_add", settings.get("PS_LANG_DEFAULT"), (get) => get("id_employee") === "0" ? "" : people.get(get("id_employee")) ?? get("id_employee"));
    },
  },
  {
    program: "OpenCart", told: "Each order is a case; its steps are when it was placed and the statuses it came to.",
    about: ["Store", "Payment", "Shipping", "Total"],
    steps: "order_status", needs: [["order", "order_id", "order_status_id", "date_added"], ["order_history", "order_id", "order_status_id", "date_added"]],
    *read(tables, log) {
      // Status 0: a basket that was never ordered.
      const plainly = (text: string) => /"name":"([^"]*)"/.exec(text)?.[1] ?? text;
      yield* tables.each("order", (get) => { if (get("order_status_id") === "0") return; log.open(get("order_id"), "", [get("store_name"), plainly(get("payment_method")), plainly(get("shipping_method")), get("total")]); log.add(get("order_id"), "Order placed", get("date_added"), CUSTOMER); });
      yield* shopHistory(tables, log, "order_history", "order_status", "order_id", "order_status_id", "language_id", "date_added", undefined, () => "");
    },
  },
  {
    program: "Magento", told: "Each order is a case; its steps are when it was placed, invoiced, shipped and refunded, and the other statuses it came to.",
    about: ["Store", "Payment", "Grand total", "Customer group", "Status"],
    needs: [[["sales_order", "sales_flat_order"], "entity_id", "increment_id", "status", "created_at"], [["sales_order_status_history", "sales_flat_order_status_history"], "parent_id", "status", "created_at"]],
    *read(tables, log) {
      const stores = yield* tables.names(["store", "core_store"], "store_id", "name"), groups = yield* tables.names("customer_group", "customer_group_id", "customer_group_code"), paid = yield* tables.names(["sales_order_payment", "sales_flat_order_payment"], "parent_id", "method"), labels = yield* tables.names("sales_order_status", "status", "label");
      const shown = (status: string) => labels.get(status) ?? asStep(status.replace(/_/g, " ")), known = new Map<string, string[]>();
      yield* tables.each(["sales_order", "sales_flat_order"], (get) => {
        log.open(get("entity_id"), get("increment_id"), [stores.get(get("store_id")), paid.get(get("entity_id")), get("grand_total"), groups.get(get("customer_group_id")), shown(get("status"))]);
        log.add(get("entity_id"), "Order placed", get("created_at"), CUSTOMER);
        known.set(get("entity_id"), [get("created_at")]);
      });
      for (const [kind, step] of [["invoice", "Invoiced"], ["shipment", "Shipped"], ["creditmemo", "Refunded"]])
        yield* tables.each([`sales_${kind}`, `sales_flat_${kind}`], (get) => { log.add(get("order_id"), step, get("created_at")); known.get(get("order_id"))?.push(get("created_at")); });
      // A status that comes with the order itself, its invoice or its parcel says the same again; a remark has the status from before.
      const last = new Map<string, string>();
      yield* tables.each(["sales_order_status_history", "sales_flat_order_status_history"], (get) => {
        const id = get("parent_id"), status = get("status"), time = get("created_at");
        if (!status || last.get(id) === status) return;
        last.set(id, status);
        if (!known.get(id)?.some((other) => seconds(other, time) <= 60)) log.add(id, shown(status), time);
      });
    },
  },
  {
    program: "WooCommerce", told: "Each order is a case; its steps are when it was placed and the statuses it came to, as its notes say.",
    about: ["Payment", "Total", "Status"],
    needs: [["comments", "comment_post_id", "comment_date", "comment_content", "comment_type"], [["wc_orders", "wc_order_stats", "posts"]]],
    *read(tables, log) {
      const PLACED = "Order placed", status = (name: string) => asStep(name.replace(/^wc-/, "").replace(/-/g, " ")), totals = new Map<string, string>(), states = new Map<string, string>(), begun = new Map<string, [string, string]>();
      yield* tables.each("wc_order_stats", (get) => { if (get("parent_id") !== "0") return; totals.set(get("order_id"), get("total_sales")); states.set(get("order_id"), get("status")); begun.set(get("order_id"), [get("date_created"), get("date_created_gmt")]); });
      yield* tables.each("posts", (get) => { if (get("post_type") !== "shop_order") return; states.set(get("id"), get("post_status")); begun.set(get("id"), [get("post_date"), get("post_date_gmt")]); });
      const paid = new Map<string, string>(), notes: Array<[id: string, step: string, local: string, world: string, who: string]> = [];
      yield* tables.each("wc_orders", (get) => { if (get("type") && get("type") !== "shop_order") return; totals.set(get("id"), get("total_amount")); states.set(get("id"), get("status")); paid.set(get("id"), get("payment_method_title") || get("payment_method")); if (!begun.has(get("id"))) begun.set(get("id"), ["", get("date_created_gmt")]); });
      yield* tables.each("postmeta", (get) => { if (get("meta_key") === "_payment_method_title") paid.set(get("post_id"), get("meta_value")); else if (get("meta_key") === "_order_total" && !totals.has(get("post_id"))) totals.set(get("post_id"), get("meta_value")); });
      yield* tables.each("comments", (get) => {
        if (get("comment_type") !== "order_note") return;
        const to = MOVED.exec(get("comment_content"))?.[1];
        if (to) notes.push([get("comment_post_id"), to.trim(), get("comment_date"), get("comment_date_gmt"), get("comment_author")]);
      });
      // The shop's own clock where every order has it; an order kept in the new tables has the world's only.
      const local = [...begun.values()].every(([own]) => own), clock = (own: string, world: string) => local ? own : world && `${world}+00:00`;
      for (const [id, [own, world]] of begun) {
        if (/draft|trash|^new$/.test(states.get(id) ?? "")) continue;
        log.open(id, "", [paid.get(id), totals.get(id), status(states.get(id) ?? "")]);
        log.add(id, PLACED, clock(own, world), CUSTOMER);
      }
      for (const [id, step, own, world, who] of notes) log.add(id, step, clock(own, world), who === "WooCommerce" ? "" : who);
    },
  },
  // Round LM-C229: each of what it keeps by itself, so that the purchases beside the sales can be read as well.
  ...ODOO.map(([table, model, made, noun]): Reader => ({
    program: "Odoo", told: `Each ${noun} is a case; its steps are when it was made and the stages it came to.`,
    about: ["Partner", "Responsible", "Team", "Amount"],
    needs: [["mail_message", "id", "res_id", "model", "date"], ["mail_tracking_value", "mail_message_id", "new_value_char"], [table, "id", "create_date"]],
    read: (tables, log) => odoo(tables, log, table, model, made),
  })),
  ...([["opportunities", "sales_stage", "Opportunity", ["Lead source", "Type", "Amount", "Expected close"], ["lead_source", "opportunity_type", "amount", "date_closed"]], ["cases", "status", "Case", ["Priority", "Type"], ["priority", "type"]], ["leads", "status", "Lead", ["Lead source"], ["lead_source"]]] as const).map(([table, stage, noun, heads, columns]): Reader => ({
    program: "SuiteCRM or SugarCRM", told: `Each ${noun === "Case" ? "support case" : noun.toLowerCase()} is a case; its steps are when it was entered and the ${stage === "status" ? "statuses" : "stages"} it came to.`,
    about: ["Name", "Account", "Industry", "Assigned to", ...heads],
    needs: [[table, "id", stage, "date_entered"], [`${table}_audit`, "parent_id", "field_name", "after_value_string", "date_created"]],
    *read(tables, log) {
      const people = yield* tables.names("users", "id", "first_name", "last_name"), accounts = yield* tables.names("accounts", "id", "name"), trades = yield* tables.names("accounts", "id", "industry"), of = yield* tables.names(`accounts_${table}`, noun === "Case" ? "case_id" : "opportunity_id", "account_id"), person = (id: string) => people.get(id) ?? id;
      yield* tables.each(table, (get) => {
        if (get("deleted") === "1") return;
        const account = of.get(get("id")) ?? get("account_id");
        log.open(get("id"), get("case_number"), [get("name") || `${get("first_name")} ${get("last_name")}`.trim(), accounts.get(account), trades.get(account), person(get("assigned_user_id")), ...columns.map(get)]);
        log.add(get("id"), `${noun} entered`, get("date_entered"), person(get("created_by")));
      });
      yield* tables.each(`${table}_audit`, (get) => { if (get("field_name") === stage) log.add(get("parent_id"), get("after_value_string"), get("date_created"), person(get("created_by"))); });
    },
  })),
  {
    program: "Camunda, Flowable or Activiti", told: "Each process instance is a case; its steps are its activities from start to end, without the gateways between them, and what its variables say is told of the case.",
    about: ["Process", "Business key"],
    needs: [["act_hi_actinst", "id_", "proc_inst_id_", "act_id_", "act_type_", "start_time_"], [["act_hi_procinst"], "proc_inst_id_", "start_time_"]],
    read: engine,
  },
  ...MORE_READERS,
];

/** "Order status changed from Processing to Completed.", in the languages of most shops. */
const MOVED = /(?:from|von|de|da|van|från|fra|z)\s+\S.*?\s+(?:to|auf|zu|in|à|a|para|naar|till|til|na)\s+(\S[^.]*?)(?:\s+(?:geändert|gewijzigd|ge[äa]ndert|gewechselt|umgestellt|ændret|endret|ändrats))?\s*\.\s*$/iu;

/** What Odoo keeps of one of these: its stages stand in the messages below it. */
function* odoo(tables: Tables, log: Log, table: string, model: string, made: string): Slices<void> {
  const partners = yield* tables.names("res_partner", "id", "name"), users = yield* tables.names("res_users", "id", "partner_id"), teams = yield* tables.names(["crm_team", "helpdesk_team"], "id", "name"), fields = yield* tables.names("ir_model_fields", "id", "name");
  const user = (id: string) => partners.get(users.get(id) ?? "") ?? id, named = new Map<string, string>();
  yield* tables.each(table, (get) => {
    log.open(get("id"), spoken(get("name")), [partners.get(get("partner_id")), user(get("user_id") || get("invoice_user_id")), teams.get(get("team_id")), get("amount_total") || get("expected_revenue")]);
    log.add(get("id"), made, get("create_date"), user(get("create_uid")));
    if (get("name")) named.set(get("name"), get("id"));
  });
  // The names are told apart by the record's number where a name is no number of its own (two leads "Website").
  if (named.size < log.cases.size) for (const [id, one] of log.cases) one.label = id;
  const messages = new Map<string, [model: string, id: string, time: string, who: string]>(), last = new Map<string, string>();
  yield* tables.each("mail_message", (get) => { if (get("model") === model || get("model") === "account.move") messages.set(get("id"), [get("model"), get("res_id"), get("date"), partners.get(get("author_id")) ?? ""]); });
  yield* tables.each("mail_tracking_value", (get) => {
    const message = messages.get(get("mail_message_id"));
    if (!message) return;
    const [of, id, time, who] = message, field = fields.get(get("field_id") || get("field")) ?? get("field");
    if (of === "account.move" && model !== of) last.set(id, time);
    if (of === model && (/^(state|stage_id|payment_state|kanban_state)$/.test(field) || STAGE.test(spoken(get("field_desc"))))) log.add(id, get("new_value_char"), time, who);
  });
  if (table !== "sale_order" && table !== "purchase_order") return;
  // Its parcels and invoices name it.
  yield* tables.each("stock_picking", (get) => { if (get("state") === "done") log.add(named.get(get("origin")) ?? "", table === "sale_order" ? "Delivered" : "Received", get("date_done"), user(get("user_id"))); });
  yield* tables.each("account_move", (get) => {
    const id = named.get(get("invoice_origin")) ?? "";
    if (get("state") === "cancel" || !id) return;
    const back = /refund/.test(get("move_type"));
    log.add(id, back ? "Credited" : "Invoiced", get("create_date"), user(get("invoice_user_id")));
    if (!back && /^(paid|in_payment)$/.test(get("payment_state"))) log.add(id, "Paid", last.get(get("id")) ?? "");
  });
}
/** What Odoo calls the field with a record's stage, in the languages of most of its users. */
const STAGE = /^(status|state|stage|phase|stufe|étape|etape|état|statut|etapa|estado|fase|stadio|stato|stadium|etap|stan)$/i;

/** A step of these kinds is no work: the branches between them, and in Flowable the arrows. */
const BETWEEN = /gateway$|^sequenceflow$|multiinstancebody$|^subprocess$/i;
/** Variables told of a case, and how long their text may be. */
const MOST_VARIABLES = 30, LONGEST = 100;
function* engine(tables: Tables, log: Log): Slices<void> {
  const processes = yield* tables.names("act_re_procdef", "id_", "name_"), first = yield* tables.names("act_id_user", "id_", "first_", "last_"), keys = new Map<string, string>(), counts = new Map<string, number>();
  yield* tables.each("act_hi_procinst", (get) => { const id = get("proc_inst_id_"), key = get("business_key_"); keys.set(id, key); if (key) counts.set(key, (counts.get(key) ?? 0) + 1); log.open(id, id, [processes.get(get("proc_def_id_")) ?? (get("proc_def_key_") || get("proc_def_id_").split(":")[0]), key]); });
  if ([...keys.values()].every((key) => key && counts.get(key) === 1)) for (const [id, key] of keys) log.cases.get(id)!.label = key;
  yield* tables.each("act_hi_actinst", (get) => {
    if (BETWEEN.test(get("act_type_"))) return;
    log.add(get("proc_inst_id_"), get("act_name_") || get("act_id_"), get("end_time_"), first.get(get("assignee_")) ?? get("assignee_"), get("start_time_"), Number(get("sequence_counter_") || get("transaction_order_")) || 0);
  });
  const variables = new Map<string, number>(), values = new Map<string, Map<string, string>>();
  yield* tables.each(["act_hi_varinst"], (get) => {
    const name = get("name_") || get("var_name_"), kind = get("var_type_").toLowerCase(), told = kind === "boolean" ? get("long_") && (get("long_") === "0" ? "no" : "yes") : get("text_") || get("double_") || get("long_");
    if (!log.has(get("proc_inst_id_")) || !told || told.length > LONGEST || !/^(string|boolean|integer|long|short|double)$/.test(kind)) return;
    variables.set(name, (variables.get(name) ?? 0) + 1);
    let own = values.get(get("proc_inst_id_"));
    if (!own) values.set(get("proc_inst_id_"), own = new Map());
    own.set(name, told);
  });
  const shown = [...variables].sort((a, b) => b[1] - a[1]).slice(0, MOST_VARIABLES).map(([name]) => name);
  (log.about as string[]).push(...shown);
  for (const [id, one] of log.cases) one.about.push(...shown.map((name) => values.get(id)?.get(name) ?? ""));
}

interface FoundReader { reader: Reader; tables: Tables; }
/** The readers of one program whose tables are all there, and those tables: more than one where it keeps several processes. */
function readersOf(tables: readonly ProgramTable[]): FoundReader[] {
  const all: FoundReader[] = [], byName = new Map<string, ProgramTable>();
  for (const table of tables) byName.set(tableName(table.name), table);
  for (const reader of READERS) {
    if (all.length && all[0].reader.program !== reader.program) continue;
    const [[names, ...columns]] = reader.needs;
    search: for (const [name, table] of byName) for (const own of typeof names === "string" ? [names] : names) {
      const prefix = name.endsWith(own) ? name.slice(0, name.length - own.length) : null;
      if (prefix === null || prefix && !/[_.]$/.test(prefix) || !holds(table, columns)) continue;
      const found = new Tables(byName, prefix);
      if (reader.needs.every(([other, ...has]) => found.has(other, ...has))) { all.push({ reader, tables: found }); break search; }
    }
  }
  return all;
}
/** The names of the tables that are read where they are those of a program known here, by their names and columns alone; null elsewhere. With `firstOnly`, those of the process read first. */
export function programTablesOf(tables: readonly Pick<ProgramTable, "name" | "columns">[], firstOnly = false): string[] | null {
  if (tables.length < 2) return null;
  const empty = tables.map(({ name, columns }) => ({ name, columns, count: 0, rows: () => [] })), found = readersOf(empty);
  // Whose history an application keeps, and so what that points to, its rows tell.
  if (!found.length) return recordHistories(empty).length ? tables.map(({ name }) => name) : null;
  // Read through without a row, it says which tables it asks for.
  return [...new Set((firstOnly ? found.slice(0, 1) : found).flatMap(({ reader, tables: own }) => { wholly(reader.read(own, new Log([...reader.about]))); return own.usedNames(); }))];
}

const cell = (text: string) => /[",\r\n]/.test(text) || text !== text.trim() ? `"${text.replace(/"/g, '""')}"` : text;
const ISO = /^\d{4}-\d\d-\d\d([ T]\d\d:\d\d|$)/;
/** Cases a log needs for the program's own reading to count: fewer hold no process. */
const FEWEST_CASES = 2;

/** Rows up to which another process of the same tables is read through to know that it is one; above, its tables' rows tell. */
const QUICKLY_READ = 200_000;
const needed = ({ reader, tables }: FoundReader): number[] => reader.needs.map(([names]) => tables.find(names)?.count ?? 0);
/** "sales order" and "sales orders", as "Each sales order is a case" says it. */
function kindOfReader({ told }: Reader): ProcessKind {
  const kind = (/^Each (.+?) is a case/.exec(told)?.[1] ?? "case").toLowerCase();
  return { kind, many: severalOf(kind) };
}

/** The log of a program's tables, of the kind of case asked for or the first it has; null where they are not those of one known here, or hold no history. */
export function* programLogSlices(tables: readonly ProgramTable[], kind?: string): Slices<ProgramLog | null> {
  if (tables.length < 2) return null;
  const first = <T,>(items: readonly T[], is: (item: T) => boolean) => [...items.filter(is), ...items.filter((item) => !is(item))];
  const readers = readersOf(tables).filter((found) => needed(found).reduce((sum, count) => sum + count, 0) <= MOST_ROWS), order = first(readers, ({ reader }) => kindOfReader(reader).kind === kind);
  for (const found of order) {
    const { reader } = found, log = new Log([...reader.about]);
    yield* reader.read(found.tables, log);
    const main = reader.needs.flatMap(([names, ...columns]) => { if (columns.includes("name")) return []; const table = found.tables.find(names); return table ? [table.name] : []; }), unnamed = reader.steps && !found.tables.has(reader.steps) ? found.tables.called(reader.steps) : undefined;
    const written = yield* writtenLog(log, { program: reader.program, told: reader.told, main, ...(unnamed ? { unnamed } : {}), used: found.tables.usedNames() });
    if (!written) continue;
    const also: ProcessKind[] = [];
    for (const other of readers) {
      if (other === found) continue;
      const counts = needed(other);
      if (counts.includes(0)) continue;
      if (counts.reduce((sum, count) => sum + count, 0) <= QUICKLY_READ) {
        const tried = new Log([...other.reader.about]);
        yield* other.reader.read(other.tables, tried);
        if (!holdsProcess(tried)) continue;
      }
      also.push(kindOfReader(other.reader));
    }
    return also.length ? { ...written, also } : written;
  }
  const histories = recordHistories(tables).filter(({ history }) => history.count <= MOST_ROWS);
  for (const wanted of kind === undefined ? [undefined] : [kind, undefined]) for (const kept of histories) {
    const read = yield* kept.read(wanted), written = read && (yield* writtenLog(read.log, { program: kept.program, told: read.told, main: read.main, used: read.used }));
    if (!read || !written) continue;
    // Several kinds of records in one history, or a history for each.
    const also = new Map(read.others.map((other) => [other.kind, other]));
    for (const other of histories) {
      if (other === kept || other.history.count > QUICKLY_READ) continue;
      const beside = yield* other.read();
      if (beside && beside.kind.kind !== read.kind.kind && holdsProcess(beside.log)) for (const one of [beside.kind, ...beside.others]) also.set(one.kind, one);
    }
    return also.size ? { ...written, also: [...also.values()] } : written;
  }
  return null;
}

/** Whether a log has cases, and one of more than a step: else the history was left out of the copy, or never kept. */
function holdsProcess(log: Log): boolean {
  let cases = 0, longer = false;
  for (const { steps } of log.cases.values()) { if (steps.length) cases++; if (steps.length > 1) longer = true; }
  return longer && cases >= FEWEST_CASES;
}

/** A log's cases as CSV; null where they hold no process. */
function* writtenLog(log: Log, about: Omit<ProgramLog, "cases" | "parts" | "rows">): Slices<ProgramLog | null> {
  if (!holdsProcess(log)) return null;
  const cases = [...log.cases.values()].filter(({ steps }) => steps.length > 0);
  const started = cases.some(({ steps }) => steps.some(({ start }) => start)), detailed = log.detail !== "" && cases.some(({ steps }) => steps.some(({ detail }) => detail)), kept = log.about.map((_, at) => cases.some(({ label, about }) => about[at] && about[at] !== label));
  const names = ["Case ID", "Activity", ...(started ? ["Start Timestamp"] : []), "Timestamp", "Resource", ...(detailed ? [log.detail] : []), ...log.about.filter((_, at) => kept[at])];
  const parts = [`${names.map(cell).join(",")}\n`];
  let lines: string[] = [], rows = 0;
  for (const { label, about, steps } of cases) {
    if (steps.every(({ time, start }) => ISO.test(start || time))) steps.sort((a, b) => { const x = a.start || a.time, y = b.start || b.time; return x < y ? -1 : x > y ? 1 : a.order - b.order; });
    const own = about.filter((_, at) => kept[at]).map((value) => `,${cell(value.replace(/\s+/g, " "))}`).join("");
    for (const { step, time, who, start, detail } of steps) lines.push(`${cell(label)},${cell(step)},${started ? `${cell(start || time)},` : ""}${cell(time)},${cell(who)}${detailed ? `,${cell(detail.replace(/\s+/g, " "))}` : ""}${own}`);
    rows += steps.length;
    if (lines.length >= 5000) { parts.push(`${lines.join("\n")}\n`); lines = []; yield; }
  }
  if (lines.length) parts.push(`${lines.join("\n")}\n`);
  return { ...about, cases: cases.length, parts, rows };
}

const quoted = (names: readonly string[]) => names.length < 2 ? names.map((name) => `“${name}”`).join("") : `${names.slice(0, -1).map((name) => `“${name}”`).join(", ")} and “${names[names.length - 1]}”`;
/** What a program's tables were read as, after what says where they are from ("shop.db holds the tables of PrestaShop."). */
export const programText = ({ told, unnamed, also }: ProgramNote, used: readonly string[], kind = "table"): string =>
  `${told}${also?.length ? ` The ${listOf(also.map(({ many }) => many))} in ${kind === "file" ? "them" : "it"} can be opened instead.` : ""} Read from the ${kind}${used.length === 1 ? "" : "s"} ${quoted(used)}.${unnamed ? ` The names of its numbered steps are in the table “${unnamed}”: open that together with ${used.length === 1 ? "it" : "them"} to see them.` : ""}`;
const listOf = (names: readonly string[]) => names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
/** What is kept of a program's log beside its rows. */
export const programNoteOf = ({ program, told, cases, main, unnamed, also }: ProgramLog): ProgramNote => ({ program, told, cases, main, ...(unnamed ? { unnamed } : {}), ...(also ? { also } : {}) });
/** Round LM-C229: another process of a program's tables, as what is picked in them; no sheet or table is called so. */
const PICKED = "process: ";
export const processPick = (kind: string): string => PICKED + kind;
export const pickedProcess = (pick: string | undefined): string | undefined => pick?.startsWith(PICKED) ? pick.slice(PICKED.length) : undefined;

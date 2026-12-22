import { describe, expect, it } from "vitest";
import { withArticle, listParts, listSeparator } from "../src/attribute-breakdown";
import { guessCsvRoles } from "../src/csv-column-guess";
import { milestoneColumns, milestoneText, stepNameOf } from "../src/csv-milestones";
import { fileWithoutPadding, withoutPadding } from "../src/csv-padded";
import { jsonPickFile, jsonTableNote, jsonTableNoteText } from "../src/json-table";
import { openableLogFile, workbookNote, workbookNoteText } from "../src/opened-log-file";

const file = (name: string, text: string) => new File([text], name, { lastModified: Date.UTC(2025, 5, 1) });
const lines = async (opened: File) => (await opened.text()).trim().split("\n");
const opened = async (name: string, value: unknown) => { const log = await openableLogFile(file(name, JSON.stringify(value))); return { log, rows: await lines(log), text: jsonTableNoteText(jsonTableNote(log)!) }; };
/** case: step of each row. */
const steps = (rows: string[]) => rows.slice(1).map((row) => row.split(",").slice(0, 2).join(": "));

describe("LM-C83: answers of GitHub's API", () => {
  const step = (name: string, minute: number, conclusion = "success") => ({ name, number: minute, status: "completed", conclusion, started_at: `2025-03-03T08:0${minute}:00Z`, completed_at: `2025-03-03T08:0${minute + 1}:00Z` });
  const job = (id: number, more: object = {}) => ({ id, run_id: 7, run_attempt: 1, name: `Test ${id}`, workflow_name: "CI", head_branch: "main", head_sha: "ca5dc899265275aaca5dc899265275aaca5dc899", conclusion: "success", started_at: "2025-03-03T08:00:00Z", completed_at: "2025-03-03T08:05:00Z", labels: ["ubuntu"], runner_name: "GitHub Actions 1000001", steps: [step("Set up", 0), step("Build", 1), step("Upload", 2, "skipped")], ...more });

  it("reads the steps of the jobs, and the plain records are one click away", async () => {
    const { log, rows, text } = await opened("jobs.json", { total_count: 3, jobs: [job(1), job(2, { run_attempt: 2, runner_name: "own-machine" }), job(3, { steps: [] })] });
    expect(rows[0]).toContain("case_id,activity,timestamp");
    expect(steps(rows)).toEqual(["7 Test 1: Set up", "7 Test 2 (attempt 2): Set up", "7 Test 1: Build", "7 Test 2 (attempt 2): Build"]);
    expect(rows[1]).not.toContain("GitHub Actions");
    expect(rows[2]).toContain("own-machine");
    expect(text).toContain("a case is a job of a run (2 of them)");
    expect(text).toContain("2 skipped steps are left out. 1 job without a finished step is not in it.");
    const note = jsonTableNote(log)!;
    expect((await lines(await openableLogFile(jsonPickFile(note.source, note.feed!.plain!))))[0]).toContain("head_sha");
  });

  it("reads runs, also as the command line writes them", async () => {
    const run = (n: number, conclusion: string | null) => ({ id: 900 + n, name: "CI", workflow_id: 5, run_number: n, run_attempt: 1, head_branch: "main", display_title: `Change ${n}`, event: "push", status: conclusion ? "completed" : "in_progress", conclusion, created_at: `2025-03-0${n}T08:00:00Z`, updated_at: `2025-03-0${n}T08:20:00Z`, actor: { login: "anna" } });
    const expected = ["#1: Triggered", "#1: Success", "#2: Triggered", "#2: Failure", "#3: Triggered"];
    expect(steps((await opened("runs.json", { workflow_runs: [run(3, null), run(2, "failure"), run(1, "success")] })).rows)).toEqual(expected);
    const cli = (n: number, conclusion: string) => ({ databaseId: 900 + n, workflowDatabaseId: 5, workflowName: "CI", number: n, attempt: 1, headBranch: "main", displayTitle: `Change ${n}`, event: "push", status: conclusion ? "completed" : "in_progress", conclusion, createdAt: `2025-03-0${n}T08:00:00Z`, startedAt: `2025-03-0${n}T08:00:00Z`, updatedAt: `2025-03-0${n}T08:20:00Z` });
    expect(steps((await opened("cli.json", [cli(3, ""), cli(2, "failure"), cli(1, "success")])).rows)).toEqual(expected);
  });

  it("reads issues and pull requests as opened, merged and closed", async () => {
    const issue = (n: number, more: object = {}) => ({ number: n, title: `Fix ${n}`, state: "closed", html_url: `https://github.com/acme/shop/issues/${n}`, user: { login: "anna" }, labels: [{ name: "bug" }, { name: "urgent" }], assignees: [{ login: "bert" }], created_at: `2025-03-0${n}T08:00:00Z`, closed_at: `2025-03-0${n}T10:00:00Z`, ...more });
    const { rows, text } = await opened("issues.json", [issue(3, { closed_at: null, state: "open" }), issue(2, { pull_request: { merged_at: "2025-03-02T10:00:00Z" } }), issue(1)]);
    expect(steps(rows)).toEqual(["#1: Opened", "#1: Closed", "#2: Opened", "#2: Merged", "#3: Opened"]);
    expect(rows[1]).toContain('"bug, urgent"');
    expect(text).toContain("GitHub's issues and pull requests");
    expect(text).toContain("1 is still open.");
  });

  it("reads issue events without the notices, and a push as a step of its pull request", async () => {
    const event = (name: string, minute: number, more: object = {}) => ({ id: minute, event: name, created_at: `2025-03-03T08:0${minute}:00Z`, actor: { login: "anna" }, issue: { number: 4, title: "Fix", html_url: "https://github.com/acme/shop/issues/4", labels: [] }, ...more });
    const { rows, text } = await opened("events.json", [event("closed", 5), event("subscribed", 4), event("labeled", 3, { label: { name: "bug" } })]);
    expect(steps(rows)).toEqual(["#4: Labeled", "#4: Closed"]);
    expect(text).toContain("1 notice to people mentioned in one is left out.");
    const act = (type: string, minute: number, payload: object) => ({ id: String(minute), type, actor: { login: "anna" }, repo: { name: "acme/shop" }, payload, created_at: `2025-03-03T08:0${minute}:00Z` });
    const activity = await opened("activity.json", [act("PullRequestEvent", 3, { action: "closed", number: 9, pull_request: { number: 9, merged: true, head: { ref: "fix" } } }), act("PushEvent", 2, { ref: "refs/heads/fix", size: 1 }), act("CreateEvent", 1, { ref: "docs", ref_type: "branch" })]);
    expect(steps(activity.rows)).toEqual(["docs: Branch created", "#9: Pushed", "#9: Pull request merged"]);
  });
});

describe("LM-C83: answers of GitLab's API", () => {
  it("reads jobs as the steps of their pipeline", async () => {
    const job = (id: number, name: string, finished: string | null) => ({ id, name, stage: "test", status: finished ? "success" : "running", ref: "main", created_at: `2025-03-03T08:00:0${id}Z`, started_at: `2025-03-03T08:01:0${id}Z`, finished_at: finished, user: { name: "Anna" }, commit: { id: "abc", title: "Fix" }, pipeline: { id: 70, status: "success" }, runner: { description: "large" } });
    const { rows, text } = await opened("jobs.json", [job(3, "deploy", null), job(2, "test", "2025-03-03T08:09:00Z"), job(1, "build", "2025-03-03T08:05:00Z")]);
    expect(steps(rows)).toEqual(["70: build", "70: test"]);
    expect(text).toContain("1 job that did not finish is left out.");
  });

  it("reads pipelines, merge requests, activity and labels", async () => {
    const pipeline = (id: number, status: string) => ({ id, iid: id, sha: "abc", ref: "main", status, source: "push", created_at: `2025-03-0${id}T08:00:00Z`, updated_at: `2025-03-0${id}T09:00:00Z`, web_url: `https://gitlab.com/acme/shop/-/pipelines/${id}` });
    expect(steps((await opened("pipelines.json", [pipeline(2, "running"), pipeline(1, "failed")])).rows)).toEqual(["1: Created", "1: Failed", "2: Created"]);
    const request = (iid: number) => ({ id: 100 + iid, iid, project_id: 1, title: `Fix ${iid}`, state: "merged", created_at: `2025-03-0${iid}T08:00:00Z`, merged_at: `2025-03-0${iid}T09:00:00Z`, closed_at: null, author: { id: 5, name: "Anna" }, merge_user: { name: "Bert" }, labels: ["backend"], web_url: `https://gitlab.com/acme/shop/-/merge_requests/${iid}` });
    const requests = await opened("mrs.json", [request(2), request(1)]);
    expect(steps(requests.rows)).toEqual(["!1: Opened", "!1: Merged", "!2: Opened", "!2: Merged"]);
    expect(requests.rows[2]).toContain("Bert");
    const act = (action_name: string, minute: number, more: object) => ({ id: minute, project_id: 1, action_name, target_type: null, target_iid: null, target_title: null, created_at: `2025-03-03T08:0${minute}:00Z`, author: { name: "Anna" }, ...more });
    const activity = await opened("events.json", [act("accepted", 4, { target_type: "MergeRequest", target_iid: 8 }), act("commented on", 3, { target_type: "Note", target_iid: 999, note: { body: "Fine", noteable_type: "MergeRequest", noteable_iid: 8 } }), act("pushed new", 2, { push_data: { ref: "fix", ref_type: "branch" } }), act("joined", 1, {})]);
    expect(steps(activity.rows)).toEqual(["fix: Branch created", "!8: Commented", "!8: Merged"]);
    const change = (minute: number, action: string, name: string) => ({ id: minute, user: { name: "Anna" }, created_at: `2025-03-03T08:0${minute}:00Z`, resource_type: "Issue", resource_id: 55, label: { id: 1, name }, action });
    expect(steps((await opened("labels.json", [change(1, "add", "workflow::in dev"), change(2, "remove", "workflow::in dev"), change(3, "add", "workflow::done"), change(4, "add", "bug")])).rows)).toEqual(["55: workflow: in dev", "55: workflow: done", "55: Label added"]);
  });
});

describe("LM-C83: blanks around names and cells", () => {
  it("are left out, also after each comma, before a quote and inside one", async () => {
    expect(await lines(await openableLogFile(file("a.csv", 'patient, action, time\n1, "Seen, twice", 2025-01-01\n2, Sent home, 2025-01-02\n')))).toEqual(["patient,action,time", '1,"Seen, twice",2025-01-01', "2,Sent home,2025-01-02"]);
    expect(await lines(await openableLogFile(file("b.csv", "Case ID ,Step,At\n1,New,2025-01-01\n")))).toEqual(["Case ID,Step,At", "1,New,2025-01-01"]);
    expect(withoutPadding('"Case ID ";x\r\n"a ""b"" ";y  \r\n', ";").text).toBe('"Case ID";x\r\n"a ""b""";y\r\n');
  });

  it("leave a tidy file as it is, and the commas a spreadsheet adds to other tables go", async () => {
    const tidy = file("tidy.csv", 'Case,Step,Note,At\n1,New,"a, b",2025-01-01\n1,Paid, once,2025-01-02\n1,Sent,,2025-01-03\n1,Closed,no,2025-01-04\n');
    expect(await fileWithoutPadding(tidy)).toBeNull();
    expect(await openableLogFile(tidy)).toBe(tidy);
    expect(await lines(await openableLogFile(file("c.csv", "Case;Step;At,,\n1;New;2025-01-01,,\n1;Paid;2025-01-02,,\n")))).toEqual(["Case;Step;At", "1;New;2025-01-01", "1;Paid;2025-01-02"]);
  });

  it("of the names alone leave the rows of a big file untouched, after a byte order mark too", async () => {
    const rows = Array.from({ length: 6000 }, (_, i) => `${i},Prüfung,2025-01-01`).join("\n");
    expect(await (await fileWithoutPadding(file("big.csv", `\uFEFFFall ,Schritt,Zeit\n${rows}\n`)))!.text()).toBe(`Fall,Schritt,Zeit\n${rows}\n`);
  });

  it("read the same in parts as in one go", () => {
    const text = 'a , "b, ""c"" " ,d\r\n1 ,"x\n y", 2\r\n3,4 ,5', whole = withoutPadding(text, ",").text;
    for (let cut = 0; cut <= text.length; cut++) {
      const { text: first, end } = withoutPadding(text.slice(0, cut), ",", false);
      expect(first + withoutPadding(text.slice(end), ",").text).toBe(whole);
    }
  });
});

describe("LM-C83: a database with its users' accounts", () => {
  const dump = `CREATE TABLE public."user" (id text, name text, email text);
CREATE TABLE public.account (id text, user_id text, provider_id text, access_token text, password text, access_token_expires_at timestamp, created_at timestamp);
CREATE TABLE public.event (id integer, title text, status text, reported_by text, created_at timestamp, api_key text);
CREATE TABLE public.event_history (id integer, event_id integer, status text, changed_by text, created_at timestamp);
COPY public."user" (id, name, email) FROM stdin;
u1\tAnna\tanna@example.com
u2\tBert\tbert@example.com
\\.
COPY public.account (id, user_id, provider_id, access_token, password, access_token_expires_at, created_at) FROM stdin;
a1\tu1\tcredential\tTOKEN1\tHASH1\t2025-02-01 08:00:00\t2025-01-01 08:00:00
a2\tu2\tcredential\tTOKEN2\tHASH2\t2025-02-01 08:00:00\t2025-01-01 09:00:00
\\.
COPY public.event (id, title, status, reported_by, created_at, api_key) FROM stdin;
1\tFire alarm\tRESOLVED\tu1\t2025-01-02 08:00:00\tKEY1
2\tPower cut\tOPEN\tu2\t2025-01-03 08:00:00\tKEY2
3\tLeak\tRESOLVED\tu1\t2025-01-04 08:00:00\tKEY3
\\.
COPY public.event_history (id, event_id, status, changed_by, created_at) FROM stdin;
1\t1\tOPEN\tu1\t2025-01-02 08:00:00
2\t1\tRESOLVED\tu2\t2025-01-02 09:00:00
3\t2\tOPEN\tu2\t2025-01-03 08:00:00
4\t3\tOPEN\tu1\t2025-01-04 08:00:00
5\t3\tRESOLVED\tu2\t2025-01-04 12:00:00
\\.
`;

  it("opens with the ticket's history, and passwords and keys stay in the database", async () => {
    const log = await openableLogFile(file("tickets.sql", dump)), text = await log.text(), note = workbookNote(log)!;
    expect(text).not.toMatch(/TOKEN|HASH|KEY\d/);
    expect((await lines(log)).length).toBe(6);
    expect(text).toContain("Fire alarm");
    expect(workbookNoteText(note)).toContain("Passwords and sign-in keys (“api_key”) are left out.");
    expect(note.others.map((other) => other.name)).not.toContain("account");
  });
});

describe("LM-C83: the columns of a service's answer", () => {
  it("takes no address, hash or long text for the step, and no date few rows have for the time", () => {
    const names = ["epic_end", "url", "sha", "ticket", "body", "status", "time"];
    const rows = Array.from({ length: 20 }, (_, i) => [i === 3 ? "2026-01-01" : "", `https://example.com/${i}`, `${"ca5dc899265275aa".repeat(2)}${String(i).padStart(8, "0")}`, `T-${i >> 2}`, `Hello\nthis is ${i}\nBye`, ["New", "Paid", "Sent", "Closed"][i % 4], `2025-01-01T08:${10 + i}:00`]);
    expect(guessCsvRoles(names, rows)).toMatchObject({ caseColumn: "ticket", activityColumn: "status", timestampColumn: "time" });
  });

  it("reads one row per issue though the project and the author repeat", () => {
    const names = ["id", "project_id", "author.id", "author.name", "milestone.id", "milestone.created_at", "created_at", "closed_at"];
    const rows = Array.from({ length: 12 }, (_, i) => [String(500 + i), "9", String(i >> 2), "Anna", "4", "2024-01-01T08:00:00Z", `2025-01-${10 + i}T08:00:00Z`, `2025-02-${10 + i}T08:00:00Z`]);
    const found = milestoneColumns(names, rows)!;
    expect(found.caseColumn).toBe("id");
    expect(found.dates.filter((date) => date.step).map((date) => date.name)).toEqual(["created_at", "closed_at"]);
    expect(milestoneText(found, ["created_at", "closed_at"])).toContain("“milestone.created_at” (the dates of something else named in the row)");
  });

  it("names steps after what was done", () => {
    expect(["Approved Date", "Closed Date", "Signed on", "Ship Date", "Paid at"].map(stepNameOf)).toEqual(["Approved", "Closed", "Signed", "Ship Date", "Paid"]);
  });

  it("reads lists whose labels never stand alone label by label, but no places", () => {
    const labels = ["backend", "frontend", "urgent", "docs"];
    const lists = Array.from({ length: 11 }, (_, i) => labels.filter((_, at) => (i + 5) >> at & 1)).filter((list) => list.length > 1).map((list) => [list.join(", "), 2] as const);
    expect(listSeparator(lists)).toBe(", ");
    expect(listSeparator(Array.from({ length: 12 }, (_, i) => [`Town ${i}, Germany`, 3] as const))).toBeNull();
    expect(listParts("[backend, urgent]", ", ")).toEqual(["backend", "urgent"]);
    expect(["region", "owner", "assignees", "status", "urgency", "unit", "user"].map(withArticle)).toEqual(["a region", "an owner", "assignees", "a status", "an urgency", "a unit", "a user"]);
  });
});

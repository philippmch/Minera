// Round LM-C83: the answers of GitHub's and GitLab's APIs open by what they say.
//
// Real answers (this project's workflow runs, GitLab's own merge requests and
// pipelines) opened wrong: a hundred columns, most of them addresses and node
// ids, a merge request's author as the case, a commit's signature or a
// runner's number as the step. Their issues, merge and pull requests, runs,
// pipelines, jobs and activity are read here into cases with steps, each with
// the few columns that say something about it.
import { capital, count, inner, inWords, isObject, known, most, objects, under, word, type Json, type JsonFeed, type JsonObject } from "./json-values";

const text = (value: Json | undefined) => typeof value === "string" && value !== "";
const oldestFirst = (items: readonly JsonObject[], key: string) => [...items].sort((a, b) => Date.parse(word(a[key])) - Date.parse(word(b[key])));
const cases = (records: readonly JsonObject[]) => new Set(records.map((record) => record.case_id)).size.toLocaleString("en-US");
const names = (value: Json | undefined) => Array.isArray(value) ? value.map((item) => word(item) || word(inner(item, "name")) || word(inner(item, "login")) || word(inner(item, "username"))).filter(Boolean).join(", ") : "";
const person = (value: Json | undefined) => word(inner(value, "login")) || word(inner(value, "name")) || word(inner(value, "username"));
/** Where an issue or request is, by its page: "gitlab-org/cli". */
const placeOf = (item: JsonObject) => /^https?:\/\/[^/]+\/(.+?)\/(?:-\/)?(?:issues|pull|merge_requests|work_items|actions|jobs|pipelines)(?:\/|$)/.exec(word(item.html_url) || word(item.web_url))?.[1] ?? "";
/** The prefix that tells apart what several places number alike; none where all are of one place. */
const prefixes = (places: readonly string[]) => new Set(places.filter(Boolean)).size > 1 ? (place: string) => place ? `${place} ` : "" : () => "";
const feed = (records: JsonObject[], plain: string, said: string): JsonFeed | null => records.length ? { records, plain, text: said, ordered: true } : null;

/** Issues, pull requests and merge requests: opened, merged and closed, by whom. */
function requests(value: Json): JsonFeed | null {
  const found = under(value, "items");
  if (!found) return null;
  const github = most(found.items, (item) => typeof item.number === "number" && text(item.title) && text(item.created_at) && "closed_at" in item && isObject(item.user) && text(item.html_url));
  if (!github && !most(found.items, (item) => typeof item.iid === "number" && text(item.title) && text(item.created_at) && "closed_at" in item && isObject(item.author) && text(item.web_url))) return null;
  const items = oldestFirst(found.items, "created_at"), prefix = prefixes(items.map(placeOf)), records: JsonObject[] = [];
  let open = 0, asked = 0;
  for (const item of items) {
    const request = github ? isObject(item.pull_request) || "merged_at" in item : "merged_at" in item, merged = word(item.merged_at) || word(inner(item, "pull_request", "merged_at")), closed = word(item.closed_at);
    const id = `${prefix(placeOf(item))}${request && !github ? "!" : "#"}${word(item.number) || word(item.iid)}`;
    if (request) asked++;
    const about = {
      title: word(item.title), type: github ? request ? "Pull request" : word(inner(item, "type", "name")) || "Issue" : request ? "Merge request" : inWords(word(item.issue_type) || word(item.type) || "issue"),
      state: word(item.state), reason: inWords(word(item.state_reason)), author: person(item.user) || person(item.author), assignees: names(item.assignees), reviewers: names(item.requested_reviewers) || names(item.reviewers), labels: names(item.labels),
      milestone: word(inner(item, "milestone", "title")), due: word(item.due_date) || word(inner(item, "milestone", "due_on")), draft: word(item.draft), comments: word(item.comments) || word(item.user_notes_count), branch: word(inner(item, "head", "ref")) || word(item.source_branch), severity: word(item.severity) === "UNKNOWN" ? "" : word(item.severity), weight: word(item.weight),
    };
    const add = (activity: string, timestamp: string, resource: string) => { if (timestamp) records.push(known({ case_id: id, activity, timestamp, resource, ...about })); };
    add("Opened", word(item.created_at), about.author);
    // Whoever approved a merge is named; the lists of GitHub do not say who closed or merged.
    if (merged) add("Merged", merged, person(item.merged_by) || person(item.merge_user)); else if (closed) add("Closed", closed, person(item.closed_by)); else open++;
  }
  const request = github ? "pull request" : "merge request", what = asked === items.length ? request : asked ? `issue or ${request}` : "issue";
  return feed(records, found.path, `Read as ${github ? "GitHub" : "GitLab"}'s ${asked === items.length ? `${request}s` : asked ? `issues and ${request}s` : "issues"}: a case is ${what.startsWith("i") ? "an" : "a"} ${what} (${items.length.toLocaleString("en-US")} of them), its steps are when it was opened${asked ? ", merged" : ""} and closed.${open ? ` ${count(open, "is", "are")} still open.` : ""} The list does not say what happened in between.`);
}

/** The records with their keys as the API writes them: GitHub's command line ("gh run list --json …") says "createdAt" for "created_at". */
function apiKeys(value: Json): Json {
  if (Array.isArray(value)) return value.map(apiKeys);
  return isObject(value) ? Object.fromEntries(Object.entries(value).map(([key, held]) => [key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`), apiKeys(held)])) : value;
}
const fromCommandLine = (found: { items: JsonObject[]; path: string } | null) => found && most(found.items, (item) => "databaseId" in item && ("createdAt" in item || "startedAt" in item)) ? { ...found, items: found.items.map((item) => apiKeys(item) as JsonObject) } : found;

/**
 * Round LM-C328: how long a job waited for a machine, in seconds; NaN where that is not known. Every job for a Mac waited nine minutes, the others seconds, and nothing
 * said so: the first step read was the machine's own "Set up job".
 */
const queuedFor = (job: JsonObject): number => (Date.parse(word(job.started_at)) - Date.parse(word(job.created_at))) / 1000;
/** Seconds that at least one job must have waited for the waits to be a step. */
const SOME_WAIT = 10, QUEUE = "Wait for a runner";
/** The jobs of GitHub Actions with their steps. */
function githubJobs(value: Json): JsonFeed | null {
  const found = fromCommandLine(under(value, "jobs"));
  if (!found || !most(found.items, (job) => ("run_id" in job || "database_id" in job) && text(job.name) && Array.isArray(job.steps))) return null;
  const records: JsonObject[] = [], waits = found.items.some((job) => queuedFor(job) >= SOME_WAIT);
  let skipped = 0, waiting = 0;
  for (const job of oldestFirst(found.items, "started_at")) {
    const runner = word(job.runner_name), attempt = Number(job.run_attempt), before = records.length;
    const about = { job: word(job.name), workflow: word(job.workflow_name), branch: word(job.head_branch), run: word(job.run_id), "job result": inWords(word(job.conclusion)), "runs on": names(job.labels) };
    const caseId = `${word(job.run_id)} ${word(job.name)}`.trim() + `${attempt > 1 ? ` (attempt ${attempt})` : ""}`, machine = /^GitHub Actions \d+$/.test(runner) ? "" : runner;
    const queue = waits && queuedFor(job) >= 0 && objects(job.steps).some((step) => word(step.completed_at)) ? known({ case_id: caseId, activity: QUEUE, timestamp: word(job.started_at), start_timestamp: word(job.created_at), resource: "", result: "", ...about }) : null;
    if (queue) records.push(queue);
    for (const step of objects(job.steps)) {
      const ended = word(step.completed_at);
      if (step.conclusion === "skipped") { skipped++; continue; }
      // GitHub's own machines are numbered anew for every job; a runner of one's own has a name.
      if (ended) records.push(known({ case_id: caseId, activity: word(step.name), timestamp: ended, start_timestamp: word(step.started_at), resource: machine, result: inWords(word(step.conclusion)), ...about }));
    }
    if (records.length === before) waiting++;
  }
  return feed(records, found.path, `Read as jobs of GitHub Actions: a case is a job of a run (${cases(records)} of them), its steps are the job's steps with their start and end${waits ? `, after “${QUEUE}”, the time from when it was created until a machine took it` : ""}.${skipped ? ` ${capital(count(skipped, "skipped step"))} ${skipped === 1 ? "is" : "are"} left out.` : ""}${waiting ? ` ${capital(count(waiting, "job"))} without a finished step ${waiting === 1 ? "is" : "are"} not in it.` : ""}`);
}

/** The runs of GitHub Actions. */
function githubRuns(value: Json): JsonFeed | null {
  const found = fromCommandLine(under(value, "workflow_runs")), workflow = (run: JsonObject) => run.workflow_id ?? run.workflow_database_id;
  if (!found || !most(found.items, (run) => typeof workflow(run) === "number" && "head_branch" in run && text(run.created_at) && text(run.updated_at))) return null;
  const items = oldestFirst(found.items, "created_at"), several = new Set(items.map(workflow)).size > 1, records: JsonObject[] = [];
  for (const run of items) {
    const name = word(run.name) || word(run.workflow_name), number = word(run.run_number) || word(run.number) || word(run.id) || word(run.database_id), attempts = word(run.run_attempt) || word(run.attempt);
    const about = { workflow: name, title: word(run.display_title), branch: word(run.head_branch), event: word(run.event), result: inWords(word(run.conclusion)), attempts };
    const add = (activity: string, timestamp: string, resource: string) => { if (timestamp) records.push(known({ case_id: `${several ? `${name} ` : ""}#${number}`, activity, timestamp, resource, ...about })); };
    add("Triggered", word(run.created_at), person(run.actor));
    if (Number(attempts) > 1) add("Started again", word(run.run_started_at) || word(run.started_at), person(run.triggering_actor));
    if (run.status === "completed") add(inWords(word(run.conclusion) || "completed"), word(run.updated_at), "");
  }
  return feed(records, found.path, `Read as runs of GitHub Actions: a case is a run of a workflow (${items.length.toLocaleString("en-US")} of them), its steps are when it was triggered and how it ended. What each run did is in the list of its jobs.`);
}

/** GitLab's jobs, of the pipeline each belongs to. */
function gitlabJobs(value: Json): JsonFeed | null {
  const found = under(value, "jobs");
  if (!found || !most(found.items, (job) => text(job.name) && text(job.stage) && "started_at" in job && "finished_at" in job && isObject(job.pipeline))) return null;
  const records: JsonObject[] = [];
  for (const job of oldestFirst(found.items, "created_at")) if (text(job.finished_at))
    records.push(known({ case_id: word(inner(job, "pipeline", "id")), activity: word(job.name), timestamp: word(job.finished_at), start_timestamp: word(job.started_at), resource: person(job.user), stage: word(job.stage), result: inWords(word(job.status)), "failure reason": inWords(word(job.failure_reason)), branch: word(job.ref), "waited (s)": word(job.queued_duration), runner: word(inner(job, "runner", "description")), "pipeline result": inWords(word(inner(job, "pipeline", "status"))) }));
  const left = found.items.length - records.length;
  return feed(records, found.path, `Read as GitLab's jobs: a case is a pipeline (${cases(records)} of them), a step a job with its start and end.${left ? ` ${capital(count(left, "job"))} that did not finish ${left === 1 ? "is" : "are"} left out.` : ""}`);
}

/** Round LM-C135: Buildkite's builds, each with its jobs; steps without a name only wait. */
function buildkiteBuilds(value: Json): JsonFeed | null {
  const found = under(value, "builds"), jobs = (build: JsonObject) => (Array.isArray(build.jobs) ? build.jobs : []).filter(isObject);
  if (!found || !most(found.items, (build) => word(build.number) !== "" && text(build.state) && Array.isArray(build.jobs)) || !found.items.some((build) => jobs(build).some((job) => "finished_at" in job && "agent" in job))) return null;
  const pipeline = (build: JsonObject) => word(inner(build, "pipeline", "slug")), prefix = prefixes(found.items.map(pipeline)), records: JsonObject[] = [];
  for (const build of oldestFirst(found.items, "created_at")) for (const job of jobs(build)) if (text(job.name) && text(job.finished_at))
    records.push(known({ case_id: `${prefix(pipeline(build))}#${word(build.number)}`, activity: word(job.name), timestamp: word(job.finished_at), start_timestamp: word(job.started_at), resource: word(inner(job, "agent", "name")), result: inWords(word(job.state)), "build result": inWords(word(build.state)), branch: word(build.branch), "started by": word(inner(build, "creator", "name")) }));
  return feed(records, found.path, `Read as Buildkite's builds: a case is a build (${cases(records)} of them), a step a job with its start and end.`);
}

/** GitLab's pipelines. */
function gitlabPipelines(value: Json): JsonFeed | null {
  const found = under(value, "pipelines");
  if (!found || !most(found.items, (item) => "sha" in item && "ref" in item && text(item.status) && text(item.created_at) && text(item.updated_at) && /\/pipelines\/\d+$/.test(word(item.web_url)))) return null;
  const records: JsonObject[] = [], items = oldestFirst(found.items, "created_at");
  for (const item of items) {
    const about = { name: word(item.name), branch: word(item.ref), source: inWords(word(item.source)), result: inWords(word(item.status)) }, id = word(item.id);
    records.push(known({ case_id: id, activity: "Created", timestamp: word(item.created_at), resource: person(item.user), ...about }));
    if (text(item.started_at)) records.push(known({ case_id: id, activity: "Started", timestamp: word(item.started_at), ...about }));
    if (/^(success|failed|canceled|skipped)$/.test(word(item.status))) records.push(known({ case_id: id, activity: inWords(word(item.status)), timestamp: word(item.finished_at) || word(item.updated_at), ...about }));
  }
  return feed(records, found.path, `Read as GitLab's pipelines: a case is a pipeline (${items.length.toLocaleString("en-US")} of them), its steps are when it was created and how it ended. What each pipeline did is in the list of its jobs.`);
}

/** Events of an issue that GitHub writes for whoever is named in it: nothing was done. */
const NOTICES = /^(mentioned|subscribed|unsubscribed)$/;
/** GitHub's issue events: what was done with each issue. */
function githubIssueEvents(value: Json): JsonFeed | null {
  const found = under(value, "events");
  if (!found || !most(found.items, (event) => text(event.event) && text(event.created_at) && "actor" in event && typeof inner(event, "issue", "number") === "number")) return null;
  const done = oldestFirst(found.items.filter((event) => !NOTICES.test(word(event.event))), "created_at"), left = found.items.length - done.length, places = done.map((event) => placeOf(event.issue as JsonObject)), prefix = prefixes(places);
  const records = done.map((event, at) => {
    const issue = event.issue as JsonObject;
    return known({ case_id: `${prefix(places[at])}#${word(issue.number)}`, activity: inWords(word(event.event)), timestamp: word(event.created_at), resource: person(event.actor), title: word(issue.title), type: isObject(issue.pull_request) ? "Pull request" : "Issue", label: word(inner(event, "label", "name")), assignee: person(event.assignee), state: word(issue.state), labels: names(issue.labels) });
  });
  return feed(records, found.path, `Read as GitHub's issue events: a case is an issue or pull request (${cases(records)} of them), a step what was done with it.${left ? ` ${capital(count(left, "notice"))} to people mentioned in one ${left === 1 ? "is" : "are"} left out.` : ""}`);
}

const DELETED: Record<string, string> = { branch: "Branch deleted", tag: "Tag deleted" }, CREATED: Record<string, string> = { branch: "Branch created", tag: "Tag created", repository: "Repository created" };
/** The events GitHub's API gives at most; a longer list was collected (GH Archive). */
const LATEST = 300;
/** GitHub's activity of a repository, a person or an organization. */
function githubActivity(value: Json): JsonFeed | null {
  const found = under(value, "events");
  if (!found || !most(found.items, (event) => /^[A-Z][A-Za-z]+Event$/.test(word(event.type)) && isObject(event.repo) && isObject(event.payload) && text(event.created_at))) return null;
  const items = oldestFirst(found.items, "created_at"), place = (event: JsonObject) => word(inner(event, "repo", "name")), prefix = prefixes(items.map(place));
  const branch = (ref: string) => ref.replace(/^refs\/(heads|tags)\//, ""), requestOf = new Map<string, string>();
  // What is pushed to a pull request's branch is a step of the pull request.
  for (const event of items) { const ref = word(inner(event, "payload", "pull_request", "head", "ref")); if (ref) requestOf.set(`${place(event)}\u0000${ref}`, word(inner(event, "payload", "pull_request", "number")) || word(inner(event, "payload", "number"))); }
  const records = items.map((event) => {
    const { payload } = event, type = word(event.type), action = word(inner(payload, "action")), issue = isObject(inner(payload, "issue")) ? inner(payload, "issue") : inner(payload, "pull_request"), kind = word(inner(payload, "ref_type"));
    const ref = branch(word(inner(payload, "ref")) || word(inner(payload, "release", "tag_name"))), number = word(inner(issue, "number")) || requestOf.get(`${place(event)}\u0000${ref}`) || "";
    const activity = type === "PushEvent" ? "Pushed" : type === "CreateEvent" ? CREATED[kind] ?? "Created" : type === "DeleteEvent" ? DELETED[kind] ?? "Deleted" : type === "IssueCommentEvent" ? "Commented" : type === "CommitCommentEvent" ? "Commit commented"
      : type === "PullRequestReviewCommentEvent" ? "Review comment" : type === "PullRequestReviewEvent" ? `Review: ${inWords(word(inner(payload, "review", "state")) || "given").toLowerCase()}` : type === "WatchEvent" ? "Starred" : type === "ForkEvent" ? "Forked"
        : type === "PullRequestEvent" ? `Pull request ${action === "closed" && inner(issue, "merged") === true ? "merged" : inWords(action).toLowerCase()}` : type === "IssuesEvent" ? `Issue ${inWords(action).toLowerCase()}` : `${inWords(type.replace(/Event$/, ""))}${action ? ` ${inWords(action).toLowerCase()}` : ""}`;
    return known({ case_id: number ? `${prefix(place(event))}#${number}` : `${prefix(place(event))}${ref}`.trim() || place(event), activity, timestamp: word(event.created_at), resource: person(event.actor), title: word(inner(issue, "title")), branch: ref, repository: place(event), commits: word(inner(payload, "size")), labels: names(inner(issue, "labels")) });
  });
  return feed(records, found.path, `Read as GitHub's activity: a case is an issue or pull request, or the branch where there is none (${cases(records)} of them), a step what was done.${items.length > LATEST ? "" : ` GitHub hands out only its latest ${LATEST} events, so older cases begin in the middle.`}`);
}

const GITLAB_DONE: Record<string, string> = { "commented on": "Commented", accepted: "Merged", "pushed to": "Pushed", "pushed new": "Branch created" };
/** GitLab's activity of a project or a person. */
function gitlabActivity(value: Json): JsonFeed | null {
  const found = under(value, "events");
  if (!found || !most(found.items, (event) => text(event.action_name) && "target_type" in event && "target_iid" in event && text(event.created_at))) return null;
  const items = oldestFirst(found.items, "created_at"), prefix = prefixes(items.map((event) => word(event.project_id)));
  let without = 0;
  const records = items.flatMap((event) => {
    const note = event.note, type = word(inner(note, "noteable_type")) || word(event.target_type), iid = word(inner(note, "noteable_iid")) || (isObject(note) ? "" : word(event.target_iid)), push = event.push_data, ref = word(inner(push, "ref")), action = word(event.action_name);
    // A comment on a commit or a snippet, someone joining the project.
    const id = isObject(push) ? ref : iid && type === "MergeRequest" ? `!${iid}` : iid && /^(Issue|WorkItem|Epic|DesignManagement::Design)$/.test(type) ? `#${iid}` : "";
    if (!id) { without++; return []; }
    const tag = inner(push, "ref_type") === "tag";
    return [known({ case_id: `${prefix(word(event.project_id))}${id}`, activity: isObject(push) && action === "deleted" ? DELETED[tag ? "tag" : "branch"] : tag && action === "pushed new" ? "Tag created" : GITLAB_DONE[action] ?? capital(action), timestamp: word(event.created_at), resource: person(event.author) || word(event.author_username), title: word(event.target_title), type: isObject(push) ? capital(word(inner(push, "ref_type"))) : inWords(type), comment: word(inner(note, "body")).slice(0, 500) })];
  });
  return feed(records, found.path, `Read as GitLab's activity: a case is an issue, a merge request or a branch (${cases(records)} of them), a step what was done with it.${without ? ` ${capital(count(without, "event"))} about none of these ${without === 1 ? "is" : "are"} left out.` : ""}`);
}

/** GitLab's label and state events: each state and label an issue or merge request was given. */
function gitlabChanges(value: Json): JsonFeed | null {
  const found = under(value, "events");
  if (!found || !most(found.items, (event) => "resource_id" in event && text(event.resource_type) && text(event.created_at) && (text(event.state) || "label" in event && text(event.action)))) return null;
  let removed = 0;
  const records = oldestFirst(found.items, "created_at").flatMap((event) => {
    const label = word(inner(event, "label", "name")), state = word(event.state);
    // Of two labels with one scope ("workflow::in dev") the new one takes the old one's place.
    if (!state && event.action === "remove" && (label.includes("::") || !label)) { removed++; return []; }
    return [known({ case_id: word(event.resource_id), activity: state ? inWords(state) : label.includes("::") ? label.replace(/::/g, ": ") : event.action === "remove" ? "Label removed" : "Label added", timestamp: word(event.created_at), resource: person(event.user), label, type: inWords(word(event.resource_type)) })];
  });
  return feed(records, found.path, `Read as GitLab's label and state events: a case is an issue or merge request by its id (${cases(records)} of them), its steps are each state and each label it was given.${removed ? ` Labels that another one of their kind replaced are not steps of their own.` : ""}`);
}

/** Round LM-C132: the activity of Bitbucket's pull requests: each entry holds an update, an approval, a comment or a request for changes under its own name. */
function bitbucketActivity(value: Json): JsonFeed | null {
  const found = under(value, "values"), told = (item: JsonObject) => (["update", "approval", "changes_requested", "comment"] as const).find((kind) => isObject(item[kind]));
  if (!found || !most(found.items, (item) => isObject(item.pull_request) && told(item) !== undefined)) return null;
  const when = (item: JsonObject) => { const own = item[told(item)!]; return word(inner(own, "date")) || word(inner(own, "created_on")); };
  const items = found.items.filter((item) => told(item) && when(item)).sort((a, b) => Date.parse(when(a)) - Date.parse(when(b)));
  const place = (item: JsonObject) => word(inner(item, "pull_request", "destination", "repository", "full_name")) || /^https?:\/\/[^/]+\/(.+?)\/pull-requests\//.exec(word(inner(item, "pull_request", "links", "html", "href")))?.[1] || "", prefix = prefixes(items.map(place));
  const stateOf = new Map<string, string>();
  const records = items.map((item) => {
    const kind = told(item)!, own = item[kind], id = `${prefix(place(item))}#${word(inner(item, "pull_request", "id"))}`, state = word(inner(own, "state")), before = stateOf.get(id);
    if (state) stateOf.set(id, state);
    // An update that leaves the state as it was is a push to its branch, or an edit of its text or reviewers.
    const activity = kind === "comment" ? "Commented" : kind === "approval" ? "Approved" : kind === "changes_requested" ? "Changes requested" : state === before ? "Updated" : state === "OPEN" ? before ? "Reopened" : "Opened" : inWords(state || "updated");
    return known({ case_id: id, activity, timestamp: when(item), resource: word(inner(own, "author", "display_name")) || word(inner(own, "user", "display_name")), title: word(inner(item, "pull_request", "title")), branch: word(inner(own, "source", "branch", "name")), into: word(inner(own, "destination", "branch", "name")) });
  });
  return feed(records, found.path, `Read as the activity of Bitbucket's pull requests: a case is a pull request (${cases(records)} of them), a step what was done with it.`);
}

export const forgeFeeds: ReadonlyArray<(value: Json) => JsonFeed | null> = [bitbucketActivity, githubJobs, githubRuns, gitlabJobs, buildkiteBuilds, gitlabPipelines, requests, githubIssueEvents, githubActivity, gitlabActivity, gitlabChanges];

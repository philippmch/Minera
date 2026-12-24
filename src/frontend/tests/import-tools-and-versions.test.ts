import { describe, expect, it } from "vitest";
import { suggestCsvColumns } from "../src/app-logic";
import { guessCsvRoles } from "../src/csv-column-guess";
import { milestoneColumns } from "../src/csv-milestones";
import { fileWithVersionsApart, versionsText, withoutVersion } from "../src/csv-versions";
import { writtenChanges, fileWithWrittenChanges } from "../src/csv-written-changes";
import { forgeFeeds } from "../src/json-forges";
import type { Json } from "../src/json-values";
import { programLogFile, stepOf } from "../src/program-log";

const file = (text: string, name = "log.csv") => new File([text], name, { type: "text/csv" });
const lines = async (made: File | null) => (await made!.text()).trimEnd().split("\n");

describe("documents named with their version (round LM-C132)", () => {
  it.each([
    ["SOP-70421 (v0.1)", "SOP-70421", "v0.1"],
    ["DRW-100 Rev B", "DRW-100", "Rev B"],
    ["Contract Acme_v2.docx", "Contract Acme.docx", "v2"],
    ["Handbook - Version 3.0", "Handbook", "Version 3.0"],
    ["Plan [rev. 12]", "Plan", "rev. 12"],
  ])("reads %s", (text, name, version) => expect(withoutVersion(text)).toEqual({ name, version }));

  it.each(["Review", "Room B", "Level 3", "Server 2", "IPv4", "Priv 2"])("finds no version in %s", (text) => expect(withoutVersion(text)).toBeNull());

  const states = ["Draft", "In Review", "Effective"];
  const rows = Array.from({ length: 18 }, (_, at) => [`03 Mar 2025 ${String(8 + (at % 3)).padStart(2, "0")}:0${at % 6} UTC`, `SOP-${70421 + Math.floor(at / 3)} (v0.${at % 3 + 1})`, `Document state changed to ${states[at % 3]}`]);
  const text = `Timestamp (UTC),Item,Event Description\n${rows.map((row) => row.join(",")).join("\n")}\n`;

  it("puts all versions of a document into one case", async () => {
    const made = await fileWithVersionsApart(file(text), text, false), [header, first] = await lines(made);
    expect(header).toBe("Timestamp (UTC),Item,Event Description,Item (version)");
    expect(first).toBe("03 Mar 2025 08:00 UTC,SOP-70421,Document state changed to Draft,v0.1");
    expect(versionsText(made)).toBe("“Item” names each document with its version; the version stands in a column of its own, so all versions of a document are one case: “SOP-70421 (v0.1)” is “SOP-70421”.");
    const table = (await lines(made)).map((line) => line.split(","));
    expect(guessCsvRoles(table[0], table.slice(1))).toMatchObject({ caseColumn: "Item", activityColumn: "Event Description" });
  });

  it("leaves a program's version alone, and documents of one version each", async () => {
    const same = `id,app\n${Array.from({ length: 20 }, (_, at) => `${at},Shop v2.1`).join("\n")}\n`, one = `id,doc\n${Array.from({ length: 20 }, (_, at) => `${at},SOP-${at} v1`).join("\n")}\n`;
    expect(await fileWithVersionsApart(file(same), same, false)).toBeNull();
    expect(await fileWithVersionsApart(file(one), one, false)).toBeNull();
  });
});

describe("columns of more tools (round LM-C132)", () => {
  it("takes the workflow of a review for the case, not the drawing it is about", () => {
    expect(suggestCsvColumns(["Workflow No.", "Workflow Name", "Document No", "Step Name"]).caseColumn).toBe("Workflow No.");
    expect(suggestCsvColumns(["Workflow ID", "Document No", "Step Name"]).caseColumn).toBe("Document No");
  });

  it("reads the runs of named jobs as steps of the order they ran for", () => {
    const jobs = ["Import order", "Create invoice", "Send mail"], names = ["id", "startedAt", "stoppedAt", "workflowData.name", "customData.orderId"];
    const rows = Array.from({ length: 24 }, (_, at) => [String(9000 + at), `2025-03-03T08:${10 + at}:00Z`, `2025-03-03T08:${10 + at}:09Z`, jobs[at % 3], String(70421 + Math.floor(at / 3))]);
    expect(milestoneColumns(names, rows)).toBeNull();
    expect(guessCsvRoles(names, rows)).toMatchObject({ caseColumn: "customData.orderId", activityColumn: "workflowData.name" });
    // Without an order they are runs with a start and an end, as before.
    expect(milestoneColumns(names.slice(0, 4), rows.map((row) => row.slice(0, 4)))?.caseColumn).toBe("id");
  });

  it("reads the values Rally writes in brackets", async () => {
    const texts = ["SCHEDULE STATE changed from [Defined] to [In-Progress]", "SCHEDULE STATE changed from [In-Progress] to [Completed]"], text = `id,Description\n${Array.from({ length: 12 }, (_, at) => `${at >> 1},${texts[at % 2]}`).join("\n")}\n`;
    expect(writtenChanges(["id", "Description"], Array.from({ length: 12 }, (_, at) => [String(at >> 1), texts[at % 2]]))?.kind).toBe("within");
    expect((await lines(await fileWithWrittenChanges(file(text), text, false)))[1]).toContain("SCHEDULE STATE,Defined,In-Progress");
  });

  it("leaves no half a bracket behind", () => expect(stepOf("Payment via Stripe (Charge ID: ch_419d325). Order complete")).toBe("Payment via Stripe. Order complete"));

  it("reads the activity of Bitbucket's pull requests", () => {
    const pull_request = { id: 7, title: "Fix it" }, who = (display_name: string) => ({ display_name });
    const values = [
      { pull_request, update: { state: "MERGED", date: "2025-03-04T09:00:00Z", author: who("Ann") } },
      { pull_request, approval: { date: "2025-03-04T08:00:00Z", user: who("Bob") } },
      { pull_request, comment: { created_on: "2025-03-03T12:00:00Z", user: who("Bob") } },
      { pull_request, update: { state: "OPEN", date: "2025-03-03T11:00:00Z", author: who("Ann") } },
      { pull_request, update: { state: "OPEN", date: "2025-03-03T10:00:00Z", author: who("Ann") } },
    ] as unknown as Json, found = forgeFeeds.map((read) => read({ values })).find(Boolean)!;
    expect(found.records.map(({ case_id, activity, resource }) => [case_id, activity, resource])).toEqual([["#7", "Opened", "Ann"], ["#7", "Updated", "Ann"], ["#7", "Commented", "Bob"], ["#7", "Approved", "Bob"], ["#7", "Merged", "Ann"]]);
  });
});

describe("the log of Nagios (round LM-C132)", () => {
  it("makes a case of each trouble, from the first failed check to the one that went well", async () => {
    const at = (minute: number) => `[${1740992400 + minute * 60}]`;
    const log = [
      `${at(0)} SERVICE ALERT: web1;HTTP;CRITICAL;SOFT;1;Connection refused`,
      `${at(1)} SERVICE ALERT: web2;HTTP;WARNING;SOFT;1;Slow`,
      `${at(2)} SERVICE ALERT: web1;HTTP;CRITICAL;HARD;3;Connection refused`,
      `${at(2)} SERVICE NOTIFICATION: ann;web1;HTTP;CRITICAL;notify-by-email;Connection refused`,
      `${at(3)} EXTERNAL COMMAND: ACKNOWLEDGE_SVC_PROBLEM;web1;HTTP;2;1;0;bob;On it`,
      `${at(4)} SERVICE ALERT: web2;HTTP;OK;SOFT;2;Fine`,
      `${at(9)} SERVICE ALERT: web1;HTTP;OK;HARD;3;Fine`,
      `${at(9)} SERVICE NOTIFICATION: ann;web1;HTTP;OK;notify-by-email;Fine`,
      `${at(60)} SERVICE ALERT: web1;HTTP;CRITICAL;SOFT;1;Connection refused`,
      `${at(61)} SERVICE ALERT: web1;HTTP;OK;SOFT;2;Fine`,
      `${at(62)} LOG ROTATION: DAILY`,
    ].join("\n");
    const table = (await lines(await programLogFile(file(log, "nagios.log"), true))).slice(1).map((line) => line.split(",").slice(0, 4));
    const first = "web1 HTTP 2025-03-03 09:00", other = "web2 HTTP 2025-03-03 09:01", second = "web1 HTTP 2025-03-03 10:00";
    expect(table.map(([id, step]) => [id, step])).toEqual([
      [first, "Critical (first checks)"], [other, "Warning (first checks)"], [first, "Critical (confirmed)"], [first, "Notified: critical"], [first, "Acknowledged"], [other, "Ok"], [first, "Ok"], [first, "Notified: ok"], [second, "Critical (first checks)"], [second, "Ok"],
    ]);
    expect(table[4][3]).toBe("bob");
  });
});

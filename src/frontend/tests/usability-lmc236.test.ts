import { describe, expect, it } from "vitest";
import type { AddedColumn } from "../src/added-columns";
import { NO_CHOICE } from "../src/case-groups";
import { amountPicksWithColumns, choiceWithColumns, columnRenamed, followedColumnId, renamedColumns, tablesWithColumns } from "../src/renamed-columns";

import { fileWithWrittenChanges } from "../src/csv-written-changes";
import { shortBeside } from "../src/csv-said-in-short";
import { guessCsvRoles, personNamed } from "../src/csv-column-guess";
import { suggestCsvColumns } from "../src/app-logic";
import { fileWithWholeNames, splitNamesText } from "../src/csv-split-names";
import { sampleStartColumn } from "../src/step-durations";
describe("what is set by a column of one's own follows its new name", () => {
  const margin: AddedColumn = { name: "Margin", kind: "number", terms: [{ sign: "+", kind: "value", key: "Invoiced" }] };
  const late = (name: string, value = "Yes"): AddedColumn => ({ name, kind: "rules", rules: [{ value, when: [] }], otherwise: "No" });

  it("tells a renamed column from another one in its place", () => {
    expect([...renamedColumns([late("Late"), margin], [late("Too late"), margin])]).toEqual([["Late", "Too late"]]);
    expect(renamedColumns([late("Late"), margin], [late("Late"), margin]).size).toBe(0);
    // Taken off, added, or a saved set of filters with a column of its own.
    expect(renamedColumns([late("Late"), margin], [margin]).size).toBe(0);
    expect(renamedColumns([late("Late")], [margin]).size).toBe(0);
    expect(renamedColumns(undefined, [margin]).size).toBe(0);
    // Two that changed places keep their names.
    expect(renamedColumns([late("A"), late("B")], [late("B"), late("A")]).size).toBe(0);
    // Renamed and changed at once in the form, and undone.
    expect(renamedColumns([late("Slow")], [late("Slower", "y")]).size).toBe(0);
    columnRenamed("Slow", "Slower");
    expect([...renamedColumns([late("Slow")], [late("Slower", "y")])]).toEqual([["Slow", "Slower"]]);
    expect([...renamedColumns([late("Slower", "y")], [late("Slow")])]).toEqual([["Slower", "Slow"]]);
  });

  it("in tables, the comparison and the amount that is added up", () => {
    const renamed = new Map([["Late", "Too late"], ["Margin", "Profit"]]);
    expect(followedColumnId("event:Late", renamed)).toBe("event:Late");
    expect(followedColumnId("less:case:Margin|case:Plan", renamed)).toBe("less:case:Profit|case:Plan");
    const other = [{ rows: "start:month", columns: null, show: "cases" }];
    expect(tablesWithColumns(other, renamed)).toBe(other);
    expect(tablesWithColumns([{ rows: "case:Late", columns: "case:Region", within: "case:Margin", show: "median" }, ...other], renamed)).toEqual([{ rows: "case:Too late", columns: "case:Region", within: "case:Profit", show: "median" }, ...other]);
    expect(choiceWithColumns(NO_CHOICE, renamed)).toBe(NO_CHOICE);
    expect(choiceWithColumns({ ...NO_CHOICE, by: "case:Late", a: "Yes" }, renamed)).toMatchObject({ by: "case:Too late", a: "Yes" });
    expect(amountPicksWithColumns([{ ids: ["case:Margin"], how: "last" }, { ids: ["case:Plan"], how: "added" }], renamed)).toEqual([{ ids: ["case:Profit"], how: "last" }, { ids: ["case:Plan"], how: "added" }]);
  });
});

describe("exports of further programs", () => {
  const who = ["Eva Lind", "Dev Rao", "Carla Diaz", "Anna Kurz"];
  it("reads Autodesk's issue activity with the new status as the step", async () => {
    const lines = ["Issue ID,Title,Activity,User,Details,Date"];
    for (let i = 0; i < 12; i++) {
      lines.push(`#${i},Crack,Issue created,${who[i % 4]},,2025-01-${10 + i} 08:00`, `#${i},Crack,Status changed,${who[(i + 1) % 4]},Open → In progress,2025-01-${10 + i} 09:00`, `#${i},Crack,Status changed,${who[(i + 2) % 4]},In progress → Closed,2025-01-${10 + i} 10:00`);
    }
    const text = lines.join("\n") + "\n", read = await fileWithWrittenChanges(new File([text], "acc.csv"), text, false);
    const rows = (await read!.text()).trim().split("\n");
    expect(rows[0]).toBe("Issue ID,Title,Field,User,Details,Date,Old value,New value");
    expect(rows[1]).toContain(",Status,Eva Lind,,");
    expect(rows[1].endsWith(",,Issue created")).toBe(true);
    expect(rows[2].endsWith(",Open,In progress")).toBe(true);
    // An activity that says nothing of a change keeps its arrows.
    const routes = text.replaceAll("Status changed", "Transported");
    expect(await fileWithWrittenChanges(new File([routes], "r.csv"), routes, false)).toBeNull();
  });

  it("takes DocuSign's words for the steps rather than its sentences", () => {
    const names = ["Envelope ID", "Time", "User", "Action", "Activity"], rows: string[][] = [];
    for (let i = 0; i < 30; i++) {
      const by = who[i % 4], to = `cust${i}@firm.de`, last = i % 5 ? ["Signed", "signed the envelope"] : ["Declined", "declined"];
      rows.push([`e${i}`, "2025-05-09 03:30", by, "Registered", `The envelope was created by ${by}`], [`e${i}`, "2025-05-09 04:30", by, "Sent Invitations", `${by} sent an invitation to ${to}`],
        [`e${i}`, "2025-05-10 04:30", to, "Opened", `${to} opened the envelope`], [`e${i}`, "2025-05-10 05:30", to, last[0], `${to} ${last[1]}`]);
    }
    expect(shortBeside(names, rows, 4)).toBe("Action");
    expect(guessCsvRoles(names, rows).activityColumn).toBe("Action");
    // Where the sentences tell more than the word, they stay the steps.
    const more = rows.map((row, at) => [row[0], row[1], row[2], at % 4 === 0 ? "Create" : "Update", row[4]]);
    expect(shortBeside(names, more, 4)).toBeNull();
  });

  it("finds who did a step in Harvest, Appian and Qualtrics", async () => {
    expect(suggestCsvColumns(["Project", "Task", "Date", "Employee?"]).resourceColumn).toBeUndefined();
    const lines = ["Date,Project,Task,Hours,First Name,Last Name,Employee?"], tasks = ["Build", "Meeting", "Design"];
    for (let i = 0; i < 40; i++) lines.push(`2025-01-${String(1 + i % 28).padStart(2, "0")},Project ${i % 8},${tasks[i % 3]},4.5,${who[(i * 3 + (i >> 3)) % 4].replace(" ", ",")},Yes`);
    const text = lines.join("\n") + "\n", read = await fileWithWholeNames(new File([text], "h.csv"), text, false);
    expect((await read!.text()).split("\n")[0]).toBe("Date,Project,Task,Hours,First Name,Last Name,Employee?,Person");
    expect((await read!.text()).split("\n")[1].endsWith(",Eva,Lind,Yes,Eva Lind")).toBe(true);
    expect(splitNamesText(read)).toContain("“First Name” and “Last Name” are read as one");
    // A customer keeps one name through the case: nobody who did its steps.
    const customers = ["Order,Status,Date,First Name,Last Name", ...Array.from({ length: 40 }, (_, i) => `${i >> 1},${i % 2 ? "Shipped" : "Paid"},2025-01-${String(1 + i % 28).padStart(2, "0")},${who[(i >> 1) % 4].replace(" ", ",")}`)].join("\n") + "\n";
    expect(await fileWithWholeNames(new File([customers], "c.csv"), customers, false)).toBeNull();

    const names = ["Process ID", "Task Name", "Task Owner", "Assigned To", "Assigned Time", "Accepted Time", "Completed Time"];
    const rows = Array.from({ length: 40 }, (_, i) => [`${i >> 1}`, i % 2 ? "Approve" : "Enter", who[i % 4], i % 2 ? "Approvers" : "Staff", `2025-02-${10 + (i >> 1) % 18} 08:0${i % 2}`, `2025-02-${10 + (i >> 1) % 18} 09:0${i % 2}`, `2025-02-${10 + (i >> 1) % 18} 09:3${i % 2}`]);
    expect(guessCsvRoles(names, rows)).toMatchObject({ caseColumn: "Process ID", activityColumn: "Task Name", timestampColumn: "Completed Time", resourceColumn: "Task Owner" });
    expect(sampleStartColumn(names, rows, "Completed Time", "Process ID")).toBe("Accepted Time");
    expect(personNamed("User Language")).toBe(false);
  });
});

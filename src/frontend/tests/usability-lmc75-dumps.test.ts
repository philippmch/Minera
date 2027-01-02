import { describe, expect, it } from "vitest";
import { openableLogFile, shownLogName, workbookNote, workbookNoteText } from "../src/opened-log-file";
import { looksLikeDate } from "../src/csv-column-guess";
import { changeTime, laterTime } from "../src/csv-activity-join";
import { looseTimeText } from "../src/loose-times";
import { timeColumnRewrite } from "../src/csv-date-time";

// Round LM-C75: database dumps (.sql) opened as logs, as MySQL, PostgreSQL and SQL Server write them.

const upTo = (count: number) => Array.from({ length: count }, (_, n) => n + 1), date = (n: number, month = 1) => `2025-0${month}-${String(n % 28 + 1).padStart(2, "0")}`;
const table = async (file: File) => (await file.text()).trim().split("\n").map((line) => line.split(","));

describe("round LM-C75: a database dump", () => {
  it("opens what mysqldump writes: escapes, indexes among the columns, procedures passed over", async () => {
    const log = await openableLogFile(new File([`-- MySQL dump 10.13  Distrib 8.0.36
/*!40101 SET NAMES utf8mb4 */;
CREATE TABLE \`customers\` (
  \`id\` int NOT NULL AUTO_INCREMENT COMMENT 'the key, always',
  \`name\` varchar(80) COLLATE utf8mb4_unicode_ci NOT NULL,
  \`key\` varchar(10) DEFAULT NULL,
  PRIMARY KEY (\`id\`), UNIQUE KEY \`uq\` (\`name\`), KEY \`ix\` (\`key\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
INSERT INTO \`customers\` VALUES (1,'O\\'Neil; Sons (Ltd)','a'),(2,'Zoë \\\\ Co',NULL),(3,'it''s','c');
CREATE TABLE \`shop\`.\`orders\` (\`id\` int NOT NULL, \`customer_id\` int, \`created_at\` datetime, \`paid_at\` datetime, PRIMARY KEY (\`id\`), CONSTRAINT \`fk\` FOREIGN KEY (\`customer_id\`) REFERENCES \`customers\` (\`id\`));
DELIMITER ;;
CREATE PROCEDURE p() BEGIN
INSERT INTO \`customers\` VALUES (9,NEW.x,NULL);
INSERT INTO \`customers\` VALUES (9,NEW.y,NULL); END ;;
DELIMITER ;
INSERT INTO \`orders\` VALUES ${upTo(30).map((n) => `(${n},${n % 3 + 1},'${date(n)} 08:00:00',${n % 5 ? `'${date(n, 2)} 09:30:00'` : "NULL"})`).join(",")};
CREATE TABLE refunds (id int, order_id int, refunded_at datetime);
INSERT INTO refunds (id, order_id, refunded_at) VALUES ${upTo(10).map((n) => `(${n}, ${n * 3}, '${date(n, 4)} 10:00:00')`).join(",\n")};`], "shop.sql")), rows = await table(log);
    expect(shownLogName(log.name)).toBe("shop.sql");
    expect(rows[0]).toEqual(["order_id", "Activity", "Timestamp", "customer", "Refund id", "key"]);
    expect(rows).toHaveLength(1 + 30 + 24 + 10);
    expect(rows.filter((row) => row[0] === "3").map((row) => row.slice(1, 4))).toEqual([["Order created", "2025-01-04 08:00:00", "O'Neil; Sons (Ltd)"], ["Order paid", "2025-02-04 09:30:00", "O'Neil; Sons (Ltd)"], ["Refund", "2025-04-02 10:00:00", "O'Neil; Sons (Ltd)"]]);
    expect(new Set(rows.slice(1).map((row) => row[3]))).toEqual(new Set(["O'Neil; Sons (Ltd)", "Zoë \\ Co", "it's"]));
    expect(workbookNoteText(workbookNote(log)!)).toContain("Ids are shown as the names in “customers”.");
  });

  it("opens what pg_dump writes: COPY blocks, keys added at the end, functions passed over", async () => {
    const rows = await table(await openableLogFile(new File([`-- PostgreSQL database dump
CREATE FUNCTION public.f() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN; INSERT INTO steps VALUES (9); END; $$;
CREATE TABLE public.steps (id integer NOT NULL, name character varying(40) NOT NULL);
CREATE TABLE public.history (id bigint NOT NULL, case_id integer NOT NULL, step_id integer, changed_at timestamp with time zone DEFAULT now(), note text);
COPY public.steps (id, name) FROM stdin;
1\tOpened
2\tIn\\\\progress
\\.

COPY public.history (id, case_id, step_id, changed_at, note) FROM stdin;
${upTo(20).flatMap((n) => [1, 2].map((step) => `${n * 2 + step}\t${n}\t${step}\t${date(n)} 0${step}:00:00+01\t${step === 1 ? "\\N" : "a;b"}`)).join("\n")}
\\.

ALTER TABLE ONLY public.steps
    ADD CONSTRAINT steps_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.history
    ADD CONSTRAINT h_fk FOREIGN KEY (step_id) REFERENCES public.steps(id) ON DELETE CASCADE;
`], "tickets.sql")));
    expect(rows.slice(0, 3)).toEqual([["id", "case_id", "step", "changed_at", "note"], ["3", "1", "Opened", "2025-01-02 01:00:00+01", ""], ["4", "1", "In\\progress", "2025-01-02 02:00:00+01", "a;b"]]);
    expect(rows).toHaveLength(41);
  });

  it("opens SQL Server's scripts: a statement a line, dates in CAST, UTF-16", async () => {
    const lines = ["USE [Shop]", "GO", "CREATE TABLE [dbo].[Tickets](", "\t[Id] [int] IDENTITY(1,1) NOT NULL,", "\t[Title] [nvarchar](200) NULL,", "\t[CreatedOn] [datetime2](7) NOT NULL,", "\t[ClosedOn] [datetime2](7) NULL,",
      " CONSTRAINT [PK_T] PRIMARY KEY CLUSTERED ([Id] ASC) WITH (PAD_INDEX = OFF) ON [PRIMARY]", ") ON [PRIMARY]", "GO", "CREATE TABLE [dbo].[Assignments]([Id] [int] NOT NULL,[TicketId] [int] NOT NULL,[AssignedOn] [datetime2](7) NULL,[Agent] [nvarchar](50))", "GO",
      "CREATE PROCEDURE [dbo].[p] @a int AS", "BEGIN", "INSERT [dbo].[Tickets] ([Id]) VALUES (@a);", "END", "GO", "SET IDENTITY_INSERT [dbo].[Tickets] ON ",
      ...upTo(20).flatMap((n) => [`INSERT [dbo].[Tickets] ([Id], [Title], [CreatedOn], [ClosedOn]) VALUES (${n}, N'Ticket ''${n}''', CAST(N'${date(n)}T08:00:00.0000000' AS DateTime2), ${n % 5 ? `CAST(N'${date(n, 2)}T08:00:00.0000000' AS DateTime2)` : "NULL"})`,
        `INSERT [dbo].[Assignments] ([Id], [TicketId], [AssignedOn], [Agent]) VALUES (${n + 100}, ${n}, CAST(N'${date(n)}T09:30:00.0000000' AS DateTime2), N'${n % 2 ? "Ana" : "Ben"}')`]), ""];
    const text = `\uFEFF${lines.join("\r\n")}`, wide = new Uint8Array(text.length * 2), view = new DataView(wide.buffer);
    for (let i = 0; i < text.length; i++) view.setUint16(2 * i, text.charCodeAt(i), true);
    const rows = await table(await openableLogFile(new File([wide], "script.sql")));
    expect(rows).toHaveLength(1 + 20 + 16 + 20);
    expect(rows.filter((row) => row[0] === "7").map((row) => row.slice(1, 5))).toEqual([["Ticket created", "2025-01-08 08:00:00", "", "Ticket '7'"], ["Assignment", "2025-01-08 09:30:00", "Ana", "Ticket '7'"], ["Ticket closed", "2025-02-08 08:00:00", "", "Ticket '7'"]]);
  });

  it("says why a file is none", async () => {
    await expect(openableLogFile(new File(["CREATE TABLE a(id int);"], "schema.sql"))).rejects.toThrow("holds no rows of a table");
    await expect(openableLogFile(new File(["PGDMP\u0001\u000e"], "shop.sql"))).rejects.toThrow("pg_restore");
    await expect(openableLogFile(new File(["x"], "shop.bak"))).rejects.toThrow("this database file cannot be opened directly");
    await expect(openableLogFile(new File(["x"], "shop.accdb"))).rejects.toThrow("this Access");
  });
});

describe("round LM-C75: PostgreSQL's times with whole-hour offsets", () => {
  it("reads “+01” as an offset of one hour, a range of hours as none", () => {
    expect(looksLikeDate("2025-01-01 08:00:00+01")).toBe(true);
    expect(looksLikeDate("2025-01-01 08:00:00.123456-05")).toBe(true);
    expect(looksLikeDate("2025-01-01 10:00-12")).toBe(false);
    expect(looseTimeText("2025-01-01 08:00:00+01", true)).toBe("2025-01-01T08:00:00+01:00");
    const convert = timeColumnRewrite([["2025-01-01 08:00:00+01"], ["2025-07-01 08:00:00.5+02"], ["2025-01-01 08:00:00-03:30"]], 0)!.convert;
    expect(["2025-07-01 08:00:00.5+02", "2025-01-01 08:00:00-03:30"].map(convert)).toEqual(["2025-07-01T08:00:00.5+02:00", "2025-01-01T08:00:00-03:30"]);
    expect(laterTime("2025-01-01 23:30:00+01", 3600)).toBe("2025-01-02 00:30:00+01");
    expect([changeTime("2025-01-01 08:00:00+01"), changeTime("2025-01-01-07")]).toEqual([Date.UTC(2025, 0, 1, 7), NaN]);
    // Offsets written in full stay as they are.
    expect(timeColumnRewrite([["2025-01-01 08:00:00+01:00"], ["2025-01-01 08:00:00+0100"]], 0)).toBeNull();
  });

  it("puts tables with such times together", async () => {
    const rows = (of: (id: number) => string) => Array.from({ length: 30 }, (_, index) => of(index + 1)).join("\n");
    const day = (id: number) => String(id % 28 + 1).padStart(2, "0");
    const dump = `CREATE TABLE public.orders (id integer NOT NULL, ordered_at timestamp with time zone);
CREATE TABLE public.payments (id integer NOT NULL, order_id integer, paid_at timestamp with time zone);
COPY public.orders (id, ordered_at) FROM stdin;
${rows((id) => `${id}\t2025-01-${day(id)} 08:00:00+01`)}
\\.

COPY public.payments (id, order_id, paid_at) FROM stdin;
${rows((id) => `${id + 500}\t${id}\t2025-07-${day(id)} 09:30:00+02`)}
\\.
`;
    const log = await openableLogFile(new File([dump], "erp.sql")), text = await log.text();
    expect(workbookNoteText(workbookNote(log)!)).toContain("put together from 2 tables");
    expect(text.trim().split("\n")).toHaveLength(61);
    // On the clock they were written on, in winter and summer.
    expect(text).toContain("1,Order,2025-01-02 08:00:00,\n1,Payment,2025-07-02 09:30:00,501");
  });
});

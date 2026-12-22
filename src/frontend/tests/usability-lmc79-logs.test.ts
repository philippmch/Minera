import { describe, expect, it } from "vitest";
import { combinedLogFile, combinedLogOf, combinedNotice } from "../src/combined-log";
import { openableLogFile, shownLogName } from "../src/opened-log-file";
import { idName, isProgramLogName, mergedSteps, pageName, programLogBy, programLogNote, programLogNoteText } from "../src/program-log";
import { archiveLogFiles, archiveNote, isZipName, tarEntries } from "../src/zip-archive";

const lines = (rows: readonly string[]) => rows.join("\n") + "\n";
const file = (name: string, text: string | Uint8Array<ArrayBuffer>) => new File([text], name, { lastModified: Date.UTC(2025, 5, 1) });
const table = async (opened: File) => (await opened.text()).trim().split("\n");
const two = (n: number) => String(n).padStart(2, "0");
/** Orders 1000 to 1000 + n, each with the same steps an hour apart, as `line` writes them. */
const orders = (n: number, steps: readonly string[], line: (at: { day: string; time: string; id: string; step: string; index: number }) => string) =>
  Array.from({ length: n }, (_, order) => steps.map((step, index) => line({ day: `2025-03-${two(order % 28 + 1)}`, time: `${two(8 + index)}:07:18`, id: `ORD-${1000 + order}`, step, index }))).flat();
const STEPS = ["Order received", "Payment received", "Goods shipped"];

const gzip = async (data: string | Uint8Array<ArrayBuffer>) => new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer());

/** A tar as `tar` writes it: 512 bytes that name each file, then the file. */
function tar(files: Record<string, string>): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder(), blocks: Uint8Array[] = [];
  for (const [path, text] of Object.entries(files)) {
    const header = new Uint8Array(512), body = encoder.encode(text), put = (value: string, at: number) => header.set(encoder.encode(value), at);
    put(path, 0); put("0000644\0", 100); put(body.length.toString(8).padStart(11, "0") + "\0", 124); put("        ", 148); put("0", 156); put("ustar\0", 257);
    put(header.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, "0") + "\0 ", 148);
    const padded = new Uint8Array(Math.ceil(body.length / 512) * 512);
    padded.set(body);
    blocks.push(header, padded);
  }
  const whole = new Uint8Array(blocks.reduce((sum, block) => sum + block.length, 1024));
  let at = 0;
  for (const block of blocks) { whole.set(block, at); at += block.length; }
  return whole;
}

describe("logs written by programs (LM-C79)", () => {
  it("knows their names, and those of files that only sound like them", () => {
    for (const name of ["shop.log", "shop.log.1", "shop.log.2.gz", "app.log-20250303", "syslog", "access_log", "catalina.out", "server.log.2025-03-03"]) expect(isProgramLogName(name), name).toBe(true);
    for (const name of ["log.csv", "event.log.csv", "orders.xes", "catalog", "blog.txt", "shop.log.zip"]) expect(isProgramLogName(name), name).toBe(false);
  });

  it("reads an application's log: the order as the case, the text without its values as the step", async () => {
    const opened = await openableLogFile(file("shop.log", lines(["2025-03-01 07:59:58,001 INFO  [main] Application - Starting shop 4.2.1",
      ...orders(6, STEPS, ({ day, time, id, step, index }) => `${day} ${time},352 ${index ? "INFO " : "WARN "} [worker-${index}] OrderService - ${step} for order ${id}, amount 63${index}.00 EUR`),
      "java.net.ConnectException: Connection refused", "\tat com.shop.Mail.send(Mail.java:42)"])));
    const rows = await table(opened);
    expect(rows[0]).toBe("case_id,activity,timestamp,level,source,amount,text");
    expect(rows[1]).toBe('ORD-1000,Order received,2025-03-01T08:07:18.352,WARNING,OrderService,630.00,"Order received for order ORD-1000, amount 630.00 EUR"');
    expect(rows).toHaveLength(1 + 18);
    expect(shownLogName(opened.name)).toBe("shop.log");
    expect(programLogNoteText(programLogNote(opened)!)).toBe("This log was read line by line: a case is all lines with the same “order” (6 of them), and a step is what a line says without its numbers and ids. Left out: 1 line without “order” and 2 lines without a time (such as error details).");
  });

  it.each([
    ["spring.log", (day: string, time: string, id: string, step: string) => `${day} ${time}.352  INFO 12345 --- [nio-8080-exec-1] c.e.shop.OrderService     : ${step} for order ${id}`],
    ["odoo.log", (day: string, time: string, id: string, step: string) => `${day} ${time},352 1234 INFO prod odoo.addons.sale: ${step} for order ${id}`],
    ["rails.log", (day: string, time: string, id: string, step: string) => `I, [${day}T${time}.257493 #881]  INFO -- : [${id}] ${step}`],
    ["docker.log", (day: string, time: string, id: string, step: string) => `shop_1  | ${day.replaceAll("-", "/")} ${time} [info] order_id=${id} ${step}`],
    ["catalina.out", (day: string, time: string, id: string, step: string) => `${day.slice(8)}-Mar-2025 ${time}.352 INFO [http-nio-80-exec-3] com.acme.Orders.place Order ${id}: ${step}`],
    ["logfmt.log", (day: string, time: string, id: string, step: string) => `ts=${day}T${time}Z level=info order_id=${id} msg="${step}"`],
    ["serilog.log", (day: string, time: string, id: string, step: string) => `${day} ${time}.352 +01:00 [INF] ${step} {"OrderId":"${id}","Elapsed":35}`],
    ["syslog", (day: string, time: string, id: string, step: string) => `Mar ${String(Number(day.slice(8))).padStart(2)} ${time} web01 shop[991]: ${id}: ${step}`],
  ])("reads %s", async (name, write) => {
    const rows = await table(await openableLogFile(file(name, lines(orders(5, STEPS, ({ day, time, id, step }) => write(day, time, id, step))))));
    expect(rows.slice(1).map((row) => row.split(",").slice(0, 2).join())).toEqual(orders(5, STEPS, ({ id, step }) => `${id},${step}`));
    expect(rows[1].split(",")[2]).toMatch(/^2025-03-01T08:07:18(\.\d+)?(Z|\+01:00)?$/);
  });

  it("takes people's names out of the step, and those who did it as the resource", async () => {
    const people = Array.from({ length: 30 }, (_, index) => `${String.fromCharCode(65 + index % 26)}nna ${index < 26 ? "Berg" : "Holm"}`);
    const rows = await table(await openableLogFile(file("loans.log", lines(people.flatMap((name, index) => [
      `2025-03-01 08:00:${two(index)} INFO Received application ${7000 + index} from ${name}`, `2025-03-01 09:00:${two(index)} INFO Application ${7000 + index} approved by ${name}`])))));
    expect(rows[0]).toBe("case_id,activity,timestamp,resource,text");
    expect(new Set(rows.slice(1).map((row) => row.split(",")[1]))).toEqual(new Set(["Received application", "Application approved"]));
    expect(rows[2].split(",")[3]).toBe("Anna Berg");
  });

  it("reads a web server's log as visits, without pictures and robots", async () => {
    const hit = (ip: string, clock: string, page: string, agent = "Mozilla/5.0") => `${ip} - - [03/Mar/2025:${clock} +0100] "GET ${page} HTTP/1.1" 200 512 "-" "${agent}"`;
    const opened = await openableLogFile(file("access.log", lines([hit("10.0.0.1", "08:00:00", "/"), hit("10.0.0.1", "08:00:01", "/logo.png"), hit("10.0.0.1", "08:05:00", "/product/4711?color=red"), hit("10.0.0.2", "08:06:00", "/"), hit("10.0.0.1", "09:00:00", "/cart/"), hit("10.0.0.3", "09:01:00", "/", "Googlebot/2.1")])));
    expect((await table(opened)).map((row) => row.split(",").slice(0, 3).join())).toEqual(["case_id,activity,timestamp", "10.0.0.1,/,2025-03-03T08:00:00+01:00", "10.0.0.1,/product/…,2025-03-03T08:05:00+01:00", "10.0.0.2,/,2025-03-03T08:06:00+01:00", "10.0.0.1 (2),/cart,2025-03-03T09:00:00+01:00"]);
    expect(programLogNote(opened)).toMatchObject({ by: null, cases: 3, aside: 2 });
    expect(pageName("/api/v2/orders/4711/pay?x=1")).toBe("/api/v2/orders/…/pay");
  });

  it("puts the lines together by another id on request", async () => {
    const source = file("shop.log", lines(orders(8, STEPS, ({ day, time, id, step, index }) => `${day} ${time} INFO ${step} order_id=${id} user=${["anna", "bert"][index % 2]}`)));
    const first = programLogNote(await openableLogFile(source))!;
    expect(first).toMatchObject({ by: "order_id", others: ["user"] });
    expect(programLogNote(await openableLogFile(programLogBy(first.source, "user")))).toMatchObject({ by: "user", cases: 2, others: ["order_id"] });
  });

  it("opens JSON records and tables named .log as what they are", async () => {
    const record = (day: string, time: string, id: string, step: string) => JSON.stringify({ message: step, timeStamp: `${day}T${time}+01:00`, transactionId: id });
    const robot = await openableLogFile(file("robot.log", lines(orders(3, STEPS, ({ day, time, id, step }) => `${time}.0641 Info ${record(day, time, id, step)}`))));
    expect((await table(robot))[1]).toBe("ORD-1000,Order received,2025-03-01T08:07:18+01:00");
    expect(shownLogName(robot.name)).toBe("robot.log");
    const plain = await openableLogFile(file("export.log", "order;step;time\n1;Open;2025-03-01 08:00\n1;Close;2025-03-01 09:00\n"));
    expect(await plain.text()).toContain("order;step;time");
  });

  it("says why a log cannot be read", async () => {
    await expect(openableLogFile(file("jobs.log", lines(Array.from({ length: 9 }, (_, n) => `2025-03-01 08:00:0${n} INFO Job finished`))))).rejects.toThrow(/share no order, request or other id/);
    await expect(openableLogFile(file("notes.log", "Dear all,\nsee you\n"))).rejects.toThrow(/no date and time/);
    // A text that is no log at all stays what it was.
    expect((await openableLogFile(file("notes.txt", "Dear all,\nsee you\n"))).name).toBe("notes.txt");
  });

  it("puts rotated parts together, so that a case runs from one to the next", async () => {
    const all = orders(6, STEPS, ({ day, time, id, step }) => `${day} ${time} INFO ${step} for order ${id}`);
    const joined = await combinedLogFile([file("shop.log", lines(all.slice(10))), file("shop.log.1.gz", await gzip(lines(all.slice(0, 10))))]);
    expect(await table(joined)).toHaveLength(19);
    expect(combinedNotice(combinedLogOf(joined)!)).toBe("This log was opened from 2 files of one program: shop.log, shop.log.1.gz.");
  });
});

describe("tar archives (LM-C79)", () => {
  const months = { "export/orders_1.csv": "case_id,activity,timestamp\n1,A,2025-01-01\n", "export/orders_2.csv": "case_id,activity,timestamp\n2,A,2025-02-01\n" };
  it("opens the logs in a .tar.gz as those of a zip", async () => {
    expect(["a.tar.gz", "a.tgz", "a.tar", "a.zip"].every(isZipName)).toBe(true);
    const packed = file("export.tar.gz", await gzip(tar({ ...months, "export/README.md": "read me" })));
    expect((await archiveLogFiles(packed)).map((log) => log.name)).toEqual(["orders_1.csv", "orders_2.csv"]);
    const one = await archiveLogFiles(file("one.tar", tar({ "log/orders.csv": months["export/orders_1.csv"], "log/README.md": "read me" })));
    expect(await one[0].text()).toBe(months["export/orders_1.csv"]);
    expect(archiveNote(one[0])?.opened).toBe("log/orders.csv");
  });
  it("refuses a damaged one in words", async () => {
    await expect(tarEntries(new Blob([new Uint8Array(1024).fill(7)]))).rejects.toThrow(/not a valid tar archive/);
  });
});

describe("the parts of a line", () => {
  it("names ids alike however they are written", () => {
    expect(["order_id", "orderId", "Order-No", "order", "ORDER_NUMBER"].map(idName)).toEqual(["order", "order", "order", "order", "order"]);
  });
  it("leaves steps that differ in a word apart until there are too many of them", () => {
    const few = ["Order was received", "Order was shipped"];
    expect(few.map((step) => mergedSteps(few)(step).step)).toEqual(few);
    const many = Array.from({ length: 25 }, (_, n) => `Mail sent to ${String.fromCharCode(97 + n)}lex`);
    expect(mergedSteps(many)(many[3]).step).toBe("Mail sent");
  });
});

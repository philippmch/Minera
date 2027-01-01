#!/usr/bin/env python3
"""Writes the two made-up logs the start page offers first (src/frontend/public).

They are invented, and something is wrong in each, so that there is something
to find. The same numbers come out on every run.

sample-claims.csv, an insurer's claims (a row for each step):
  - claims by phone lack documents far more often, which costs about 10 days;
  - from September on assessors take two weeks longer in the region South;
  - claims of 3,000 and more need an assessor;
  - who waited long for a decision objects more often.
sample-shop.json, a web shop as an object-centric log (OCEL 2.0):
  - items of the supplier Kessler are often out of stock, and the package waits;
  - packages sent with Nordpost come back more often;
  - some orders placed by phone are never invoiced.
"""

import csv
import datetime as dt
import json
import pathlib
import random

PUBLIC = pathlib.Path(__file__).resolve().parent.parent / "src" / "frontend" / "public"


def at_work(time):
    """The same time, or the next working day's morning at weekends and nights."""
    if time.hour >= 17:
        time = (time + dt.timedelta(days=1)).replace(hour=8, minute=time.minute)
    elif time.hour < 8:
        time = time.replace(hour=8)
    while time.weekday() > 4:
        time += dt.timedelta(days=1)
    return time


def claims(count=900):
    rng = random.Random(351)
    start, end = dt.datetime(2026, 1, 5, 8), dt.datetime(2026, 12, 18, 17)
    clerks, assessors = ["Alba", "Björk", "Cole", "Dorsey", "Ekman"], ["Farah", "Gomez", "Hale", "Ito"]
    rows = []
    for number in range(count):
        time = at_work(start + (end - start) * ((number + rng.random()) / count))
        region = rng.choices(["North", "South", "East", "West"], [3, 3, 2, 2])[0]
        channel = rng.choices(["Web", "Phone", "Broker"], [5, 3, 2])[0]
        kind = rng.choices(["Water damage", "Theft", "Storm", "Glass"], [4, 2, 2, 3])[0]
        amount = round(rng.lognormvariate({"Water damage": 8.2, "Theft": 7.4, "Storm": 7.9, "Glass": 6.1}[kind], 0.7), 2)
        clerk, steps = rng.choice(clerks), []

        def step(name, days, who):
            nonlocal time
            time = at_work(time + dt.timedelta(days=days * rng.lognormvariate(0, 0.45), minutes=rng.randrange(60)))
            steps.append((name, time, who))

        step("Claim received", 0, "Web form" if channel == "Web" else clerk)
        step("Claim checked", 1.2, clerk)
        if rng.random() < (0.55 if channel == "Phone" else 0.12):
            step("Documents requested", 0.5, clerk)
            step("Documents received", 9, clerk)
        if amount >= 3000 or rng.random() < 0.08:
            step("Assessor ordered", 1, clerk)
            step("Damage assessed", 19 if region == "South" and time >= dt.datetime(2026, 9, 1) else 6, rng.choice(assessors))
        step("Claim decided", 2.5, clerk)
        slow = (time - steps[0][1]).days > 24
        if rng.random() < 0.16:
            step("Claim rejected", 0.3, clerk)
            if rng.random() < 0.3:
                step("Objection received", 8, clerk)
                step("Claim decided again", 6, clerk)
                step("Claim paid", 2, "Payment run")
        else:
            if rng.random() < (0.3 if slow else 0.04):
                step("Objection received", 6, clerk)
                step("Claim decided again", 6, clerk)
            step("Claim paid", 2, "Payment run")
        rows += [(f"CL-{26001 + number}", name, when, who, region, channel, kind, f"{amount:.2f}")
                 for name, when, who in steps if when <= end]
    rows.sort(key=lambda row: (row[2], row[0]))
    with open(PUBLIC / "sample-claims.csv", "w", newline="", encoding="utf-8") as file:
        out = csv.writer(file, lineterminator="\n")
        out.writerow(["Claim", "Step", "Time", "Done by", "Region", "Channel", "Kind of damage", "Amount"])
        out.writerows([row[0], row[1], row[2].strftime("%Y-%m-%d %H:%M"), *row[3:]] for row in rows)
    return len({row[0] for row in rows}), len(rows)


def shop(count=240):
    rng = random.Random(313)
    start, hours = dt.datetime(2026, 1, 5, 8), lambda value: dt.timedelta(hours=value)
    wait = lambda mean: hours(rng.lognormvariate(0, 0.6) * mean)
    events, objects = [], {}

    def thing(name, kind, **attributes):
        objects[name] = {"id": name, "type": kind, "relationships": [], "attributes": [
            {"name": key, "time": "1970-01-01T00:00:00Z", "value": value} for key, value in attributes.items()]}

    def event(kind, time, related):
        events.append({"id": "", "type": kind, "time": time.strftime("%Y-%m-%dT%H:%M:%SZ"), "attributes": [],
                       "relationships": [{"objectId": name, "qualifier": role} for name, role in related]})

    customers = [f"customer {number}" for number in range(1, 41)]
    for name in customers:
        thing(name, "customers", region=rng.choice(["North", "South", "West"]))
    item_count = package_count = invoice_count = 0
    for number in range(1, count + 1):
        time = start + hours(number * 8 + rng.random() * 10)
        order, channel, items = f"order {1000 + number}", rng.choices(["Web", "Phone"], [3, 1])[0], []
        for _ in range(rng.choices([1, 2, 3, 4], [3, 4, 2, 1])[0]):
            item_count += 1
            item, supplier = f"item {item_count}", rng.choice(["Kessler", "Brandt", "Orlov", "Tamm"])
            thing(item, "items", supplier=supplier, price=round(rng.lognormvariate(4, 0.8), 2))
            items.append((item, supplier))
        thing(order, "orders", channel=channel, price=round(sum(objects[item]["attributes"][1]["value"] for item, _ in items), 2))
        objects[order]["relationships"] = [{"objectId": item, "qualifier": "contains"} for item, _ in items]
        event("place order", time, [(order, "order"), (rng.choice(customers), "customer")] + [(item, "item") for item, _ in items])
        confirmed = time + wait(6)
        event("confirm order", confirmed, [(order, "order")])
        ready = []
        for item, supplier in items:
            picked = confirmed + wait(10)
            if rng.random() < (0.4 if supplier == "Kessler" else 0.04):
                event("item out of stock", picked, [(item, "item")])
                picked += wait(190)
            event("pick item", picked, [(item, "item")])
            ready.append((picked, item))
        ready.sort()
        last = time
        for group in [ready] if len(ready) < 3 or rng.random() < 0.5 else [ready[:2], ready[2:]]:
            package_count += 1
            package, carrier = f"package {package_count}", rng.choice(["Nordpost", "DHL", "GLS"])
            thing(package, "packages", carrier=carrier)
            inside = [(item, "item") for _, item in group]
            time = group[-1][0] + wait(4)
            event("pack items", time, [(package, "package"), (order, "order")] + inside)
            time += wait(16)
            event("send package", time, [(package, "package")] + inside)
            while rng.random() < (0.3 if carrier == "Nordpost" else 0.04):
                time += wait(30)
                event("failed delivery", time, [(package, "package")] + inside)
            time += wait(28)
            event("package delivered", time, [(package, "package")] + inside)
            last = max(last, time)
        if channel == "Web" or rng.random() > 0.3:
            invoice_count += 1
            invoice = f"invoice {invoice_count}"
            thing(invoice, "invoices")
            event("create invoice", confirmed + wait(20), [(order, "order"), (invoice, "invoice")])
            event("pay order", last + wait(90), [(order, "order"), (invoice, "invoice")])
    events.sort(key=lambda entry: entry["time"])
    for number, entry in enumerate(events, 1):
        entry["id"] = f"event {number}"
    used = {related["objectId"] for entry in events for related in entry["relationships"]}
    kinds = {"customers": ["region"], "orders": ["channel", "price"], "items": ["supplier", "price"],
             "packages": ["carrier"], "invoices": []}
    log = {
        "objectTypes": [{"name": kind, "attributes": [{"name": key, "type": "float" if key == "price" else "string"}
                                                      for key in keys]} for kind, keys in kinds.items()],
        "eventTypes": [{"name": kind, "attributes": []} for kind in sorted({entry["type"] for entry in events})],
        "objects": [entry for name, entry in objects.items() if name in used],
        "events": events,
    }
    (PUBLIC / "sample-shop.json").write_text(json.dumps(log, separators=(",", ":")) + "\n", encoding="utf-8")
    return len(events), len(log["objects"])


if __name__ == "__main__":
    print("sample-claims.csv: %d claims, %d steps" % claims())
    print("sample-shop.json: %d events, %d objects" % shop())

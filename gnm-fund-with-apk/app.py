import base64, hashlib, io, json, os, re, secrets, time, uuid
from datetime import datetime
from urllib.parse import unquote
from cryptography.fernet import Fernet, InvalidToken, MultiFernet
from flask import Flask, jsonify, request, send_file

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 20 * 1024 * 1024
PIN = os.environ.get("MF_PIN", "arjunabhimanyu18krishna")  # change this, or set the MF_PIN environment variable
SEC_PIN = os.environ.get("MF_SEC_PIN", "arjunabhimanyu18krishna")  # separate PIN for pages 3 and 4 (saved passwords); change it or set MF_SEC_PIN
TOKENS = set()
SEC_TOKENS = set()  # sessions unlocked with the separate pages 3 and 4 PIN
BASE = os.path.dirname(os.path.abspath(__file__))
DATA = os.environ.get("MF_DATA_DIR", BASE)  # the Android app points this at its private folder
DB = os.path.join(DATA, "data.json")
VAULT = os.path.join(DATA, "vault")  # encrypted PDFs live here

SAMPLE = []  # starts empty; import your PDF or add rows with the form


def load():
    if not os.path.exists(DB):
        rows = [dict(r, id=uuid.uuid4().hex) for r in SAMPLE]
        save(rows)
        return rows
    with open(DB, encoding="utf-8") as f:
        return json.load(f)


def save(rows):
    with open(DB, "w", encoding="utf-8") as f:
        json.dump(rows, f, indent=2)


def market_value(units, nav, fallback=0.0):
    """Market Value (INR) = Closing Unit Balance x Price (NAV)."""
    units, nav = float(units or 0), float(nav or 0)
    return round(units * nav, 2) if units and nav else float(fallback or 0)


def prepared(rows):
    # "As on" date of each uploaded statement, so two PDFs are compared as statements, not by NAV date
    as_on = {d["id"]: "-".join(reversed(d.get("as_on", "").split("-"))) for d in load_docs()}
    out = []
    for r in rows:
        # a statement's total line ("5 Schemes", "Total") is not a fund: counting it doubles every figure
        if re.match(r"\s*(\d+\s+schemes?|(grand\s+)?total)\s*$", str(r.get("scheme", "")), re.I):
            continue
        r = dict(r)
        if r.get("doc"):
            r["stmt"] = as_on.get(r["doc"], "") + "|" + r["doc"]
        r["nav"] = float(r.get("nav") or 0)
        r["market_value"] = market_value(r.get("units"), r["nav"], r.get("market_value"))
        # Profit/Loss = Market Value - Cost
        r["profit_loss"] = round(float(r["market_value"]) - float(r["cost"]), 2)
        out.append(r)
    out.sort(key=lambda r: r["scheme"].lower())  # always alphabetical by scheme name
    return out


def money(x):
    return f"{abs(x):,.2f}"


def latest_rows(rows, skip_dupes=False):
    """Rows of the most recent uploaded statement (by its "As on" date, then upload time), plus funds added by hand.
    Older statements are earlier snapshots of the same holdings, so adding them in would double the portfolio.
    With skip_dupes, a hand-added fund is left out when the latest statement already holds the same folio + scheme."""
    docs = {d["id"]: d for d in load_docs()}
    def when(doc):
        d = docs.get(doc, {})
        return ("-".join(reversed((d.get("as_on") or "").split("-"))), d.get("uploaded") or "")
    ids = {r["doc"] for r in rows if r.get("doc")}
    if not ids:
        return rows
    newest = max(ids, key=when)
    key = lambda r: (str(r.get("folio", "")).strip(), str(r.get("scheme", "")).strip().lower())
    in_stmt = {key(r) for r in rows if r.get("doc") == newest}
    return [r for r in rows if r.get("doc") == newest or (not r.get("doc") and not (skip_dupes and key(r) in in_stmt))]


def counted(rows):
    """A fund added by hand on several dates counts once: only its latest date (lots on that date all count)."""
    key = lambda r: (str(r.get("folio", "")).strip(), str(r.get("scheme", "")).strip().lower())
    last = {}
    for r in rows:
        if not r.get("doc"):
            last[key(r)] = max(last.get(key(r), ""), r.get("date", ""))
    return [r for r in rows if r.get("doc") or r.get("date", "") == last[key(r)]]


def summary(rows, split=True):
    if not rows:
        return {"rows": [], "cost": 0, "market_value": 0, "profit_loss": 0, "gain": 0, "loss": 0, "count": 0}
    all_rows = rows = counted(rows)
    if split:  # headline totals: latest statement only; each statement's own totals stay in by_doc
        rows = latest_rows(rows)
        alt = latest_rows(all_rows, skip_dupes=True)  # the user can switch to this in the page
    cost = sum(float(r["cost"]) for r in rows)
    mv = sum(float(r["market_value"]) for r in rows)
    pl = round(mv - cost, 2)
    gain = round(sum(r["profit_loss"] for r in rows if r["profit_loss"] > 0), 2)
    loss = round(-sum(r["profit_loss"] for r in rows if r["profit_loss"] < 0), 2)
    best = max(rows, key=lambda r: r["profit_loss"])
    worst = min(rows, key=lambda r: r["profit_loss"])
    pct = (pl / cost * 100) if cost else 0
    word = "profit" if pl >= 0 else "loss"
    lines = [
        {"label": "Funds tracked", "fund": "", "amount": str(len(rows)), "tone": ""},
        {"label": "Total invested", "fund": "", "amount": f"Rs {money(cost)}", "tone": ""},
        {"label": "Current market value", "fund": "", "amount": f"Rs {money(mv)}", "tone": ""},
        {"label": f"Overall {word}", "fund": "", "amount": f"Rs {money(pl)} ({abs(pct):.2f}%)", "tone": "gain" if pl >= 0 else "loss"},
    ]
    if best["profit_loss"] > 0:
        lines.append({"label": "Best performer", "fund": best["scheme"], "amount": f"Rs {money(best['profit_loss'])} profit", "tone": "gain"})
    if worst["profit_loss"] < 0:
        lines.append({"label": "Weakest performer", "fund": worst["scheme"], "amount": f"Rs {money(worst['profit_loss'])} loss", "tone": "loss"})
    lines.append({"label": "Total gains", "fund": "", "amount": f"Rs {money(gain)}", "tone": "gain"})
    lines.append({"label": "Total losses", "fund": "", "amount": f"Rs {money(loss)}", "tone": "loss"})
    out = {"rows": lines, "cost": cost, "market_value": mv, "profit_loss": pl, "gain": gain, "loss": loss, "count": len(rows)}
    if split:  # same totals with hand-added duplicates of the latest statement left out (a page option)
        c2 = sum(float(r["cost"]) for r in alt); m2 = sum(float(r["market_value"]) for r in alt)
        out["dedupe"] = {"cost": c2, "market_value": m2, "profit_loss": round(m2 - c2, 2), "count": len(alt)}
    if split:  # the same summary for each uploaded PDF on its own (funds added by hand are under "")
        out["by_doc"] = {k: summary([r for r in all_rows if (r.get("doc") or "") == k], split=False) for k in {(r.get("doc") or "") for r in all_rows}}
    return out


@app.route("/api/funds", methods=["GET"])
def get_funds():
    rows = prepared(load())
    return jsonify({"funds": rows, "summary": summary(rows), "as_on": current_as_on()})


@app.route("/api/funds", methods=["POST"])
def add_fund():
    d = request.get_json(force=True)
    try:
        row = {
            "id": uuid.uuid4().hex,
            "date": str(d["date"]),
            "scheme": str(d["scheme"]).strip(),
            "cost": float(d["cost"]),
            "market_value": 0.0,
            "folio": str(d["folio"]).strip(),
            "nav": float(d.get("nav") or 0),
            "units": float(d.get("units") or 0),
        }
        row["market_value"] = market_value(row["units"], row["nav"], d.get("market_value") or row["cost"])
        if not row["scheme"]:
            raise ValueError
    except (KeyError, ValueError, TypeError):
        return jsonify({"error": "Fill in every field with valid values."}), 400
    rows = load()
    rows.append(row)
    save(rows)
    return get_funds()


@app.route("/api/funds/<fid>", methods=["DELETE"])
def delete_fund(fid):
    save([r for r in load() if r["id"] != fid])
    return get_funds()


# ---- page 2: expenditure ledger (Sl. No., Date, Name & details, Credit, Debit, Balance) ----
TXN_DB = os.path.join(DATA, "transactions.json")


SAMPLE_TXNS = [  # shown on a fresh install so page 2 has examples; removed automatically when you add or import real entries
    ("2026-11-28", "Acme Technologies Pvt Ltd - Salary for November", 92500.00, 0),
    ("2026-11-29", "Mr. Ramesh Iyer - House rent (NEFT)", 0, 24000.00),
    ("2026-11-30", "Zerodha Coin - Mutual fund SIP (auto debit)", 0, 10000.00),
    ("2026-12-01", "BESCOM - Electricity bill (UPI)", 0, 1846.00),
    ("2026-12-02", "Swiggy - Food order (UPI)", 0, 486.50),
    ("2026-12-03", "Airtel - Postpaid mobile bill", 0, 749.00),
    ("2026-12-05", "Priya Nair - Money received (PhonePe)", 3500.00, 0),
    ("2026-12-07", "Amazon India - Online shopping (Debit card)", 0, 2799.00),
    ("2026-12-09", "Reliance Smart - Groceries (POS)", 0, 3162.75),
    ("2026-12-11", "HDFC Bank - ATM cash withdrawal", 0, 5000.00),
    ("2026-12-14", "LIC of India - Premium (ECS)", 0, 6200.00),
    ("2026-12-16", "R. Mehta - Freelance design payment (IMPS)", 18000.00, 0),
    ("2026-12-18", "Bank - Savings account interest credit", 412.60, 0),
]


def load_txns():
    if not os.path.exists(TXN_DB):
        rows = [{"id": uuid.uuid4().hex, "seq": i + 1, "date": d, "name": n, "credit": c, "debit": dr, "sample": True}
                for i, (d, n, c, dr) in enumerate(SAMPLE_TXNS)]
        save_txns(rows)
        return rows
    with open(TXN_DB, encoding="utf-8") as f:
        return json.load(f)


def save_txns(rows):
    with open(TXN_DB, "w", encoding="utf-8") as f:
        json.dump(rows, f, indent=2)


INVEST_WORDS = re.compile(r"(sbismsmf|hdfcc?mf|utimf|axismf|axis ?mut|sundaram ?mutual|franklin ?templeton|dspblackro|hdfcmutual|geojit|edelweiss|nse ?indi)|\b(sips?|mutual ?funds?|mf|zerodha|groww|kuvera|upstox|angel ?one|paytm money|nps|ppf|rd|fd|fixed deposit|recurring deposit|demat|invest\w*|indian clearing|iccl|bse star|cams|kfin\w*|motilal|parag parikh|ppfas|mirae|nippon)\b", re.I)


def kind_of(r):
    """house, investment or income. A choice made by hand wins over the words in the name."""
    if r.get("cat"):
        return r["cat"]
    if re.fullmatch(r"(?i)opening balance", r["name"]):
        return "income"
    if INVEST_WORDS.search(r["name"]):
        return "investment"
    return "house" if float(r["debit"]) > 0 else "income"


@app.route("/api/investments/bank")
def bank_investments():
    d = txns_payload(True)
    items = [r for r in d["txns"] if r["kind"] == "investment" and not r["dup"]]
    flows = {}  # for a picked person: {(month, bank): money received and withdrawn, as on the statement}
    for r in d["txns"] if d["holder"] else []:
        if not r["dup"]:
            f = flows.setdefault((r["date"][:7], r.get("acct_bank") or "Other"), [0.0, 0.0])
            f[0] += float(r["credit"])
            f[1] += float(r["debit"])
    flows = [{"month": m, "bank": b, "received": round(c, 2), "withdrawn": round(w, 2)} for (m, b), (c, w) in sorted(flows.items())]
    return jsonify({"items": items[::-1], "holder": d["holder"], "holders": d["holders"], "flows": flows})


@app.route("/api/txns/<tid>/kind", methods=["POST"])
def set_kind(tid):
    kind = (request.get_json(silent=True) or {}).get("kind")
    rows = load_txns()
    row = next((r for r in rows if r["id"] == tid), None)
    if not row or kind not in ("house", "investment"):
        return jsonify({"error": "Could not change this entry."}), 400
    row["cat"] = "income" if kind == "house" and float(row["debit"]) <= 0 else kind
    save_txns(rows)
    return jsonify(txns_payload())


@app.route("/api/investments/bank/<tid>", methods=["POST"])
def move_to_house(tid):
    rows = load_txns()
    row = next((r for r in rows if r["id"] == tid), None)
    if not row:
        return jsonify({"error": "That entry no longer exists."}), 404
    row["cat"] = "house" if float(row["debit"]) > 0 else "income"
    save_txns(rows)
    return bank_investments()


# Bank statements cut names short ("UPI/DR/<ref>/GORLE SH/..."); Google Pay statements give them in full.
SHORT_PAYEE = re.compile(r"(?:UPI|\bI)/(?:DR|CR)/(\d{12})/([^/]+)/", re.I)
FULL_PAYEE = re.compile(r"^UPI (?:Paid to|Received from) (.+?)(?: - [^-]*)? - Ref (\d{12})$")


def payee_lookup(rows):
    """Returns a function that gives the full name for a shortened bank entry, or None if it is not known."""
    by_ref, names = {}, {}
    for r in rows:
        if m := FULL_PAYEE.match(r["name"]):
            full, ref = m.group(1).strip(), m.group(2)
        elif r.get("payee") and (m := SHORT_PAYEE.search(r["name"])):
            full, ref = r["payee"], m.group(1)
        else:
            continue
        if "/" not in full:
            by_ref[ref] = names[full.lower()] = full
    squash = lambda t: re.sub(r"\W", "", t).lower()

    def find(name):
        m = SHORT_PAYEE.search(name)
        if not m:
            return None
        short = squash(m.group(2))
        if m.group(1) in by_ref:  # the very same payment
            return by_ref[m.group(1)]
        hits = [f for f in names.values() if squash(f).startswith(short)] if len(short) >= 6 else []
        return hits[0] if len(hits) == 1 else None  # two people could fit: leave it as it is

    return find


# ---- whose account: each statement's entries are filed under the holder named in it ----
def person(name):
    """"Mr. GORLE  NARSIMHA MURTY" -> "Gorle Narsimha Murty", so different spellings of capitals are one person."""
    return " ".join(HONORIFIC.sub("", str(name or "").strip()).split()).title()


def chosen_holder():
    """The person picked at the top of page 2 ("" = all accounts)."""
    return person(unquote(request.headers.get("X-Holder", "")))


def same_person(row, holder):
    """Entries with no name (typed earlier, or Google Pay) can match anyone; two different names never match."""
    theirs = person(row.get("acct_holder"))
    return not theirs or not holder or theirs == holder


def txns_payload(everything=False, holder=None):
    holder = chosen_holder() if holder is None else holder
    stored = load_txns()
    holders = sorted({person(r.get("acct_holder")) for r in stored} - {""})
    if holder not in holders:  # that person's entries were deleted: show everything
        holder = ""
    rows = [dict(r) for r in stored if r["name"].strip().lower() != "opening balance"
            and (not holder or person(r.get("acct_holder")) == holder)]
    if not everything:  # investments have their own page
        rows = [r for r in rows if kind_of(r) != "investment"]
    rows.sort(key=lambda r: (r["date"], r.get("seq", 0)))  # oldest first, like a bank statement
    bal, seen = 0.0, {}
    find = payee_lookup(load_txns())
    for r in rows:
        if full := find(r["name"]):  # shown in full; the saved entry is not changed
            r["name"] = SHORT_PAYEE.sub(lambda m: m.group(0)[:m.start(2) - m.start()] + full + "/", r["name"], count=1)
        # the same transaction entered twice is the same money: count it once.
        # "Same" = same date and amounts, plus the same UPI reference number, or failing that the same name.
        ref = re.search(r"(?<!\d)\d{12}(?!\d)", r["name"])
        key = (r["date"], round(float(r["credit"]), 2), round(float(r["debit"]), 2),
               ref.group() if ref else " ".join(r["name"].lower().split()))
        who = person(r.get("acct_holder"))
        r["dup"] = any(same_person(r, other) for other in seen.get(key, ()))
        r["kind"] = kind_of(r)
        seen.setdefault(key, set()).add(who)
        if not r["dup"]:
            bal = round(bal + float(r["credit"]) - float(r["debit"]), 2)
        r["balance"] = bal
    credit = round(sum(float(r["credit"]) for r in rows if not r["dup"]), 2)
    debit = round(sum(float(r["debit"]) for r in rows if not r["dup"]), 2)
    return {"txns": rows, "summary": {"credit": credit, "debit": debit, "balance": round(credit - debit, 2)},
            "as_on": rows[-1]["date"] if rows else "",
            "holder": holder, "holders": holders}


# ---- bank statement import (page 2) ----
AMT = re.compile(r"^\(?-?\d[\d,]*\.\d{2}\)?(?:Cr|Dr|CR|DR|cr|dr)?$")
MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split()
DATE_FORMS = ("%d/%m/%Y", "%d-%m-%Y", "%d.%m.%Y", "%d/%m/%y", "%d-%m-%y", "%d.%m.%y", "%Y-%m-%d", "%d-%b-%Y", "%d-%b-%y", "%d %b %Y", "%d %b %y")
SKIP_LINE = re.compile(r"page\s*\d|statement of|statement period|registered office|computer generated|closing balance|total\b|"
                       r"narration|particulars|withdrawal|deposit|chq|cheque no|value dt|opening balance|brought forward|b/f|carried forward|"
                       r"account (?:no|number)|customer|ifsc|branch|call us|www\.", re.I)


def amount(tok):
    """'1,234.50' -> 1234.5, '(120.00)' or '120.00Dr' -> -120.0"""
    neg = tok.startswith("(") or tok.startswith("-") or tok.lower().endswith("dr")
    v = float(re.sub(r"[^\d.]", "", tok))
    return -v if neg else v


def lead_date(tokens):
    """Reads a date at the start of a line; returns (iso_date, tokens_used) or (None, 0)."""
    for n in (1, 3, 2):
        if len(tokens) < n:
            continue
        s = " ".join(tokens[:n])
        if n > 1 and not (tokens[1][:3].lower() in MONTHS):
            continue
        for f in DATE_FORMS:
            try:
                d = datetime.strptime(s.title() if "%b" in f else s, f)
                if 2000 <= d.year <= 2100:
                    return d.strftime("%Y-%m-%d"), n
            except ValueError:
                pass
    return None, 0


def bank_lines(pages):
    out = []
    for words in pages:
        lines = []
        for w in sorted(words, key=lambda w: (w["top"], w["x0"])):
            if lines and abs(w["top"] - lines[-1][0]) <= 3:
                lines[-1][1].append(w)
            else:
                lines.append([w["top"], [w]])
        for _, ws in lines:
            out.append(sorted(ws, key=lambda w: w["x0"]))
    return out


GP_BANKS = {"State Bank of India": "SBI", "IDBI Bank": "IDBI", "ICICI Bank": "ICICI", "Bank of Baroda": "BoB",
            "Central Bank of India": "Central Bank", "Bank of India": "BOI"}


def parse_gpay(lines):
    """Google Pay / UPI app statements have no Balance column: each entry is a date line ('03 Jun, 2026  Paid to X  Rs50,000'),
    then the time and UPI Transaction ID, then the bank. Paid = expended, Received = earned. Self transfers between your
    own accounts are skipped, exactly as Google Pay leaves them out of its own totals."""
    rows, cur = [], None

    def done():
        if cur and cur.get("uid") and cur["kind"] != "self":
            bank = cur.get("bank", "")
            for k, v in GP_BANKS.items():
                if bank.startswith(k):
                    bank = v + bank[len(k):]
                    break
            verb = "Paid to" if cur["kind"] == "paid" else "Received from"
            name = f"UPI {verb} {cur['who']}" + (f" - {bank}" if bank else "") + f" - Ref {cur['uid']}"
            paid = cur["kind"] == "paid"
            rows.append({"date": cur["date"], "time": cur["time"], "name": name,
                         "credit": 0.0 if paid else cur["amt"], "debit": cur["amt"] if paid else 0.0})

    for ws in lines:
        t = [w["text"] for w in ws]
        if len(t) >= 6 and t[0].isdigit() and t[2].isdigit() and t[1].rstrip(",")[:3].lower() in MONTHS and t[-1].startswith("\u20b9"):
            try:
                date = datetime.strptime(f"{t[0]} {t[1].rstrip(',')[:3].title()} {t[2]}", "%d %b %Y").strftime("%Y-%m-%d")
                amt = float(re.sub(r"[^\d.]", "", t[-1]))
            except ValueError:
                continue
            body = " ".join(t[3:-1])
            m = re.match(r"(Paid to|Received from|Self transfer to)\s+(.*)", body)
            if not m:
                continue
            done()
            cur = {"date": date, "amt": amt, "time": "", "who": m.group(2).strip(),
                   "kind": {"Paid to": "paid", "Received from": "received"}.get(m.group(1), "self")}
        elif cur:
            text = " ".join(t)
            if re.match(r"\d{1,2}:\d{2} [AP]M", text) and not cur["time"]:
                cur["time"] = text[:8]
            u = re.search(r"UPI Transaction ID:\s*(\d+)", text)
            if u:
                cur["uid"] = u.group(1)
            elif cur.get("uid") and "bank" not in cur and re.match(r"Paid (?:by|to) ", text):
                cur["bank"] = re.sub(r"^Paid (?:by|to) ", "", text).strip()
    done()
    # same day: keep the order of the time shown on the statement (oldest first)
    rows.sort(key=lambda r: (r["date"], datetime.strptime(r["time"], "%I:%M %p") if r["time"] else datetime.min))
    for r in rows:
        r.pop("time")
    return rows


GPAY = {"is": False, "date": ""}  # set by parse_bank: was the last PDF a Google Pay statement, and its end date (dd-mm-yyyy)


def gpay_end_date(lines, rows):
    """End of the statement period printed at the top of a Google Pay statement ("01 June, 2026 - 30 November, 2026"),
    else the date of the latest entry, as dd-mm-yyyy."""
    head = " ".join(" ".join(w["text"] for w in ws) for ws in lines[:40])
    m = re.search(r"(\d{1,2}\s+[A-Za-z]{3,9},?\s+\d{4})\s*(?:-|\u2013|\u2014|to)\s*(\d{1,2}\s+[A-Za-z]{3,9},?\s+\d{4})", head)
    if m:
        return norm_date(m.group(2))
    last = max((r["date"] for r in rows if r.get("date")), default="")
    return "-".join(reversed(last.split("-"))) if re.fullmatch(r"\d{4}-\d{2}-\d{2}", last) else ""


def dmy(iso):
    """2026-11-30 -> 30-11-2026 (anything else is returned unchanged)."""
    return "-".join(reversed(iso.split("-"))) if re.fullmatch(r"\d{4}-\d{2}-\d{2}", iso or "") else (iso or "")


def ledger_pdf_name(date):
    return f"gpay_statements_{date or datetime.now().strftime('%d-%m-%Y')}.pdf"


def table_rows(data_rows):
    """Rows of a table with Date, Details, Debit, Credit and Balance headings (bank PDF table or Excel sheet)."""
    cols, out, opening = {}, [], None
    for cells in data_rows:
        text = [" ".join(str(c or "").split()) for c in cells]
        head = {}
        for i, t in enumerate(x.lower() for x in text):
            for key, words in (("date", ("value date", "txn date", "date")), ("name", ("details", "narration", "description", "particulars")),
                               ("debit", ("debit", "withdrawal")), ("credit", ("credit", "deposit")), ("bal", ("balance",)), ("cat", ("category",))):
                if key not in head and any(w in t for w in words):
                    head[key] = i
        if {"date", "name", "debit", "credit"} <= head.keys():
            cols = head
            continue
        # SBI's headings are not readable text: value date, post date, details, reference, debit, credit, balance
        if not cols and len(cells) == 7 and lead_date(text[0].split())[0] and lead_date(text[1].split())[0]:
            cols = {"date": 0, "name": 2, "debit": 4, "credit": 5, "bal": 6}
        if not cols or len(cells) <= max(cols.values()):
            continue
        d = cells[cols["date"]]
        date = d.strftime("%Y-%m-%d") if hasattr(d, "strftime") else lead_date(text[cols["date"]].split())[0]
        if not date:
            continue
        def money(key):
            v = cells[cols[key]] if key in cols else None
            if isinstance(v, (int, float)):
                return float(v)
            v = re.sub(r"[^\d.]", "", str(v or ""))
            return float(v) if v.strip(".") else 0.0
        row = {"date": date, "name": text[cols["name"]] or "Transaction", "debit": money("debit"), "credit": money("credit")}
        if not (row["debit"] or row["credit"]):
            continue
        if opening is None and "bal" in cols:
            opening = round(money("bal") - row["credit"] + row["debit"], 2)
        if "cat" in cols and text[cols["cat"]].lower() in ("mutual fund", "investments", "investment"):
            row["cat"] = "investment"
        out.append(row)
    return out, (opening or 0.0)


def parse_xlsx(stream, password=None):
    from openpyxl import load_workbook
    book = load_workbook(stream, read_only=True, data_only=True)
    for sheet in book.worksheets:
        rows, opening = table_rows(list(r) for r in sheet.iter_rows(values_only=True))
        if rows:
            return rows, opening
    return [], 0.0


def pdf_tables(data, password=None):
    """Statements with ruled tables (such as SBI) are read cell by cell, so names never run into each other."""
    try:
        import pdfplumber
    except ImportError:
        return [], 0.0
    with pdfplumber.open(io.BytesIO(data), password=password or "") as pdf:
        return table_rows(row for page in pdf.pages for table in page.extract_tables() for row in table)


IFSC_BANKS = {"SBIN": "SBI", "BKID": "BOI", "IBKL": "IDBI", "HDFC": "HDFC", "ICIC": "ICICI", "UTIB": "AXIS",
              "PUNB": "PNB", "BARB": "BOB", "CNRB": "CANARA", "UBIN": "UBI", "KKBK": "KOTAK"}
HOLDER_LABEL = re.compile(r"(?:account\s*(?:holder'?s?\s*)?name|customer\s*name|account\s*holder|name\s*of\s*(?:the\s*)?(?:customer|account\s*holder)|^name)\s*[:\-]+\s*(.+)", re.I)
HONORIFIC = re.compile(r"^(?:(?:mr|mrs|ms|miss|shri|smt|sri|dr)\b\.?\s*)+", re.I)


def account_of(stream, password=None):
    """Reads whose account a bank statement is for: (short bank name, holder name), taken from its heading."""
    data = stream.read()
    if data[:2] == b"PK":
        from openpyxl import load_workbook
        sheet = load_workbook(io.BytesIO(data), read_only=True, data_only=True).worksheets[0]
        lines = [" ".join(str(c) for c in row if c is not None) for row in sheet.iter_rows(max_row=30, values_only=True)]
    else:
        import pdfplumber
        with pdfplumber.open(io.BytesIO(data), password=password or "") as pdf:
            lines = (pdf.pages[0].extract_text() or "").split("\n")[:40]
    head = "\n".join(lines)
    code = re.search(r"IFSC?\b[^\n]{0,20}?\b([A-Z]{4})0[A-Z0-9]{6}\b", head)
    bank = IFSC_BANKS.get(code.group(1), "") if code else ""
    if not bank:
        bank = next((short for long, short in (("state bank of india", "SBI"), ("idbi bank", "IDBI"), ("bank of india", "BOI"))
                     if re.search(r"\b" + long + r"\b", head, re.I)), "")
    found = [m.group(1) for line in lines if (m := HOLDER_LABEL.search(line.strip()))]
    found += [line.strip() for line in lines if HONORIFIC.match(line.strip())]
    for text in found:
        # the name ends where the next label or a number begins
        text = re.split(r"\s{2,}|\d|:|\b(?:account|a/c|address|branch|cif|ifsc?|date|customer)\b", HONORIFIC.sub("", text.strip()), flags=re.I)[0]
        if len(name := " ".join(re.findall(r"[A-Za-z]+", text))) > 2:
            return bank, name
    return bank, ""


def parse_bank(stream, password=None):
    """Reads a bank statement PDF: Date, narration, amount(s) and a running Balance. Credit or debit is decided
    from how the balance moved, so it works for statements with one or two amount columns."""
    data = stream.read()
    if data[:2] == b"PK":  # an Excel workbook
        GPAY.update({"is": False, "date": ""})
        return parse_xlsx(io.BytesIO(data))
    lines = bank_lines(pdf_words(io.BytesIO(data), password))
    gpay = parse_gpay(lines)  # Google Pay / UPI statements have no Balance column
    GPAY.update({"is": bool(gpay), "date": gpay_end_date(lines, gpay) if gpay else ""})
    if gpay:
        return gpay, 0.0
    try:
        ruled = pdf_tables(data, password)
    except Exception:
        ruled = ([], 0.0)
    dated = sum(1 for ws in lines if lead_date([w["text"] for w in ws])[0])
    if ruled[0] and len(ruled[0]) >= dated * 0.8:  # otherwise the tables missed entries: read line by line
        return ruled
    cols = {}  # x position of the Debit / Credit headings, used only when the balance cannot decide
    for ws in lines:
        t = " ".join(w["text"].lower() for w in ws)
        if "balance" in t and any(k in t for k in ("withdraw", "debit", "deposit", "credit")):
            for w in ws:
                k = w["text"].lower()
                if k.startswith(("withdraw", "debit", "dr")):
                    cols["debit"] = (w["x0"] + w["x1"]) / 2
                elif k.startswith(("deposit", "credit", "cr")):
                    cols["credit"] = (w["x0"] + w["x1"]) / 2
    raw, opening = [], None
    for ws in lines:
        toks = [w["text"] for w in ws]
        date, used = lead_date(toks)
        text = " ".join(toks).lower()
        if not date:
            nums = [w for w in ws if AMT.match(w["text"])]
            if re.search(r"opening balance|brought forward|b/f", text) and nums and opening is None:
                opening = amount(nums[-1]["text"])
            elif raw and not nums and not SKIP_LINE.search(text) and len(raw[-1]["name"]) < 160:
                raw[-1]["name"] += " " + " ".join(toks)  # wrapped narration
            continue
        rest = ws[used:]
        nums = [w for w in rest if AMT.match(w["text"])]
        if len(nums) < 2:
            continue
        bal, amt = nums[-1], nums[-2]
        words = [w["text"] for w in rest if not AMT.match(w["text"])]
        if words and lead_date(words)[0]:  # drop the value date column
            words = words[lead_date(words)[1]:]
        raw.append({"date": date, "name": " ".join(words), "amt": abs(amount(amt["text"])), "bal": amount(bal["text"]),
                    "x": (amt["x0"] + amt["x1"]) / 2, "tag": amt["text"][-2:].lower()})
    if len(raw) > 1:  # some banks list the newest entry first
        ok = lambda a, b: abs(abs(a["bal"] - b["bal"]) - b["amt"]) < 0.011
        fwd = sum(ok(raw[i - 1], raw[i]) for i in range(1, len(raw)))
        rev = sum(ok(raw[i], raw[i - 1]) for i in range(1, len(raw)))
        if rev > fwd:
            raw.reverse()
    rows, prev = [], opening
    for r in raw:
        credit = debit = 0.0
        if prev is not None and abs((r["bal"] - prev) - r["amt"]) < 0.011:
            credit = r["amt"]
        elif prev is not None and abs((r["bal"] - prev) + r["amt"]) < 0.011:
            debit = r["amt"]
        elif cols and "debit" in cols and "credit" in cols:
            near_debit = abs(r["x"] - cols["debit"]) < abs(r["x"] - cols["credit"])
            debit, credit = (r["amt"], 0.0) if near_debit else (0.0, r["amt"])
        else:
            kw = re.search(r"\b(cr|credit|deposit|salary|refund|interest|received|neft cr|imps cr|upi cr)\b", r["name"], re.I)
            credit, debit = (r["amt"], 0.0) if kw else (0.0, r["amt"])
        if prev is None:  # work out the opening balance from the first row
            opening = round(r["bal"] - credit + debit, 2)
        prev = r["bal"]
        rows.append({"date": r["date"], "name": re.sub(r"\s+", " ", r["name"]).strip() or "Transaction",
                     "credit": credit, "debit": debit})
    return rows, (opening or 0.0)


@app.route("/api/txns/upload", methods=["POST"])
def upload_txns():
    if not authed():
        return jsonify(LOCKED[0]), 403
    f = request.files.get("pdf")
    if not f:
        return jsonify({"error": "Choose a PDF file."}), 400
    if (e := limit_error(True)):
        return e
    data = f.read()
    try:
        (parsed, _), remembered = parse_with_passwords(parse_bank, data, request.form.get("password") or None)
    except Exception as e:
        if "password" in (type(e).__name__ + repr(e)).lower():
            return jsonify({"error": "This PDF is password-protected. Enter the correct PDF password."}), 400
        return jsonify({"error": "Could not read this PDF."}), 400
    if not parsed:
        return jsonify({"error": "No transactions found. Bank statements need a Date, the details, an amount and a Balance column. Google Pay statements are also supported."}), 400
    acct = {}
    holder = chosen_holder()  # used when the file itself carries no name
    if not GPAY["is"]:
        try:
            (bank, holder), _ = parse_with_passwords(account_of, data, request.form.get("password") or None)
            holder = person(holder) or chosen_holder()
            if bank:
                acct["acct_bank"] = bank
        except Exception:
            app.logger.warning("Could not read the account holder from this statement.")
    if holder:
        acct["acct_holder"] = holder
    existing = [r for r in load_txns() if not r.get("sample")]  # importing real data replaces the examples
    # the same money read earlier with a jumbled or different name: the new copy replaces it
    fresh = {}
    for r in parsed:
        k = (r["date"], round(r["credit"], 2), round(r["debit"], 2))
        fresh[k] = fresh.get(k, 0) + 1
    names = {(r["date"], r["name"]) for r in parsed}
    kept = []
    for r in existing:
        k = (r["date"], round(float(r["credit"]), 2), round(float(r["debit"]), 2))
        if r.get("doc") and same_person(r, holder) and fresh.get(k):
            fresh[k] -= 1
            if (r["date"], r["name"]) not in names:
                continue
        kept.append(r)
    existing = kept
    seen = {}
    for r in (x for x in existing if same_person(x, holder)):  # the other person's entries are never "already there"
        k = (r["date"], r["name"], round(float(r["credit"]), 2), round(float(r["debit"]), 2))
        seen[k] = seen.get(k, 0) + 1
    doc_id = uuid.uuid4().hex
    seq = max([r.get("seq", 0) for r in existing] + [0])
    new = []
    skipped = 0
    for r in parsed:
        k = (r["date"], r["name"], round(r["credit"], 2), round(r["debit"], 2))
        if seen.get(k):
            if r.get("cat"):  # already in the ledger: still take the Excel sheet's category
                for old in existing:
                    if (old["date"], old["name"]) == (r["date"], r["name"]) and same_person(old, holder):
                        old.setdefault("cat", r["cat"])
            for old in existing:  # uploaded again: note whose account these belong to
                if (old["date"], old["name"]) == (r["date"], r["name"]) and same_person(old, holder):
                    old.update(acct)
            seen[k] -= 1
            skipped += 1
            continue
        seq += 1
        new.append({"id": uuid.uuid4().hex, "seq": seq, "doc": doc_id, **r, **acct})
    os.makedirs(VAULT, exist_ok=True)
    with open(os.path.join(VAULT, doc_id + ".enc"), "wb") as out:
        out.write(box().encrypt(data))  # the original PDF is stored encrypted
    docs = load_docs()
    name = ledger_pdf_name(GPAY["date"] if GPAY["is"] and GPAY["date"] else dmy(max((r["date"] for r in parsed), default="")))
    if data[:2] == b"PK":
        name = f"excel_statement_{dmy(max(r['date'] for r in parsed))}.xlsx"
    docs.append({"id": doc_id, "name": name, "kind": "bank",
                 "uploaded": datetime.now().strftime("%Y-%m-%d %H:%M"), "rows": len(parsed) - skipped, "as_on": ""})
    save_docs(docs)
    find = payee_lookup(load_txns() + parsed)  # before older copies are replaced, so no full name is lost
    for r in existing + new:
        if full := find(r["name"]):
            r["payee"] = full
    save_txns(existing + new)
    return jsonify(dict(txns_payload(holder=holder), imported=len(parsed) - skipped, skipped=skipped, remembered=remembered))


@app.route("/api/txns", methods=["GET"])
def get_txns():
    return jsonify(txns_payload())


@app.route("/api/txns", methods=["POST"])
def add_txn():
    d = request.get_json(force=True)
    try:
        credit = float(d.get("credit") or 0)
        debit = float(d.get("debit") or 0)
        rows = [r for r in load_txns() if not r.get("sample")]  # the first real entry replaces the examples
        row = {"id": uuid.uuid4().hex, "seq": max([r.get("seq", 0) for r in rows] + [0]) + 1,
               "date": str(d["date"]), "name": str(d["name"]).strip(), "credit": credit, "debit": debit}
        if chosen_holder():
            row["acct_holder"] = chosen_holder()
        if not row["name"] or credit < 0 or debit < 0 or (credit == 0 and debit == 0):
            raise ValueError
        datetime.strptime(row["date"], "%Y-%m-%d")
    except (KeyError, ValueError, TypeError):
        return jsonify({"error": "Enter a date, a name and an earned or expended amount."}), 400
    rows.append(row)
    save_txns(rows)
    return jsonify(dict(txns_payload(), new_id=row["id"]))


@app.route("/api/txns/<tid>", methods=["DELETE"])
def delete_txn(tid):
    save_txns([r for r in load_txns() if r["id"] != tid])
    return jsonify(txns_payload())


ALIASES = {
    "date": ["date"],
    "scheme": ["scheme", "fund"],
    "cost": ["cost", "invested", "purchase"],
    "market_value": ["market value", "current value", "market"],
    "folio": ["folio"],
    "units": ["units", "unit balance"],
    "nav": ["nav", "price"],
}


def field_for(h):
    h = (h or "").lower().replace("\n", " ")
    if any(w in h for w in ("profit", "loss", "gain")):
        return None
    for key, names in ALIASES.items():
        if any(n in h for n in names):
            return key
    return None


def num(s):
    s = str(s).replace("\n", "").replace(",", "")
    neg = "(" in s or s.strip().startswith("-")
    m = re.search(r"\d+(?:\.\d+)?", s)
    if not m:
        raise ValueError
    v = float(m.group())
    return -v if neg else v


def clean_date(s):
    s = str(s or "").strip()
    for f in ("%d-%m-%Y", "%d/%m/%Y", "%Y-%m-%d", "%d-%b-%Y", "%d %b %Y", "%d-%m-%y", "%d/%m/%y"):
        try:
            return datetime.strptime(s, f).strftime("%Y-%m-%d")
        except ValueError:
            pass
    return s


NUM = re.compile(r"^[\d.,]+$")
DATE = re.compile(r"^\d{1,2}-[A-Za-z]{3}-\d{4}$")


def parse_cams(pages):
    """Reads a CAMS / KFintech Consolidated Account Summary (rows are not ruled, so columns are found by position)."""
    ws = pages[0]
    pos = {}
    for w in ws:
        pos.setdefault(w["text"], w["x0"])
    if not {"Folio", "ISIN", "Scheme", "NAV"} <= pos.keys():
        return None
    isin_x, scheme_x, cost_x = pos["ISIN"], pos["Scheme"], pos["Cost"]
    recs, cur, done = [], None, False
    for page_words in pages:
        words = [w for w in page_words if w["upright"]]
        words.sort(key=lambda w: (round(w["top"]), w["x0"]))
        lines, last = [], None
        for w in words:
            if last is None or abs(w["top"] - last) > 3:
                lines.append([])
                last = w["top"]
            lines[-1].append(w)
        for line in lines:
            line.sort(key=lambda w: w["x0"])
            first = line[0]["text"]
            if cur and first in ("Consolidated", "As", "Page"):
                continue  # repeated page header / footer
            if any(w["text"] == "Total" and scheme_x - 5 <= w["x0"] < cost_x for w in line):
                done = True
                break
            if line[0]["x0"] < isin_x - 2 and first.isdigit():
                cur = {"folio": first, "name": [], "nums": [], "date": None}
                recs.append(cur)
            if not cur:
                continue
            for w in line:
                t = w["text"]
                if scheme_x - 2 <= w["x0"] < cost_x - 7:
                    cur["name"].append(t)
                elif w["x0"] >= cost_x - 7:
                    if DATE.match(t):
                        cur["date"] = t
                    elif NUM.match(t):
                        cur["nums"].append(t)
        if done:
            break
    rows = []
    for r in recs:
        if len(r["nums"]) < 4 or not r["date"]:
            continue
        cost, units, price, mv = r["nums"][:4]  # order on the page: cost, units, [date], price, market value
        name = " ".join(r["name"])
        name = re.sub(r"^[A-Z0-9]{2,12}-", "", name)  # drop the scheme code so A-Z sorting follows the fund name
        name = re.sub(r"\s*\((?:Non[- ]Demat)\)", "", name).strip()
        name = re.sub(r"(?<!\()\s*\bDemat\)$", "", name).strip()  # "(Non Demat)" split across a page break
        rows.append({"id": uuid.uuid4().hex, "date": clean_date(r["date"]), "scheme": name,
                     "cost": num(cost), "market_value": market_value(num(units), num(price), num(mv)), "folio": r["folio"], "nav": num(price), "units": num(units)})
    return rows


def pdf_words(stream, password=None):
    """Positioned words for every page, using pdfminer (runs on desktop and on Android)."""
    from pdfminer.high_level import extract_pages
    from pdfminer.layout import LTChar, LTContainer

    def chars(obj):
        for o in obj:
            if isinstance(o, LTChar):
                yield o
            elif isinstance(o, LTContainer):
                yield from chars(o)

    pages = []
    for page in extract_pages(stream, password=password or "", laparams=None):
        cs = sorted(((page.height - c.y1, c) for c in chars(page)), key=lambda t: t[0])
        lines = []
        for top, c in cs:
            if lines and abs(top - lines[-1][0]) <= 2.5:
                lines[-1][1].append(c)
            else:
                lines.append([top, [c]])
        words = []
        for top, line in lines:
            line.sort(key=lambda c: c.x0)
            cur = None
            for c in line:
                t = c.get_text()
                if t.isspace():
                    cur = None
                elif cur and c.x0 - cur["x1"] <= 1.5:
                    cur["text"] += t
                    cur["x1"] = c.x1
                else:
                    cur = {"text": t, "x0": c.x0, "x1": c.x1, "top": top, "upright": getattr(c, "upright", True)}
                    words.append(cur)
        pages.append(words)
    return pages


def norm_date(raw):
    """Any printed date (28-Nov-2026, 28/11/2026, 28 Nov 26 ...) as dd-mm-yyyy; unchanged if it cannot be read."""
    s = re.sub(r"\s+", " ", raw.replace(",", " ")).strip()
    for f in ("%d-%b-%Y", "%d-%B-%Y", "%d %b %Y", "%d %B %Y", "%d/%b/%Y", "%d.%b.%Y", "%d-%m-%Y", "%d/%m/%Y", "%d.%m.%Y",
              "%d-%b-%y", "%d %b %y", "%d-%m-%y", "%d/%m/%y", "%d.%m.%y"):
        try:
            return datetime.strptime(s, f).strftime("%d-%m-%Y")
        except ValueError:
            pass
    return raw


def find_as_on(pages):
    """The statement date printed on page 1 only, returned as dd-mm-yyyy (e.g. 28-11-2026).
    Looks for "As on / As of / Statement date / Valuation date <date>" first, then the first date on the page."""
    if not pages:
        return ""
    ws = sorted(pages[0], key=lambda w: (round(w["top"] / 3), w["x0"]))
    text = " ".join(w["text"] for w in ws)
    dt = r"\d{1,2}[-/. ](?:[A-Za-z]{3,9}|\d{1,2})[-/. ,]+\d{2,4}"
    m = (re.search(r"(?:as\s*(?:on|of)|statement\s*date|valuation\s*date|nav\s*date)\s*[:\-]?\s*(" + dt + ")", text, re.I)
         or re.search(r"(?<![\d/.-])(" + dt + r")(?![\d/.-])", text))
    return norm_date(m.group(1)) if m else ""


def parse_pdf(stream, password=None):
    data = stream.read()
    pages = pdf_words(io.BytesIO(data), password)
    found = parse_cams(pages)
    if found:
        return found, find_as_on(pages)
    try:
        import pdfplumber  # only needed for other PDF layouts
    except ImportError:
        return [], find_as_on(pages)
    rows = []
    with pdfplumber.open(io.BytesIO(data), password=password) as pdf:
        for settings in (None, {"vertical_strategy": "text", "horizontal_strategy": "text"}):
            mapping = None
            for page in pdf.pages:
                tables = page.extract_tables(settings) if settings else page.extract_tables()
                for table in tables:
                    start = 0
                    for i, row in enumerate(table):
                        m = {j: field_for(c) for j, c in enumerate(row)}
                        if len({v for v in m.values() if v}) >= 4:
                            mapping, start = m, i + 1
                            break
                    if not mapping:
                        continue
                    for row in table[start:]:
                        rec = {}
                        for j, key in mapping.items():
                            if key and j < len(row) and row[j]:
                                rec.setdefault(key, str(row[j]).replace("\n", " ").strip())
                        if rec.get("scheme", "").lower().startswith("total"):
                            continue
                        try:
                            rows.append({
                                "id": uuid.uuid4().hex,
                                "date": clean_date(rec.get("date")),
                                "scheme": rec["scheme"],
                                "cost": num(rec["cost"]),
                                "market_value": market_value(num(rec.get("units", "0")), num(rec["nav"]) if rec.get("nav") else 0, num(rec["market_value"])),
                                "folio": rec.get("folio", ""),
                                "nav": num(rec["nav"]) if rec.get("nav") else 0,
                                "units": num(rec.get("units", "0")),
                            })
                        except (KeyError, ValueError):
                            continue  # skips totals, notes and blank rows
            if rows:
                break
    return rows, find_as_on(pages)


NCD_DB = os.path.join(DATA, "ncd.json")
NCD_TEXT = ("isin", "date", "maturity", "terms", "yearly", "name", "payout", "due")  # due: maturity amount of a cumulative bond

# How often each bond pays interest. The demat statement does not say, so it is listed here by ISIN.
# A bond not listed starts as monthly; a choice you save with Edit always wins.
NCD_PAYOUT = {
    **dict.fromkeys(("INE804IA7022", "INE532F07JO2", "INE530L07AK1", "INE530L07483"), "yearly"),
    **dict.fromkeys(("INE804IA7246", "INE015L07816", "INE532F07CT6", "INE532F07EO3", "INE532F07EY2",
                     "INE05F407DW8", "INE523L07744", "INE148I07RJ4", "INE148I07TL6"), "monthly"),
}

def with_payout(r):
    """A saved bond still on the old automatic "monthly" moves to the group its ISIN pays in."""
    if r.get("payout_set") or r.get("payout") == "yearly":
        return r
    return {**r, "payout": NCD_PAYOUT.get(r.get("isin"), "monthly")}

def with_maturity(r):
    """A bond with no Maturity Date gets it from the months in its name, counted from the Pur. Date."""
    months = re.search(r"(\d+)\s*months", r.get("name", ""), re.I)
    date = re.fullmatch(r"(\d{4})-(\d\d)-(\d\d)", r.get("date", ""))
    if r.get("maturity") or not months or not date:
        return r
    y, m = divmod(int(date[1]) * 12 + int(date[2]) - 1 + int(months[1]), 12)
    day = int(date[3])
    while day > 28:  # a shorter month ends earlier
        try:
            datetime(y, m + 1, day)
            break
        except ValueError:
            day -= 1
    return {**r, "maturity": f"{y}-{m + 1:02d}-{day:02d}"}

def with_advice(r):
    """Geojit's Edel cumulative bond, as on the purchase advice: company name, 0.00 coupon,
    maturity 28 Jun 2030 and 2 x Rs 1,36,939 at maturity. Only the old entry is changed, so later edits stay."""
    if (r.get("broker") == "GEOJIT" and r.get("principal") == 200000 and r.get("date") == "2026-11-01"
            and "edel financial" in r.get("name", "").lower() and "cumulative" in r.get("name", "").lower()
            and r.get("maturity") in ("", None, "2030-06-01", "2030-06-28")):
        return {**r, "name": "Edel Finance Company Ltd (cumulative, 43 months)", "rate": 0,
                "maturity": "2030-06-28", "due": r.get("due") or "273878"}
    return r

# Rates actually paid, checked against bank credits (Nov and Dec 2026): ISIN -> (rate as first listed, rate paid)
PAID_RATE = {
    **dict.fromkeys(("INE532F07EY2", "INE532F0EY2", "INE532F07DK3", "INE532F07E03", "INE532F07EO3"), (9.67, 9.87)),
    "INE532F07BX0": (9.16, 9.36), "INE148I07TL6": (9.67, 9.48), "INE804IA7246": (9.95, 10.16),
}

def with_paid_rate(r):
    """A saved bond still on the old listed rate moves to the rate paid; a rate you save later always wins."""
    old, paid = PAID_RATE.get(r.get("isin"), (None, None))
    return {**r, "rate": paid} if not r.get("rate_set") and r.get("rate") == old and old else r

def load_ncd():
    if not os.path.exists(NCD_DB):
        return []
    with open(NCD_DB, encoding="utf-8") as f:
        return [with_paid_rate(with_maturity(with_advice(with_payout({**r, "broker": "NUVAMA" if r["broker"] == "NUVAM" else r["broker"]})))) for r in json.load(f)]

# months as written inside a security name, e.g. 04JN29 (January), 12JU29 (June), 15JL32 (July)
NCD_MONTHS = {"JA": 1, "JN": 1, "FB": 2, "FE": 2, "MR": 3, "AP": 4, "MY": 5, "JU": 6, "JL": 7, "AG": 8, "AU": 8,
              "SP": 9, "ST": 9, "SE": 9, "OT": 10, "OC": 10, "NV": 11, "NO": 11, "DC": 12, "DE": 12}

def read_holding(data):
    """Debentures and the holder's name from a demat "Statement of Holding" PDF."""
    holder, bonds = "", []
    for words in pdf_words(io.BytesIO(data)):
        words = sorted(words, key=lambda w: (w["top"], w["x0"]))
        for w in words:
            if not holder and w["text"] == "Client":
                line = [v["text"] for v in words if abs(v["top"] - w["top"]) <= 3 and v["x0"] > w["x0"]]
                if line[:1] == ["Name"]:
                    holder = " ".join(line[1:])
        starts = [w for w in words if re.fullmatch(r"IN[A-Z0-9]{10}", w["text"])]
        for i, s in enumerate(starts):
            first = [w for w in words if abs(w["top"] - s["top"]) <= 3]
            status = next((w for w in first if w["text"] == "Debenture"), None)
            if not status:
                continue
            end = starts[i + 1]["top"] - 3 if i + 1 < len(starts) else s["top"] + 60
            name, last = [], s["top"]
            for w in words:
                if s["top"] - 3 <= w["top"] < end and s["x1"] < w["x0"] < status["x0"] - 2:
                    if w["top"] - last > 12:  # past the row: page footer
                        break
                    name.append(w["text"])
                    last = w["top"]
            name = " ".join(name)
            qty = next((w["text"] for w in first if w["x0"] > status["x1"] and re.fullmatch(r"[\d,]+\.\d+", w["text"])), None)
            face = re.search(r"FVRS\s*(\d+)\s*(LAC)?", name)
            if not qty or not face:
                continue
            rate = re.search(r"([\d.]+)\s+(?:NCD|LOA)\b", name)
            due = re.search(r"\b(\d\d)([A-Z]{2})(\d\d)\b", name)
            maturity = ""
            if due and due[2] in NCD_MONTHS:
                maturity = f"20{due[3]}-{NCD_MONTHS[due[2]]:02d}-{due[1]}"
            bonds.append({"isin": s["text"], "name": name[:face.start()].strip(), "maturity": maturity,
                          "rate": float(rate[1]) if rate else 0,
                          "principal": float(qty.replace(",", "")) * int(face[1]) * (100000 if face[2] else 1)})
    return holder, bonds

def read_bond_list(data):
    """Bonds from a list laid out like the NCD page: Yearly / Monthly / Cumulative headings, then one bond per line."""
    bonds, group = [], None
    iso = lambda s: "-".join(reversed(s.split("-"))) if re.fullmatch(r"\d\d-\d\d-\d{4}", s) else ""
    for words in pdf_words(io.BytesIO(data)):
        lines = []
        for w in sorted(words, key=lambda w: (w["top"], w["x0"])):
            if not lines or w["top"] - lines[-1][0]["top"] > 3:
                lines.append([])
            lines[-1].append(w)
        for line in lines:
            t = [w["text"] for w in sorted(line, key=lambda w: w["x0"])]
            if len(t) == 2 and t[1] == "bonds" and t[0] in ("Yearly", "Monthly", "Cumulative"):
                group = t[0]
                continue
            money = re.fullmatch(r"₹([\d,]+)", t[-2]) if len(t) > 7 else None
            rate = re.fullmatch(r"([\d.]+)%", t[-1]) if money else None
            if group and rate and t[0].isdigit():
                bonds.append({"isin": "", "date": iso(t[2]), "maturity": iso(t[3]), "name": " ".join(t[5:-2]),
                              "principal": float(money[1].replace(",", "")), "rate": float(rate[1]),
                              "payout": "monthly" if group == "Monthly" else "yearly"})
    return bonds

def import_bond_list(broker, bonds):
    rows, added = load_ncd(), 0
    for b in bonds:
        if any(r["broker"] == broker and r.get("name") == b["name"] and r.get("date") == b["date"]
               and r.get("principal") == b["principal"] for r in rows):
            continue
        rows.append({**b, "id": secrets.token_hex(8), "broker": broker, "terms": "", "yearly": "", "payout_set": True})
        added += 1
    with open(NCD_DB + ".tmp", "w", encoding="utf-8") as f:
        json.dump(rows, f)
    os.replace(NCD_DB + ".tmp", NCD_DB)
    return f"{added} bonds added, {len(bonds) - added} already there."

def import_holding(broker, data):
    """Puts the statement's bonds in the broker's table and says what happened."""
    try:
        holder, bonds = read_holding(data)
        text = " ".join(w["text"] for w in pdf_words(io.BytesIO(data))[0]).lower()
    except Exception:
        return "PDF saved, but it could not be read."
    if "nuvama" in text and broker != "NUVAMA":
        return "PDF saved. This is a Nuvama statement: upload it under NUVAMA to fill the table."
    if not bonds:
        listed = read_bond_list(data)
        if listed and "geojit" in text and broker != "GEOJIT":
            return "PDF saved. This is a Geojit list: upload it under GEOJIT to fill the table."
        if listed:
            return import_bond_list(broker, listed)
        return "PDF saved. No bonds were found in it."
    rows, added = load_ncd(), 0
    for b in bonds:
        old = next((r for r in rows if r["broker"] == broker and r.get("isin") == b["isin"]
                    and r.get("holder", "") in ("", holder)), None)
        if old:  # keep the purchase date and yearly/monthly choice you entered
            old.update({k: v for k, v in b.items() if v}, holder=holder)
        else:
            rows.append({**b, "id": secrets.token_hex(8), "broker": broker, "holder": holder,
                         "date": "", "terms": "", "yearly": "",
                         "payout": NCD_PAYOUT.get(b["isin"], "monthly")})
            added += 1
    with open(NCD_DB + ".tmp", "w", encoding="utf-8") as f:
        json.dump(rows, f)
    os.replace(NCD_DB + ".tmp", NCD_DB)
    isins = {b["isin"] for b in bonds}
    groups = [r["payout"] for r in rows if r["broker"] == broker and r.get("isin") in isins
              and r.get("holder", "") in ("", holder)]
    unknown = sorted(isins - NCD_PAYOUT.keys())
    check = f" Check Monthly/Yearly for: {', '.join(unknown)}." if unknown else ""
    return (f"{added} bonds added, {len(bonds) - added} updated: "
            f"{groups.count('monthly')} monthly, {groups.count('yearly')} yearly.{check}")

# PDFs kept beside each broker's table, exactly as uploaded
NCD_PDFS = os.path.join(DATA, "ncd_pdfs")

@app.route("/api/ncd/pdf/<any(NUVAMA, GEOJIT):broker>", methods=["GET", "POST"])
@app.route("/api/ncd/pdf/<any(NUVAMA, GEOJIT):broker>/<name>", methods=["GET", "DELETE"])
def ncd_pdf(broker, name=None):
    folder, message = os.path.join(NCD_PDFS, broker), ""
    os.makedirs(folder, exist_ok=True)
    if request.method == "POST":
        f = request.files.get("pdf")
        data = f.read() if f else b""
        if not data.startswith(b"%PDF"):
            return jsonify({"error": "Choose a PDF file."}), 400
        base = os.path.basename((f.filename or "").replace("\\", "/")).strip(". ")
        stem = re.sub(r"[^\w ().-]", "_", re.sub(r"(?i)\.pdf$", "", base))[:80] or "statement"
        new, n = stem + ".pdf", 1
        while os.path.exists(os.path.join(folder, new)):  # never overwrite an earlier upload
            n += 1
            new = f"{stem} ({n}).pdf"
        with open(os.path.join(folder, new), "wb") as out:
            out.write(data)
        message = import_holding(broker, data)
    elif name:
        path = os.path.join(folder, os.path.basename(name))
        if not os.path.isfile(path):
            return jsonify({"error": "That PDF is not here."}), 404
        if request.method == "GET":
            with open(path, "rb") as src:
                return jsonify({"name": os.path.basename(path), "data": base64.b64encode(src.read()).decode()})
        os.remove(path)
    files = [{"name": n, "at": int(os.path.getmtime(os.path.join(folder, n)) * 1000)} for n in sorted(os.listdir(folder))]
    return jsonify({"files": files, "message": message} if request.method == "POST" else files)

@app.route("/api/ncd", methods=["GET", "POST", "DELETE"])
@app.route("/api/ncd/<nid>", methods=["PUT", "DELETE"])
def ncd(nid=None):
    rows = load_ncd()
    if request.method == "GET":
        return jsonify(rows)
    old = next((r for r in rows if r["id"] == nid), None)
    if nid and not old:
        return jsonify({"error": "Entry not found."}), 404
    if request.method == "DELETE":
        if old:
            rows.remove(old)
        else:  # Delete all: both brokers; the uploaded PDFs stay
            rows = []
    else:
        d = request.get_json(silent=True) or {}
        row = {k: str(d.get(k, "")).strip() for k in NCD_TEXT}
        if old and "due" not in d:  # the page does not send it: keep what is saved
            row["due"] = old.get("due", "")
        row.update(id=nid or secrets.token_hex(8), broker=old["broker"] if old else d.get("broker"), payout_set=True, rate_set=True)
        try:
            row["principal"] = round(float(d.get("principal") or 0), 2)
            row["rate"] = round(float(d.get("rate") or 0), 4)
            if not (0 <= row["principal"] < 1e12 and 0 <= row["rate"] <= 100):
                raise ValueError
        except (ValueError, TypeError):
            return jsonify({"error": "Enter a valid amount and a rate from 0 to 100."}), 400
        if row["broker"] not in ("NUVAMA", "GEOJIT") or not row["name"]:
            return jsonify({"error": "Enter the NCD name."}), 400
        if old and old.get("holder"):
            row["holder"] = old["holder"]
        if old:
            rows[rows.index(old)] = row
        else:
            rows.append(row)
    with open(NCD_DB + ".tmp", "w", encoding="utf-8") as f:
        json.dump(rows, f)
    os.replace(NCD_DB + ".tmp", NCD_DB)
    return jsonify(rows)


OTHERS_DB = os.path.join(DATA, "others.json")

@app.route("/api/others", methods=["GET", "PUT"])
def others():
    if request.method == "PUT":
        d = request.get_json(silent=True)
        if not isinstance(d, list) or not all(isinstance(r, dict) for r in d):
            return jsonify({"error": "Could not save."}), 400
        with open(OTHERS_DB + ".tmp", "w", encoding="utf-8") as f:
            json.dump(d, f, indent=1)
        os.replace(OTHERS_DB + ".tmp", OTHERS_DB)
        return jsonify(d)
    path = OTHERS_DB if os.path.exists(OTHERS_DB) else os.path.join(BASE, "others_seed.json")
    if not os.path.exists(path):
        return jsonify([])
    with open(path, encoding="utf-8") as f:
        return jsonify(json.load(f))


FY_DB = os.path.join(DATA, "fytax.json")

@app.route("/api/fytax", methods=["GET", "PUT"])
def fytax():
    if request.method == "PUT":
        d = request.get_json(silent=True)
        if not isinstance(d, dict) or not all(isinstance(v, list) for v in d.values()):
            return jsonify({"error": "Could not save."}), 400
        with open(FY_DB + ".tmp", "w", encoding="utf-8") as f:
            json.dump(d, f, indent=1)
        os.replace(FY_DB + ".tmp", FY_DB)
        return jsonify(d)
    return jsonify(read_fytax())


def read_fytax():
    path = FY_DB if os.path.exists(FY_DB) else os.path.join(BASE, "fytax_seed.json")
    if not os.path.exists(path):
        return {}
    with open(path, encoding="utf-8") as f:
        data = json.load(f)
    seed = os.path.join(BASE, "fytax_seed.json")
    if os.path.exists(seed):  # rows saved before the dd-mm-yy Date get it from the starting rows
        with open(seed, encoding="utf-8") as f:
            dates = {r["id"]: r["dt"] for rows in json.load(f).values() for r in rows}
        for rows in data.values():
            for r in rows:
                if "dt" not in r and r["id"] in dates:
                    r["dt"] = dates[r["id"]]
    for rows in data.values():
        for r in rows:  # "9.67. Mt.20" -> "9.87. Mt.20", unless you typed the rate yourself
            old, paid = PAID_RATE.get(r.get("isin"), (None, None))
            listed = re.match(r"\s*(\d+(?:\.\d+)?)", str(r.get("rate", "")))
            if old and listed and float(listed[1]) == old and not (r.get("keep") or {}).get("rate"):
                r["rate"] = f"{paid:.2f}" + r["rate"][listed.end():]
    return data

INV_DB = os.path.join(DATA, "investments.json")

def load_inv():
    if not os.path.exists(INV_DB):
        return []
    with open(INV_DB, encoding="utf-8") as f:
        return json.load(f)

@app.route("/api/investments", methods=["GET"])
def get_inv():
    return jsonify(load_inv())

@app.route("/api/investments", methods=["POST"])
@app.route("/api/investments/<iid>", methods=["PUT", "DELETE"])
def change_inv(iid=None):
    rows = load_inv()
    old = next((r for r in rows if r["id"] == iid), None)
    if iid and not old:
        return jsonify({"error": "Entry not found."}), 404
    if request.method == "DELETE":
        rows.remove(old)
    else:
        d = request.get_json(silent=True) or {}
        try:
            row = {"id": iid or secrets.token_hex(8), "fund": str(d.get("fund", "")).strip()}
            for k in ("invested", "withdrawn"):
                row[k] = round(float(d.get(k) or 0), 2)
                row[k + "_on"] = str(d.get(k + "_on") or "") if row[k] else ""
                if not 0 <= row[k] < 1e12 or (row[k] and not row[k + "_on"]):
                    raise ValueError
        except (ValueError, TypeError):
            return jsonify({"error": "Give each amount a date, and use positive numbers."}), 400
        if not row["fund"] or not (row["invested"] or row["withdrawn"]):
            return jsonify({"error": "Enter a fund and an invested or withdrawn amount."}), 400
        if old:
            rows[rows.index(old)] = row
        else:
            rows.append(row)
    with open(INV_DB, "w", encoding="utf-8") as f:
        json.dump(rows, f, indent=1)
    return jsonify(rows)

def drop_holdings():
    """The Fund holdings table was removed: erase its saved file, including the copies kept for Undo."""
    for name in ("holdings.json", "holdings.json.tmp"):
        if os.path.exists(os.path.join(DATA, name)):
            os.remove(os.path.join(DATA, name))
    path = os.path.join(DATA, "undo_investment.json")
    try:
        with open(path, encoding="utf-8") as f:
            steps = json.load(f)
    except (OSError, ValueError):
        return
    if any("holdings.json" in s for s in steps):
        for s in steps:
            s.pop("holdings.json", None)
        with open(path, "w", encoding="utf-8") as f:
            json.dump([s for s in steps if s], f)

drop_holdings()

SIP_DB = os.path.join(DATA, "sip_tracker.json")

@app.route("/api/tracker/monthly-seed")
def monthly_seed():  # starting figures for the month tables on "All bank total"
    with open(os.path.join(BASE, "monthly_seed.json"), encoding="utf-8") as f:
        return jsonify(json.load(f))


@app.route("/api/tracker", methods=["GET", "PUT"])
def tracker():
    if request.method == "PUT":
        d = request.get_json(silent=True)
        if not isinstance(d, dict) or not isinstance(d.get("funds"), list) or not all(isinstance(d.get(k), dict) for k in ("budgets", "paid")):
            return jsonify({"error": "Could not save."}), 400
        with open(SIP_DB + ".tmp", "w", encoding="utf-8") as f:
            json.dump(d, f, indent=1)
        os.replace(SIP_DB + ".tmp", SIP_DB)
        return jsonify(d)
    if not os.path.exists(SIP_DB):
        return jsonify({})
    with open(SIP_DB, encoding="utf-8") as f:
        return jsonify(json.load(f))

WD_DB = os.path.join(DATA, "withdrawn.json")  # your edits to the Withdrawn rows

@app.route("/api/withdrawn", methods=["GET", "PUT"])
def withdrawn():
    saved = {}
    if os.path.exists(WD_DB):
        with open(WD_DB, encoding="utf-8") as f:
            saved = json.load(f)
    if request.method == "PUT":
        d = request.get_json(silent=True) or {}
        if not d.get("key"):
            return jsonify({"error": "Could not save."}), 400
        saved[str(d["key"])] = {k: str(d.get(k, ""))[:20] for k in ("date", "units", "amount")}
        saved[str(d["key"])]["scheme"] = str(d.get("scheme", ""))[:150]
        with open(WD_DB, "w", encoding="utf-8") as f:
            json.dump(saved, f, indent=1)
    return jsonify(saved)

def vault_pin_ok(pin):
    """The vault PIN, or the one set through "Forgot password?". Stored PDFs keep their original encryption."""
    try:
        with open(os.path.join(VAULT, "vaultpin.json"), encoding="utf-8") as f:
            saved = json.load(f)
    except (OSError, ValueError):
        saved = {"salt": "dabcddb5cd80e6dce82257e6b10ae142", "hash": "f17d0b0b7d0de16d2d333bcd36684014bebe4ed657b7319e75d9490b02a197bc"}  # the starting vault PIN, scrambled
    return secrets.compare_digest(scramble(pin, saved["salt"]), saved["hash"])


@app.route("/api/unlock", methods=["POST"])
def unlock():
    d = request.get_json(force=True)
    if vault_pin_ok(str(d.get("pin", ""))):
        t = secrets.token_hex(16)
        TOKENS.add(t)
        return jsonify({"token": t})
    return jsonify({"error": "Wrong PIN."}), 403


@app.route("/api/lock", methods=["POST"])
def lock():
    TOKENS.discard(request.headers.get("X-Token"))
    return jsonify({"ok": True})


def pin_ok(pin):
    """Checks the pages 3 and 4 password against its salted hash."""
    saved = {"salt": "0d5e2928de8b9936c6523fd3f64e01e4", "hash": "88cfc83a8df9fea1e2a58c5ef23acae1ad63a37d4e2013a2c8a9c0c28f32ce68"}
    try:
        with open(os.path.join(VAULT, "secpin.json"), encoding="utf-8") as f:
            saved = json.load(f)  # set through "Forgot password?"
    except (OSError, ValueError):
        pass
    return secrets.compare_digest(hashlib.pbkdf2_hmac("sha256", pin.encode(), bytes.fromhex(saved["salt"]), 600_000).hex(), saved["hash"])


@app.route("/api/sec/unlock", methods=["POST"])
def sec_unlock():
    d = request.get_json(force=True)
    if pin_ok(str(d.get("pin", ""))):
        t = secrets.token_hex(16)
        SEC_TOKENS.add(t)
        return jsonify({"token": t})
    return jsonify({"error": "Wrong PIN."}), 403


# "Forgot password?" only sets a new password for pages 3 and 4. It never unlocks them by itself.
SEC_QUESTIONS = [("What is your favorite food?", "127fc00da0911e24e9e73202b4ab4b3c", "a49df27d2c33848dddd9046e620b551d25e4e1103486008a510e1f5454b1f44b"), ("What is your first school name?", "0008e2b1f91ab4c38f4cc325ac377313", "13bacb1a3e9202325a07edc042d978aaa5791ef4ed2365f27daa3ee5ed49758b")]  # (question, salt, scrambled answer)
_forgot = {"last": None, "ticket": None, "fails": 0, "until": 0.0}


def scramble(text, salt):
    return hashlib.pbkdf2_hmac("sha256", text.encode(), bytes.fromhex(salt), 600_000).hex()


@app.route("/api/sec/forgot", methods=["GET"])
def sec_question():
    ids = [i for i in range(len(SEC_QUESTIONS)) if i != _forgot["last"]]
    _forgot["last"] = i = secrets.choice(ids)
    return jsonify({"id": i, "question": SEC_QUESTIONS[i][0]})


@app.route("/api/sec/forgot", methods=["POST"])
def sec_answer():
    d = request.get_json(force=True)
    if time.time() < _forgot["until"]:
        return jsonify({"error": "Too many wrong answers. Try again in 5 minutes."}), 429
    i = _forgot["last"]
    answer = " ".join(str(d.get("answer", "")).split()).lower()
    if i is not None and d.get("id") == i and secrets.compare_digest(scramble(answer, SEC_QUESTIONS[i][1]), SEC_QUESTIONS[i][2]):
        _forgot.update(fails=0, ticket=secrets.token_hex(16))
        return jsonify({"ticket": _forgot["ticket"]})
    _forgot["fails"] += 1
    if _forgot["fails"] >= 5:
        _forgot.update(fails=0, until=time.time() + 300)
    return jsonify({"error": "Wrong answer."}), 403


@app.route("/api/sec/pin", methods=["POST"])
def sec_new_pin():
    d = request.get_json(force=True)
    if not _forgot["ticket"] or d.get("ticket") != _forgot["ticket"]:
        return jsonify({"error": "Answer the security question first."}), 403
    pin = str(d.get("pin", ""))
    if len(pin) < 4:
        return jsonify({"error": "Use at least 4 characters."}), 400
    salt = os.urandom(16).hex()
    os.makedirs(VAULT, exist_ok=True)
    vault = d.get("vault") is True  # which of the two PINs to set
    path = os.path.join(VAULT, "vaultpin.json" if vault else "secpin.json")
    with open(path + ".tmp", "w", encoding="utf-8") as f:
        json.dump({"salt": salt, "hash": scramble(pin, salt)}, f)
    os.replace(path + ".tmp", path)
    _forgot["ticket"] = None
    (TOKENS if vault else SEC_TOKENS).clear()
    return jsonify({"ok": True})


@app.route("/api/sec/lock", methods=["POST"])
def sec_lock():
    SEC_TOKENS.discard(request.headers.get("X-Sec-Token"))
    return jsonify({"ok": True})


_box = None
_sbox = None


OLD_PIN = "1234"  # items saved before the PIN changed are opened with this, then re-encrypted


def keys(pin, old, salt):
    """Encrypts with the current PIN; can still read what the old PIN wrote."""
    make = lambda t: Fernet(base64.urlsafe_b64encode(hashlib.pbkdf2_hmac("sha256", t.encode(), salt, 200_000, 32)))
    return MultiFernet([make(pin), make(old)])


def box():
    """Fernet key is derived from the PIN, so stored PDFs are unreadable without it."""
    global _box
    if _box is None:
        os.makedirs(VAULT, exist_ok=True)
        sp = os.path.join(VAULT, "salt.bin")
        if not os.path.exists(sp):
            with open(sp, "wb") as f:
                f.write(os.urandom(16))
        with open(sp, "rb") as f:
            salt = f.read()
        _box = keys(PIN, OLD_PIN, salt)
    return _box


def sbox():
    """Key for the saved passwords on pages 3 and 4, derived from their own PIN (not the vault PIN)."""
    global _sbox
    if _sbox is None:
        box()  # makes sure the salt exists
        with open(os.path.join(VAULT, "salt.bin"), "rb") as f:
            salt = f.read()
        _sbox = keys("sec:" + SEC_PIN, "sec:" + OLD_PIN, salt)
    return _sbox


def upgrade_vault():
    """Re-encrypts everything already stored, so the old PIN no longer opens it."""
    if not os.path.isdir(VAULT):
        return
    for folder, _, names in os.walk(VAULT):
        for name in names:
            path = os.path.join(folder, name)
            with open(path, "rb") as f:
                raw = f.read()
            if not raw.startswith(b"gAAAA"):  # not an encrypted file
                continue
            try:
                new = (sbox() if name == "secrets.enc" else box()).rotate(raw)
            except InvalidToken:
                continue  # written with some other PIN: leave it as it is
            with open(path + ".tmp", "wb") as f:
                f.write(new)
            os.replace(path + ".tmp", path)


def load_docs():
    p = os.path.join(VAULT, "index.json")
    return json.load(open(p, encoding="utf-8")) if os.path.exists(p) else []


MAX_PDFS = 5  # most PDFs kept per page (page 1 fund statements, page 2 ledger statements)


def stored_count(bank):
    """How many stored PDFs belong to page 2 (bank=True) or page 1 (bank=False). Older entries without a kind count as
    bank statements when they produced ledger rows."""
    bank_ids = {t.get("doc") for t in load_txns()}
    return sum(1 for d in load_docs() if (d.get("kind") == "bank" or (not d.get("kind") and d["id"] in bank_ids)) == bank)


def limit_error(bank):
    if stored_count(bank) >= MAX_PDFS:
        return jsonify({"error": f"Limit reached: {MAX_PDFS} PDFs are already stored on this page. Delete one before uploading another."}), 400
    return None


def save_docs(docs):
    os.makedirs(VAULT, exist_ok=True)
    with open(os.path.join(VAULT, "index.json"), "w", encoding="utf-8") as f:
        json.dump(docs, f, indent=2)


def current_as_on():
    """Date shown in the page heading: the date of the most recent stored PDF."""
    dates = [d.get("as_on") for d in load_docs() if d.get("as_on")]
    return dates[-1] if dates else ""


def authed():
    return request.headers.get("X-Token") in TOKENS


def sec_authed():
    return request.headers.get("X-Sec-Token") in SEC_TOKENS


LOCKED = ({"error": "Unlock the vault first."}, 403)
SEC_LOCKED = ({"error": "Unlock the password vault first."}, 403)


PW_FILE = os.path.join(VAULT, "passwords.enc")


def load_pws():
    """Saved PDF passwords, stored encrypted with the same PIN-derived key as the vault."""
    try:
        with open(PW_FILE, "rb") as f:
            return json.loads(box().decrypt(f.read()).decode("utf-8"))
    except (OSError, InvalidToken, ValueError):
        return []


def save_pws(pws):
    os.makedirs(VAULT, exist_ok=True)
    with open(PW_FILE, "wb") as f:
        f.write(box().encrypt(json.dumps(pws).encode("utf-8")))


SECRETS_FILE = os.path.join(VAULT, "secrets.enc")
KINDS = ("web", "bank", "mfapp", "misc")  # page 3 = website + miscellaneous app passwords, page 4 = bank passwords + mutual fund app passwords


def load_secrets():
    try:
        with open(SECRETS_FILE, "rb") as f:
            raw = f.read()
    except OSError:
        raw = None
    d = {}
    if raw:
        try:
            d = json.loads(sbox().decrypt(raw).decode("utf-8"))
        except (InvalidToken, ValueError):
            try:  # saved earlier under the old vault PIN: read it and move it to the new key
                d = json.loads(box().decrypt(raw).decode("utf-8"))
                save_secrets({k: d.get(k, []) for k in KINDS})
            except (InvalidToken, ValueError):
                d = {}
    return {k: d.get(k, []) for k in KINDS}


def save_secrets(d):
    os.makedirs(VAULT, exist_ok=True)
    with open(SECRETS_FILE, "wb") as f:
        f.write(sbox().encrypt(json.dumps(d).encode("utf-8")))


def all_saved_pws():
    """Passwords tried automatically on a protected PDF: the ones remembered on upload plus every bank password."""
    out = []
    for p in load_pws() + [i["password"] for i in load_secrets()["bank"]]:
        if p and p not in out:
            out.append(p)
    return out


def parse_with_passwords(fn, data, password=None):
    """Runs fn(stream, password). With no password given it tries no password, then every saved one, so a
    protected bank PDF opens by itself. A password you type that works is saved (encrypted) for next time."""
    saved = all_saved_pws()
    tries = [password] if password else [None] + saved
    last = None
    for pw in tries:
        try:
            result = fn(io.BytesIO(data), pw)
        except Exception as e:
            if "password" in (type(e).__name__ + repr(e)).lower():
                last = e
                continue
            raise
        remembered = bool(password) and password not in saved
        if remembered:
            save_pws(load_pws() + [password])
        return result, remembered
    raise last


def secret_items(kind):
    return sorted(load_secrets()[kind], key=lambda i: i["name"].lower())


@app.route("/api/secrets/<kind>", methods=["GET"])
def get_secrets(kind):
    if kind not in KINDS:
        return jsonify({"error": "Not found."}), 404
    if not sec_authed():
        return jsonify(SEC_LOCKED[0]), 403
    return jsonify({"items": secret_items(kind)})


@app.route("/api/secrets/<kind>", methods=["POST"])
def add_secret(kind):
    if kind not in KINDS:
        return jsonify({"error": "Not found."}), 404
    if not sec_authed():
        return jsonify(SEC_LOCKED[0]), 403
    d = request.get_json(force=True)
    name, password = str(d.get("name", "")).strip(), str(d.get("password", ""))
    if not name or not password:
        return jsonify({"error": "Enter both the name and the password."}), 400
    holder = str(d.get("holder", "")).strip() if kind == "bank" else ""
    holder2 = str(d.get("holder2", "")).strip() if kind == "bank" else ""
    userid = str(d.get("userid", "")).strip()
    pin = str(d.get("pin", "")).strip()
    txpass = str(d.get("txpass", "")) if kind == "bank" else ""
    if len(name) > 240 or len(password) > 300 or len(txpass) > 300 or len(holder) > 120 or len(holder2) > 120 or len(userid) > 120 or len(pin) > 60:
        return jsonify({"error": "That is too long."}), 400
    if kind == "bank" and re.search(r"\d", name) and not re.search(r"@|gmail", name, re.I):
        return jsonify({"error": "Enter a bank name, a mobile operator (Jio, Airtel, BSNL) or Gmail - digits are only allowed for Gmail."}), 400
    data = load_secrets()
    data[kind].append({"id": uuid.uuid4().hex, "name": name, "password": password, **({"holder": holder, "holder2": holder2, "userid": userid, "pin": pin, "txpass": txpass} if kind == "bank" else {"userid": userid, "pin": pin}),
                       "added": datetime.now().strftime("%Y-%m-%d %H:%M")})
    save_secrets(data)
    return jsonify({"items": secret_items(kind)})


@app.route("/api/secrets/<kind>/<sid>", methods=["PUT"])
def edit_secret(kind, sid):
    if kind not in KINDS:
        return jsonify({"error": "Not found."}), 404
    if not sec_authed():
        return jsonify(SEC_LOCKED[0]), 403
    d = request.get_json(force=True)
    name, password = str(d.get("name", "")).strip(), str(d.get("password", ""))
    if not name or not password:
        return jsonify({"error": "Enter both the name and the password."}), 400
    holder = str(d.get("holder", "")).strip() if kind == "bank" else ""
    holder2 = str(d.get("holder2", "")).strip() if kind == "bank" else ""
    userid = str(d.get("userid", "")).strip()
    pin = str(d.get("pin", "")).strip()
    txpass = str(d.get("txpass", "")) if kind == "bank" else ""
    if len(name) > 240 or len(password) > 300 or len(txpass) > 300 or len(holder) > 120 or len(holder2) > 120 or len(userid) > 120 or len(pin) > 60:
        return jsonify({"error": "That is too long."}), 400
    if kind == "bank" and re.search(r"\d", name) and not re.search(r"@|gmail", name, re.I):
        return jsonify({"error": "Enter a bank name, a mobile operator (Jio, Airtel, BSNL) or Gmail - digits are only allowed for Gmail."}), 400
    data = load_secrets()
    item = next((i for i in data[kind] if i["id"] == sid), None)
    if not item:
        return jsonify({"error": "That entry no longer exists."}), 404
    item["name"], item["password"] = name, password
    if kind == "bank":
        item["holder"], item["holder2"], item["userid"], item["pin"], item["txpass"] = holder, holder2, userid, pin, txpass
    else:
        item["userid"], item["pin"] = userid, pin
    item["edited"] = datetime.now().strftime("%Y-%m-%d %H:%M")
    save_secrets(data)
    return jsonify({"items": secret_items(kind)})


@app.route("/api/secrets/<kind>/<sid>", methods=["DELETE"])
def delete_secret(kind, sid):
    if kind not in KINDS:
        return jsonify({"error": "Not found."}), 404
    if not sec_authed():
        return jsonify(SEC_LOCKED[0]), 403
    data = load_secrets()
    data[kind] = [i for i in data[kind] if i["id"] != sid]
    save_secrets(data)
    return jsonify({"items": secret_items(kind)})


@app.route("/api/passwords", methods=["DELETE"])
def forget_passwords():
    if not authed():
        return jsonify(LOCKED[0]), 403
    if os.path.exists(PW_FILE):
        os.remove(PW_FILE)
    return jsonify({"ok": True})


@app.route("/api/upload", methods=["POST"])
def upload():
    if not authed():
        return jsonify(LOCKED[0]), 403
    f = request.files.get("pdf")
    if not f:
        return jsonify({"error": "Choose a PDF file."}), 400
    if (e := limit_error(False)):
        return e
    data = f.read()
    try:
        (rows, as_on), remembered = parse_with_passwords(parse_pdf, data, request.form.get("password") or None)
    except Exception as e:
        if "password" in (type(e).__name__ + repr(e)).lower():
            return jsonify({"error": "This PDF is password-protected. Enter the correct PDF password."}), 400
        return jsonify({"error": "Could not read this PDF."}), 400
    if not rows:
        return jsonify({"error": "No table found with columns like Date, Scheme, Cost, Market Value, Folio, Units."}), 400
    doc_id = uuid.uuid4().hex
    os.makedirs(VAULT, exist_ok=True)
    with open(os.path.join(VAULT, doc_id + ".enc"), "wb") as out:
        out.write(box().encrypt(data))  # the original PDF is stored encrypted
    for r in rows:
        r["doc"] = doc_id
    docs = load_docs()
    # every fund statement is stored as "KFintech dd-mm-yyyy.pdf", using the "As on" date on page 1 of the PDF
    doc_name = f"KFintech {as_on}.pdf" if as_on else "KFintech.pdf"
    docs.append({"id": doc_id, "name": doc_name,
                 "uploaded": datetime.now().strftime("%Y-%m-%d %H:%M"), "rows": len(rows), "as_on": as_on})
    save_docs(docs)
    save(load() + rows)
    all_rows = prepared(load())
    return jsonify({"funds": all_rows, "summary": summary(all_rows), "imported": len(rows), "as_on": current_as_on(), "remembered": remembered})


@app.route("/api/docs", methods=["GET"])
def list_docs():
    if not authed():
        return jsonify(LOCKED[0]), 403
    docs, bank_ids = load_docs(), {t.get("doc") for t in load_txns()}
    for d in docs:  # older bank statements were stored without a kind: any PDF that produced ledger rows is a bank one
        d.setdefault("kind", "bank" if d["id"] in bank_ids else "funds")
    renamed = False
    for d in docs:  # every PDF on page 2 is listed as gpay_statements_dd-mm-yyyy.pdf (older ones get renamed here)
        if d["kind"] == "bank" and not d["name"].startswith("gpay_statements_"):
            dates = [t["date"] for t in load_txns() if t.get("doc") == d["id"] and t.get("date")]
            d["name"] = ledger_pdf_name(dmy(max(dates)) if dates else dmy(d.get("uploaded", "")[:10]))
            renamed = True
    if renamed:
        save_docs(docs)
    return jsonify({"docs": docs})


@app.route("/api/docs/<did>/download", methods=["GET"])
def download_doc(did):
    if not authed():
        return jsonify(LOCKED[0]), 403
    doc = next((d for d in load_docs() if d["id"] == did), None)
    if not doc:
        return jsonify({"error": "Document not found."}), 404
    try:
        with open(os.path.join(VAULT, did + ".enc"), "rb") as f:
            pdf = box().decrypt(f.read())
    except (InvalidToken, OSError):
        return jsonify({"error": "Could not decrypt this file. Was the PIN changed?"}), 400
    if doc["name"].lower().endswith(".xlsx"):
        return send_file(io.BytesIO(pdf), mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", as_attachment=True, download_name=doc["name"])
    return send_file(io.BytesIO(pdf), mimetype="application/pdf", as_attachment=True, download_name=doc["name"] if doc["name"].lower().endswith(".pdf") else doc["name"] + ".pdf")


@app.route("/api/docs/<did>", methods=["DELETE"])
def delete_doc(did):
    if not authed():
        return jsonify(LOCKED[0]), 403
    save_docs([d for d in load_docs() if d["id"] != did])
    p = os.path.join(VAULT, did + ".enc")
    if os.path.exists(p):
        os.remove(p)
    save([r for r in load() if r.get("doc") != did])  # removes the rows that came from it
    save_txns([r for r in load_txns() if r.get("doc") != did])
    return get_funds()


# "Delete all" buttons
@app.route("/api/funds", methods=["DELETE"])
def delete_all_funds():
    save([])
    return get_funds()


@app.route("/api/txns", methods=["DELETE"])
def delete_all_txns():
    holder = chosen_holder()  # with a person picked, only that person's entries go
    save_txns([r for r in load_txns() if holder and person(r.get("acct_holder")) != holder])
    return jsonify(txns_payload())


@app.route("/api/secrets/<kind>", methods=["DELETE"])
def delete_all_secrets(kind):
    if kind not in KINDS:
        return jsonify({"error": "Not found."}), 404
    if not sec_authed():
        return jsonify(SEC_LOCKED[0]), 403
    data = load_secrets()
    data[kind] = []
    save_secrets(data)
    return jsonify({"items": secret_items(kind)})


upgrade_vault()

if __package__:
    from . import locks
else:
    import locks
locks.install(app, globals())
if __package__:
    from . import undo
else:
    import undo
undo.install(app, DATA, locks.open_section_of)
if __package__:
    from . import phone_sync
else:
    import phone_sync
phone_sync.install(app, globals())


if __name__ == "__main__":
    app.run(debug=True)

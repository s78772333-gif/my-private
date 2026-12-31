"""Two-way sync between the Android app's offline password pages and the passwords stored here."""
import hashlib, json, os, secrets, threading, time
from flask import jsonify, request

KINDS = ("web", "misc", "bank", "mfapp")
FIELDS = ("name", "password", "holder", "holder2", "userid", "pin", "txpass")


def same(a, b):
    if a is None or b is None:
        return a is b
    return all(a.get(f, "") == b.get(f, "") for f in FIELDS)


def merge(base, phone, server):
    """base = what the phone and server agreed on last time. A change on one side is applied to the other.
    If both changed the same entry, both versions are kept, so a password is never silently lost."""
    b, p, s = ({i["id"]: i for i in rows} for rows in (base, phone, server))
    out = []
    for key in {**s, **p, **b}:
        B, P, S = b.get(key), p.get(key), s.get(key)
        if same(P, S) or same(P, B):
            out.append(S)
        elif same(S, B):
            out.append(P)
        else:
            out.append(S if S is not None else P)
            if S is not None and P is not None:
                copy_id = hashlib.sha256((key + repr([P.get(f, "") for f in FIELDS])).encode()).hexdigest()[:32]
                if copy_id not in s:  # a repeated request must not add the copy twice
                    out.append({**P, "id": copy_id, "name": P["name"] + " (phone copy)"})
    return [i for i in out if i is not None]


def valid(data):
    return isinstance(data, dict) and all(
        isinstance(data.get(k, []), list) and all(
            isinstance(i, dict) and i.get("id") and i.get("name") and i.get("password")
            and all(isinstance(v, str) and len(v) <= 300 for v in i.values())
            for i in data.get(k, []))
        for k in KINDS)


def install(app, g):
    lock = threading.Lock()
    state = {"fails": 0, "until": 0.0}
    id_file = os.path.join(g["DATA"], "phone_sync_id")

    def store_id():
        """Changes if the server's data is ever wiped, so an empty server does not erase the phone."""
        if not os.path.exists(id_file):
            with open(id_file, "w") as f:
                f.write(secrets.token_hex(16))
        with open(id_file) as f:
            return f.read()

    def password_ok(text):
        try:
            with open(os.path.join(g["DATA"], "locks.json"), encoding="utf-8") as f:
                d = json.load(f)
        except FileNotFoundError:
            return False
        done = {}
        for key in ("banking", "website"):
            digest, salt = d.get(key, d["login"])["pw"][1], d.get(key, d["login"])["pw"][0]
            if salt not in done:
                done[salt] = g["scramble"](text, salt)
            if not secrets.compare_digest(done[salt], digest):
                return False
        return True

    @app.route("/api/phone/sync", methods=["POST"])
    def phone_sync():
        d = request.get_json(silent=True)
        if not isinstance(d, dict) or not valid(d.get("items")) or not valid(d.get("base")):
            return jsonify({"error": "Bad request."}), 400
        with lock:
            if time.time() < state["until"]:
                return jsonify({"error": "Too many wrong tries. Wait 5 minutes."}), 429
            if not password_ok(str(d.get("password", ""))):
                state["fails"] += 1
                if state["fails"] >= 5:
                    state.update(fails=0, until=time.time() + 300)
                return jsonify({"error": "Wrong password."}), 403
            state["fails"] = 0
            current = g["load_secrets"]()
            if os.path.exists(g["SECRETS_FILE"]):
                try:  # never merge against a file that cannot be read: it would look empty
                    with open(g["SECRETS_FILE"], "rb") as f:
                        g["sbox"]().decrypt(f.read())
                except Exception:
                    return jsonify({"error": "The server cannot read its saved passwords. Nothing was changed."}), 500
            sid = store_id()
            base = d["base"] if d.get("store") == sid else {}
            merged = {k: merge(base.get(k, []), d["items"].get(k, []), current[k]) for k in KINDS}
            if merged != current:
                g["save_secrets"](merged)
            return jsonify({"items": merged, "store": sid})

"""Undo button: before each change, remember the files it replaces, so it can be put back."""
import base64, hashlib, json, os, threading
from flask import g as req, jsonify, request

KEEP = 20  # steps kept for each section
FILES = ("data.json", "transactions.json", "investments.json", "invest_plan.json",
         "sip_tracker.json", "withdrawn.json", "fytax.json", "others.json", "ncd.json")
NEVER = ("vaultpin.json", "secpin.json", "salt.bin")  # undo must not bring back an old PIN
SKIP = ("/api/undo/", "/api/unlock", "/api/lock", "/api/sec/")


def install(app, data, sections):
    lock = threading.Lock()

    def path(name):
        return os.path.join(data, name)

    def read(name):
        try:
            with open(path(name), "rb") as f:
                return f.read()
        except FileNotFoundError:
            return None

    def snapshot():
        names = list(FILES)
        if os.path.isdir(path("vault")):
            names += ["vault/" + n for n in os.listdir(path("vault")) if n not in NEVER and not n.endswith(".tmp")
                      and os.path.isfile(path("vault/" + n))]  # the PDF folders are not part of Undo
        return {n: read(n) for n in names}

    def digest(b):
        return None if b is None else hashlib.sha256(b).hexdigest()

    def text(b):
        return None if b is None else base64.b64encode(b).decode()

    def history(key):
        try:
            with open(path(f"undo_{key}.json"), encoding="utf-8") as f:
                return json.load(f)
        except (FileNotFoundError, ValueError):
            return []

    def store(name, content):
        if content is None:
            if os.path.exists(path(name)):
                os.remove(path(name))
            return
        os.makedirs(os.path.dirname(path(name)), exist_ok=True)
        with open(path(name) + ".tmp", "wb") as f:
            f.write(content)
        os.replace(path(name) + ".tmp", path(name))

    def save_history(key, steps):
        store(f"undo_{key}.json", json.dumps(steps[-KEEP:]).encode())

    def section():
        # the login guard has already checked that the open section may use this address
        return getattr(req, "undo_key", None)

    @app.before_request
    def remember():
        p = request.path
        if request.method not in ("POST", "PUT", "PATCH", "DELETE") or not p.startswith("/api/") or p.startswith(SKIP):
            return
        key = sections()
        if key:
            lock.acquire()
            req.undo_key, req.undo_before = key, snapshot()

    @app.teardown_request
    def record(_error):
        before = req.pop("undo_before", None)
        if before is None:
            return
        try:
            after = snapshot()
            changed = {n: [text(before.get(n)), digest(after.get(n))]
                       for n in set(before) | set(after) if before.get(n) != after.get(n)}
            if changed:
                save_history(section(), history(section()) + [changed])
        finally:
            lock.release()

    @app.route("/api/undo/<key>", methods=["POST"])
    def undo(key):
        with lock:
            steps = history(key)
            if not steps:
                return jsonify({"error": "Nothing to undo."}), 400
            step = steps.pop()
            if any(digest(read(n)) != after for n, (_, after) in step.items()):
                return jsonify({"error": "Cannot undo: this data was changed again from another section."}), 409
            for n, (old, _) in step.items():
                store(n, None if old is None else base64.b64decode(old))
            save_history(key, steps)
        return jsonify({"ok": True})

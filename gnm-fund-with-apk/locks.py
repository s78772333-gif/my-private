"""One password for the login and every section, a contents page, and one fixed forgot-password question."""
import json, os, secrets, time
from flask import jsonify, request, render_template, redirect

SECTIONS = {"mutual": "Mutual Fund", "expenditure": "Expenditure", "investment": "All Bank Total",
            "newpage": "Tax Portal",  # change the page name here
            "banking": "Banking & Mutual Funds Passwords", "website": "Website & Other Passwords"}
NAMES = {"login": "App login", **SECTIONS}
QUESTION = "What is your secret answer?"  # asked for every "Forgot password?"
ONLINE = bool(os.environ.get("RENDER"))  # Render sets this
# Online, the answer comes from Render's settings. Capital or small letters and extra spaces do not matter.
ANSWER = " ".join(os.environ.get("MF_ANSWER", "").split()).upper() or (secrets.token_hex(32) if ONLINE else "KARAN ANKUR")


def install(app, g):
    path = os.path.join(g["DATA"], "locks.json")
    sessions, fails, tickets = {}, {}, {}

    def load():
        try:
            with open(path, encoding="utf-8") as f:
                d = json.load(f)
            for k in NAMES:  # a page added later opens with the app password
                d.setdefault(k, dict(d["login"]))
            return d
        except FileNotFoundError:
            return None

    def store(d):
        with open(path + ".tmp", "w", encoding="utf-8") as f:
            json.dump(d, f)
        os.replace(path + ".tmp", path)

    def make(text):
        salt = os.urandom(16).hex()
        return [salt, g["scramble"](text, salt)]

    # Online, the first password comes from Render's settings, so a stranger cannot set it first
    if ONLINE and not os.path.exists(path):
        first = os.environ.get("MF_PASSWORD", "")
        if len(first) < 8:
            raise RuntimeError("Set MF_PASSWORD (at least 8 characters) in Render's Environment settings.")
        saved = make(first)
        store({k: {"pw": saved} for k in NAMES})

    def check(key, saved, text):
        """Returns an error message, or '' when correct. Five wrong tries means a 5 minute wait."""
        n, until = fails.get(key, (0, 0))
        if time.time() < until:
            return "Too many wrong tries. Wait 5 minutes."
        if secrets.compare_digest(g["scramble"](text, saved[0]), saved[1]):
            fails.pop(key, None)
            return ""
        fails[key] = (0, time.time() + 300) if n >= 4 else (n + 1, 0)
        return "That is not correct."

    def me():
        return sessions.get(request.cookies.get("gate", ""))

    global open_section_of
    open_section_of = lambda: (me() or {}).get("open")

    def close(s):
        g["TOKENS"].discard(s.pop("token", None))
        g["SEC_TOKENS"].discard(s.pop("sec", None))
        s.pop("open", None)

    def page(view, **kw):
        return render_template("gate.html", view=view, names=NAMES, sections=SECTIONS, question=QUESTION, **kw)

    def sign_in():
        t = secrets.token_hex(16)
        sessions[t] = {}
        resp = redirect("/")
        resp.set_cookie("gate", t, httponly=True, samesite="Strict", secure=ONLINE)
        return resp

    def section_of(p):
        if p == "/api/ncd" or p.startswith("/api/ncd/"):
            return {"newpage", "investment"}
        if p.startswith("/api/undo/"):  # each section can undo only its own changes
            return {p.split("/")[3]}
        if p.startswith(("/api/funds", "/api/withdrawn", "/api/upload")):
            return {"mutual"}
        if p in ("/api/fytax", "/api/others"):
            return {"newpage"}
        if p.startswith("/api/txns"):
            return {"expenditure"}
        if p.startswith(("/api/investments", "/api/tracker")):
            return {"investment"}
        if p.startswith("/api/secrets/"):
            return {"banking"} if p.split("/")[3] in ("bank", "mfapp") else {"website"}
        if p == "/api/docs" or p == "/api/passwords":
            return {"mutual", "expenditure"}
        if p.startswith("/api/docs/"):  # a stored PDF belongs to the section that uploaded it
            did = p.split("/")[3]
            bank = any(t.get("doc") == did for t in g["load_txns"]())
            return {"expenditure"} if bank else {"mutual"}
        return set()

    @app.before_request
    def guard():
        p = request.path
        if p == "/api/phone/sync":  # the phone app; it checks the password itself
            return None
        if p.startswith("/static/"):
            return None
        if load() is None:
            return None if p == "/setup" else redirect("/setup")
        if p in ("/", "/login", "/forgot/login"):
            return None
        s = me()
        if s is None:
            return redirect("/") if not p.startswith("/api/") else (jsonify({"error": "Log in first.", "locked": True}), 403)
        if p.startswith("/api/") and s.get("open") not in section_of(p):
            return jsonify({"error": "This section is locked.", "locked": True}), 403

    @app.route("/setup", methods=["GET", "POST"])
    def setup():
        if load() is not None:
            return redirect("/")
        if request.method == "GET":
            return page("setup")
        f = request.form
        pw = f.get("password", "")
        err = ""
        if len(pw) < 4 or pw != f.get("password2", ""):
            err = "Type the same password twice, at least 4 characters."
        if err:
            return page("setup", error=err)
        saved = make(pw)
        store({k: {"pw": saved} for k in NAMES})
        return sign_in()

    @app.route("/")
    def home():
        s = me()
        if s is None:
            return page("unlock", key="login")
        close(s)  # coming back to the contents page locks every section again
        return page("contents")

    @app.route("/login", methods=["POST"])
    def login():
        err = check("pw", load()["login"]["pw"], request.form.get("password", ""))
        return page("unlock", key="login", error=err) if err else sign_in()

    @app.route("/open/<key>", methods=["GET", "POST"])
    def open_section(key):
        if key not in SECTIONS:
            return redirect("/")
        s = me()
        close(s)
        if request.method == "GET":
            return page("unlock", key=key)
        err = check("pw", load()[key]["pw"], request.form.get("password", ""))
        if err:
            return page("unlock", key=key, error=err)
        s["open"] = key
        for name, pool, wanted in (("token", "TOKENS", ("mutual", "expenditure", "newpage", "investment")), ("sec", "SEC_TOKENS", ("banking", "website"))):
            if key in wanted:
                s[name] = secrets.token_hex(16)
                g[pool].add(s[name])
        return redirect("/section")

    @app.route("/section")
    def section():
        s = me()
        if not s.get("open"):
            return redirect("/")
        info = {"section": s["open"], "title": SECTIONS[s["open"]], "token": s.get("token"), "sec": s.get("sec")}
        html = render_template("index.html")
        extra = "<script>window.GATE=%s</script><script src=\"/static/gate.js?v=20\"></script></body>" % json.dumps(info).replace("<", "\\u003c")
        return html.replace("</body>", extra), 200, {"Cache-Control": "no-store"}

    @app.route("/forgot/<key>", methods=["GET", "POST"])
    def forgot(key):
        d = load()
        if key not in NAMES:
            return redirect("/")
        if request.method == "GET":
            return page("forgot", key=key)
        f = request.form
        if "new" in f:
            new = f.get("new", "")
            if not secrets.compare_digest(tickets.get(key, "-"), f.get("ticket", "")):
                return redirect("/forgot/" + key)
            err = ""
            if len(new) < 4 or new != f.get("again"):
                err = "Type the same new password twice, at least 4 characters."
            if err:
                return page("reset", key=key, ticket=tickets[key], error=err)
            saved = make(new)
            for v in d.values():
                v["pw"] = saved
            store(d)
            tickets.pop(key)
            fails.pop("pw", None)
            return page("unlock", key=key, note="New password saved. Enter it to open.")
        err = check("answer", make(ANSWER), " ".join(f.get("answer", "").split()).upper())
        if err:
            return page("forgot", key=key, error=err)
        tickets[key] = secrets.token_hex(16)
        return page("reset", key=key, ticket=tickets[key])

    @app.route("/logout", methods=["POST"])
    def logout():
        s = sessions.pop(request.cookies.get("gate", ""), None)
        if s:
            close(s)
        return redirect("/")

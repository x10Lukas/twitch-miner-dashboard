"""Weboberfläche für den Twitch Miner (HTTPS, Passwortschutz)."""
import gzip
import json
import os
import re
import secrets
import socket
import ssl
import subprocess
import threading
import time
from datetime import timedelta
from pathlib import Path

from flask import Flask, Response, abort, jsonify, request, send_from_directory, session
from werkzeug.security import check_password_hash, generate_password_hash
from werkzeug.serving import ThreadedWSGIServer

import import_config
import miner_config as mc
import notify
from bets import BetBook
from ledger import Ledger, totals

CONFIG = Path(os.environ.get("CONFIG_DIR", "/config"))
ANALYTICS = Path(os.environ.get("ANALYTICS_DIR", "/analytics"))
PORT = int(os.environ.get("PORT", "8443"))
SETTINGS, CONTROL, AUTH = CONFIG / "settings.json", CONFIG / "control.json", CONFIG / "web_auth.json"
INITIAL_PASSWORD = CONFIG / "initial_password.txt"
TEMPLATE = Path(__file__).with_name("vorlage.json")
STATE, EVENTS = CONFIG / "runtime/state.json", CONFIG / "runtime/events.jsonl"

write_lock = threading.Lock()


def private_write(path, text):
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f:
        f.write(text)


def load_auth():
    auth = mc.read_json(AUTH)
    if auth is None:
        password = secrets.token_urlsafe(12)
        auth = {"hash": generate_password_hash(password), "version": 1,
                "secret": secrets.token_hex(32)}
        private_write(INITIAL_PASSWORD, password + "\n")
        mc.write_json(str(AUTH), auth)
    return auth


def first_settings():
    """Neue Installation: mit der mitgelieferten Vorlage beginnen, falls es eine gibt."""
    if SETTINGS.exists() or not TEMPLATE.exists():
        return
    try:
        settings, _ = import_config.read(TEMPLATE.read_text("utf-8"), mc.validate({})[0])
    except (OSError, ValueError) as error:
        print(f"vorlage.json wird nicht verwendet: {error}", flush=True)
        return
    mc.write_json(str(SETTINGS), settings)


app = Flask(__name__, static_folder=None)
auth = load_auth()
first_settings()
app.config.update(
    SECRET_KEY=auth["secret"], MAX_CONTENT_LENGTH=1024 * 1024,
    SESSION_COOKIE_NAME="miner_session", SESSION_COOKIE_HTTPONLY=True,
    SESSION_COOKIE_SECURE=True, SESSION_COOKIE_SAMESITE="Strict",
    PERMANENT_SESSION_LIFETIME=timedelta(days=14),
)

# --- Zugriffsschutz -------------------------------------------------------
PUBLIC = {"index", "static_file", "logo", "me", "login"}
MAX_FAILS, LOCK_SECONDS = 5, 300
fails, fails_lock = {}, threading.Lock()


def logged_in():
    return auth.get("open") is True or session.get("v") == auth["version"]


@app.before_request
def guard():
    # Eigener Header: fremde Seiten können ihn ohne CORS-Freigabe nicht senden
    if request.method not in ("GET", "HEAD") and request.headers.get("X-Miner-UI") != "1":
        abort(403)
    if request.endpoint not in PUBLIC and not logged_in():
        return jsonify(error="Bitte anmelden."), 401


@app.after_request
def headers(response):
    response.headers.update({
        "Content-Security-Policy": "default-src 'self'; img-src 'self' data:; "
                                   "frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
        "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer",
        "Cache-Control": "no-store" if request.path.startswith("/api/") else "no-cache",
    })
    # Der Zustand von hunderten Kanälen wird alle paar Sekunden geladen
    if response.mimetype == "application/json" and "gzip" in request.headers.get("Accept-Encoding", ""):
        data = response.get_data()
        if len(data) > 1000:
            response.set_data(gzip.compress(data, 5))
            response.headers["Content-Encoding"] = "gzip"
            response.headers["Vary"] = "Accept-Encoding"
    return response


def throttled(ip):
    """Sekunden bis zum nächsten erlaubten Versuch."""
    now = time.time()
    with fails_lock:
        for key in [k for k, (_, t) in fails.items() if now - t > LOCK_SECONDS]:
            del fails[key]
        count, last = fails.get(ip, (0, 0))
        return int(LOCK_SECONDS - (now - last)) + 1 if count >= MAX_FAILS else 0


def check_password(password):
    """Prüft das Passwort und zählt Fehlversuche; gibt eine Fehlerantwort oder None zurück."""
    ip = request.remote_addr
    wait = throttled(ip)
    if wait:
        return jsonify(error=f"Zu viele Versuche. Bitte {wait} Sekunden warten."), 429
    if isinstance(password, str) and check_password_hash(auth["hash"], password[:200]):
        with fails_lock:
            fails.pop(ip, None)
        return None
    with fails_lock:
        fails[ip] = (fails.get(ip, (0, 0))[0] + 1, time.time())
    return jsonify(error="Das Passwort stimmt nicht."), 403


def body():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        abort(400)
    return data


@app.get("/")
def index():
    return send_from_directory("static", "index.html")


@app.get("/static/<path:name>")
def static_file(name):
    return send_from_directory("static", name)


@app.get("/api/me")
def me():
    return jsonify(logged_in=logged_in(), protected=not auth.get("open"),
                   name=current_settings()["appearance"]["name"])


@app.get("/logo")
def logo():
    data = mc.logo_bytes(current_settings()["appearance"]["logo"])
    if data is None:
        return send_from_directory("static", "icon.svg")
    return Response(data, mimetype="image/png")


@app.post("/api/login")
def login():
    problem = check_password(body().get("password"))
    if problem:
        return problem
    session.clear()
    session["v"], session.permanent = auth["version"], True
    return jsonify(ok=True)


@app.post("/api/logout")
def logout():
    session.clear()
    return jsonify(ok=True)


@app.post("/api/password")
def change_password():
    data = body()
    new = data.get("new")
    if not isinstance(new, str) or not 10 <= len(new) <= 200:
        return jsonify(error="Das neue Passwort braucht mindestens 10 Zeichen."), 400
    problem = check_password(data.get("current"))
    if problem:
        return problem
    with write_lock:
        auth.update(hash=generate_password_hash(new), version=auth["version"] + 1)
        mc.write_json(str(AUTH), auth)
        INITIAL_PASSWORD.unlink(missing_ok=True)
    session["v"] = auth["version"]
    return jsonify(ok=True)


@app.post("/api/protection")
def protection():
    """Schaltet den Passwortschutz um. Beide Richtungen verlangen das Passwort:

    aus, damit es kein Fremder abschaltet; an, damit sich niemand selbst aussperrt.
    """
    data = body()
    if not isinstance(data.get("on"), bool):
        abort(400)
    problem = check_password(data.get("current"))
    if problem:
        return problem
    with write_lock:
        auth["open"] = not data["on"]
        mc.write_json(str(AUTH), auth)
    session["v"], session.permanent = auth["version"], True
    return jsonify(ok=True)


# --- Miner ----------------------------------------------------------------
def current_settings():
    return mc.validate(mc.read_json(SETTINGS, {}) or {})[0]


def miner_version():
    """Beide Container nutzen dasselbe Image, also steht die Version auch hier."""
    try:
        text = Path("/usr/src/app/TwitchChannelPointsMiner/__init__.py").read_text(encoding="utf-8")
        return re.search(r'__version__\s*=\s*"([^"]+)"', text)[1]
    except (OSError, TypeError):
        return None


@app.get("/api/meta")
def meta():
    return jsonify(events=mc.EVENTS, colors=mc.COLORS, priorities=mc.PRIORITIES,
                   strategies=mc.STRATEGIES, delay_modes=mc.DELAY_MODES,
                   conditions=mc.CONDITIONS, filter_keys=mc.FILTER_KEYS, chat=mc.CHAT,
                   levels=mc.LEVELS, switches=mc.SWITCHES, secret=mc.SECRET_SET,
                   secrets=[f"notifications.{a}.{b}" for a, b in mc.SECRETS],
                   version=miner_version())


@app.get("/api/state")
def get_state():
    state = mc.read_json(STATE, {}) or {}
    if time.time() - state.get("heartbeat", 0) > 30:
        state["status"] = "offline"
    state["now"] = time.time()
    state["watching"] = ledger.watching() if state["status"] == "running" else []
    state["saved_rev"] = mc.revision(current_settings())
    return jsonify(state)


@app.get("/api/settings")
def get_settings():
    settings = current_settings()
    return jsonify(settings=mc.mask(settings), rev=mc.revision(settings))


@app.put("/api/settings")
def put_settings():
    data = body()
    with write_lock:
        current = current_settings()
        if data.get("rev") != mc.revision(current):
            return jsonify(error="Die Einstellungen wurden inzwischen woanders geändert. "
                                 "Bitte die Seite neu laden."), 409
        settings, errors = mc.validate(mc.unmask(data.get("settings"), current))
        if errors:
            return jsonify(error="Einige Eingaben stimmen noch nicht.", fields=errors), 422
        mc.write_json(str(SETTINGS), settings)
    return jsonify(settings=mc.mask(settings), rev=mc.revision(settings))


@app.post("/api/settings/import")
def import_settings():
    """Liest eine Sicherung oder run.py, ohne sie zu speichern."""
    text = body().get("text")
    if not isinstance(text, str):
        abort(400)
    current = current_settings()
    try:
        settings, notes = import_config.read(text, current)
    except ValueError as error:
        return jsonify(error=str(error)), 422
    shown = mc.mask(settings)
    for section, key in mc.SECRETS:  # neue Zugangsdaten aus der Datei müssen mitgespeichert werden
        if settings["notifications"][section][key] != current["notifications"][section][key]:
            shown["notifications"][section][key] = settings["notifications"][section][key]
    return jsonify(settings=shown, notes=notes)


@app.post("/api/notify/<name>/test")
def notify_test(name):
    if name not in notify.SENDERS:
        abort(404)
    current = current_settings()
    values = mc.unmask({"notifications": {name: {**body(), "enabled": True}}}, current)["notifications"][name]
    settings, errors = mc.validate(
        {**current, "notifications": {**current["notifications"], name: values}})
    fields = {k: v for k, v in errors.items() if k.startswith(f"notifications.{name}.")}
    if fields:
        return jsonify(error="Einige Eingaben fehlen noch.", fields=fields), 422
    problem = notify.send_test(name, settings["notifications"][name])
    return (jsonify(error=problem), 502) if problem else jsonify(ok=True)


@app.post("/api/miner/<action>")
def miner(action):
    if action not in ("start", "stop", "restart", "relogin"):
        abort(404)
    with write_lock:
        control = mc.read_json(CONTROL, {}) or {}
        control["paused"] = action == "stop"
        if action in ("restart", "relogin"):
            control["restart"] = secrets.token_hex(8)
        if action == "relogin":
            control["relogin"] = True
        mc.write_json(str(CONTROL), control)
    return jsonify(ok=True)


@app.get("/api/events")
def events():
    after = request.args.get("after", 0, type=int)
    rows = []
    if EVENTS.exists():
        with open(EVENTS, encoding="utf-8") as f:
            for line in f:
                try:
                    row = json.loads(line)
                except ValueError:
                    continue  # Zeile wird gerade geschrieben
                if row["id"] > after:
                    rows.append(row)
    return jsonify(rows[-1500:])


@app.get("/api/history/<name>")
def history(name):
    user = current_settings()["username"]
    if not mc.NAME.fullmatch(name) or not mc.NAME.fullmatch(user):
        abort(404)
    days = min(max(request.args.get("days", 7, type=int), 1), 3650)
    data = mc.read_json(ANALYTICS / user / f"{name.lower()}.json", {}) or {}
    since = (time.time() - days * 86400) * 1000
    points = sorted((p for p in data.get("series", []) if p["x"] >= since), key=lambda p: p["x"])
    return jsonify([{"x": p["x"], "y": p["y"], "z": p.get("z")} for p in points])


ledger = Ledger(CONFIG / "points")
bets = BetBook(CONFIG / "points" / "bets.json")
PERIODS = {"today": 1, "7": 7, "30": 30, "all": None}


def keep_ledger():
    while True:
        try:
            ledger.update(mc.read_json(STATE, {}) or {}, current_settings()["logger"]["time_zone"])
            bets.update(EVENTS)
        except Exception as error:
            print(f"Punkte-Tagebuch: {type(error).__name__}: {error}", flush=True)
        time.sleep(5)


@app.get("/api/points/<period>")
def points(period):
    if period == "start":
        state = mc.read_json(STATE, {}) or {}
        rows = {s["name"]: t for s in state.get("streamers", []) if (t := totals(s))}
        return jsonify(rows=rows, since=None)
    if period not in PERIODS:
        abort(404)
    rows, since = ledger.rows(PERIODS[period])
    return jsonify(rows=rows, since=since)


@app.get("/api/daily")
def daily():
    return jsonify(ledger.daily(min(max(request.args.get("days", 14, type=int), 1), 365)))


@app.get("/api/bets")
def bet_book():
    rows, _ = ledger.rows(None)
    net = sum(r["bets"][0] for r in rows.values() if "bets" in r)
    return jsonify(**bets.summary(), net=net)


# --- HTTPS-Server ---------------------------------------------------------
def certificate():
    folder = CONFIG / "tls"
    folder.mkdir(mode=0o700, exist_ok=True)
    cert, key = folder / "cert.pem", folder / "key.pem"
    valid = cert.exists() and key.exists() and subprocess.run(
        ["openssl", "x509", "-checkend", str(30 * 86400), "-noout", "-in", str(cert)],
        capture_output=True).returncode == 0
    if not valid:
        subprocess.run(
            ["openssl", "req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1",
             "-nodes", "-days", "800", "-subj", "/CN=Twitch Miner",
             "-addext", "subjectAltName=DNS:twitch-miner,DNS:localhost,IP:127.0.0.1",
             "-keyout", str(key), "-out", str(cert)], check=True, capture_output=True)
        key.chmod(0o600)
    return cert, key


class Server(ThreadedWSGIServer):
    """TLS-Handshake im Thread der Verbindung statt im Hauptthread.

    Sonst könnte ein einzelner Scanner, der die Verbindung offen hält, alle blockieren.
    """

    daemon_threads = True
    tls = None

    def finish_request(self, conn, address):
        conn.settimeout(20)
        try:
            first = conn.recv(1, socket.MSG_PEEK)
            if first != b"\x16":  # kein TLS: Browser hat http:// aufgerufen
                if first:
                    self.redirect(conn)
                return
            with self.tls.wrap_socket(conn, server_side=True) as secure:
                super().finish_request(secure, address)
        except OSError:  # auch ssl.SSLError und Zeitüberschreitung
            pass

    @staticmethod
    def redirect(conn):
        text = conn.recv(8192).decode("latin-1")
        host = next((line[5:].strip() for line in text.split("\r\n")
                     if line.lower().startswith("host:")), "")
        if text.startswith(("GET ", "HEAD ")) and host and all(c.isalnum() or c in ".-:[]" for c in host):
            conn.sendall(f"HTTP/1.1 308 Permanent Redirect\r\nLocation: https://{host}/\r\n"
                         "Content-Length: 0\r\nConnection: close\r\n\r\n".encode())


def serve():
    server = Server("0.0.0.0", PORT, app)
    server.tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    server.tls.load_cert_chain(*certificate())
    server.ssl_context = server.tls  # Flask erkennt daran https
    print(f"Weboberfläche läuft auf https://0.0.0.0:{PORT}", flush=True)
    threading.Thread(target=keep_ledger, name="Tagebuch", daemon=True).start()
    server.serve_forever()


if __name__ == "__main__":
    serve()

"""Gemeinsames Einstellungsmodell für Miner (run.py) und Weboberfläche (app.py).

Nur Standardbibliothek, damit beide Container die Datei ohne weitere
Abhängigkeiten laden können.
"""
import base64
import binascii
import copy
import hashlib
import json
import os
import re
import tempfile
from zoneinfo import ZoneInfo

EVENTS = [
    "STREAMER_ONLINE", "STREAMER_OFFLINE", "GAIN_FOR_RAID", "GAIN_FOR_CLAIM",
    "GAIN_FOR_WATCH", "GAIN_FOR_WATCH_STREAK", "BET_WIN", "BET_LOSE", "BET_REFUND",
    "BET_FILTERS", "BET_GENERAL", "BET_FAILED", "BET_START", "BONUS_CLAIM",
    "MOMENT_CLAIM", "JOIN_RAID", "DROP_CLAIM", "DROP_STATUS", "CHAT_MENTION",
]
COLORS = ["RESET", "BLACK", "RED", "GREEN", "YELLOW", "BLUE", "MAGENTA", "CYAN", "WHITE"]
PRIORITIES = ["STREAK", "DROPS", "ORDER", "SUBSCRIBED", "POINTS_ASCENDING", "POINTS_DESCENDING"]
STRATEGIES = ["SMART", "SMART_MONEY", "MOST_VOTED", "HIGH_ODDS", "PERCENTAGE"] + [
    f"NUMBER_{n}" for n in range(1, 9)
]
DELAY_MODES = ["FROM_END", "FROM_START", "PERCENTAGE"]
CONDITIONS = ["LTE", "LT", "GTE", "GT"]
FILTER_KEYS = [
    "total_users", "total_points", "percentage_users", "odds_percentage", "odds",
    "top_points", "decision_users", "decision_points",
]
CHAT = ["ONLINE", "ALWAYS", "OFFLINE", "NEVER"]
LEVELS = ["DEBUG", "INFO", "WARNING", "ERROR"]
SWITCHES = [
    "make_predictions", "follow_raid", "claim_drops", "claim_moments",
    "watch_streak", "community_goals",
]

# Platzhalter: "Wert ist gesetzt, wird aber nicht an den Browser geschickt".
SECRET_SET = "__gesetzt__"
SECRETS = [
    ("telegram", "token"), ("discord", "webhook_api"), ("webhook", "endpoint"),
    ("matrix", "password"), ("pushover", "userkey"), ("pushover", "token"),
    ("gotify", "endpoint"),
]

_EV = ["BET_WIN", "BET_LOSE", "BET_FAILED", "DROP_CLAIM", "CHAT_MENTION"]

LOGO_LIMIT = 200_000  # Zeichen; der Browser verkleinert Bilder vorher
PNG = "data:image/png;base64,"

DEFAULTS = {
    "appearance": {"name": "Twitch Miner", "logo": ""},
    "username": "",
    "claim_drops_startup": False,
    "disable_ssl_cert_verification": False,
    "disable_at_in_nickname": False,
    "priority": ["STREAK", "DROPS", "ORDER"],
    "analytics": {"enabled": True, "refresh": 5, "days_ago": 7},
    "logger": {
        "save": True, "console_level": "INFO", "file_level": "INFO",
        "console_username": False, "auto_clear": True, "time_zone": "Europe/Berlin",
        "emoji": True, "less": False, "colored": True,
        "colors": {**{e: "RESET" for e in EVENTS}, "BET_WIN": "GREEN", "BET_LOSE": "RED"},
    },
    "notifications": {
        "telegram": {"enabled": False, "chat_id": "", "token": "",
                     "disable_notification": True, "events": _EV},
        "discord": {"enabled": False, "webhook_api": "", "events": _EV},
        "webhook": {"enabled": False, "endpoint": "", "method": "GET", "events": _EV},
        "matrix": {"enabled": False, "username": "", "password": "",
                   "homeserver": "matrix.org", "room_id": "", "events": _EV},
        "pushover": {"enabled": False, "userkey": "", "token": "", "priority": 0,
                     "sound": "pushover", "events": _EV},
        "gotify": {"enabled": False, "endpoint": "", "priority": 8, "events": _EV},
    },
    "defaults": {
        "make_predictions": True, "follow_raid": True, "claim_drops": True,
        "claim_moments": True, "watch_streak": True, "community_goals": False,
        "chat": "ONLINE",
        "bet": {
            "strategy": "SMART", "percentage": 5, "percentage_gap": 20,
            "max_points": 50000, "minimum_points": 20000, "stealth_mode": True,
            "delay_mode": "FROM_END", "delay": 6,
            "filter": {"enabled": True, "by": "total_users", "where": "LTE", "value": 800},
        },
    },
    "streamers": [],
    "blacklist": [],
    "followers": True,
    "followers_order": "ASC",
}

NAME = re.compile(r"[A-Za-z0-9_]{1,25}")
PLAIN = re.compile(r"[^\s/?#@]+")


class _Check:
    """Sammelt bereinigte Werte und Fehlermeldungen (Pfad -> Text)."""

    def __init__(self):
        self.errors = {}

    def fail(self, path, text):
        self.errors.setdefault(path, text)

    def boolean(self, path, value):
        if not isinstance(value, bool):
            self.fail(path, "Muss an oder aus sein.")
        return value

    def choice(self, path, value, options):
        if value not in options:
            self.fail(path, "Bitte einen Wert aus der Liste wählen.")
        return value

    def number(self, path, value, low, high, whole=True):
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            self.fail(path, "Bitte eine Zahl eingeben.")
            return value
        if not low <= value <= high:  # fängt auch NaN ab
            self.fail(path, f"Muss zwischen {low} und {high} liegen.")
            return value
        if whole and value != int(value):
            self.fail(path, "Bitte eine ganze Zahl eingeben.")
            return value
        return int(value) if whole else value

    def text(self, path, value, required=False, limit=500):
        if not isinstance(value, str):
            self.fail(path, "Bitte Text eingeben.")
            return ""
        value = value.strip()
        if required and not value:
            self.fail(path, "Darf nicht leer sein.")
        elif len(value) > limit or any(ord(c) < 32 for c in value):
            self.fail(path, "Zu lang oder enthält ungültige Zeichen.")
        return value

    def subset(self, path, value, options):
        if not isinstance(value, list) or any(v not in options for v in value):
            self.fail(path, "Enthält einen unbekannten Eintrag.")
            return []
        return list(dict.fromkeys(value))

    def name(self, path, value):
        value = value.strip() if isinstance(value, str) else ""
        if not NAME.fullmatch(value):
            self.fail(path, "Nur Buchstaben, Ziffern und _ (höchstens 25 Zeichen).")
        return value


def merge(base, given):
    """Ergänzt fehlende Schlüssel aus base und verwirft unbekannte."""
    if not isinstance(base, dict):
        return copy.deepcopy(given)
    given = given if isinstance(given, dict) else {}
    return {k: merge(v, given[k]) if k in given else copy.deepcopy(v) for k, v in base.items()}


def _streamer_settings(c, path, raw, parent=None):
    """Prüft Streamer-Einstellungen. Mit parent sind es Abweichungen: None = Standard."""
    partial = parent is not None
    raw = raw if isinstance(raw, dict) else {}
    out = {}

    def take(src, key, check, dst, base):
        value = src.get(key)
        if value is None and partial:
            return
        dst[key] = check(f"{base}.{key}", value)

    for key in SWITCHES:
        take(raw, key, c.boolean, out, path)
    take(raw, "chat", lambda p, v: c.choice(p, v, CHAT), out, path)

    src = raw.get("bet") if isinstance(raw.get("bet"), dict) else {}
    bet, bp = {}, f"{path}.bet"
    take(src, "strategy", lambda p, v: c.choice(p, v, STRATEGIES), bet, bp)
    take(src, "percentage", lambda p, v: c.number(p, v, 1, 100), bet, bp)
    take(src, "percentage_gap", lambda p, v: c.number(p, v, 0, 100), bet, bp)
    take(src, "max_points", lambda p, v: c.number(p, v, 10, 250000), bet, bp)
    take(src, "minimum_points", lambda p, v: c.number(p, v, 0, 10**9), bet, bp)
    take(src, "stealth_mode", c.boolean, bet, bp)
    take(src, "delay_mode", lambda p, v: c.choice(p, v, DELAY_MODES), bet, bp)
    take(src, "delay", lambda p, v: c.number(p, v, 0, 1800, whole=False), bet, bp)

    inherited = parent["bet"] if partial else {}
    mode = bet.get("delay_mode", inherited.get("delay_mode"))
    delay = bet.get("delay", inherited.get("delay"))
    own = not partial or "delay" in bet or "delay_mode" in bet
    if own and mode == "PERCENTAGE" and isinstance(delay, (int, float)) and delay > 1:
        c.fail(f"{bp}.delay", "Als Anteil angeben: 0 bis 1 (0,5 = nach der Hälfte der Zeit).")

    flt = src.get("filter")
    if isinstance(flt, dict):
        fp = f"{bp}.filter"
        bet["filter"] = {
            "enabled": c.boolean(f"{fp}.enabled", flt.get("enabled")),
            "by": c.choice(f"{fp}.by", flt.get("by"), FILTER_KEYS),
            "where": c.choice(f"{fp}.where", flt.get("where"), CONDITIONS),
            "value": c.number(f"{fp}.value", flt.get("value"), 0, 10**12, whole=False),
        }
    elif not partial:
        c.fail(f"{bp}.filter", "Filter fehlt.")
    if bet or not partial:
        out["bet"] = bet
    return out


def logo_bytes(value):
    """Bilddaten des Logos oder None. Nur PNG, damit nie fremder Code ausgeliefert wird."""
    if not isinstance(value, str) or not value.startswith(PNG) or len(value) > LOGO_LIMIT:
        return None
    try:
        data = base64.b64decode(value[len(PNG):], validate=True)
    except (binascii.Error, ValueError):
        return None
    return data if data.startswith(b"\x89PNG\r\n\x1a\n") else None


def validate(raw):
    """Gibt (bereinigte Einstellungen, Fehler) zurück."""
    c = _Check()
    d = merge(DEFAULTS, raw)
    look = d["appearance"]
    look["name"] = c.text("appearance.name", look["name"], required=True, limit=40)
    if look["logo"] != "" and logo_bytes(look["logo"]) is None:
        c.fail("appearance.logo", "Bitte ein Bild wählen (PNG, höchstens 150 KB).")
        look["logo"] = ""
    d["username"] = c.name("username", d["username"])
    for key in ("claim_drops_startup", "disable_ssl_cert_verification",
                "disable_at_in_nickname", "followers"):
        c.boolean(key, d[key])
    d["priority"] = c.subset("priority", d["priority"], PRIORITIES)
    if not d["priority"]:
        c.fail("priority", "Mindestens eine Regel auswählen.")
    c.choice("followers_order", d["followers_order"], ["ASC", "DESC"])

    a = d["analytics"]
    c.boolean("analytics.enabled", a["enabled"])
    a["refresh"] = c.number("analytics.refresh", a["refresh"], 1, 1440)
    a["days_ago"] = c.number("analytics.days_ago", a["days_ago"], 1, 3650)

    log = d["logger"]
    for key in ("save", "console_username", "auto_clear", "emoji", "less", "colored"):
        c.boolean(f"logger.{key}", log[key])
    for key in ("console_level", "file_level"):
        c.choice(f"logger.{key}", log[key], LEVELS)
    log["time_zone"] = c.text("logger.time_zone", log["time_zone"], required=True)
    try:
        ZoneInfo(log["time_zone"])
    except Exception:
        c.fail("logger.time_zone", "Unbekannte Zeitzone, z. B. Europe/Berlin.")
    for event, color in log["colors"].items():
        c.choice(f"logger.colors.{event}", color, COLORS)

    for name, n in d["notifications"].items():
        p, on = f"notifications.{name}", n["enabled"] is True
        c.boolean(f"{p}.enabled", n["enabled"])
        n["events"] = c.subset(f"{p}.events", n["events"], EVENTS)
        for key in ("token", "userkey", "password", "username", "room_id", "sound"):
            if key in n:
                n[key] = c.text(f"{p}.{key}", n[key], required=on)
        for key in ("webhook_api", "endpoint"):
            if key in n:
                n[key] = c.text(f"{p}.{key}", n[key], required=on, limit=2000)
                if n[key] and not re.match(r"https?://[^\s/]+", n[key]):
                    c.fail(f"{p}.{key}", "Muss mit http:// oder https:// beginnen.")
    n = d["notifications"]
    t = n["telegram"]
    t["chat_id"] = c.text("notifications.telegram.chat_id", str(t["chat_id"]), t["enabled"] is True)
    if t["chat_id"] and not re.fullmatch(r"-?\d+|@\w+", t["chat_id"]):
        c.fail("notifications.telegram.chat_id", "Eine Zahl oder @kanalname.")
    c.boolean("notifications.telegram.disable_notification", t["disable_notification"])
    c.choice("notifications.webhook.method", n["webhook"]["method"], ["GET", "POST"])
    m = n["matrix"]
    m["homeserver"] = c.text("notifications.matrix.homeserver", m["homeserver"], m["enabled"] is True)
    if m["homeserver"] and not PLAIN.fullmatch(m["homeserver"]):
        c.fail("notifications.matrix.homeserver", "Nur der Servername, z. B. matrix.org.")
    n["pushover"]["priority"] = c.number(
        "notifications.pushover.priority", n["pushover"]["priority"], -2, 1)
    n["gotify"]["priority"] = c.number(
        "notifications.gotify.priority", n["gotify"]["priority"], 0, 10)

    d["defaults"] = _streamer_settings(c, "defaults", d["defaults"])

    streamers, seen = [], set()
    for i, s in enumerate(d["streamers"] if isinstance(d["streamers"], list) else []):
        s = s if isinstance(s, dict) else {}
        p = f"streamers.{i}"
        name = c.name(f"{p}.username", s.get("username")).lower()
        if name in seen:
            c.fail(f"{p}.username", f"{name} steht schon in der Liste.")
        seen.add(name)
        streamers.append({
            "username": name,
            "enabled": c.boolean(f"{p}.enabled", s.get("enabled", True)),
            "overrides": _streamer_settings(c, f"{p}.overrides", s.get("overrides"), d["defaults"]),
        })
    d["streamers"] = streamers
    names = d["blacklist"] if isinstance(d["blacklist"], list) else []
    d["blacklist"] = list(dict.fromkeys(
        c.name(f"blacklist.{i}", v).lower() for i, v in enumerate(names)))
    if not d["followers"] and not any(s["enabled"] for s in streamers):
        c.fail("streamers", "Ohne gefolgte Kanäle muss mindestens ein Streamer aktiv sein.")
    return d, c.errors


def mask(settings):
    out = copy.deepcopy(settings)
    for section, key in SECRETS:
        if out["notifications"][section][key]:
            out["notifications"][section][key] = SECRET_SET
    return out


def unmask(raw, current):
    """Setzt unveränderte Geheimnisse aus den gespeicherten Einstellungen ein."""
    out = copy.deepcopy(raw)
    for section, key in SECRETS:
        try:
            if out["notifications"][section][key] == SECRET_SET:
                out["notifications"][section][key] = current["notifications"][section][key]
        except (KeyError, TypeError):
            pass
    return out


def revision(settings):
    blob = json.dumps(settings, sort_keys=True, ensure_ascii=False)
    return hashlib.sha256(blob.encode()).hexdigest()[:16]


def read_json(path, default=None):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (FileNotFoundError, json.JSONDecodeError):
        return default


def write_json(path, data):
    """Atomar und nur für den Besitzer lesbar (mkstemp legt mit 0600 an)."""
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(path), prefix=".tmp-")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
        os.replace(tmp, path)
    except BaseException:
        os.unlink(tmp)
        raise

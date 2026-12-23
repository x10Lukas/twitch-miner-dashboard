# -*- coding: utf-8 -*-
"""Startet den Miner mit den Einstellungen aus config/settings.json.

Alle Einstellungen werden in der Weboberfläche geändert, nicht hier. Was ohne
Neustart geht, wird nach dem Speichern sofort übernommen (apply_live).
Start, Stopp und Neustart kommen über config/control.json; der aktuelle
Zustand steht in config/runtime/. Der Prozess beendet sich für einen
Neustart selbst, Docker startet ihn dann wieder (restart: unless-stopped).
"""
import json
import logging
import os
import re
import signal
import threading
import time
from pathlib import Path

import miner_config as mc
from TwitchChannelPointsMiner import TwitchChannelPointsMiner
from TwitchChannelPointsMiner.classes.Chat import ChatPresence, ThreadChat
from TwitchChannelPointsMiner.classes.Discord import Discord
from TwitchChannelPointsMiner.classes.Gotify import Gotify
from TwitchChannelPointsMiner.classes.Matrix import Matrix
from TwitchChannelPointsMiner.classes.Pushover import Pushover
from TwitchChannelPointsMiner.classes.Settings import Events, FollowersOrder, Priority, Settings
from TwitchChannelPointsMiner.classes.Telegram import Telegram
from TwitchChannelPointsMiner.classes.Twitch import Twitch
from TwitchChannelPointsMiner.classes.Webhook import Webhook
from TwitchChannelPointsMiner.classes.entities.Bet import (
    BetSettings, Condition, DelayMode, FilterCondition, Strategy)
from TwitchChannelPointsMiner.classes.entities.PubsubTopic import PubsubTopic
from TwitchChannelPointsMiner.classes.entities.Streamer import Streamer, StreamerSettings
from TwitchChannelPointsMiner.logger import ColorPalette, LoggerSettings

logger = logging.getLogger("miner-ui")
BASE = Path(__file__).resolve().parent
CONFIG = BASE / "config"
SETTINGS, CONTROL = CONFIG / "settings.json", CONFIG / "control.json"
RUNTIME = CONFIG / "runtime"
STATE, EVENTS_FILE = RUNTIME / "state.json", RUNTIME / "events.jsonl"
RUNTIME.mkdir(parents=True, exist_ok=True)

STOP_TIMEOUT = 60  # Sekunden, bis ein hängendes Beenden abgebrochen wird

# --- Geheimnisse aus allen Logs entfernen --------------------------------
# Der Miner schreibt auf DEBUG das Twitch-Token und urllib3 die Webhook-URLs mit.
REDACT = [
    (re.compile(r'("auth_token"\s*:\s*")[^"]+'), r"\1***"),
    (re.compile(r"((?:access_token|token)=)[^&\s\"']+"), r"\1***"),
    (re.compile(r"(oauth:|OAuth |Bearer )[A-Za-z0-9]+"), r"\1***"),
    (re.compile(r"(/bot)\d+:[^/\s\"]+"), r"\1***"),
    (re.compile(r"(/api/webhooks/)[^\s\"?]+"), r"\1***"),
]
_factory = logging.getLogRecordFactory()


def _redacting_factory(*args, **kwargs):
    record = _factory(*args, **kwargs)
    try:
        text = record.getMessage()
    except Exception:
        return record
    clean = text
    for pattern, replacement in REDACT:
        clean = pattern.sub(replacement, clean)
    if clean != text:
        record.msg, record.args = clean, ()
    return record


logging.setLogRecordFactory(_redacting_factory)


class State:
    """Zustand für die Weboberfläche."""

    def __init__(self):
        self.lock = threading.Lock()
        self.data = {"status": "starting", "error": None, "login_code": None,
                     "login_expires": None, "started": None, "applied_rev": None,
                     "username": None, "pending": [],
                     "waiting": False, "total": 0, "progress": 0, "streamers": []}
        self.miner = None
        self.applier = None

    def set(self, **values):
        with self.lock:
            self.data.update(values)
        self.write()

    def _streamers(self):
        start = self.miner.original_streamers
        rows = []
        for i, s in enumerate(list(self.miner.streamers)):
            stream = s.stream
            rows.append({
                "name": s.username, "online": bool(s.is_online),
                "points": s.channel_points,
                "gained": s.channel_points - start[i] if i < len(start) else 0,
                "title": stream.title if s.is_online else None,
                "game": stream.game_name() if s.is_online else None,
                "viewers": stream.viewers_count if s.is_online else None,
                "history": {k: dict(v) for k, v in list(s.history.items())},
            })
        return rows

    def write(self):
        with self.lock:
            if self.miner is not None:
                rows = self.data["streamers"] = self._streamers()
                if self.data["total"]:
                    # Zwei Durchläufe: erst Kanal-IDs, dann Punktestände
                    done = len(rows) + sum(1 for r in rows if r["points"])
                    self.data["progress"] = min(99, round(50 * done / self.data["total"]))
                if self.data["status"] in ("loading", "login") and self.miner.ws_pool is not None:
                    self.data["status"] = "running"
            self.data["heartbeat"] = time.time()
            mc.write_json(str(STATE), self.data)


state = State()


class EventLog(logging.Handler):
    """Schreibt INFO und höher als JSON-Zeilen, begrenzt auf KEEP Einträge."""

    KEEP = 3000

    def __init__(self):
        super().__init__(logging.INFO)
        lines = self._lines()[-self.KEEP:]
        self.next_id = (json.loads(lines[-1])["id"] + 1) if lines else 1
        self._rewrite(lines)

    @staticmethod
    def _lines():
        if not EVENTS_FILE.exists():
            return []
        good = []
        for line in EVENTS_FILE.read_text(encoding="utf-8").splitlines():
            try:
                json.loads(line)["id"]
                good.append(line)
            except (ValueError, KeyError, TypeError):
                pass
        return good

    def _rewrite(self, lines):
        tmp = EVENTS_FILE.with_suffix(".tmp")
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.writelines(line + "\n" for line in lines)
        os.replace(tmp, EVENTS_FILE)
        self.count = len(lines)

    def emit(self, record):
        if record.name.startswith("werkzeug"):
            return
        try:
            text = record.getMessage().strip()
            code = re.search(r"enter this code: (\S+)", text)
            if code:
                # Zustand aktualisieren, ohne auf das Schreiben der Datei zu warten
                state.data.update(status="login", login_code=code.group(1),
                                  login_expires=time.time() + 1800)
            elif record.funcName in ("run", "mine") and text.startswith(("Load ", "Loading data")):
                state.data.update(status="loading", login_code=None, login_expires=None)
                total = re.match(r"Loading data for (\d+)", text)
                if total:
                    state.data["total"] = int(total.group(1))
            event = getattr(record, "event", None)
            entry = {"id": self.next_id, "t": record.created, "level": record.levelname,
                     "event": str(event) if event else None, "msg": text[:2000]}
            self.next_id += 1
            with open(EVENTS_FILE, "a", encoding="utf-8") as f:
                f.write(json.dumps(entry, ensure_ascii=False) + "\n")
            self.count += 1
            if self.count > self.KEEP * 2:
                self._rewrite(self._lines()[-self.KEEP:])
        except Exception:
            self.handleError(record)


def control():
    return mc.read_json(CONTROL, {}) or {}


# --- Einstellungen in Miner-Objekte übersetzen ----------------------------
# Trifft immer zu. None würde der Miner als "Standardfilter übernehmen" verstehen.
NO_FILTER = {"by": "total_users", "where": "GTE", "value": 0}
NOTIFIERS = {"telegram": Telegram, "discord": Discord, "webhook": Webhook,
             "matrix": Matrix, "pushover": Pushover, "gotify": Gotify}
TOPICS = {"follow_raid": "raid", "make_predictions": "predictions-channel-v1",
          "claim_moments": "community-moments-channel-v1",
          "community_goals": "community-points-channel-v1"}


def effective(settings, name=None):
    """Standardwerte plus Abweichungen des Streamers."""
    result = {**settings["defaults"], "bet": dict(settings["defaults"]["bet"])}
    for s in settings["streamers"]:
        if s["username"] == name:
            result.update({k: v for k, v in s["overrides"].items() if k != "bet"})
            result["bet"].update(s["overrides"].get("bet", {}))
    return result


def bet_values(bet):
    values = dict(bet)
    flt = values.pop("filter")
    flt = flt if flt["enabled"] else NO_FILTER
    values["filter_condition"] = FilterCondition(
        by=flt["by"], where=Condition[flt["where"]], value=flt["value"])
    values["strategy"] = Strategy[values["strategy"]]
    values["delay_mode"] = DelayMode[values["delay_mode"]]
    return values


def streamer_settings(values):
    values = dict(values)
    bet = BetSettings(**bet_values(values.pop("bet")))
    return StreamerSettings(chat=ChatPresence[values.pop("chat")], bet=bet, **values)


def notifier(name, values):
    values = dict(values)
    if not values.pop("enabled"):
        return None
    values["events"] = [Events[e] for e in values["events"]]
    if name == "telegram" and not values["chat_id"].startswith("@"):
        values["chat_id"] = int(values["chat_id"])
    try:
        return NOTIFIERS[name](**values)
    except Exception as error:  # z. B. Matrix-Server nicht erreichbar
        logger.error(f"{name}: Benachrichtigungen nicht verfügbar ({type(error).__name__})")
        return None


def build(settings):
    log = dict(settings["logger"])
    colors = log.pop("colors")
    log["console_level"] = getattr(logging, log["console_level"])
    log["file_level"] = getattr(logging, log["file_level"])
    miner = TwitchChannelPointsMiner(
        username=settings["username"],
        claim_drops_startup=settings["claim_drops_startup"],
        priority=[Priority[p] for p in settings["priority"]],
        enable_analytics=settings["analytics"]["enabled"],
        disable_ssl_cert_verification=settings["disable_ssl_cert_verification"],
        disable_at_in_nickname=settings["disable_at_in_nickname"],
        logger_settings=LoggerSettings(
            color_palette=ColorPalette(**colors), **log,
            **{name: notifier(name, n) for name, n in settings["notifications"].items()}),
        streamer_settings=streamer_settings(settings["defaults"]),
    )
    targets = dict(
        streamers=[
            Streamer(s["username"], settings=streamer_settings(effective(settings, s["username"])))
            for s in settings["streamers"] if s["enabled"]
        ],
        blacklist=settings["blacklist"]
        + [s["username"] for s in settings["streamers"] if not s["enabled"]],
        followers=settings["followers"],
        followers_order=FollowersOrder[settings["followers_order"]],
    )
    return miner, targets


# --- Änderungen im laufenden Betrieb --------------------------------------
def gate(method, switch):
    """Der Miner prüft diese Schalter nur beim Start; hier wirkt "Aus" sofort."""
    original = getattr(Twitch, method)

    def guarded(self, target, *args):
        streamer = getattr(target, "streamer", target)
        if getattr(streamer.settings, switch):
            return original(self, target, *args)

    setattr(Twitch, method, guarded)


gate("make_predictions", "make_predictions")
gate("update_raid", "follow_raid")
gate("claim_moment", "claim_moments")


def restart_part(settings):
    """Alles, was der Miner nur beim Start liest: Bereich -> Wert."""
    log = {k: v for k, v in settings["logger"].items() if k != "colors"}
    return {
        "Twitch-Konto": settings["username"],
        "Kanalliste": [
            [s["username"] for s in settings["streamers"] if s["enabled"]],
            sorted(settings["blacklist"]
                   + [s["username"] for s in settings["streamers"] if not s["enabled"]]),
            settings["followers"], settings["followers_order"] if settings["followers"] else None],
        "Protokoll": log,
        "Statistik": settings["analytics"],
        "Zertifikatsprüfung": settings["disable_ssl_cert_verification"],
    }


def topics(miner):
    return {str(t) for ws in miner.ws_pool.ws for t in ws.topics}


def ready(miner):
    """Erst wenn der Miner selbst alle Kanäle abonniert hat."""
    if miner.ws_pool is None or not miner.streamers:
        return False
    last = PubsubTopic("video-playback-by-id", streamer=miner.streamers[-1])
    return str(last) in topics(miner)


def apply_live(miner, old, new):
    """Übernimmt alles, was ohne Neustart geht."""
    miner.priority[:] = [Priority[p] for p in new["priority"]]
    Settings.disable_at_in_nickname = new["disable_at_in_nickname"]
    Settings.logger.color_palette = ColorPalette(**new["logger"]["colors"])
    for name, values in new["notifications"].items():
        if values != old["notifications"][name]:
            setattr(Settings.logger, name, notifier(name, values))

    known, pool = topics(miner), miner.ws_pool

    def subscribe(topic):
        if str(topic) not in known:
            known.add(str(topic))
            pool.submit(topic)

    for streamer in list(miner.streamers):
        before, after = effective(old, streamer.username), effective(new, streamer.username)
        if before == after:
            continue
        # Objekte behalten: laufende Wetten verweisen auf dieselben Einstellungen
        for key, value in bet_values(after["bet"]).items():
            setattr(streamer.settings.bet, key, value)
        for key in mc.SWITCHES:
            setattr(streamer.settings, key, after[key])
        for key, topic in TOPICS.items():
            if after[key]:
                subscribe(PubsubTopic(topic, streamer=streamer))
        if after["make_predictions"]:
            subscribe(PubsubTopic("predictions-user-v1",
                                  user_id=miner.twitch.twitch_login.get_user_id()))
        if before["chat"] != after["chat"]:
            streamer.settings.chat = ChatPresence[after["chat"]]
            if after["chat"] == "NEVER":
                streamer.leave_chat()
            else:
                if streamer.irc_chat is None:
                    streamer.irc_chat = ThreadChat(
                        miner.username, miner.twitch.twitch_login.get_auth_token(), streamer.username)
                streamer.toggle_chat()


class Applier:
    """Vergleicht gespeicherte mit aktiven Einstellungen und übernimmt Änderungen."""

    def __init__(self, settings):
        self.started_with = self.active = settings
        self.mtime = None

    def check(self):
        mtime = SETTINGS.stat().st_mtime_ns
        if mtime == self.mtime:
            return
        new, errors = mc.validate(mc.read_json(SETTINGS, {}) or {})
        if errors:
            self.mtime = mtime
            return
        if new != self.active:
            if state.miner is None or not ready(state.miner):
                state.set(waiting=True)  # nach dem Laden erneut versuchen
                return
            apply_live(state.miner, self.active, new)
            self.active = new
            logger.info("Neue Einstellungen übernommen")
        self.mtime = mtime
        a, b = restart_part(self.started_with), restart_part(new)
        pending = [key for key in a if a[key] != b[key]]
        if (any(effective(new, s.username)["claim_drops"] for s in state.miner.streamers)
                if state.miner and ready(state.miner) else False):
            if state.miner.sync_campaigns_thread is None:
                pending.append("Drops")
        state.set(applied_rev=mc.revision(new), pending=pending, waiting=False)


def watch(initial, running):
    """Reagiert auf Stopp, Neustart und geänderte Einstellungen."""
    ticks = 0
    while True:
        time.sleep(1)
        now = control()
        if now.get("paused") or now.get("restart") != initial.get("restart"):
            state.set(status="stopping")
            if running.is_set():
                # Hängt das saubere Ende, bricht der Timer ab
                os.kill(os.getpid(), signal.SIGTERM)
                time.sleep(STOP_TIMEOUT)
            os._exit(0)
        ticks += 1
        try:
            if state.applier is not None:
                state.applier.check()
            if ticks % 5 == 0:
                state.write()
        except Exception:
            logger.exception("Einstellungen oder Zustand konnten nicht verarbeitet werden")


def wait_while_paused():
    while control().get("paused"):
        state.set(status="paused")
        time.sleep(2)


def load_settings():
    """Wartet, bis gültige Einstellungen vorliegen."""
    while True:
        raw = mc.read_json(SETTINGS)
        settings, errors = mc.validate(raw or {})
        if raw is not None and not errors:
            return settings
        problem = "Noch keine Einstellungen gespeichert." if raw is None else "; ".join(
            f"{path}: {text}" for path, text in list(errors.items())[:5])
        state.set(status="error", error=problem)
        time.sleep(3)


def main():
    wait_while_paused()
    initial, running = control(), threading.Event()
    threading.Thread(target=watch, args=(initial, running), name="Control", daemon=True).start()
    settings = load_settings()

    if initial.get("relogin"):
        # In der Oberfläche bestätigt: gespeicherte Anmeldung verwerfen
        (BASE / "cookies" / f"{settings['username']}.pkl").unlink(missing_ok=True)
        initial.pop("relogin")
        mc.write_json(str(CONTROL), initial)

    logging.getLogger().addHandler(EventLog())
    state.set(status="starting", error=None, started=time.time(),
              applied_rev=mc.revision(settings), username=settings["username"])
    miner, targets = build(settings)
    if settings["analytics"]["enabled"]:
        try:
            miner.analytics(host="0.0.0.0", port=5000, refresh=settings["analytics"]["refresh"],
                            days_ago=settings["analytics"]["days_ago"])
        except Exception as error:  # lädt beim ersten Start Dateien von GitHub
            logger.error(f"Altes Dashboard nicht verfügbar ({type(error).__name__})")
    state.miner, state.applier = miner, Applier(settings)
    running.set()
    # run() statt mine(): mine() reicht followers_order nicht weiter
    miner.run(**targets)


if __name__ == "__main__":
    main()

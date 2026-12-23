"""Punkte-Tagebuch: woher die Punkte je Kanal und Tag kamen.

Der Miner zählt je Kanal und Grund mit, beginnt aber bei jedem Start bei null.
Hier werden die Zuwächse laufend auf Tage verteilt und bleiben erhalten.
"""
import re
import threading
import time
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import miner_config as mc

KINDS = {"WATCH": "watch", "CLAIM": "claim", "WATCH_STREAK": "streak", "RAID": "raid",
         "PREDICTION": "bets", "REFUND": "bets"}
DAY = re.compile(r"\d{4}-\d{2}-\d{2}")


def totals(streamer):
    """Zählerstand eines Kanals seit dem Start: Art -> [Punkte, Anzahl]."""
    out = {}
    for reason, h in streamer.get("history", {}).items():
        entry = out.setdefault(KINDS.get(reason, "other"), [0, 0])
        entry[0] += h["amount"]
        entry[1] += h["counter"]
    # Rest: offene Einsätze, eingelöste Belohnungen, selbst verdiente Punkte
    rest = streamer.get("gained", 0) - sum(h["amount"] for h in streamer.get("history", {}).values())
    if rest:
        out.setdefault("other", [0, 0])[0] += rest
    return out


def add(target, name, values):
    row = target.setdefault(name, {})
    for kind, (amount, count) in values.items():
        old = row.get(kind, [0, 0])
        row[kind] = [old[0] + amount, old[1] + count]


class Ledger:
    def __init__(self, folder):
        self.folder = folder
        self.folder.mkdir(mode=0o700, exist_ok=True)
        self.file = folder / "current.json"
        self.lock = threading.Lock()
        self.now = mc.read_json(self.file) or {"session": None, "seen": {}, "day": None, "data": {}}
        self.past = {}  # abgeschlossene Tage ändern sich nicht mehr
        self.watched = {}  # Kanal -> Zeitpunkt der letzten Punkte fürs Zuschauen

    def update(self, state, zone):
        """Verbucht alles, was seit dem letzten Aufruf dazugekommen ist."""
        session = state.get("started")
        if not session:
            return
        with self.lock:
            now, changed = self.now, False
            today = datetime.now(ZoneInfo(zone)).date().isoformat()
            if now["day"] != today:
                if now["day"] and now["data"]:
                    mc.write_json(str(self.folder / f"{now['day']}.json"), now["data"])
                now.update(day=today, data={})
                changed = True
            if now["session"] != session:
                now.update(session=session, seen={})
                changed = True
            for s in state.get("streamers", []):
                current, seen = totals(s), now["seen"].get(s["name"], {})
                if current == seen:
                    continue
                delta = {}
                for kind in current.keys() | seen.keys():
                    a, b = current.get(kind, [0, 0]), seen.get(kind, [0, 0])
                    if a != b:
                        delta[kind] = [a[0] - b[0], a[1] - b[1]]
                add(now["data"], s["name"], delta)
                if delta.get("watch", [0])[0] > 0:
                    self.watched[s["name"]] = time.time()
                now["seen"][s["name"]] = current
                changed = True
            if changed:
                mc.write_json(str(self.file), now)

    def watching(self, minutes=11):
        """Kanäle, die zuletzt Punkte fürs Zuschauen gaben (alle 5 Minuten fällig)."""
        with self.lock:
            recent = [(t, n) for n, t in self.watched.items() if time.time() - t < minutes * 60]
        return [n for _, n in sorted(recent, reverse=True)[:2]]

    def _days(self, days):
        """Die letzten Tage (None = alle) als Tag -> Kanäle, der älteste zuerst."""
        today = self.now["day"]
        if not today:
            return {}
        start = "" if days is None else (
            datetime.fromisoformat(today) - timedelta(days=days - 1)).date().isoformat()
        found = {}
        for path in sorted(self.folder.glob("*.json")):
            if DAY.fullmatch(path.stem) and start <= path.stem < today:
                if path.stem not in self.past:
                    self.past[path.stem] = mc.read_json(path) or {}
                found[path.stem] = self.past[path.stem]
        found[today] = self.now["data"]
        return found

    def rows(self, days):
        """Summen je Kanal über die letzten Tage und der erste Tag mit Daten."""
        with self.lock:
            result, found = {}, self._days(days)
            for data in found.values():
                for name, values in data.items():
                    add(result, name, values)
            return result, min(found, default=None)

    def daily(self, days):
        """Summen je Tag über alle Kanäle."""
        with self.lock:
            result = {}
            for day, data in self._days(days).items():
                result[day] = {}
                for values in data.values():
                    add(result, day, values)
            return {"today": self.now["day"], "days": result}

"""Wettbuch: Ergebnisse der Wetten, aus dem Protokoll des Miners gelesen.

Das Protokoll wird laufend gekürzt. Hier bleiben die Ergebnisse erhalten.
"""
import json
import re
import threading

import miner_config as mc

KEEP = 500
RESULT = re.compile(r"(.*) - Decision: \w+: (.*) \(\w+\) - Result: (WIN|LOSE|REFUND), \w+: (\S+)", re.S)
# Lange und kurze Form ("Kurze Meldungen") des Miners
HEADS = [re.compile(r"EventPrediction\(event_id=[^,]*, streamer=Streamer\(username=(\w+),.*?\), title=(.*)\)", re.S),
         re.compile(r"EventPrediction: (\w+) \([^)]*\) - (.*)", re.S)]


def parse(message):
    """Kanal, Frage, gewählte Antwort, Ergebnis und Gewinn einer beendeten Wette."""
    result = RESULT.fullmatch(message)
    head = result and next((m for p in HEADS if (m := p.fullmatch(result[1]))), None)
    if not head:
        return None
    return {"streamer": head[1], "title": head[2], "pick": result[2], "result": result[3], "gain": result[4]}


class BetBook:
    def __init__(self, file):
        self.file = file
        self.lock = threading.Lock()
        self.mtime = None
        self.now = mc.read_json(file) or {"last": 0, "since": None, "counts": {}, "rows": []}

    def update(self, events):
        """Übernimmt neue Zeilen aus events.jsonl."""
        mtime = events.stat().st_mtime_ns if events.exists() else None
        if mtime == self.mtime:
            return
        self.mtime, entries = mtime, []
        with open(events, encoding="utf-8") as f:
            for line in f:
                try:
                    entries.append(json.loads(line))
                except ValueError:
                    pass  # Zeile wird gerade geschrieben
        if not entries:
            return
        with self.lock:
            now = self.now
            if entries[-1]["id"] < now["last"]:
                now["last"] = 0  # Protokoll wurde neu angelegt
            fresh = [e for e in entries if e["id"] > now["last"]]
            if not fresh:
                return
            changed = now["since"] is None
            now["since"] = now["since"] or fresh[0]["t"]
            now["last"] = fresh[-1]["id"]
            for e in fresh:
                kind, text = e.get("event"), e["msg"]
                row = parse(text) if kind in ("BET_WIN", "BET_LOSE", "BET_REFUND") else None
                if row:
                    now["rows"].append({"t": e["t"], **row})
                    key = row["result"]
                elif kind == "BET_FAILED":
                    key = "FAILED"
                elif kind == "BET_FILTERS" and (text.startswith("Skip betting") or " have only " in text):
                    key = "SKIPPED"
                else:
                    continue
                now["counts"][key] = now["counts"].get(key, 0) + 1
                changed = True
            del now["rows"][:-KEEP]
            if changed:
                mc.write_json(str(self.file), now)

    def summary(self):
        with self.lock:
            return {"since": self.now["since"], "counts": dict(self.now["counts"]),
                    "rows": self.now["rows"][::-1][:100]}

"""Übernimmt fremde Einstellungen: eine Sicherung (JSON) oder die run.py des Original-Miners.

Eine run.py wird nur gelesen, nie ausgeführt.
"""
import ast
import json

import miner_config as mc

LIST_CALLS = ("mine", "run")
# Was der Original-Miner nimmt, wenn in der run.py nichts steht
BET = {"strategy": "SMART", "percentage": 5, "percentage_gap": 20, "max_points": 50000,
       "minimum_points": 0, "stealth_mode": False, "delay_mode": "FROM_END", "delay": 6}
SWITCHES = {**{key: True for key in mc.SWITCHES}, "community_goals": False}


class Unknown(Exception):
    pass


class Call(dict):
    """Ein Aufruf wie BetSettings(percentage=5): benannte Werte plus Name und Liste."""

    def __init__(self, name, args, kwargs):
        super().__init__(kwargs)
        self.name, self.args = name, args


class Reader:
    def __init__(self, text):
        self.names, self.notes = {}, []
        self.miner = self.start = self.analytics = None
        try:
            tree = ast.parse(text)
        except (SyntaxError, ValueError, RecursionError):
            raise ValueError("Die Datei ist keine gültige run.py.") from None
        for node in tree.body:
            if isinstance(node, ast.Assign) and len(node.targets) == 1 and isinstance(node.targets[0], ast.Name):
                self.names[node.targets[0].id] = node.value
        for node in ast.walk(tree):
            if not isinstance(node, ast.Call):
                continue
            name = self.name_of(node.func)
            if name == "TwitchChannelPointsMiner":
                self.miner = self.call(node)
            elif isinstance(node.func, ast.Attribute) and name in LIST_CALLS:
                self.start = self.call(node)
            elif isinstance(node.func, ast.Attribute) and name == "analytics":
                self.analytics = self.call(node)
        if self.miner is None:
            raise ValueError("In der Datei steht kein Twitch Channel Points Miner.")

    @staticmethod
    def name_of(node):
        return node.attr if isinstance(node, ast.Attribute) else node.id if isinstance(node, ast.Name) else None

    def call(self, node):
        kwargs = {}
        for k in node.keywords:
            try:
                kwargs[k.arg] = self.value(k.value)
            except Unknown:
                self.notes.append(k.arg or "**")
        args = []
        for a in node.args:
            try:
                args.append(self.value(a))
            except Unknown:
                self.notes.append(self.name_of(node.func))
        return Call(self.name_of(node.func), args, kwargs)

    def value(self, node, depth=0):
        if depth > 20:
            raise Unknown
        if isinstance(node, ast.Constant):
            return node.value
        if isinstance(node, (ast.List, ast.Tuple, ast.Set)):
            return [self.value(e, depth + 1) for e in node.elts]
        if isinstance(node, ast.UnaryOp) and isinstance(node.op, ast.USub):
            value = self.value(node.operand, depth + 1)
            if isinstance(value, (int, float)):
                return -value
        if isinstance(node, ast.Attribute):  # Priority.STREAK, logging.INFO, Fore.RED
            return node.attr
        if isinstance(node, ast.Name) and node.id in self.names:
            return self.value(self.names[node.id], depth + 1)
        if isinstance(node, ast.Call) and self.name_of(node.func) in CLASSES:
            return self.call(node)
        raise Unknown


CLASSES = {"LoggerSettings", "ColorPalette", "StreamerSettings", "BetSettings", "FilterCondition", "Streamer",
           "Telegram", "Discord", "Webhook", "Matrix", "Pushover", "Gotify"}


def _bet(call, base):
    out = {k: call[k] for k in BET if k in call and call[k] is not None}
    out = {**base, **out}
    flt = call.get("filter_condition")
    if isinstance(flt, Call):
        by = str(flt.get("by") or "").lower()
        out["filter"] = {"enabled": True, "by": by, "where": flt.get("where"), "value": flt.get("value")}
    return out


def _streamer(call, base):
    out = {**base, **{k: call[k] for k in (*mc.SWITCHES, "chat") if call.get(k) is not None}}
    bet = call.get("bet")
    if isinstance(bet, Call):
        out["bet"] = _bet(bet, base.get("bet", {}))
    return out


def from_runpy(text):
    """Einstellungen im Format von settings.json und Namen, die nicht lesbar waren."""
    r = Reader(text)
    m, start, stats = r.miner, r.start or Call("mine", [], {}), r.analytics
    log = m.get("logger_settings") if isinstance(m.get("logger_settings"), Call) else Call("", [], {})
    defaults = _streamer(m["streamer_settings"] if isinstance(m.get("streamer_settings"), Call) else {}, {
        **SWITCHES, "chat": "ONLINE",
        "bet": {**BET, "filter": {**mc.DEFAULTS["defaults"]["bet"]["filter"], "enabled": False}}})
    out = {
        "username": m.get("username") or next((a for a in m.args if isinstance(a, str)), ""),
        "claim_drops_startup": m.get("claim_drops_startup", False),
        "disable_ssl_cert_verification": m.get("disable_ssl_cert_verification", False),
        "disable_at_in_nickname": m.get("disable_at_in_nickname", False),
        "priority": m.get("priority", ["STREAK", "DROPS", "ORDER"]),
        "analytics": {"enabled": m.get("enable_analytics", False)},
        "logger": {"colored": False, "time_zone": "Europe/Berlin"},
        "notifications": {}, "defaults": defaults,
        "followers": start.get("followers", False),
        "followers_order": start.get("followers_order", "ASC"),
        "blacklist": start.get("blacklist", []), "streamers": [],
    }
    if isinstance(out["priority"], str):
        out["priority"] = [out["priority"]]
    if stats is not None:
        out["analytics"].update({k: stats[k] for k in ("refresh", "days_ago") if k in stats})
    for key in mc.DEFAULTS["logger"]:
        if key != "colors" and log.get(key) is not None:
            out["logger"][key] = log[key]
    if isinstance(log.get("color_palette"), Call):
        out["logger"]["colors"] = {k.upper(): str(v).upper() for k, v in log["color_palette"].items()}
    for name, fields in mc.DEFAULTS["notifications"].items():
        given = log.get(name)
        if isinstance(given, Call):
            # Kommt ein Token z. B. aus einer Umgebungsvariable, fehlt es hier: dann bleibt der Dienst aus
            whole = all(given.get(k) not in (None, "") for k, v in fields.items() if v == "")
            out["notifications"][name] = {**{k: given[k] for k in fields if k in given}, "enabled": whole}
    listed = start.get("streamers", start.args[0] if start.args else [])
    for s in listed if isinstance(listed, list) else []:
        entry = {"username": s, "enabled": True, "overrides": {}}
        if isinstance(s, Call):
            entry["username"] = s.get("username") or next((a for a in s.args if isinstance(a, str)), "")
            own = s.get("settings", next((a for a in s.args if isinstance(a, Call)), None))
            if isinstance(own, Call):
                entry["overrides"] = _streamer(own, {})
        if entry["username"]:
            out["streamers"].append(entry)
        else:
            r.notes.append("ein Kanal ohne lesbaren Namen")
    return out, sorted(set(r.notes))


def read(text, current):
    """Prüft eine Datei und legt sie über die jetzigen Einstellungen. Wirft ValueError."""
    text = text.lstrip("\ufeff")
    if text.lstrip().startswith("{"):
        try:
            given, notes = json.loads(text), []
        except (ValueError, RecursionError):
            raise ValueError("Das ist keine gültige Sicherung.") from None
        if not given.keys() & mc.DEFAULTS.keys():
            raise ValueError("In der Datei stehen keine Einstellungen für den Miner.")
    else:
        given, notes = from_runpy(text)
    # Zugangsdaten stehen in einer Sicherung nicht drin: vorhandene behalten
    for section, key in mc.SECRETS:
        try:
            if given["notifications"][section][key] in ("", mc.SECRET_SET):
                del given["notifications"][section][key]
        except (KeyError, TypeError):
            pass
    merged = mc.merge(current, given)
    settings, errors = mc.validate(merged)
    if not merged["username"]:  # eine Vorlage bringt keinen Namen mit, den trägt jeder selbst ein
        errors.pop("username", None)
    if errors:
        path, problem = next(iter(errors.items()))
        raise ValueError(f"Die Datei passt nicht. {path}: {problem}")
    return settings, notes

"""Schickt eine Testnachricht, genau so wie der Miner es tun würde."""
import requests
from urllib.parse import quote

TEXT = "Testnachricht vom Twitch Miner: Die Benachrichtigungen funktionieren."
TITLE = "Twitch Channel Points Miner"


def _post(url, **kwargs):
    return requests.post(url, timeout=10, **kwargs)


def _telegram(v):
    return _post(f"https://api.telegram.org/bot{v['token']}/sendMessage", data={
        "chat_id": v["chat_id"], "text": TEXT, "disable_notification": v["disable_notification"]})


def _discord(v):
    return _post(v["webhook_api"], data={"content": TEXT, "username": TITLE})


def _webhook(v):
    url = f"{v['endpoint']}?event_name=TEST&message={TEXT}"
    return requests.request(v["method"], url, timeout=10)


def _matrix(v):
    base = f"https://{v['homeserver']}/_matrix/client/r0"
    login = _post(f"{base}/login", json={
        "user": v["username"], "password": v["password"], "type": "m.login.password"})
    if not login.ok:
        return login
    return _post(f"{base}/rooms/{quote(v['room_id'])}/send/m.room.message",
                 params={"access_token": login.json().get("access_token")},
                 json={"body": TEXT, "msgtype": "m.text"})


def _pushover(v):
    return _post("https://api.pushover.net/1/messages.json", data={
        "user": v["userkey"], "token": v["token"], "message": TEXT, "title": TITLE,
        "priority": v["priority"], "sound": v["sound"]})


def _gotify(v):
    return _post(v["endpoint"], data={"message": TEXT, "priority": v["priority"]})


SENDERS = {"telegram": _telegram, "discord": _discord, "webhook": _webhook,
           "matrix": _matrix, "pushover": _pushover, "gotify": _gotify}


def send_test(name, values):
    """None bei Erfolg, sonst ein Satz für die Oberfläche (nie mit Adresse oder Token)."""
    try:
        status = SENDERS[name](values).status_code
    except requests.Timeout:
        return "Der Dienst hat nicht rechtzeitig geantwortet."
    except (requests.RequestException, ValueError):
        return "Der Dienst ist nicht erreichbar. Stimmt die Adresse?"
    if status < 300:
        return None
    if status in (400, 401, 403, 404):
        return f"Der Dienst hat die Nachricht abgelehnt (Fehler {status}). Stimmen die Zugangsdaten?"
    if status == 429:
        return "Zu viele Nachrichten in kurzer Zeit. Bitte später noch einmal versuchen."
    return f"Der Dienst meldet einen Fehler ({status})."

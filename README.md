# Twitch Miner mit moderner Weboberfläche

Sammelt automatisch Kanalpunkte auf Twitch. Alles lässt sich im Browser einstellen, auf dem Handy, Tablet und Computer.

![Übersicht](bilder/uebersicht.png)

<img src="bilder/handy.png" alt="Ansicht auf dem Handy" width="300">

- Punkte pro Kanal, mit Herkunft: Zuschauen, Bonus, Streak, Raid, Wetten
- Verlauf und Punkte pro Tag als Diagramm
- Regeln für Wetten, Drops, Raids und die Reihenfolge der Kanäle, auch einzeln je Kanal
- Meldungen über Telegram, Discord, Pushover, Gotify, Matrix oder Webhook
- Eigener Name und eigenes Logo, helles und dunkles Farbschema
- Passwortschutz, an- und ausschaltbar

## Einrichten

Du brauchst nur [Docker](https://docs.docker.com/get-docker/).

1. Dieses Projekt herunterladen: oben auf den grünen Knopf **Code**, dann **Download ZIP**, danach entpacken. Oder mit Git:

   ```
   git clone https://github.com/x10Lukas/twitch-miner-dashboard.git
   ```

2. Im Ordner des Projekts ein Terminal öffnen und starten:

   ```
   docker compose up -d
   ```

3. Das Passwort für die Oberfläche anzeigen. Es wird beim ersten Start zufällig erzeugt:

   ```
   docker compose exec webui cat /config/initial_password.txt
   ```

4. Im Browser `https://localhost:8443` öffnen, oder `https://` und die Adresse deines Servers mit `:8443`. Der Browser warnt einmal vor dem selbst erstellten Zertifikat, das kannst du bestätigen.
5. Anmelden, unter **System → Konto** deinen Twitch-Benutzernamen eintragen und speichern.
6. Oben erscheint ein Code. Gib ihn auf [twitch.tv/activate](https://www.twitch.tv/activate) ein, fertig.

Das Passwort kannst du unter **System → Konto** ändern oder ausschalten. Lass es an, wenn die Seite aus dem Internet erreichbar ist.

## Du nutzt den Twitch Miner schon?

- **Einstellungen:** Unter **System → Sicherung → Datei wählen** deine alte `run.py` auswählen. Die Datei wird nur gelesen, nicht ausgeführt. Du suchst aus, was übernommen wird.
- **Anmeldung und Verlauf:** Den alten Miner stoppen und vor dem ersten Start die Ordner `cookies` und `analytics` in diesen Ordner kopieren.

## Eigenes Design weitergeben

1. Unter **System → Aussehen** Name und Logo festlegen.
2. Unter **System → Sicherung** auf **Vorlage speichern** klicken. Darin stehen Aussehen, Kanäle und Regeln, aber kein Twitch-Name, keine Meldungen und keine Passwörter.
3. Die Datei `vorlage.json` weitergeben. Andere laden sie an derselben Stelle über **Datei wählen**.

Liegt sie als `webui/vorlage.json` in einer eigenen Kopie dieses Projekts, startet jede neue Installation gleich damit.

## Aktualisieren

```
git pull
docker compose up -d --force-recreate
```

Deine Einstellungen liegen im Ordner `config` und bleiben erhalten. Dieser Ordner, `cookies` und `logs` enthalten Zugangsdaten: nicht weitergeben und nicht hochladen.

## Grundlage

Baut auf dem [Twitch Channel Points Miner v2](https://github.com/rdavydov/Twitch-Channel-Points-Miner-v2) auf und steht wie dieser unter der GPL-3.0. Kein offizielles Angebot von Twitch. Ob du solche Automatik nutzt, entscheidest du selbst, sie kann gegen die Regeln von Twitch verstoßen.

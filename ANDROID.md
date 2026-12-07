# Hellkey auf Android (Handy & Tablet) – ohne Laptop

Hellkey ist eine **installierbare Web-App (PWA)**. Sie wird einmal kostenlos auf **GitHub Pages** veröffentlicht,
am Handy/Tablet in Chrome installiert und läuft danach **offline** – mit Klavier-Sound und deinem E-Piano über USB.
Der Laptop wird nur noch für *Video → MIDI* gebraucht (Python-Backend).

> Warum nicht einfach die Laptop-IP oder Port-Forwarding? Web MIDI funktioniert nur über `https://` oder `localhost`,
> und Port-Forwarding braucht den laufenden Laptop. GitHub Pages liefert HTTPS gratis.

## 1. Einmalig: auf GitHub veröffentlichen (am Laptop)

1. Auf github.com einloggen → **New repository** → Name `hellkey`, **Public**, *ohne* README → **Create repository**.
2. Im Terminal (`DEIN-NAME` = dein GitHub-Benutzername):
   ```bash
   cd ~/Applications/Hellkey
   git init -b main
   git add .
   git commit -m "Hellkey"
   git remote add origin https://github.com/DEIN-NAME/hellkey.git
   git push -u origin main
   ```
   Fragt git nach einem Passwort: dort einen **Personal Access Token** einfügen
   (github.com → Settings → Developer settings → Personal access tokens → Tokens (classic) → Haken bei `repo` und `workflow`).
3. Im Repo auf GitHub: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
4. Reiter **Actions**: „Deploy to GitHub Pages“ läuft (ca. 1 min). Danach ist die App erreichbar unter
   **`https://DEIN-NAME.github.io/hellkey/`**

Deine eigenen MIDI-Dateien in `frontend/public/samples/` werden **nicht** hochgeladen (`.gitignore`), nur das Beispiel.

## 2. Auf Handy und Tablet installieren

1. In **Chrome** `https://DEIN-NAME.github.io/hellkey/` öffnen.
2. Menü ⋮ → **App installieren** (oder „Zum Startbildschirm hinzufügen“ → Installieren).
3. Die App einmal **mit Internet** vom Startbildschirm öffnen und kurz warten – dabei werden die Klavier-Samples gespeichert.
   Ab dann läuft sie auch im Flugmodus.

## 3. E-Piano anschließen

1. **USB-OTG-Adapter** (USB-C → USB-A) ans Gerät, das USB-Kabel des E-Pianos daran.
2. Hellkey öffnen → Abfrage „MIDI-Geräte verwenden“ **erlauben**. Unten rechts erscheint der grüne Punkt mit dem Namen des Pianos.
3. Klappt nicht? Manche Handys (Xiaomi, Oppo, Realme, OnePlus) haben in den Einstellungen einen **OTG-Schalter**,
   der sich nach 10 Minuten wieder ausschaltet. Danach die App neu öffnen.

## 4. Lieder aufs Gerät bringen

Jedes Gerät hat seine **eigene Bibliothek**.

- Am Laptop: Lied → ⋯ → **MIDI exportieren** → die `.mid` z. B. per Google Drive, Mail oder USB aufs Gerät.
- Am Gerät: Upload-Symbol (**MIDI importieren**) → Datei wählen.
- Oder MIDI-Dateien direkt am Gerät herunterladen und importieren.

## Updates

Nach Änderungen am Code: am Laptop `git add . && git commit -m "Update" && git push`.
GitHub baut neu, die installierte App holt sich das Update beim nächsten Start mit Internet von selbst.

## Tipps

- Am **Handy im Querformat** üben. Die Klaviatur zeigt automatisch nur den Tonumfang des Stücks (⚙ → Klaviatur-Ausschnitt).
- Ohne E-Piano spielst du direkt auf der Bildschirmklaviatur, auch mit mehreren Fingern.
- *Video → MIDI* ist in der installierten App ausgeblendet (dafür braucht es den Laptop). MIDI-Dateien daraus wie oben übertragen.

## Nur für die Entwicklung: App vom Laptop testen (Kabelloses Debugging)

Zum Ausprobieren von Änderungen, ohne zu veröffentlichen:

1. Einmalig koppeln: Entwickleroptionen → Kabelloses Debugging → *Gerät über Kopplungscode koppeln* → `adb pair IP:KOPPLUNGS-PORT`.
2. Dann den Port aus der **Übersicht** von „Kabelloses Debugging“ nehmen (*IP-Adresse und Port* – das ist **nicht** der Kopplungs-Port):
   ```bash
   scripts/android.sh IP:PORT
   ```
3. Am Gerät in Chrome `http://localhost:5173` öffnen.

# 🦙 Ollama Web Client

> 🇬🇧 [English Version (README.md)](README.md)

Ein schlanker, moderner Progressive-Web-App-(PWA-) und Desktop-tauglicher Web-Client für lokale und entfernte [Ollama](https://ollama.com/)-Server. Entwickelt mit Vanilla JavaScript und Vite, bietet er Echtzeit-Streaming, Unterstützung für Thinking-/Reasoning-Modelle, lokale Text-to-Speech-(Speech-)Sprachausgabe, multimodale Datei- & Screenshot-Anhänge, LaTeX-Mathe- und Markdown-Rendering mit Syntax-Highlighting sowie eine integrierte clientseitige **Tool-Calling**-Engine für JavaScript (Web Worker) und lokale Python-Skripte.

![Ollama Web Client Screenshot](screenshots/01.png)

---

## ✨ Funktionen

### 🔌 Verbindungs- & Modellverwaltung
- **Server-Manager & Multi-Server-Profile**: Speichere und verwalte mehrere Ollama-Server-Profile (Name, Basis-URL und optionaler **Bearer API-Key**) für lokale (`http://localhost:11434`), LAN- oder Cloud-Endpunkte (z. B. `https://ollama.com`).
  - **Schnellwechsel**: Wechsle den aktiven Server direkt über das Dropdown in der Seitenleiste inkl. URL-Vorschau und Neu-verbinden-Button.
  - **Live-Verbindungstest**: Prüfe einzelne Server – oder alle Server parallel – auf Online-/Offline-Status, Ollama-Version und Latenz (`ms`), inkl. direktem Verbindungstest im Server-Editor vor dem Speichern.
  - **JSON-Import & -Export**: Exportiere einzelne Server-Profile oder die komplette Serverliste als JSON und importiere/merge sie geräteübergreifend.
  - **Automatische Migration**: Bestehende `ollama_url`- / `ollama_api_key`-Werte im `localStorage` werden automatisch in ein initiales Server-Profil überführt.
- **Integrierte CORS- & Firmenproxy-Unterstützung**: Beim Betrieb über den lokalen Node.js-Server, den Vite-Dev-Server oder den Docker-Container werden Anfragen an externe und LAN-Ollama-Server automatisch über `/ollama-proxy` geleitet, um CORS- und Mixed-Content-Fehler im Browser zu vermeiden – inkl. Unterstützung für `HTTP_PROXY`, `HTTPS_PROXY`, `NO_PROXY` und einen interaktiven **HTTP-407-Proxy-Authentifizierungs**-Dialog (Zugangsdaten werden nur im Sitzungsspeicher gehalten).
- **Modell-Inspektor & `/api/show`-Dialog**: Zeigt detaillierte Modell-Metadaten (Familie, Parameterzahl, Quantisierung, maximale Kontextlänge) sowie Fähigkeits-Badges (z. B. `vision`, `tools`, `thinking`, `speech`) in der Seitenleiste und bietet einen **Modell-Informationen**-Button, der die komplette `/api/show`-JSON-Antwort als interaktiv aufklappbaren Baum (inkl. Alle auf-/zuklappen, JSON kopieren und Aktualisieren) anzeigt.
- **Laufende Prozesse (`/api/ps`)**: Live-Ansicht mit 5-Sekunden-Polling zur Überwachung aktuell im Speicher geladener Modelle inkl. Größe, VRAM/CPU-Aufteilung, Kontextfenster und Ablauf-Countdown.

### 💬 Komfortables Chat-Erlebnis
- **Echtzeit-Streaming**: Token-für-Token-Ausgabe mit sofortiger Stopp-/Abbruch-Funktion und Performance-Statistiken pro Nachricht (Tokens/s, Input-Tokens, Output-Tokens).
- **Thinking- / Reasoning-Modelle**: Erkennt automatisch Thinking-fähige Modelle, erlaubt das Ein-/Ausschalten bzw. Auswählen der Denkstufe direkt in der Seitenleiste und stellt Gedankengänge in einklappbaren **Thinking**-Blöcken dar.
- **Speech-Ausgabe (Text-to-Speech über `/v1/audio/speech`)**: Erkennt automatisch Speech-fähige Modelle (z. B. `lfm3-audio` oder `phonon`) anhand von `/api/show` (`capabilities` & `voices`), blendet in der Seitenleiste die Checkbox **SPEECH** samt Sprecher-Auswahl ein (pro Modell gespeichert), sendet den Eingabe-Prompt als `"input"` an `/v1/audio/speech` und zeigt die generierte Audiodatei direkt im Chat mit HTML5-Player, Sprecher-Badge, automatischer Streaming-WAV-Header-Korrektur und Ein-Klick-`.wav`-Download an.
- **Markdown-, Code- & Formel-Rendering**:
  - GitHub Flavored Markdown (`marked`) mit XSS-Schutz (`DOMPurify`).
  - Syntax-Highlighting (`highlight.js`) mit Ein-Klick-Buttons zum **Kopieren** und **Als Datei speichern** an jedem Codeblock.
  - Inline- (`$...$`, `\(...\)`) und Block-LaTeX-Formeln (`$$...$$`, `\[...\]`) gerendert mit **KaTeX**.
- **Zweisprachige Oberfläche (i18n)**: Nahtloser Wechsel zwischen **Deutsch** und **Englisch** direkt in der Seitenleiste.
- **Einklappbare Seitenleiste, persistenter Verlauf & PythonRunner-Status-Chip**: Chat-Verläufe, Server-Profile und Einstellungs-Profile werden automatisch im `localStorage` gespeichert. Im Fußbereich der Seitenleiste erscheinen die App-Version sowie ein Live-**PythonRunner**-Status-Chip (grün/rot), der die Erreichbarkeit von Runner und Python 3 prüft und einen interaktiven Einrichtungs- & Custom-URL-Dialog öffnet.

### 📎 Multimodale Anhänge & Screenshot-Aufnahme
- **Bilder (Vision)**: Hänge `PNG`-, `JPEG`-, `GIF`-, `WebP`- oder `BMP`-Bilder für Vision-fähige Ollama-Modelle an.
- **PDF-Textextraktion**: Clientseitiges PDF-Auslesen mit `pdfjs-dist` (inkl. CMap- und Standard-Font-Unterstützung).
- **Text- & Code-Dateien**: Anhängen von `.txt`, `.md`, `.xml`, `.json`, `.csv`, `.log`, `.yml`, `.yaml`, `.html`, `.css`, `.js`, `.ts`, `.py`, `.sql` und weiteren Textformaten.
- **Drag & Drop & Zwischenablage**: Ziehe Dateien direkt in den Chat-Bereich oder füge Bilder direkt aus der Zwischenablage ein (`Strg+V`).
- **Integriertes Screenshot- & Zuschneide-Tool**: Erfasse Bildschirm, Fenster oder Tab direkt im Browser (`getDisplayMedia`) und schneide den gewünschten Bereich interaktiv zu – oder übernehme das gesamte Bild.

### 🛠️ Clientseitiges Tool-Calling, Coding-Assistent & Tool-Manager
- **Visueller Tool-Manager & Editor**: Erstelle, bearbeite, aktiviere/deaktiviere, importiere, exportiere (JSON) oder setze Tools direkt im Browser zurück (alphabetisch sortiert).
  - **Tool-Versionierung (`toolVersion`)**: Jedes Tool besitzt eine SemVer-Version (z. B. `1.0.0`), die als Badge im Tool-Manager angezeigt und im Tool-Editor gepflegt werden kann; lokal bearbeitete Tools werden automatisch markiert (`angepasst`).
  - **Tools direkt aus GitHub laden & aktualisieren (`☁️ GitHub-Katalog`)**: Durchsuche, installiere oder aktualisiere offizielle Tools direkt aus GitHub (`tools/index.json`) heraus im Tool-Manager – ganz ohne komplettes App-Update. Vergleicht automatisch installierte und Online-Versionen, unterstützt **Alle aktualisieren** und **Neu laden**, prüft `minAppVersion`-Kompatibilität, behält den Aktiviert-Status beim Update bei und warnt vor dem Überschreiben lokal angepasster Tools.
  - Visueller **Parameter-Builder** (`string`, `number`, `boolean`, Pflichtfeld-Flag).
  - **Bestätigung vor Ausführung (`requireConfirmation`)**: Optionales Sicherheits-Flag pro Tool (mit `🛡️ Bestätigung`-Badge in der Tool-Liste). Vor der Ausführung im Chat öffnet sich ein Bestätigungs-Dialog mit Tool-Name, Laufzeit, aktivem Workspace, hervorgehobenem Kommando und allen Parametern zum **Ausführen** oder **Ablehnen**.
  - **Sammel-Umschalter im Tool-Manager**: Ein-Klick-Buttons zum gemeinsamen Aktivieren/Deaktivieren aller `coding_*`-Tools sowie aller Tools insgesamt.
  - Optionaler **System-Prompt-Hinweis**, der bei aktivem Tool automatisch angehängt wird.
  - Code-Editor mit Syntax-Highlighting und konfigurierbarem Ausführungs-Timeout (`100 ms` – `600.000 ms`, bis zu 10 Minuten).
  - Integrierter **Sandbox-Tester**, um Tools vor dem Einsatz im Chat mit eigenen JSON-Argumenten zu testen.
  - Konfigurierbare maximale Anzahl von Tool-Calling-Durchläufen pro Nachricht (`1` – `200`, Standard: `20`).

| Tool-Manager & GitHub-Katalog | Tool-Editor & Sandbox-Tester |
| :---: | :---: |
| ![Tool-Manager](screenshots/04.png) | ![Tool-Editor](screenshots/03.png) |

- **Workspace-Auswahl in der Seitenleiste**:
  - Lege direkt in der Seitenleiste im Bereich **Tools** dein lokales Projektverzeichnis fest – per Texteingabe oder über den nativen **Ordner-Auswahldialog** via `/api/tools/pick-folder` (Windows, macOS, Linux).
  - Der gewählte Workspace wird automatisch als Arbeitsverzeichnis (`cwd`) und `CODING_WORKSPACE_ROOT`-Schutzgrenze an lokale Python-Tools übergeben (Zugriffe außerhalb des Ordners werden blockiert) und bei aktiven `coding_*`-Tools automatisch im System-Prompt ergänzt.
- **Zwei Ausführungs-Laufzeiten**:
  - **JavaScript (Web-Worker-Sandbox)**: Läuft isoliert im Browser-Web-Worker (ohne `importScripts`) mit `async/await`- und `fetch()`-Unterstützung, automatischem CORS-Proxy-Fallback (`/api/tools/proxy`) für LAN-/Self-Hosted-APIs wie SearXNG sowie erzwungenen Timeouts.
  - **Python (Lokaler Runner)**: Führt Python-Tools lokal über `/api/tools/python` aus (Parameter in `args` und `sys.argv[1]`, Rückgabe über `stdout`). Auch wenn die Oberfläche über Docker/NAS ausgeliefert wird, fällt der Client automatisch auf einen lokalen Runner unter `http://127.0.0.1:4173/api/tools/python` zurück.
- **Mitgelieferte Standard-Tools** *(englische Schemas & System-Prompt-Hinweise für zuverlässigeres LLM-Tool-Calling)*:
  - `get_current_time` – Aktuelles Datum, Uhrzeit, Wochentag und IANA-Zeitzone.
  - `calculate` – Sicherer Auswerter für mathematische Ausdrücke.
  - `web_search` – Vereinheitlichte Web- & Nachrichtensuche (unterstützt optionale Serper.dev/Google-, Jina-Search-, Tavily- oder selbst gehostete SearXNG-Anbieter, mit Tagesschau-/Wikipedia-/Wikinews-Fallback).
  - `read_webpage` – Lädt Webseiten und wandelt sie in sauberes Markdown/Text um (über Jina Reader, optionalen Proxy oder direkten Fetch).
  - `wikipedia` – Sucht und lädt Wikipedia-Artikel in mehreren Sprachen.
  - `graphhopper` – Routenplanung, Mehrstopp-Routenoptimierung (VRP) und Geocoding über GraphHopper (mit optionalem OSM-Nominatim-Fallback).
  - **Coding-Assistenten-Tools (`coding_*`, lokal via Python, standardmäßig deaktiviert und per Ein-Klick-Button aktivierbar)**:
    - `coding_list_dir` – Liest den Verzeichnisbaum eines Projekts (blendet `node_modules`, `.git`, `dist` etc. aus).
    - `coding_find_files` – Sucht rekursiv nach Dateien anhand von Glob-/Namensmustern.
    - `coding_grep_search` – Volltext- und Regex-Suche über Projektdateien inkl. Dateifilter und Zeilennummern.
    - `coding_read_file` – Liest Textdateien mit Zeilennummern (vollständig oder per `start_line`/`end_line`).
    - `coding_write_file` *(Bestätigung aktiv)* – Erstellt, überschreibt oder erweitert Dateien inkl. Ordneranlage.
    - `coding_edit_file` *(Bestätigung aktiv)* – Gezieltes Search-&-Replace mit Zeilenendungs-Erhalt und Unified-Diff-Ausgabe.
    - `coding_move_path` *(Bestätigung aktiv)* – Verschiebt oder benennt Dateien und Ordner sicher innerhalb des Workspaces um.
    - `coding_copy_path` *(Bestätigung aktiv)* – Kopiert Dateien und Ordner rekursiv innerhalb des Workspaces.
    - `coding_delete_path` *(Bestätigung aktiv)* – Löscht Dateien oder Ordner mit Schutz gegen Root-/Home-/CWD-Löschung.
    - `coding_run_powershell` *(Bestätigung aktiv)* – Führt PowerShell-Kommandos im Workspace mit UTF-8-Ausgabe, Timeout, Exit-Code und Output-Begrenzung aus.
  - Alle Tool-Definitionen sowie das Katalog-Manifest (`index.json`) liegen im Verzeichnis [`tools/`](tools/) (inkl. optionaler Katalog-Tools wie `weather.json` für OpenWeatherMap, `run_ssh.json` für Remote-POSIX-SSH-Befehle und `run_remote_powershell.json` für Remote-Windows-PowerShell via WinRM/AD sowie das Sammel-Bundle `coding_tools_bundle.json`).

### 💾 Speichern, Laden & Exportieren
- **Chat speichern & laden (JSON)**: Speichere vollständige Chat-Verläufe (Nachrichten, Anhänge und Modell-Metadaten) als JSON und lade sie später zum Weiterführen – ohne dein aktives Einstellungs-Profil zu überschreiben.
- **Export als Markdown (`.md`)**: Lade die komplette Unterhaltung als saubere Markdown-Datei herunter.
- **Export als PDF**: Erzeugt gestochen scharfe, durchsuchbare Vektor-PDFs über den Browser-Druckdialog – inkl. KaTeX-Formeln, Codeblöcken mit Syntax-Highlighting, Tabellen, Thinking-Blöcken und angehängten Bildern.

### ⚙️ Einstellungs-Manager, Feineinstellungen & Debugging
- **Einstellungs-Manager & Multi-Einstellungs-Profile**: Erstelle, bearbeite, **dupliziere**, lösche und verwalte mehrere benannte Parameter-Profile (z. B. *Standard*, *Coding*, *Kreativ*, alphabetisch sortiert) – genau wie bei den Servern.
  - **Schnellwechsel**: Wähle das aktive Einstellungs-Profil direkt über das Dropdown in der Seitenleiste mit mehrzeiliger Parameter-Übersicht (vollständige Parameternamen) und **Verwalten**-Button.
  - **Einzeln zuschaltbare Ollama-Parameter**: Aktiviere gezielt nur die Parameter, die überschrieben werden sollen – mit Schiebereglern für begrenzte Wertebereiche und interaktiven `?`-Tooltip-Hilfen an jedem Parameter: `temperature`, `top_p`, `top_k`, `min_p`, `repeat_penalty`, `repeat_last_n`, `presence_penalty`, `frequency_penalty`, `seed`, `num_ctx` (von `512` bis `2M` mit feinen Zwischenschritten), `num_keep`, `num_predict`, `draft_num_predict`, `stop`-Sequenzen, eigener **System-Prompt**, **`keep_alive`** (`0` zum sofortigen Entladen, Vorgaben von `1m` bis `24h`, `-1` für unbegrenzt oder eigene Zeitangabe) sowie maximale Tool-Aufrufe.
  - **JSON-Import & -Export**: Exportiere einzelne Einstellungs-Profile oder alle Profile gesammelt als JSON und importiere/merge sie geräteübergreifend.
  - **Automatische Migration**: Bisherige Einzel-Einstellungen im `localStorage` werden automatisch in ein initiales Profil `Standard` übernommen.
- **Debug-Modus & Debug-Fenster**: Protokolliere rohe Ollama-API-Anfragen, Antworten und Fehler und inspiziere sie in einem eigenen Debug-Fenster.
- **PWA & natives Desktop-Fenster**: Installierbar als Progressive Web App (Service Worker + Web App Manifest) oder unter Windows als eigenständiges, rahmenloses Desktop-Fenster startbar.

![Einstellungs-Editor](screenshots/02.png)

---

## 📋 Voraussetzungen

- **[Ollama](https://ollama.com/)** lokal (`http://localhost:11434`) oder auf einem erreichbaren Server mit mindestens einem installierten Modell (z. B. `ollama pull llama3.2`).
- **Für die native Windows Desktop-App (empfohlen unter Windows)**: Windows 10/11 (Edge WebView2 ist vorinstalliert). Mit dem portablen ZIP (`OllamaWebClient_portable...zip`) aus den GitHub Releases ist **weder Node.js noch ein separater Python-Runner-Dienst** nötig.
- **Für die lokale Node.js-Installation**: [Node.js](https://nodejs.org/) v20 oder neuer (`npm` enthalten).
- **Für lokale Python-Tools** *(optional)*: Python 3 (`python`, `python3` oder `py -3` im `PATH`).
- **Für Docker**: [Docker](https://www.docker.com/) (oder Synology Container Manager / Podman).

---

## 🚀 Installation

### Option 1: Native Windows Desktop-App *(Empfohlen für Windows – alles integriert)*

Die native Windows-Anwendung (`OllamaWebClient.exe`, basierend auf **.NET 8 + Edge WebView2**) bündelt alles in einer einzigen Anwendung – **ohne Node.js, ohne Browser-CORS-Probleme und ohne separaten `pythonRunner`-Service**:

- ✅ **Komplett integriert**: Eingebettete Web-Oberfläche, CORS-freier Streaming-`/ollama-proxy` (inkl. Windows-Systemproxy & Firmenproxy), lokaler Python-/Coding-Tool-Runner (`/api/tools/python`) und nativer Windows-Ordnerdialog (`/api/tools/pick-folder`).
- ✅ **Kein separater `pythonRunner`-Dienst nötig**: Python- und `coding_*`-Tools funktionieren sofort nach dem Start (sofern Python 3 auf dem PC installiert ist).
- ✅ **Dauerhafte Speicherung**: Server-Profile, Einstellungs-Profile, Chat-Verläufe und Fenstergröße werden automatisch unter `%LOCALAPPDATA%\OllamaWebClient\` gespeichert (fester interner Port `4179`, Single-Instance-Schutz).

#### Schnellstart (Portable ZIP von GitHub)
1. Unter **[GitHub Releases](https://github.com/barni007-pro/ollama-web-client/releases)** das portable Archiv **`OllamaWebClient_portable...zip`** (inkl. benötigter Runtimes) herunterladen.
2. Das ZIP-Archiv in einen beliebigen Ordner entpacken.
3. **`OllamaWebClient.exe`** per Doppelklick starten – fertig.

#### Selbst bauen *(optional, für Entwickler mit .NET 8 SDK & Node.js)*
```powershell
# Schlanker Build (benötigt .NET 8 Desktop Runtime auf dem Ziel-PC, auch offline aus NuGet-Cache)
.\desktop-win\build-desktop.ps1

# Eigenständige Einzel-EXE inkl. .NET-Runtime (für Weitergabe ohne .NET-Installation)
.\desktop-win\build-desktop.ps1 -SelfContained
```
Die fertige Anwendung liegt anschließend in `desktop-win\publish\OllamaWebClient.exe`.

---

### Option 2: Lokale Installation (Node.js)

#### 1. Repository klonen und Abhängigkeiten installieren
```bash
git clone https://github.com/barni007-pro/ollama-web-client.git
cd ollama-web-client
npm install
```

#### 2A. Im Entwicklungsmodus starten
```bash
npm run dev
```
Die App ist anschließend unter `http://localhost:5173` erreichbar.
Der Vite-Dev-Server leitet `/ollama/*` automatisch an `http://127.0.0.1:11434` weiter und stellt `/ollama-proxy`, `/api/tools/python` sowie `/api/tools/pick-folder` bereit.

#### 2B. Bauen und mit dem schlanken lokalen Node-Server starten
```bash
npm run build
node server.mjs
```
Die gebaute Anwendung läuft unter `http://127.0.0.1:4173` ohne zusätzliche Laufzeitabhängigkeiten.

**Optionale Umgebungsvariablen für `server.mjs`:**

| Variable | Standard | Beschreibung |
| :--- | :--- | :--- |
| `PORT` | `4173` | Port für den lokalen HTTP-Server |
| `HOST` | `127.0.0.1` | Bind-Adresse (`0.0.0.0` für LAN-Zugriff) |
| `OLLAMA_TARGET` | `http://127.0.0.1:11434` | Standard-Ziel für den `/ollama/*`-Proxy |
| `AUTO_SHUTDOWN` | `1` | Bei `0` wird das automatische Beenden nach dem letzten Tab sowie `/__shutdown` deaktiviert (Standard im Docker-Betrieb) |
| `DISABLE_LOCAL_TOOLS` | `0` | Bei `1` werden `/api/tools/python` und `/api/tools/pick-folder` serverseitig deaktiviert (Standard im Docker-Betrieb, nutzt Client-Fallback) |
| `PYTHON_BIN` | Automatisch erkannt | Pfad zu einer bestimmten Python-Ausführungsdatei für Python-Tools |
| `PYTHON_RUNNER_ALLOWED_ORIGINS` | Localhost & privates LAN | Kommagetrennte zusätzliche CORS-Origins für `/api/tools/python` |
| `HTTP_PROXY` / `HTTPS_PROXY` / `NO_PROXY` | *(nicht gesetzt)* | Optionale Firmenproxy-Konfiguration für `/ollama-proxy` |

#### 2C. Windows Standalone-Desktop-App-Modus
Unter Windows lässt sich der Client in einem rahmenlosen Edge-/Chrome-App-Fenster starten (baut `dist/` beim ersten Start automatisch und startet `server.mjs` im Hintergrund):

- **Direktstart**: `.\start-app.ps1` ausführen oder `Ollama Web Client.vbs` per Doppelklick starten (fensterloser Starter).
- **Desktop-Verknüpfung erstellen**: In PowerShell ausführen, um eine **Ollama Web Client**-Verknüpfung mit eigenem Icon auf dem Desktop anzulegen:
  ```powershell
  .\create-desktop-shortcut.ps1
  ```

#### 2D. macOS Standalone-Desktop-App-Modus
Unter macOS lässt sich der Client per Doppelklick lokal starten (führt beim ersten Start bei Bedarf automatisch `npm install` und `npm run build` aus und startet `server.mjs` im Hintergrund):

1. Die Startskripte einmalig im Terminal ausführbar machen:
   ```bash
   chmod +x start-app.command stop-app.command
   ```
2. `start-app.command` im Finder per Doppelklick starten (öffnet die App im eigenen Fenster in Chrome/Edge oder als Fallback in Safari).
   - *Tipp für Safari (ab macOS Sonoma)*: Über **Ablage → Zum Dock hinzufügen** lässt sich die Web-App direkt als eigenständige App im Dock ablegen.
   - Zum manuellen Beenden des Hintergrund-Servers einfach `stop-app.command` per Doppelklick starten.

---

### Option 3: Docker-Container / Web-Version (z. B. Synology NAS)

Das enthaltene Multi-Stage-[`Dockerfile`](Dockerfile) baut die Vite-Anwendung mit `node:20-alpine` und liefert das Produktions-Bundle über den schlanken Node.js-Server (`server.mjs` inkl. `/ollama-proxy`) auf Container-Port `80` aus.

#### 1. Docker-Image bauen
```bash
docker build -t ollama-web-client:latest .
```

Beim Bauen hinter einem Firmen-HTTP(S)-Proxy können die optionalen Build-Argumente übergeben werden (Proxy-Zugangsdaten werden nur während des Builds verwendet und sind **nicht** im finalen Image enthalten):
```bash
docker build \
  --build-arg HTTP_PROXY="http://user:password@proxy.example.com:8080" \
  --build-arg HTTPS_PROXY="http://user:password@proxy.example.com:8080" \
  --build-arg NO_PROXY="localhost,127.0.0.1" \
  --build-arg VERIFY_SSL="true" \
  -t ollama-web-client:latest .
```
*(Setze `VERIFY_SSL="false"` nur, wenn dein Firmenproxy SSL-Inspektion mit einem nicht vertrauenswürdigen Zertifikat durchführt.)*

#### 2. Container starten
```bash
docker run -d \
  --name ollama-web-client \
  --restart unless-stopped \
  --add-host=host.docker.internal:host-gateway \
  -p 3135:80 \
  ollama-web-client:latest
```
Öffne `http://localhost:3135` (oder `http://<deine-server-ip>:3135`) im Browser.

#### Alternative: Docker Compose
Erstelle eine Datei `docker-compose.yml` im Projektverzeichnis:
```yaml
services:
  ollama-web-client:
    build: .
    container_name: ollama-web-client
    restart: unless-stopped
    extra_hosts:
      - "host.docker.internal:host-gateway"
    ports:
      - "3135:80"
```
Starte den Container mit:
```bash
docker compose up -d --build
```

#### ⚠️ Wichtige Hinweise für den Docker-Betrieb

1. **Integrierter `/ollama-proxy` & automatisches Routing**:
   - Beim Aufruf über einen entfernten Host (z. B. Docker / Synology NAS) versucht der Client zunächst eine **direkte Verbindung vom Browser** (damit Intranet-/VPN-Server direkt vom Client-PC aus erreichbar bleiben) und fällt bei CORS- oder Mixed-Content-Blockaden (`https://` → `http://`) automatisch auf `/ollama-proxy` im Container zurück.
   - Cloud-Endpunkte (z. B. `https://ollama.com`), LAN-Ollama-Server (`http://192.168.x.x:11434`) sowie Ollama auf dem Docker-Host (`http://host.docker.internal:11434`) funktionieren dadurch ohne manuelle CORS-Konfiguration.
   - **Sonderfall lokales Ollama auf dem Client-PC (`http://localhost:11434`)**: Loopback-Ziele (`localhost`, `127.0.0.1`, `[::1]`) verbinden sich immer direkt vom Browser mit deinem PC (da `localhost` im Container auf den Container selbst zeigt). Dafür muss auf dem PC entweder `OLLAMA_ORIGINS="*"` gesetzt sein – oder Ollama mit `OLLAMA_HOST=0.0.0.0` über die LAN-IP des PCs angesprochen werden:
     - **Linux / macOS**:
       ```bash
       OLLAMA_ORIGINS="*" ollama serve
       ```
     - **Windows (PowerShell)**:
       ```powershell
       [System.Environment]::SetEnvironmentVariable("OLLAMA_ORIGINS", "*", "User")
       ```
       *(Ollama danach neu starten.)*

2. **Python- & Coding-Tools in der Web-Version (Docker / NAS) – lokaler `pythonRunner`-Service erforderlich**:
   - **JavaScript-Tools** laufen zu 100 % clientseitig im Web Worker des Browsers und funktionieren in der Web-Version sofort.
   - **Python- & `coding_*`-Tools** benötigen Zugriff auf deinen lokalen PC (Python, PowerShell, lokale Projektdateien). Da eine Webseite im Browser aus Sicherheitsgründen keine lokalen Programme starten darf, **muss auf dem Client-PC der lokale `pythonRunner`-Service laufen** (`http://127.0.0.1:4173/api/tools/python`).
   - *Tipp: Wenn du unter Windows keinen separaten `pythonRunner`-Service betreiben möchtest, nutze einfach die **native Windows Desktop-App (Option 1)** – dort ist alles bereits fest integriert.*
   - **So startest du den `pythonRunner`-Service auf dem Client-PC (Windows, 1-Klick ohne App-Fenster)**:
     1. Repository einmalig lokal ablegen (Node.js v20+ erforderlich).
     2. Doppelklick auf **`Start Python Runner.vbs`** (oder `.\start-python-runner.ps1` in PowerShell). Der Service startet unsichtbar im Hintergrund auf Port `4173` mit `AUTO_SHUTDOWN=0` und bleibt dauerhaft aktiv.
     3. **Automatisch bei jedem Windows-Start**: `Win + R` → `shell:startup` öffnen und eine Verknüpfung zu `Start Python Runner.vbs` in diesen Ordner legen.
     4. **Beenden**: Doppelklick auf **`Stop Ollama Web Client.vbs`** (oder `.\stop-app.ps1`).
   - **So startest du den `pythonRunner`-Service unter macOS / Linux**:
     ```bash
     AUTO_SHUTDOWN=0 node server.mjs
     ```
   - **Freigabe bei Zugriff über eine öffentliche HTTPS-Domain (z. B. Synology Reverse Proxy)**:
     - Standardmäßig akzeptiert der lokale Runner nur Anfragen von `localhost`, privaten LAN-IPs (`192.168.x.x`, `10.x.x.x`, `172.16–31.x.x`) und lokalen Intranet-Domains.
     - Wenn du die Web-App über eine eigene Internet-Domain öffnest (z. B. `https://ollama.example.de`), muss diese Origin einmalig dauerhaft auf dem Client-PC freigegeben werden:
       ```powershell
       [System.Environment]::SetEnvironmentVariable("PYTHON_RUNNER_ALLOWED_ORIGINS", "https://ollama.example.de", "User")
       ```
       *(Mehrere Domains kommagetrennt angeben; danach den Runner neu starten. `*` erlaubt alle Origins, wird aus Sicherheitsgründen aber nicht empfohlen.)*
   - Eine abweichende Runner-URL lässt sich auch direkt über den **PythonRunner**-Status-Chip im Fußbereich der Seitenleiste konfigurieren oder zurücksetzen (gespeichert im `localStorage` unter `ollama_python_runner_url`).

---

## 📁 Projektstruktur

```text
.
├── index.html                   # Haupt-HTML-Layout & Dialoge
├── server.mjs                   # Lokaler Produktions-Server (ohne externe Abhängigkeiten) + Proxies
├── ollamaProxy.mjs              # Dynamischer CORS- & Firmen-HTTP(S)-Proxy für entfernte Ollama-Server
├── pythonRunner.mjs             # Lokaler Endpunkt für Python-Tools (/api/tools/python) & Ordner-Dialog (/api/tools/pick-folder)
├── vite.config.js               # Vite-Build-Konfiguration, Dev-Proxy & pdfjs-Asset-Plugin
├── Dockerfile                   # Multi-Stage-Docker-Build (Node 20 Build -> Node 20 Runtime mit server.mjs)
├── nginx.conf                   # Nginx-SPA- & Caching-Konfiguration
├── start-app.ps1                # Windows-Desktop-App-Starter (Edge/Chrome --app)
├── stop-app.ps1                 # Windows-Skript zum Beenden des lokalen Servers
├── start-python-runner.ps1      # Windows-Starter nur für den lokalen Python-/Tool-Runner (AUTO_SHUTDOWN=0)
├── start-app.command            # macOS-Desktop-App-Starter (Chrome/Edge --app oder Safari)
├── stop-app.command             # macOS-Skript zum Beenden des lokalen Servers
├── Ollama Web Client.vbs        # Fensterloser Windows-Starter (Server + App-Fenster)
├── Start Python Runner.vbs      # Fensterloser 1-Klick-Starter nur für den lokalen Python-Runner
├── Stop Ollama Web Client.vbs   # Fensterloser Windows-Stopper für den lokalen Server/Runner
├── create-desktop-shortcut.ps1  # Generator für die Windows-Desktop-Verknüpfung
├── desktop-win/                 # Native Windows Desktop-App (.NET 8 + WebView2)
│   ├── OllamaWebClient.csproj   # .NET-8-Projektdatei (bettet dist.zip ein)
│   ├── Program.cs               # Einstiegspunkt & Single-Instance-Schutz
│   ├── MainForm.cs              # Natives WebView2-Fenster & FolderBrowserDialog
│   ├── LocalServer.cs           # Integrierter HTTP-Server, /ollama-proxy & Python-Runner
│   └── build-desktop.ps1        # Build-Skript für OllamaWebClient.exe
├── public/
│   ├── manifest.webmanifest     # PWA-Manifest
│   ├── sw.js                    # Service Worker (Network-First)
│   └── icons/                   # App-Icons (SVG, PNG, ICO)
├── scripts/
│   └── sync-tools.mjs           # Synchronisiert tools/index.json & coding_tools_bundle.json aus tools/*.json
├── src/
│   ├── main.js                  # App-Zustand, Chat-Schleife, Tool-Calling & UI-Logik
│   ├── ollama.js                # Ollama-REST-API-Client mit Streaming- & /v1/audio/speech-Unterstützung
│   ├── markdown.js              # Marked + DOMPurify + highlight.js + KaTeX-Renderer
│   ├── files.js                 # Bild-, Text- & PDF-Anhangsverarbeitung (pdfjs-dist)
│   ├── crop.js                  # Interaktiver Screenshot-Zuschneide-Dialog
│   ├── pdfExport.js             # Vektor-PDF-Export über das Browser-Drucklayout
│   ├── toolStorage.js           # Tool-Persistenz, Versionierung, Validierung & JSON-Import/-Export
│   ├── toolCatalog.js           # Online-GitHub-Tool-Katalog & Versionsvergleich
│   ├── toolSandbox.js           # Isolierte Web-Worker-(JS-) & Python-Tool-Ausführung
│   ├── toolManagerUi.js         # Tool-Manager, GitHub-Katalog & visueller Tool-Editor
│   ├── serverStorage.js         # Server-Profil-Persistenz, Migration & JSON-Import/-Export
│   ├── serverManagerUi.js       # Server-Manager, Live-Verbindungstest & Server-Editor
│   ├── settingsStorage.js       # Einstellungs-Profil-Persistenz, Migration & JSON-Import/-Export
│   ├── settingsManagerUi.js     # Einstellungs-Manager & Profil-Editor
│   ├── i18n.js                  # Deutsche & englische Übersetzungen
│   └── style.css                # Styling & Druck-/PDF-Export-Styles
└── tools/                       # Versionierte JSON-Tool-Definitionen & Katalog-Manifest (index.json)
```

---

## 🛠️ Tech Stack

- **[Vite](https://vitejs.dev/)** – Schnelles Build-Tool und Dev-Server
- **[marked](https://marked.js.org/)** & **[DOMPurify](https://github.com/cure53/DOMPurify)** – Sicheres Markdown-Rendering
- **[highlight.js](https://highlightjs.org/)** – Code-Syntax-Highlighting
- **[KaTeX](https://katex.org/)** – Schneller LaTeX-Formelsatz
- **[pdf.js (`pdfjs-dist`)](https://mozilla.github.io/pdf.js/)** – Clientseitige PDF-Textextraktion
- **Vanilla JavaScript (ES Modules)** & **CSS** – Kein schweres Frontend-Framework

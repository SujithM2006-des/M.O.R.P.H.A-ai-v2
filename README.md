# M.O.R.P.H.A. — a personal desktop assistant for Windows

**Created by Sujith M.**

A voice assistant with an Iron Man–style interface that actually runs your PC.
Say **"Hey Morpha"** — even when he's switched off — and he opens, listens, and
gets on with it: opening apps and folders, finding and moving files, sending
WhatsApp messages and files, setting reminders, reading your screen, checking
your mail and calendar, and answering like the JARVIS from the films.

The face is a web page (React + Vite + Three.js) in its own Chrome window. The
brain runs through the Claude Agent SDK, and **no Claude subscription is
needed**: sign in to Gemini or OpenRouter in setup (free, with your Google
account — no key to copy) and Morpha thinks with those. If you do have a Claude
plan, sign in once in Claude Code and Morpha uses Claude first, switching to the
free AIs by himself when Claude is at its limit or signed out. With no internet,
a local model (Ollama) answers. Claude-only extras: Gmail, Calendar & Drive
through your Claude account.

---

## What he can do

**Your PC**
- Open any installed app ("open Spotify", "open VS Code", "open settings")
- Open folders in Explorer ("open downloads", "open this PC")
- Find, list, copy, move, rename and recycle files
- Copy a file's name, path or the file itself to the clipboard
- Act on whatever is **selected in File Explorer** ("copy this file's name")
- **See your screen** — "what's on my screen?", "explain this error"
- Type text into the window you're using
- Battery, Wi-Fi, disk and memory status; brightness; volume and media keys
- Play music on YouTube or Spotify
- Lock, sleep, shut down or restart (he asks before shutting down)
- Anything else through PowerShell

**WhatsApp** (WhatsApp Web, in its own logged-in Chrome window)
- "Message Mum saying I'll be late" · "send the report in downloads to Sarah"
- Read unread messages, read or summarise a chat or group
- Contacts with emoji in their names work; ambiguous names are never guessed

**A personal assistant**
- **Memory** — "remember that my exam is on the 20th"; he remembers across restarts
- **Reminders and timers** — spoken aloud with a Windows notification
- **Scheduled WhatsApp messages** — "wish Sarah happy birthday at 12 am"
- **Weather**, and a **morning briefing** ("good morning, Morpha")
- **Gmail and Google Calendar** through your Claude account's connectors

**Circle to Search**
- Say "circle to search" (or click ◯ on the onscreen panel), draw around
  anything on screen, and M.O.R.P.H.A. tells you what it is and looks it up

**Onscreen M.O.R.P.H.A.**
- "Turn on onscreen jarvis" opens a compact, always-on-top panel in the corner,
  like Copilot: live status, what he heard, his answer, a box to type in, and
  Circle to Search. Its ✕ closes only the panel; "turn off onscreen jarvis" too

**The experience**
- **"Hey Morpha" works like "Hey Google"** — an offline wake-word detector
  answers in a fraction of a second, chimes, and listens. It cuts through him
  mid-sentence, and it **starts him when he's off**.
- A **desktop ON/OFF switch** — nothing starts with Windows; the switch arms him
- An instant **loading screen**, then a live **telemetry HUD**: clock, CPU and
  RAM gauges, weather, battery and Wi-Fi, schedule, activity log, and an app dock
- A **British voice** and a natural, film-style personality — calm, polished,
  dry wit, "sir" in the right places

---

## Requirements

- **Windows 10 or 11**
- **An AI to think with — any one of these, free or paid:**
  - **Free:** a Gemini or OpenRouter key (each has a free plan; sign in with
    Google, no card). Set one up in Setup.
  - **Free, offline:** a local model through Ollama, no account at all.
  - **Paid, optional:** a Claude subscription, signed in through Claude Code. Morpha
    uses Claude first when it is signed in, and switches to the free AIs when Claude
    is at its limit. Claude Code is not required otherwise.
- **Node.js 20+** — <https://nodejs.org>. The setup file installs it for you if it is
  missing; you only need it yourself when running from source.
- **Google Chrome**
- **Python 3.10+** — only for the offline "Hey Morpha" wake word and the
  ON/OFF switch. Everything else works without it.
- *Optional:* an **NVIDIA GPU** for the neural Kokoro voice, and an
  **ElevenLabs API key** for a premium voice and transcription.

---

## Setup

### The easy way: the setup file

Run **`MORPHA-Setup-2.0.0.exe`** — a normal Windows installer (no admin
needed). It shows the licence, lets you choose Standard (online, with the
"Hey Morpha" wake word), Full (also works offline) or Minimal, installs what is
missing (Node.js, Python 3.11, Chrome, ffmpeg, and Ollama for offline mode)
through Windows' own installer, downloads the packages and speech models, and
adds Start menu and desktop shortcuts. Uninstall it from Windows Settings →
Apps; it asks before removing your own settings and data (`~/.jarvis`).
Running the setup file again repairs an install.

To build the setup file yourself (needs Inno Setup 6:
`winget install JRSoftware.InnoSetup --scope user`):

```powershell
powershell -ExecutionPolicy Bypass -File installer\build.ps1   # -> Downloads\jarvis final\MORPHA-Setup-2.0.0.exe
```

It packages only the files in git, so `.env.local` and your own look never get
in. The installer's parts are in `installer\`.

### By hand

```bat
git clone https://github.com/SujithM2006-des/jarvisv2.git
cd jarvisv2
npm install
```

Optional settings go in `.env.local` (copy `.env.example`). A good start:

```ini
VITE_TTS_ENGINE=system
VITE_SYSTEM_VOICE=Google UK English Male
VITE_VOICE_RATE=1.2
VITE_SPEECH_LANG=en-IN
VITE_MUSIC_AMBIENT=off
```

### The "Hey Morpha" wake word and the desktop switch

The wake word runs in its own small Python environment:

```bat
python -m venv "%USERPROFILE%\.jarvis\wake-venv"
"%USERPROFILE%\.jarvis\wake-venv\Scripts\python.exe" -m pip install openwakeword sounddevice numpy vosk
```

Recommended: a second, accent-friendly detector — Vosk's small Indian English
model (~54 MB, offline). The listener uses it automatically when it is present;
without it, openWakeWord works alone.

```powershell
$dir = "$env:USERPROFILE\.jarvis\vosk"; New-Item -ItemType Directory -Force $dir | Out-Null
Invoke-WebRequest https://alphacephei.com/vosk/models/vosk-model-small-en-in-0.4.zip -OutFile "$dir\model.zip"
Expand-Archive "$dir\model.zip" -DestinationPath $dir; Remove-Item "$dir\model.zip"
```

Recommended for voice commands **without the internet**: Whisper (~460 MB),
which understands real speech far better than Vosk. With it, Vosk only listens
for "Hey Morpha" and Whisper reads the command (about 3 s on a laptop CPU):

```bat
"%USERPROFILE%\.jarvis\wake-venv\Scripts\python.exe" -m pip install faster-whisper
"%USERPROFILE%\.jarvis\wake-venv\Scripts\python.exe" -c "from faster_whisper import download_model as d; import os; d('small.en', output_dir=os.path.expanduser('~/.jarvis/whisper/small.en'))"
```

The last 20 offline commands' audio is kept in `~/.jarvis/voice-samples` (with
what was heard in each file's name), to check one that was misheard.

Then put the switch on your desktop:

```bat
powershell -ExecutionPolicy Bypass -File scripts\jarvis-switch.ps1 -Install
```

Double-click **"MORPHA - ON / OFF"** on the desktop to arm or disarm him.

### Making it yours

The first time M.O.R.P.H.A. starts, a setup screen asks:

- **Your name** — what he calls you — and **your city**, for weather when
  Windows location is off.
- **The assistant's name** — rename him if you like ("Friday"). The wake
  phrase stays "Hey Morpha".
- **Voice** and **colour**.
- **Features** — switch PC control, the browser, WhatsApp or the camera off if
  you don't want them.

Open it again any time from the **Profile** button in the sidebar. Your profile,
memory and history stay on your own PC in `%USERPROFILE%\.jarvis` — nothing of
yours is in this repository, and nothing of anyone else's is in your copy.

The brain works on any free or paid AI you set up in Setup. If you use Claude, sign
in to **your own** account (`claude` in a terminal) — every copy uses its owner's
account, and nothing is shared between copies.

M.O.R.P.H.A. was created by **Sujith M**. That is fixed in the code
(`bridge/profile.mjs`), not a setting, and he will always say so.

---

## Running it

- **Double-click `start-jarvis.bat`** — the loading screen opens instantly and
  hands over to M.O.R.P.H.A. once he's ready, or
- **switch him ON** with the desktop switch and just say **"Hey Morpha"**.

The first time, Chrome asks for the microphone — allow it. WhatsApp shows a QR
code the first time you use it — scan it with your phone (WhatsApp → Settings →
Linked devices).

> `start-jarvis.bat` runs the bridge with **actions enabled** (`--writes`), so he
> can open apps, change files and send messages. Use `npm start` instead for a
> read-only M.O.R.P.H.A.

---

## Controls

| Key / phrase | Does |
|---|---|
| **"Hey Morpha"** | Wake him — chime, then speak your request |
| Say "Hey Morpha" while he talks | Stop him and listen |
| **"Turn on onscreen jarvis"** / **"turn off onscreen jarvis"** | Open / close the corner panel (its ✕ closes it too) |
| **"Circle to search"** | Draw around anything on screen; Esc or right-click cancels |
| **"Go to standby"** | He goes quiet until the next "Hey Morpha" (also "stand down", "stop listening", "go to sleep", "that's all", "goodbye") |
| **Space** | Talk without the wake word |
| **V** | Cycle the voice |
| **D** | Diagnostics — what he heard and why |
| **T** | Audio self-test |
| **Escape** | Stand down |
| Desktop **MORPHA - ON / OFF** | Arm / disarm "Hey Morpha"; OFF also closes him |

---

## How it works

```
 ┌ wake listener (Python) ┐   POST /wake      ┌─ bridge (Node, :8787) ───────────────┐
 │ openWakeWord, offline  │ ────────────────► │ Claude Agent SDK = Claude Code       │
 │ starts M.O.R.P.H.A. if off   │                   │ tools: PC, WhatsApp, memory,         │
 └────────────────────────┘                   │ reminders, weather, HUD, browser     │
                                              │ scheduler · /status · tool policy    │
 ┌─ M.O.R.P.H.A. window (Chrome, :5188) ─────┐  ws  │                                      │
 │ loading screen → HUD + reactor      │◄───► │                                      │
 │ speech recognition + voice          │      └──────────────────────────────────────┘
 └─────────────────────────────────────┘
```

- `start-jarvis.bat` opens `scripts/splash.html` (the loading screen) straight
  from disk, starts the bridge and the interface, and the loading screen switches
  to the interface (`http://localhost:5188`) the moment both answer.
- The **bridge** (`bridge/server.mjs`) runs Claude Code headless and gives it
  M.O.R.P.H.A.'s tools: `bridge/pc.mjs` and `bridge/desktop.mjs` (the PC),
  `bridge/whatsapp.mjs` (WhatsApp Web via Playwright), `bridge/assistant.mjs`
  (memory, reminders, weather) and `bridge/telemetry.mjs` (HUD readings).
- The **wake listener** (`scripts/wake_listener.py`) hears "Hey Morpha" offline.
  With M.O.R.P.H.A. open it signals the window through the bridge; with M.O.R.P.H.A. off it
  runs `start-jarvis.bat wake`.
- **The onscreen panel** (`scripts/popup.ps1`, WPF) and **Circle to Search**
  (`scripts/circle.ps1`, a full-screen overlay) are small native windows the
  bridge starts (`POST /popup/show`, `POST /circle`). The panel polls
  `GET /popup/state` and sends typed requests to `POST /popup/ask`; a circled
  region is saved as a PNG in the temp folder and handed to M.O.R.P.H.A. to look at.
- **Your data stays on your PC**, in `%USERPROFILE%\.jarvis`: `memory.md`,
  `reminders.json`, the WhatsApp login, and logs (`jarvis.log`,
  `wake-listener.log`).
- **Protected at rest:** the AI keys (`keys.json`) and the social-site logins
  (`social-cookies.dpapi`) are encrypted for your Windows account (DPAPI), so a
  copy of the folder is useless on another PC or account.
  (Moving to a new PC: enter the keys again in Customize.)
- **Kept briefly:** the logs keep about a week of what was said, then go.
  Voice recordings are **off**; to keep them for troubleshooting a misheard
  word, create an empty file `%USERPROFILE%\.jarvis\keep-recordings` — they are
  then kept 3 days. Delete that file to stop again.

---

## Configuration

Frontend settings go in `.env.local`; bridge settings are environment variables.
`.env.example` documents every one. The most useful:

| Setting | Effect |
|---|---|
| `VITE_SYSTEM_VOICE` | Voice by name, e.g. `Google UK English Male`, `David` |
| `VITE_VOICE_RATE` | Speaking pace (1.0 natural, 1.2 brisk) |
| `VITE_TTS_ENGINE` | `system` (instant) or `kokoro` (neural, British, GPU) |
| `VITE_SPEECH_LANG` | Recognition accent: `en-IN`, `en-GB`, `en-US` … |
| `VITE_END_PAUSE_MS` | Quiet that ends a command — raise it if you get cut off |
| `VITE_MUSIC` | music is off by default; `on` turns it on (then `VITE_MUSIC_AMBIENT` / `VITE_MUSIC_WORK` = `off` drop the background music / the working cue) |
| `VITE_WAKE_GREETING` | `spoken`: "Yes, sir?" after "Hey Morpha" if you pause (never over you) |
| `VITE_AUTOSTART` | `off` brings back the INITIALISE button |
| `JARVIS_PERSONA` | `formal` for the original terse film-butler persona |
| `JARVIS_MODEL` / `JARVIS_EFFORT` | Model and reasoning effort |
| `JARVIS_DISABLE` | Leave out `pc`, `whatsapp`, `browser`, `camera`, `interface` |
| `JARVIS_ALLOW_WRITES` | `1` enables actions (the `.bat` passes `--writes`) |

The wake word's sensitivity is `--threshold` in `scripts/wake_listener.py`
(default 0.15): raise it if M.O.R.P.H.A. starts by mistake, lower it if he misses you.
If he misses you often, check the microphone isn't overloading: a recording
volume of 100% distorts loud speech, and distorted speech isn't recognised —
around 50% works well (Settings → System → Sound → Microphone → Input volume).
`wake-listener.log` logs the loudest level each minute; 32767 is the ceiling.

---

## Safety

M.O.R.P.H.A. can act on your PC, so the bridge keeps a tool gate (`bridge/policy.mjs`):

- **Read-only unless writes are on.** Without `--writes`, nothing that changes
  files, runs commands or sends messages is even offered to the model.
- **System folders and credentials are refused** by the file tools (Windows,
  Program Files, AppData, `.ssh`, `.env` files …); deletions go to the Recycle
  Bin; copies and moves never overwrite.
- **WhatsApp never guesses** — an ambiguous contact name sends nothing and asks.
- **Shut-down and restart** require a spoken yes, and wait 60 seconds.
- The bridge listens on `127.0.0.1` only, checks Origin and Host on every
  request (blocking other sites and DNS rebinding), and its media/page proxies
  refuse private network addresses.
- `run_powershell` can do anything your user account can. That is what makes
  "do anything on my PC" possible — keep it in mind, and use the switch to turn
  M.O.R.P.H.A. off when you don't want him listening.

---

## Troubleshooting

- **Logs:** `%USERPROFILE%\.jarvis\jarvis.log` records what he heard, what he
  said, every tool result and every voice event. Press **D** for live diagnostics.
- **He cuts me off mid-sentence:** raise `VITE_END_PAUSE_MS` (e.g. 2000). Talking
  over him while he speaks confuses the browser's recogniser — say "Hey Morpha"
  to stop him first.
- **"Hey Morpha" does nothing:** check the switch is ON and see
  `wake-listener.log`.
- **Port 5188 in use:** M.O.R.P.H.A. uses its own port so other Vite projects on 5173
  don't clash; free 5188 or set `PORT` (keep it within 5173–5199).
- **"No bridge key" when opening the page directly:** the window only works when
  started by the launcher (`start-jarvis.bat`), which passes the bridge's local
  key. To open the page by hand, add `?k=` followed by the contents of
  `%USERPROFILE%\.jarvis\bridge-token` to the address.
- **No sound:** press **T**. `Google UK English Male` needs internet; set
  `VITE_SYSTEM_VOICE=David` for an offline voice.

---

## Tests

`npm test` runs the bridge's tests (network binding, tool policy, MCP allowlist).

---

## Credits & licence

Created by **Sujith M**. MIT licence — see `LICENSE`. Built on an open-source
JARVIS voice-assistant project by Aditya Dewaskar (bridge, reactor interface and
voice pipeline), extended by Sujith M into this Windows personal assistant.
Under the MIT licence, copies and modified versions must keep the copyright
notices in `LICENSE`, both of them.
Music by Kevin MacLeod (incompetech.com), CC BY 4.0 — see
`public/audio/CREDITS.md`. Wake word by [openWakeWord](https://github.com/dscripka/openWakeWord).

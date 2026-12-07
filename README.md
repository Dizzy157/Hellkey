# Hellkey

Piano practice app: falling notes, wait/timing/listen modes, Web MIDI input, library, progress tracking,
and a Synthesia video → MIDI converter.

## Frontend

```bash
cd frontend
npm install
npm run dev
```

Open http://localhost:5173 in Chrome or Firefox, connect the e-piano via USB, allow MIDI access.
Songs are stored in the browser (IndexedDB).

Without MIDI: A row = white keys, W E T Z U O P = black keys (German layout), Y/X = octave down/up, Space = play/pause, or click the keys.

## Backend (video → MIDI)

```bash
cd backend
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/uvicorn main:app --reload --port 8010
```

The Vite dev server proxies `/api` to port 8010. Videos, cached samples and results go to `backend/downloads/`.
Only the video stream is downloaded (no audio), so ffmpeg is not required.

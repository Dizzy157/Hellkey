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

One-time setup:

```bash
cd backend
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
```

`npm run dev` starts the backend on port 8010 automatically (unless it already runs) and proxies `/api` to it. Videos, cached samples and results go to `backend/downloads/`.
Video and audio are downloaded as separate streams, so ffmpeg is not required.

## Credits

Piano samples: Salamander Grand Piano by Alexander Holm, CC BY 3.0 (see `frontend/public/piano/CREDITS.txt`).

from pathlib import Path
from typing import Callable

import yt_dlp

# separate video and audio streams, so nothing has to be merged (no ffmpeg needed);
# H.264 plays in every browser for the debug view
VIDEO_FORMAT = 'bestvideo[height<=720][vcodec^=avc1]/bestvideo[height<=720]/best[height<=720]/best'
AUDIO_FORMAT = 'bestaudio[ext=m4a]/bestaudio'


def fetch(url: str, folder: Path, name: str, format: str, progress: Callable[[float], None]) -> tuple[Path, dict]:
    def hook(state: dict) -> None:
        total = state.get('total_bytes') or state.get('total_bytes_estimate')
        if state['status'] == 'downloading' and total:
            progress(state.get('downloaded_bytes', 0) / total)

    options = {
        'format': format,
        'outtmpl': str(folder / f'{name}.%(ext)s'),
        'noplaylist': True,
        'quiet': True,
        'no_warnings': True,
        'progress_hooks': [hook],
    }
    with yt_dlp.YoutubeDL(options) as ydl:
        info = ydl.extract_info(url, download=True)
    path = next(p for p in folder.glob(f'{name}.*') if p.suffix not in ('.part', '.ytdl'))
    return path, info


def download(url: str, folder: Path, progress: Callable[[float], None]) -> tuple[Path, str]:
    video, info = fetch(url, folder, 'video', VIDEO_FORMAT, lambda p: progress(p * 0.8))
    try:
        fetch(url, folder, 'audio', AUDIO_FORMAT, lambda p: progress(0.8 + p * 0.2))
    except yt_dlp.utils.DownloadError:
        pass  # velocity and pedal need the audio, the notes don't
    return video, info.get('title') or 'Video'


def download_audio(url: str, folder: Path) -> Path:
    return fetch(url, folder, 'audio', AUDIO_FORMAT, lambda _: None)[0]

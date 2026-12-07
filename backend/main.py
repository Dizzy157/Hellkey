"""Synthesia video -> MIDI backend.  Run:  .venv/bin/uvicorn main:app --reload --port 8010"""
import json
import re
import shutil
import threading
import uuid
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Callable, Literal

from fastapi import FastAPI, HTTPException, UploadFile
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel

from audio.decode import load_audio
from audio.dynamics import analyze_dynamics
from midi.export import assign_hands, write_midi
from video.analyze import Calibration, Detection, analyze, read_frame, video_info
from video.download import download, download_audio

DATA = Path(__file__).parent / 'downloads'
DATA.mkdir(exist_ok=True)

app = FastAPI(title='Hellkey backend')


@dataclass
class Job:
    id: str
    title: str = 'Video'
    status: str = 'downloading'  # downloading | ready | analyzing | analyzed | error
    progress: float = 0
    error: str | None = None
    info: dict | None = None
    url: str | None = None

    @property
    def folder(self) -> Path:
        return DATA / self.id

    def video(self) -> Path:
        return next(p for p in self.folder.glob('video.*') if p.suffix not in ('.part', '.ytdl'))

    def audio(self) -> Path | None:
        """Separate audio download, else the audio stream of an uploaded video."""
        found = [p for p in self.folder.glob('audio.*') if p.suffix not in ('.part', '.ytdl')]
        if not found and self.url:
            found = [download_audio(self.url, self.folder)]  # older imports only fetched the video
        return found[0] if found else self.video()

    def save(self) -> None:
        (self.folder / 'job.json').write_text(json.dumps(asdict(self)))


jobs: dict[str, Job] = {}


def get_job(job_id: str) -> Job:
    if not re.fullmatch(r'[0-9a-f]{32}', job_id):
        raise HTTPException(404)
    if job_id not in jobs:
        meta = DATA / job_id / 'job.json'
        if not meta.exists():
            raise HTTPException(404)
        job = Job(**json.loads(meta.read_text()))
        # the server was restarted while working
        if job.status == 'downloading':
            job.status, job.error = 'error', 'download interrupted'
        elif job.status == 'analyzing':
            job.status = 'ready'
        jobs[job_id] = job
    return jobs[job_id]


def new_job(title: str) -> Job:
    job = Job(id=uuid.uuid4().hex, title=title)
    job.folder.mkdir(parents=True)
    jobs[job.id] = job
    job.save()
    return job


def in_background(job: Job, task: Callable[[], None], status_on_error: str) -> None:
    def run() -> None:
        try:
            task()
        except Exception as error:  # reported to the frontend
            job.status, job.error = status_on_error, str(error)
        job.save()

    threading.Thread(target=run, daemon=True).start()


def set_progress(job: Job) -> Callable[[float], None]:
    return lambda value: setattr(job, 'progress', value)


@app.get('/api/health')
def health():
    return {'ok': True}


# --- import ---

class UrlRequest(BaseModel):
    url: str


@app.post('/api/videos')
def import_url(request: UrlRequest):
    job = new_job('YouTube')
    job.url = request.url

    def task() -> None:
        path, job.title = download(request.url, job.folder, set_progress(job))
        job.info, job.status, job.progress = video_info(path), 'ready', 1

    in_background(job, task, 'error')
    return {'id': job.id}


@app.post('/api/videos/upload')
def upload(file: UploadFile):
    name = Path(file.filename or 'video.mp4')
    suffix = name.suffix.lower() if re.fullmatch(r'\.[a-z0-9]{2,5}', name.suffix.lower()) else '.mp4'
    job = new_job(name.stem or 'Video')
    path = job.folder / f'video{suffix}'
    with path.open('wb') as out:
        shutil.copyfileobj(file.file, out)
    try:
        job.info, job.status, job.progress = video_info(path), 'ready', 1
    except ValueError as error:
        job.status, job.error = 'error', str(error)
    job.save()
    return {'id': job.id}


@app.get('/api/videos/{job_id}')
def status(job_id: str):
    job = get_job(job_id)
    return {**asdict(job), 'hasResult': (job.folder / 'result.json').exists()}


@app.get('/api/videos/{job_id}/frame')
def frame(job_id: str, t: float = 0):
    try:
        return Response(read_frame(get_job(job_id).video(), t), media_type='image/jpeg')
    except (ValueError, StopIteration) as error:
        raise HTTPException(422, str(error))


@app.get('/api/videos/{job_id}/video')
def video(job_id: str):
    return FileResponse(get_job(job_id).video())


# --- analysis ---

class AnalyzeRequest(BaseModel):
    left: float
    right: float
    y: float
    first: int = 21
    last: int = 108
    colorSpace: Literal['lab', 'hsv'] = 'lab'
    threshold: float = 30
    minFrames: int = 2
    gapFrames: int = 2
    dynamics: bool = True  # velocity and pedal from the audio track


@app.post('/api/videos/{job_id}/analyze')
def start_analysis(job_id: str, request: AnalyzeRequest):
    job = get_job(job_id)
    if job.status in ('downloading', 'analyzing', 'error'):
        raise HTTPException(409, f'video is {job.status}')
    calibration = Calibration(request.left, request.right, request.y, request.first, request.last)
    detection = Detection(request.colorSpace, request.threshold, request.minFrames, request.gapFrames)
    job.status, job.progress, job.error = 'analyzing', 0, None

    def task() -> None:
        result = analyze(job.video(), calibration, detection, set_progress(job))
        result['handColors'] = assign_hands(result['notes'])
        result['dynamics'] = {'available': False, 'pedal': []}
        if request.dynamics and result['notes']:
            audio = load_audio(job.audio())
            if audio is not None:
                result['dynamics'] = analyze_dynamics(audio, result['notes'], result['duration'])
        write_midi(result['notes'], job.folder / 'result.mid', result['dynamics']['pedal'])
        for note in result['notes']:
            del note['lab']
        result['settings'] = request.model_dump()
        (job.folder / 'result.json').write_text(json.dumps(result))
        job.status, job.progress = 'analyzed', 1

    in_background(job, task, 'ready')
    return {'ok': True}


@app.get('/api/videos/{job_id}/result')
def result(job_id: str):
    path = get_job(job_id).folder / 'result.json'
    if not path.exists():
        raise HTTPException(404)
    return FileResponse(path, media_type='application/json')


@app.get('/api/videos/{job_id}/midi')
def midi(job_id: str):
    job = get_job(job_id)
    path = job.folder / 'result.mid'
    if not path.exists():
        raise HTTPException(404)
    return FileResponse(path, media_type='audio/midi', filename=f'{job.title}.mid')

import hashlib
import json
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Callable

import cv2
import numpy as np

from .keyboard import key_points

BAND = 2  # rows above and below the sample line that are averaged


@dataclass
class Calibration:
    left: float
    right: float
    y: float
    first: int = 21
    last: int = 108


@dataclass
class Detection:
    color_space: str = 'lab'  # 'lab' or 'hsv'
    threshold: float = 30  # distance from the idle colour that counts as "lit"
    min_frames: int = 2  # shorter lit runs are flicker
    gap_frames: int = 2  # shorter dark gaps inside a note are bridged


def video_info(path: Path) -> dict:
    cap = cv2.VideoCapture(str(path))
    if not cap.isOpened():
        raise ValueError('cannot open video')
    fps = cap.get(cv2.CAP_PROP_FPS) or 30
    frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    info = {
        'fps': fps,
        'frames': frames,
        'width': int(cap.get(cv2.CAP_PROP_FRAME_WIDTH)),
        'height': int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT)),
        'duration': frames / fps,
    }
    cap.release()
    return info


def read_frame(path: Path, seconds: float) -> bytes:
    cap = cv2.VideoCapture(str(path))
    cap.set(cv2.CAP_PROP_POS_MSEC, seconds * 1000)
    ok, frame = cap.read()
    cap.release()
    if not ok:
        raise ValueError('no frame at this time')
    return cv2.imencode('.jpg', frame, [cv2.IMWRITE_JPEG_QUALITY, 88])[1].tobytes()


def sample_colors(path: Path, calibration: Calibration, progress: Callable[[float], None]) -> np.ndarray:
    """Mean BGR colour (0..1) per frame and key, shape (frames, keys, 3).

    Reading the video is the slow part, so the result is cached per calibration;
    changing threshold or filters afterwards only reprocesses this array.
    """
    key = hashlib.sha1(json.dumps(asdict(calibration), sort_keys=True).encode()).hexdigest()[:12]
    cache = path.parent / f'colors-{key}.npy'
    if cache.exists():
        return np.load(cache)

    cap = cv2.VideoCapture(str(path))
    total = max(1, int(cap.get(cv2.CAP_PROP_FRAME_COUNT)))
    width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    y = int(round(calibration.y))
    rows = slice(max(0, y - BAND), min(height, y + BAND + 1))

    columns = []
    for point in key_points(calibration.left, calibration.right, calibration.first, calibration.last):
        xs = np.arange(round(point.x - point.half_width), round(point.x + point.half_width) + 1)
        columns.append(np.clip(xs, 0, width - 1))
    size = max(len(c) for c in columns)
    index = np.array([np.resize(c, size) for c in columns])  # (keys, size)

    samples = []
    while True:
        ok, frame = cap.read()
        if not ok:
            break
        band = frame[rows].astype(np.float32) / 255
        samples.append(band[:, index].mean(axis=(0, 2)))  # (rows, keys, size, 3) -> (keys, 3)
        if len(samples) % 50 == 0:
            progress(min(0.99, len(samples) / total))
    cap.release()
    if not samples:
        raise ValueError('video has no readable frames')

    colors = np.array(samples, dtype=np.float32)
    np.save(cache, colors)
    return colors


def to_space(colors: np.ndarray, space: str) -> np.ndarray:
    image = colors.reshape(-1, 1, 3)
    if space == 'hsv':
        hsv = cv2.cvtColor(image, cv2.COLOR_BGR2HSV).reshape(colors.shape)  # H 0..360, S/V 0..1
        hue, saturation, value = np.radians(hsv[..., 0]), hsv[..., 1], hsv[..., 2]
        # cone coordinates: hue only matters for colourful pixels, scaled to roughly match Lab
        return np.stack([saturation * value * np.cos(hue), saturation * value * np.sin(hue), value], axis=-1) * 100
    return cv2.cvtColor(image, cv2.COLOR_BGR2Lab).reshape(colors.shape)  # L 0..100, a/b about -127..127


def chroma(values: np.ndarray, space: str) -> np.ndarray:
    a, b = (values[..., 1], values[..., 2]) if space == 'lab' else (values[..., 0], values[..., 1])
    return np.hypot(a, b)


def rest_colors(values: np.ndarray, space: str) -> np.ndarray:
    """Idle colour per key: median over the least colourful 10 % of the frames.

    Lit keys are colourful and idle keys are white or black, so this still works
    for keys that are lit most of the time (e.g. a held bass note).
    """
    calm = np.argsort(chroma(values, space), axis=0)[: max(1, len(values) // 10)]  # (frames/10, keys)
    picked = np.take_along_axis(values, np.repeat(calm[..., None], 3, axis=2), axis=0)
    return np.median(picked, axis=0)  # (keys, 3)


def runs(active: np.ndarray) -> list[tuple[int, int]]:
    """Lit intervals [start, end) of one key."""
    edges = np.diff(np.concatenate([[0], active.astype(np.int8), [0]]))
    return list(zip(np.flatnonzero(edges == 1).tolist(), np.flatnonzero(edges == -1).tolist()))


def clean(intervals: list[tuple[int, int]], min_frames: int, gap_frames: int) -> list[tuple[int, int]]:
    merged: list[list[int]] = []
    for start, end in intervals:
        if merged and start - merged[-1][1] < gap_frames:
            merged[-1][1] = end
        else:
            merged.append([start, end])
    return [(start, end) for start, end in merged if end - start >= min_frames]


def to_hex(bgr: np.ndarray) -> str:
    b, g, r = (np.clip(bgr, 0, 1) * 255).round().astype(int)
    return f'#{r:02x}{g:02x}{b:02x}'


def analyze(path: Path, calibration: Calibration, detection: Detection, progress: Callable[[float], None]) -> dict:
    """Lit keys -> notes. Time = frame / fps; note-on when a key turns lit, note-off when it turns idle."""
    info = video_info(path)
    fps = info['fps']
    points = key_points(calibration.left, calibration.right, calibration.first, calibration.last)
    colors = sample_colors(path, calibration, progress)
    values = to_space(colors, detection.color_space)
    distance = np.linalg.norm(values - rest_colors(values, detection.color_space)[None], axis=-1)
    lab = to_space(colors, 'lab')
    rest_lightness = rest_colors(lab, 'lab')[:, 0]
    black = np.array([p.black for p in points])
    # idle white keys should be light and idle black keys dark, otherwise the sample line misses the keys
    on_keys = np.median(rest_lightness[~black]) > 60 and np.median(rest_lightness[black]) < 45
    active = distance > detection.threshold  # (frames, keys)

    notes, raw = [], {}
    for k, point in enumerate(points):
        intervals = runs(active[:, k])
        raw[point.pitch] = intervals
        for start, end in clean(intervals, detection.min_frames, detection.gap_frames):
            notes.append({
                'pitch': point.pitch,
                'start': start / fps,
                'end': end / fps,
                'lab': lab[start:end, k].mean(axis=0),  # for the hand clustering, removed before JSON
                'color': to_hex(colors[start:end, k].mean(axis=0)),
            })
    notes.sort(key=lambda n: (n['start'], n['pitch']))
    return {
        **info,
        'frames': len(colors),
        'keys': [{'pitch': p.pitch, 'x': p.x, 'y': calibration.y, 'black': p.black} for p in points],
        'raw': raw,
        'notes': notes,
        'onKeys': bool(on_keys),
    }

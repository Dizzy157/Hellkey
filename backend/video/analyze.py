import hashlib
import json
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Callable

import cv2
import numpy as np

from .bars import check_with_bars, runs
from .keyboard import KeyPoint, key_points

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


def median_image(path: Path, count: int = 15) -> np.ndarray:
    """Typical picture of the video: moving notes and most lit keys disappear."""
    cap = cv2.VideoCapture(str(path))
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    frames = []
    for position in np.linspace(0.1, 0.85, count):
        cap.set(cv2.CAP_PROP_POS_FRAMES, int(total * position))
        ok, frame = cap.read()
        if ok:
            frames.append(frame)
    cap.release()
    if not frames:
        raise ValueError('video has no readable frames')
    return np.median(frames, axis=0).astype(np.uint8)


def sample_points(path: Path, calibration: Calibration) -> list[tuple[KeyPoint, float]]:
    """Where each key is sampled: (point, y).

    Glow and sparks are strongest at the top of the keys and spill onto the neighbours. If the plain
    front of the white keys is visible, white keys are sampled there and black keys near their lower
    end. Otherwise (thin strips, printed note names) everything is sampled on the calibrated line.
    """
    points = key_points(calibration.left, calibration.right, calibration.first, calibration.last)
    on_line = [(p, calibration.y) for p in points]
    whites = [p for p in points if not p.black]
    blacks = [p for p in points if p.black]
    if not blacks:
        return on_line
    white_width = (calibration.right - calibration.left) / len(whites)
    grey = cv2.cvtColor(median_image(path), cv2.COLOR_BGR2GRAY).astype(np.float32)
    height, width = grey.shape
    y = int(np.clip(round(calibration.y), 0, height - 1))

    def level(xs: list[float]) -> np.ndarray:
        return np.median(grey[:, np.clip(np.round(xs).astype(int), 0, width - 1)], axis=1)

    white = level([p.x for p in whites])
    centres = [calibration.left + (i + 0.5) * white_width for i in range(len(whites))]
    # beside the gap between two white keys: dark on a black key, white below it
    beside = np.minimum(level([p.x - white_width * 0.15 for p in blacks]), level([p.x + white_width * 0.15 for p in blacks]))
    middle = level(centres)
    contrast = white[y] - beside[y]
    if contrast < 40:
        return on_line
    bottom = y
    while bottom < height and beside[bottom] < white[y] - contrast * 0.4:
        bottom += 1
    # front rows: key centres and the area under the black keys are equally bright
    plain = (np.abs(middle - beside) < 15) & (middle > white[y] - contrast * 0.4)
    start = bottom + 3
    while start < min(height, bottom + white_width) and not plain[start]:
        start += 1
    end = start
    while end < height and plain[end]:
        end += 1
    if end - start < white_width * 0.6:
        return on_line

    front = start + (end - start) * 0.65
    lower = max(calibration.y, min(y + (bottom - y) * 0.75, bottom - white_width * 0.8))
    by_pitch = {p.pitch: x for p, x in zip(whites, centres)}
    return [
        (p, lower) if p.black else (KeyPoint(p.pitch, by_pitch[p.pitch], white_width * 0.15, False), front)
        for p in points
    ]


def sample_colors(path: Path, points: list[tuple[KeyPoint, float]], progress: Callable[[float], None]) -> np.ndarray:
    """Mean BGR colour (0..1) per frame and key, shape (frames, keys, 3).

    Reading the video is the slow part, so the result is cached per set of sample points;
    changing threshold or filters afterwards only reprocesses this array.
    """
    layout = json.dumps([[p.x, p.half_width, y] for p, y in points])
    cache = path.parent / f'colors-{hashlib.sha1(layout.encode()).hexdigest()[:12]}.npy'
    if cache.exists():
        return np.load(cache)

    cap = cv2.VideoCapture(str(path))
    total = max(1, int(cap.get(cv2.CAP_PROP_FRAME_COUNT)))
    width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))

    columns = [np.arange(round(p.x - p.half_width), round(p.x + p.half_width) + 1) for p, _ in points]
    size = max(len(c) for c in columns)
    xs = np.clip([np.resize(c, size) for c in columns], 0, width - 1)[:, None, :]  # (keys, 1, size)
    ys = np.clip([np.arange(round(y) - BAND, round(y) + BAND + 1) for _, y in points], 0, height - 1)[:, :, None]

    samples = []
    while True:
        ok, frame = cap.read()
        if not ok:
            break
        samples.append(frame[ys, xs].astype(np.float32).mean(axis=(1, 2)) / 255)  # (keys, 3)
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


def most_common(colors: np.ndarray) -> np.ndarray:
    """Frames in which one key shows its most frequent colour (Lab, any hue)."""
    cells, index, counts = np.unique((colors // 8).astype(int), axis=0, return_inverse=True, return_counts=True)
    centre = np.median(colors[index.ravel() == counts.argmax()], axis=0)
    return np.linalg.norm(colors - centre, axis=1) < 8


def key_thresholds(distance: np.ndarray, threshold: float) -> np.ndarray:
    """`threshold`, lowered for keys whose light is weaker but clearly separate from idle.

    A key that is bright anyway (picture behind a see-through keyboard) changes less when lit.
    Only a wide range that is practically never seen counts as separate; glow fills it gradually.
    """
    limits = np.full(distance.shape[1], float(threshold))
    strong = distance > threshold
    top = int(threshold)
    for k in range(distance.shape[1]):
        counts = np.histogram(distance[:, k], bins=np.arange(0, top + 1))[0]
        seen = np.flatnonzero(counts > 2)
        for low, high in zip(seen, seen[1:]):
            if high - low > 10:
                limit = (low + 1 + high) / 2
                weak = (distance[:, k] > limit) & ~strong[:, k]
                # weak only and nearly always when the same neighbour is lit: a reflection, not a note
                reflection = any(
                    strong[weak, n].mean() > 0.9 and weak[strong[:, n]].mean() > 0.5
                    for n in (k - 1, k + 1) if 0 <= n < distance.shape[1]
                )
                if not reflection:
                    limits[k] = limit
                break
    return limits


def black_on_black(lab: np.ndarray, rest: np.ndarray, black: np.ndarray, active: np.ndarray) -> np.ndarray:
    """Black keys lit in black: pure black instead of the usual very dark grey.

    Only used if the video lights white keys in black too. Glow can't cause this, it only brightens.
    """
    lit_black = active[:, ~black] & (lab[:, ~black, 0] < 5)
    if lit_black.any(axis=0).sum() < 3:
        return np.zeros_like(active)
    lightness = lab[..., 0]
    return black & (lightness < 1.5) & (rest[:, 0] - lightness > 2)


def rest_colors(values: np.ndarray, lab: np.ndarray, black: np.ndarray) -> np.ndarray:
    """Idle colour per key: the most common colourless brightness, in the space of `values`.

    Lit keys are usually colourful, so only colourless frames are considered; that still works for
    keys that are lit most of the time (a held bass note). Taking the most common brightness
    instead of the darkest ignores intros, outros and title cards where the keyboard is hidden.
    """
    colourful = np.hypot(lab[..., 1], lab[..., 2])  # (frames, keys)
    calm = []
    common = np.zeros(values.shape[1])
    for k in range(values.shape[1]):
        frames = colourful[:, k] < 15
        if frames.sum() < max(5, len(values) * 0.05):
            frames = colourful[:, k] <= np.percentile(colourful[:, k], 10)
        calm.append(frames)
        counts, edges = np.histogram(lab[frames, k, 0], bins=25, range=(0, 100))
        common[k] = edges[counts.argmax()] + 2

    rest = []
    for k, frames in enumerate(calm):
        lightness = lab[frames, k, 0]
        typical = np.abs(lightness - common[k]) < 8
        # some videos light keys in white: a key played that way a lot looks brighter than its
        # neighbours, so prefer the brightness its colour group has when the key shows that too
        group = np.median(common[black == black[k]])
        if abs(common[k] - group) > 20:
            like_group = np.abs(lightness - group) < 8
            if like_group.sum() >= max(5, len(values) * 0.02):
                typical = like_group
            elif (usual := most_common(lab[:, k])).mean() > 0.3:
                # a picture shining through the keyboard tints this key, so its idle colour is colourful
                rest.append(np.median(values[usual, k], axis=0))
                continue
        rest.append(np.median(values[frames, k][typical], axis=0))
    return np.array(rest)  # (keys, 3)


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
    sampled = sample_points(path, calibration)
    points = [p for p, _ in sampled]
    black = np.array([p.black for p in points])
    colors = sample_colors(path, sampled, progress)
    values = to_space(colors, detection.color_space)
    lab = to_space(colors, 'lab')
    distance = np.linalg.norm(values - rest_colors(values, lab, black)[None], axis=-1)
    rest_lab = rest_colors(lab, lab, black)
    rest_lightness = rest_lab[:, 0]
    # idle white keys should be clearly lighter than black keys, otherwise the sample line misses the keys
    # (dimmed keyboards are grey, so there is no fixed brightness for "white")
    dark = np.median(rest_lightness[black])
    on_keys = dark < 45 and np.median(rest_lightness[~black]) - dark > 25
    active = distance > key_thresholds(distance, detection.threshold)  # (frames, keys)
    # no real piece lights 40 % of all keys at once: that is a title card, fade or outro
    hidden = active.mean(axis=1) > 0.4
    active[hidden] = False
    active |= black_on_black(lab, rest_lab, black, active) & ~hidden[:, None]

    raw = {p.pitch: runs(active[:, k]) for k, p in enumerate(points)}
    cleaned = {pitch: clean(intervals, detection.min_frames, detection.gap_frames) for pitch, intervals in raw.items()}
    # a very short light is flicker, unless it starts together with its octave: then it is a staccato octave
    # whose other half happened to last a frame longer
    short = {}
    for pitch, intervals in raw.items():
        octave = [start for p in (pitch - 12, pitch + 12) for start, _ in cleaned.get(p, [])]
        kept = {start for start, _ in cleaned[pitch]}
        short[pitch] = [
            (start, end) for start, end in intervals
            if end - start < detection.min_frames and start not in kept and any(abs(start - o) <= 2 for o in octave)
            and not any(a <= start < b for a, b in cleaned[pitch])
        ]

    def note(k: int, start: float, end: float, source: slice) -> dict:
        return {
            'pitch': points[k].pitch,
            'start': start / fps,
            'end': end / fps,
            'lab': lab[source, k].mean(axis=0),  # for the hand clustering, removed before JSON
            'color': to_hex(colors[source, k].mean(axis=0)),
        }

    index = {p.pitch: k for k, p in enumerate(points)}
    notes = [note(index[p], a, b, slice(a, b)) for p, found in cleaned.items() for a, b in found]

    whites = sum(not p.black for p in points)
    white_width = (calibration.right - calibration.left) / whites
    lefts = np.cumsum([0] + [not p.black for p in points[:-1]])
    centres = np.array([calibration.left + (n + (0 if p.black else 0.5)) * white_width for p, n in zip(points, lefts)])
    grey = cv2.cvtColor(median_image(path), cv2.COLOR_BGR2GRAY)
    bars = check_with_bars(path, grey, calibration.y, points, centres, white_width, raw, notes, fps, detection.min_frames)
    if bars is None:
        notes += [note(index[p], a, b, slice(a, b)) for p, found in short.items() for a, b in found]
    else:
        notes += [note(index[p], a, b, slice(a, b)) for p, a, b in bars['confirmed']]
        # colour of an unlit note: like the other notes with that hue on the same kind of key
        for pitch, start, end, hue in bars['missing']:
            likeness = lambda n: float(n['lab'][1:] @ bars['hues'][hue]) / (np.hypot(*n['lab'][1:]) + 1e-6)
            same_kind = [n for n in notes if black[index[n['pitch']]] == black[index[pitch]]] or notes
            model = max(same_kind, key=likeness)
            notes.append({'pitch': pitch, 'start': start / fps, 'end': end / fps, 'lab': model['lab'], 'color': model['color']})
    notes.sort(key=lambda n: (n['start'], n['pitch']))
    return {
        **info,
        'frames': len(colors),
        'keys': [{'pitch': p.pitch, 'x': p.x, 'y': y, 'black': p.black} for p, y in sampled],
        'raw': raw,
        'notes': notes,
        'onKeys': bool(on_keys),
        'bars': None if bars is None else {'confirmed': len(bars['confirmed']), 'added': len(bars['missing'])},
    }

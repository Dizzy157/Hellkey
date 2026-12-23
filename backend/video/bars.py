"""Second opinion from the falling bars above the keyboard.

Very short notes light their key for one frame or none at all, but their bar stays visible for a
second or more. All bars fall at one constant speed, so shifting every pixel row by its travel time
lines a bar up with the moment it reaches the keys.
"""
from pathlib import Path

import cv2
import numpy as np

from .keyboard import KeyPoint

ROWS = 32
STEPS = 2  # time steps per frame
MIN_CHROMA = 14  # light blue bars are quite pale; wrong matches are caught by comparing with the key lights
SAME_HUE = 0.93  # cosine


def runs(active: np.ndarray) -> list[tuple[int, int]]:
    edges = np.diff(np.concatenate([[0], active.astype(np.int8), [0]]))
    return list(zip(np.flatnonzero(edges == 1).tolist(), np.flatnonzero(edges == -1).tolist()))


def note_hues(notes: list[dict]) -> np.ndarray:
    """Unit a/b vectors of the colours the notes use, most frequent first; empty if they are colourless."""
    ab = np.array([n['lab'][1:] for n in notes], dtype=np.float32).reshape(-1, 2)
    chroma = np.hypot(ab[:, 0], ab[:, 1])
    if len(ab) < 20 or (chroma > MIN_CHROMA).mean() < 0.8:
        return np.empty((0, 2), np.float32)
    left = ab[chroma > MIN_CHROMA] / chroma[chroma > MIN_CHROMA, None]
    total, hues = len(left), []
    while len(left) > total * 0.05 and len(hues) < 4:
        similar = left @ left[:: max(1, len(left) // 200)].T > SAME_HUE
        members = similar[:, similar.sum(axis=0).argmax()]
        centre = left[members].mean(axis=0)
        hues.append(centre / np.hypot(*centre))
        left = left[~members]
    return np.array(hues, np.float32)


def keyboard_top(grey: np.ndarray, whites: np.ndarray, y: int) -> int:
    level = np.median(grey[:, whites], axis=1)
    top = y
    while top > 0 and level[top - 1] > level[y] * 0.6:
        top -= 1
    return top


def read_masks(path: Path, points: list[KeyPoint], centres: np.ndarray, white_width: float, rows: np.ndarray, hues: np.ndarray):
    """Per frame, row and key: number of the hue there (0 = none), and whether the bar has that key's width."""
    black = np.array([p.black for p in points])
    # a bar over a white key also covers half of its black neighbours, so look beside black keys too
    offsets = np.array([-3, 3, -white_width * 0.45, white_width * 0.45])
    cap = cv2.VideoCapture(str(path))
    width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    columns = np.clip(np.round(centres[:, None] + offsets).astype(int), 0, width - 1)
    colours, fits = [], []
    while True:
        ok, frame = cap.read()
        if not ok:
            break
        lab = cv2.cvtColor(frame[rows][:, columns.ravel()], cv2.COLOR_BGR2LAB).astype(np.float32)
        ab = lab[..., 1:] - 128
        chroma = np.hypot(ab[..., 0], ab[..., 1]) + 1e-6
        likeness = (ab @ hues.T) / chroma[..., None]
        hue = np.where((chroma > MIN_CHROMA) & (lab[..., 0] > 80) & (likeness.max(axis=-1) > SAME_HUE), likeness.argmax(axis=-1) + 1, 0)
        hue = hue.reshape(len(rows), len(points), 4).astype(np.uint8)
        body = np.where(hue[..., 0] == hue[..., 1], hue[..., 0], 0)
        colours.append(body)
        fits.append((body > 0) & (~black | ((hue[..., 2] == 0) & (hue[..., 3] == 0))))
    cap.release()
    return np.array(colours), np.array(fits)


def align(mask: np.ndarray, travel: np.ndarray, speed: float, steps: int) -> np.ndarray:
    """Share of the rows that show a bar arriving at each time step, shape (time, keys)."""
    times = np.arange(0, len(mask), 1 / steps)
    votes = np.zeros((len(times), mask.shape[2]), np.float32)
    for row, distance in enumerate(travel):
        source = np.round(times - distance / speed).astype(int)
        valid = (source >= 0) & (source < len(mask))
        votes[valid] += mask[source[valid], row]
    return votes / len(travel)


def fall_speed(mask: np.ndarray, travel: np.ndarray) -> float:
    busiest = int(np.convolve(mask.any(axis=1).sum(axis=1), np.ones(1500), 'same').argmax())
    part = mask[max(0, busiest - 750):busiest + 750]
    focus = lambda speed: float((align(part, travel, speed, 1) ** 2).sum())
    coarse = max(np.arange(1, 25, 0.1), key=focus)
    part = mask[max(0, busiest - 2000):busiest + 2000]
    return float(max(np.arange(coarse - 0.1, coarse + 0.1, 0.02), key=focus))


def check_with_bars(path: Path, grey: np.ndarray, y: float, points: list[KeyPoint], centres: np.ndarray,
                    white_width: float, raw: dict[int, list[tuple[int, int]]], notes: list[dict], fps: float, min_frames: int):
    """Short lights that have a bar, and bars whose key never lit up, as (pitch, start, end[, hue]) in frames.

    None if the video shows no usable bars (other colours than the keys, no constant fall, ...).
    """
    hues = note_hues(notes)
    whites = np.array([round(c) for c, p in zip(centres, points) if not p.black])
    top = keyboard_top(grey, np.clip(whites, 0, grey.shape[1] - 1), int(np.clip(round(y), 0, len(grey) - 1)))
    if not len(hues) or top < 120:
        return None
    rows = np.linspace(max(0, top - min(320, top)), top - 14, ROWS).astype(int)
    colours, fits = read_masks(path, points, centres, white_width, rows, hues)
    static = (colours > 0).mean(axis=0) > 0.5  # part of the background picture
    colours[:, static], fits[:, static] = 0, False
    if not fits.any():
        return None
    travel = (top - rows).astype(np.float32)
    speed = fall_speed(fits, travel)
    seen = align(colours > 0, travel, speed, STEPS)
    exact = align(fits, travel, speed, STEPS)

    index = {p.pitch: k for k, p in enumerate(points)}
    arrivals = {k: [(a / STEPS, b / STEPS) for a, b in runs(exact[:, k] > 0.5)] for k in range(len(points))}
    lights = [(pitch, start, end) for pitch, intervals in raw.items() for start, end in intervals]
    lags = [min((start - a for a, _ in arrivals[index[pitch]]), key=abs) for pitch, start, _ in lights if arrivals[index[pitch]]]
    if not lags:
        return None
    lag = float(np.median(lags))

    def has_bar(pitch: int, start: int, end: int) -> bool:
        a, b = int((start - lag - 2) * STEPS), int((end - lag + 2) * STEPS)
        return bool((seen[max(0, a):max(1, b), index[pitch]] > 0.4).any())

    long = [light for light in lights if light[2] - light[1] >= min_frames]
    if len(long) < 20 or np.mean([has_bar(*light) for light in long]) < 0.85:
        return None

    confirmed = [light for light in lights if light[2] - light[1] < min_frames and has_bar(*light)]
    missing = []
    for pitch, k in index.items():
        for a, b in arrivals[k]:
            start, end = a + lag, b + lag
            if b - a < 1.5 or end > len(colours) or any(s <= end + 2 and start - 2 <= e for s, e in raw[pitch]):
                continue
            values = colours[:, :, k]
            hue = [values[int(a - t / speed), i] for i, t in enumerate(travel) if 0 <= a - t / speed < len(values)]
            hue = [h for h in hue if h]
            if hue:
                missing.append((pitch, max(0.0, start), end, np.bincount(hue).argmax() - 1))
    return {'confirmed': confirmed, 'missing': missing, 'hues': hues, 'speed': speed}

"""Velocity and sustain pedal from the audio track.

This is not a transcription: pitch, onset and release of every note are already known
from the video. The audio only answers "how loud?" and "does the note keep ringing?".
"""
import numpy as np

from .decode import SAMPLE_RATE

N_FFT = 4096
HOP = 256
FRAME = HOP / SAMPLE_RATE  # about 11.6 ms
LOWEST = 21
HARMONICS = ((1, 1.0), (2, 0.6), (3, 0.4), (4, 0.25))  # harmonic, weight
NO_DAMPER = 89  # the top strings of a piano have no dampers, so they say nothing about the pedal
# intervals at which two notes share one of the measured harmonics (1st-4th = 0, 12, 19, 24 semitones)
SHARED_HARMONICS = {0, 5, 7, 12, 19, 24}


def pitch_levels(audio: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Level in dB per frame for each of the 88 pitches (fundamental + harmonics), and the overall level."""
    bins = np.fft.rfftfreq(N_FFT, 1 / SAMPLE_RATE)
    bank = np.zeros((88, len(bins)), dtype=np.float32)
    for k in range(88):
        f0 = 440 * 2 ** ((k + LOWEST - 69) / 12)
        for harmonic, weight in HARMONICS:
            f = f0 * harmonic
            if f >= SAMPLE_RATE / 2:
                break
            # half a semitone either side, at least the nearest bin
            band = (bins >= f * 2 ** (-1 / 24)) & (bins <= f * 2 ** (1 / 24))
            band[np.argmin(np.abs(bins - f))] = True
            bank[k, band] += weight

    window = np.hanning(N_FFT).astype(np.float32)
    frames = np.lib.stride_tricks.sliding_window_view(np.pad(audio, N_FFT // 2), N_FFT)[::HOP]
    levels, total = [], []
    for start in range(0, len(frames), 2048):  # chunks keep memory low
        power = np.abs(np.fft.rfft(frames[start:start + 2048] * window, axis=1)) ** 2
        levels.append(power @ bank.T)
        total.append(power.sum(axis=1))
    to_db = lambda x: 10 * np.log10(np.concatenate(x) + 1e-10)
    return to_db(levels), to_db(total)


def frame_of(seconds: float) -> int:
    return max(0, int(round(seconds / FRAME)))


def onset_strength(audio: np.ndarray) -> np.ndarray:
    """Spectral flux with a short window: the long pitch window would smear attacks by ~90 ms."""
    size = 1024
    frames = np.lib.stride_tricks.sliding_window_view(np.pad(audio, size // 2), size)[::HOP]
    spectrum = np.log1p(100 * np.abs(np.fft.rfft(frames * np.hanning(size).astype(np.float32), axis=1)))
    return np.maximum(0, np.diff(spectrum, axis=0, prepend=spectrum[:1])).sum(axis=1)


def estimate_offset(audio: np.ndarray, notes: list[dict], search: float = 0.4) -> float:
    """Audio time = video time + offset, found by lining up onsets in both."""
    flux = onset_strength(audio)
    flux = np.maximum.reduce([flux, np.roll(flux, 1), np.roll(flux, -1)])  # tolerate one frame
    onsets = np.array([frame_of(n['start']) for n in notes])
    lags = range(-int(search / FRAME), int(search / FRAME) + 1)
    scores = [flux[np.clip(onsets + lag, 0, len(flux) - 1)].sum() for lag in lags]
    return lags[int(np.argmax(scores))] * FRAME


def zscore(values: np.ndarray) -> np.ndarray:
    return (values - values.mean()) / (values.std() + 1e-6)


def velocities(levels: np.ndarray, total: np.ndarray, notes: list[dict], offset: float) -> list[int]:
    """Attack level of each note's own frequencies plus the overall loudness, scaled to the piece."""
    peaks, loudness = [], []
    for note in notes:
        t = frame_of(note['start'] + offset)
        k = note['pitch'] - LOWEST
        peaks.append(levels[t:t + 12, k].max(initial=-100))  # first ~140 ms
        loudness.append(total[t:t + 12].max(initial=-100))
    peaks, loudness = np.array(peaks), np.array(loudness)
    pitches = np.array([n['pitch'] for n in notes])
    if len(set(pitches.tolist())) > 2:
        peaks -= np.polyval(np.polyfit(pitches, peaks, 2), pitches)  # low and high notes carry different energy
    score = 0.6 * zscore(peaks) + 0.4 * zscore(loudness)
    low, high = np.percentile(score, [5, 95])
    return np.clip(np.round(35 + (score - low) / (high - low + 1e-6) * 70), 20, 120).astype(int).tolist()


def otsu(values: np.ndarray, low: float, high: float, fallback: float) -> float:
    """Threshold that best splits values into two groups (damped vs. ringing)."""
    candidates = np.linspace(low, high, 60)
    best, best_score = fallback, -1.0
    for c in candidates:
        a, b = values[values < c], values[values >= c]
        if len(a) < 3 or len(b) < 3:
            continue
        score = len(a) * len(b) * (a.mean() - b.mean()) ** 2
        if score > best_score:
            best, best_score = c, score
    return best


def pedal(levels: np.ndarray, notes: list[dict], offset: float, duration: float) -> list[list[float]]:
    """Sustain pedal intervals [down, up] in video time.

    Evidence 1: when a key is released, a damped string drops fast; with the pedal down it keeps ringing.
    Evidence 2: inside a pedalled passage, strings that ring on after their release are cut when the pedal is lifted.
    """
    floor = np.percentile(levels, 20)
    starts: dict[int, list[float]] = {}
    for note in notes:
        starts.setdefault(note['pitch'], []).append(note['start'])

    def drop(pitch: int, seconds: float) -> float | None:
        # another key held in the window with shared harmonics would hide the decay
        if any(n['start'] <= seconds + 0.25 and n['end'] >= seconds - 0.05 and n['pitch'] != pitch
               and abs(n['pitch'] - pitch) in SHARED_HARMONICS for n in notes):
            return None
        t, k = frame_of(seconds + offset), pitch - LOWEST
        before = levels[max(0, t - 3):t + 1, k].mean()
        after = levels[t + 12:t + 18, k]  # 140-210 ms later
        if before < floor + 15 or len(after) == 0:
            return None  # too quiet to judge
        return float(before - after.mean())

    releases = []  # (time, dB drop)
    for note in notes:
        restruck = any(note['end'] - 0.05 <= s <= note['end'] + 0.35 for s in starts[note['pitch']])
        if note['pitch'] >= NO_DAMPER or note['end'] - note['start'] < 0.15 or restruck:
            continue
        value = drop(note['pitch'], note['end'])
        if value is not None:
            releases.append((note['end'], value))
    if len(releases) < 6:
        return []
    drops = np.array([d for _, d in releases])
    threshold = otsu(drops, 6, 25, fallback=12)

    # one segment per chord onset; each segment is pedalled or not
    onsets = sorted({round(n['start'], 2) for n in notes})
    bounds = onsets + [duration]
    down = []
    for a, b in zip(bounds, bounds[1:]):
        votes = [d < threshold for t, d in releases if a <= t < b]
        down.append(np.mean(votes) > 0.5 if votes else (down[-1] if down else False))
    # majority over neighbouring segments: single releases are noisy (overlapping harmonics)
    down = [sum(down[max(0, i - 1):i + 2]) * 2 > len(down[max(0, i - 1):i + 2]) for i in range(len(down))]

    # pedal changes inside a pedalled run: strings still ringing get cut at the new onset
    changes = set()
    for i in range(1, len(down)):
        if not (down[i] and down[i - 1]):
            continue
        b = bounds[i]
        struck = {n['pitch'] for n in notes if abs(n['start'] - b) < 0.03}
        ringing = [n['pitch'] for n in notes
                   if b - 2.0 < n['end'] <= b - 0.05 and n['pitch'] < NO_DAMPER and n['pitch'] not in struck]
        cuts = [d for d in (drop(p, b) for p in ringing) if d is not None]
        if cuts and np.median(cuts) > threshold:
            changes.add(i)

    intervals: list[list[float]] = []
    for i, is_down in enumerate(down):
        if not is_down:
            continue
        if intervals and down[i - 1] and i not in changes:
            intervals[-1][1] = bounds[i + 1]
        else:
            # pianists press the pedal just after the new chord and lift it right at the next change
            intervals.append([bounds[i] + 0.06, bounds[i + 1]])
    return [[round(a, 3), round(b, 3)] for a, b in intervals if b - a > 0.05]


def analyze_dynamics(audio: np.ndarray, notes: list[dict], duration: float) -> dict:
    levels, total = pitch_levels(audio)
    offset = estimate_offset(audio, notes)
    for note, velocity in zip(notes, velocities(levels, total, notes, offset)):
        note['velocity'] = velocity
    return {'available': True, 'offset': round(offset, 3), 'pedal': pedal(levels, notes, offset, duration)}

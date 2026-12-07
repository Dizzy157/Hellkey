from pathlib import Path

import av
import numpy as np

SAMPLE_RATE = 22050


def load_audio(path: Path) -> np.ndarray | None:
    """Mono float32 samples at SAMPLE_RATE, or None if the file has no audio stream."""
    with av.open(str(path)) as container:
        if not container.streams.audio:
            return None
        resampler = av.AudioResampler(format='flt', layout='mono', rate=SAMPLE_RATE)
        chunks = []
        for frame in container.decode(audio=0):
            chunks += [out.to_ndarray().ravel() for out in resampler.resample(frame)]
        chunks += [out.to_ndarray().ravel() for out in resampler.resample(None)]
    return np.concatenate(chunks) if chunks else None

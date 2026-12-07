from dataclasses import dataclass

BLACK = {1, 3, 6, 8, 10}
BLACK_WIDTH = 0.58  # relative to a white key


def is_black(pitch: int) -> bool:
    return pitch % 12 in BLACK


@dataclass
class KeyPoint:
    pitch: int
    x: float  # centre of the sample window in video pixels
    half_width: float
    black: bool


def key_points(left: float, right: float, first: int = 21, last: int = 108) -> list[KeyPoint]:
    """Sample positions between the left edge of `first` and the right edge of `last`.

    White keys are sampled in the gap between their black neighbours, black keys on their body.
    Same geometry as frontend/src/ui/videoImport.ts.
    """
    if is_black(first) or is_black(last) or first >= last:
        raise ValueError('first and last key must be white keys')
    whites = [p for p in range(first, last + 1) if not is_black(p)]
    white_width = (right - left) / len(whites)
    black_width = white_width * BLACK_WIDTH

    points = []
    white_index = 0
    for pitch in range(first, last + 1):
        if is_black(pitch):
            # centred on the boundary between the neighbouring white keys
            points.append(KeyPoint(pitch, left + white_index * white_width, max(1.0, black_width * 0.2), True))
            continue
        x0 = left + white_index * white_width
        covered_left = black_width / 2 if pitch > first and is_black(pitch - 1) else 0
        covered_right = black_width / 2 if pitch < last and is_black(pitch + 1) else 0
        free = white_width - covered_left - covered_right
        points.append(KeyPoint(pitch, x0 + covered_left + free / 2, max(1.0, free * 0.2), False))
        white_index += 1
    return points

from pathlib import Path

import cv2
import numpy as np
import pretty_midi

SHADES = 0.9  # clusters matching white/black keys this well are shades of one colour, not hands
SAME_COLOR = 12  # Lab distance below which both clusters are treated as one colour
VELOCITY = 80  # used when there is no audio track


def assign_hands(notes: list[dict]) -> dict | None:
    """k-means (k=2) on the lit colour; the cluster with the lower average pitch is the left hand.

    Sets note['hand'] to 'L', 'R' or None and returns the average colour per hand,
    or None if the video uses only one colour.
    """
    for note in notes:
        note['hand'] = None
    if len(notes) < 2:
        return None

    features = np.array([n['lab'] for n in notes], dtype=np.float32) * np.float32([0.5, 1, 1])  # hue matters more than brightness
    criteria = (cv2.TERM_CRITERIA_EPS + cv2.TERM_CRITERIA_MAX_ITER, 50, 0.1)
    _, labels, centers = cv2.kmeans(features, 2, None, criteria, 5, cv2.KMEANS_PP_CENTERS)
    labels = labels.ravel()
    if np.linalg.norm(centers[0] - centers[1]) < SAME_COLOR or len(set(labels.tolist())) < 2:
        return None

    # videos with a single colour still draw black keys darker: that split says nothing about the hands
    black = np.array([n['pitch'] % 12 in (1, 3, 6, 8, 10) for n in notes])
    agreement = np.mean(labels == black)
    if black.any() and not black.all() and max(agreement, 1 - agreement) > SHADES:
        return None

    pitches = [np.mean([n['pitch'] for n, label in zip(notes, labels) if label == c]) for c in (0, 1)]
    left = int(np.argmin(pitches))
    for note, label in zip(notes, labels):
        note['hand'] = 'L' if label == left else 'R'
    longest = lambda hand: max((n for n in notes if n['hand'] == hand), key=lambda n: n['end'] - n['start'])
    return {hand: longest(hand)['color'] for hand in ('L', 'R')}


def write_midi(notes: list[dict], path: Path, pedal: list[list[float]] = ()) -> None:
    """Separate tracks per hand, named so the frontend recognises them; sustain pedal as CC 64."""
    midi = pretty_midi.PrettyMIDI()
    tracks: dict[str, pretty_midi.Instrument] = {}
    for note in notes:
        name = {'L': 'Left', 'R': 'Right'}.get(note['hand'], 'Piano')
        track = tracks.setdefault(name, pretty_midi.Instrument(program=0, name=name))
        velocity = note.get('velocity', VELOCITY)
        track.notes.append(pretty_midi.Note(velocity=velocity, pitch=note['pitch'], start=note['start'], end=note['end']))
    midi.instruments = [tracks[name] for name in ('Right', 'Left', 'Piano') if name in tracks]
    for track in midi.instruments:
        for down, up in pedal:
            track.control_changes += [pretty_midi.ControlChange(64, 127, down), pretty_midi.ControlChange(64, 0, up)]
    midi.write(str(path))

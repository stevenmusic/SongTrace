"""Convert MIDI to the unquantized JSON used by the optional benchmark tools.

Requires pretty_midi; nothing from this utility is shipped to the browser.
"""
import argparse
import json
from pathlib import Path
import sys

# Map the GM kit to the four MDB comparison groups. Do not silently drop
# unsupported candidate predictions; they count as unmatched in the JS scorer.
DRUM_TYPES = {
    pitch: group
    for group, pitches in {
        "kick": [35, 36],
        "snare": [37, 38, 39, 40],
        "tom": [41, 43, 45, 47, 48, 50],
        "cymbal": [42, 44, 46, 49, 51, 52, 53, 55, 57, 59],
    }.items()
    for pitch in pitches
}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=["notes", "drums", "adt-str"])
    parser.add_argument("file", type=Path)
    parser.add_argument("--end", type=float, help="Optional excerpt end in seconds")
    args = parser.parse_args()
    if args.end is not None and not 0 < args.end < float("inf"):
        parser.error("--end must be finite and positive")
    try:
        from pretty_midi import PrettyMIDI
    except ImportError:
        parser.error("Install the optional pretty_midi package before reading a MIDI file")

    midi = PrettyMIDI(str(args.file))
    notes = []
    for inst in midi.instruments:
        if inst.notes and (args.mode != "notes") != inst.is_drum:
            parser.error("MIDI must contain only drums or only pitched notes for the requested mode")
        for note in inst.notes:
            if args.end is not None and note.start >= args.end:
                continue
            notes.append(note)
    notes.sort(key=lambda n: (n.start, n.pitch, n.end))

    if args.mode == "adt-str":
        sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "local-analysis"))
        from drum_pitches import decode_adt_pitch
        rows = []
        for n in notes:
            pitch = decode_adt_pitch(n.pitch)
            rows.append({"t": n.start, "type": pitch[1] if pitch else "unsupported"})
    elif args.mode == "drums":
        rows = [{"t": n.start, "type": DRUM_TYPES.get(n.pitch, "unsupported")} for n in notes]
    else:
        rows = [
            [n.start, (min(n.end, args.end) if args.end is not None else n.end) - n.start, n.pitch]
            for n in notes
        ]
    print(json.dumps(rows, allow_nan=False))


if __name__ == "__main__":
    main()

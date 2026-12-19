"""Audit published AccoMontage MIDI outputs without loading weights or audio.
Requires pretty_midi. Pass the 'demo' directory from the authors' checkout.
Only aggregate structural statistics are printed.
"""
import json
from pathlib import Path
import sys
import pretty_midi

root=Path(sys.argv[1])
for name in ("Auld Lang Syne","Castles in the Air","Cuillin Reel"):
    files=sorted((root/name).glob("piano_arrangement_*.mid"))
    assert files, f"No published MIDI for {name}"
    midi=pretty_midi.PrettyMIDI(str(files[0]))
    assert len(midi.instruments)==2, f"Expected melody and accompaniment in {name}"
    melody,acc=(sorted(i.notes,key=lambda n:n.start) for i in midi.instruments)
    assert melody and acc
    # If the entire accompaniment channel were a single left hand, check
    # temporal overlap with each lead note and simultaneous hand spans.
    crosses=sum(any(a.start<r.end and r.start<a.end and a.pitch>=r.pitch for r in melody) for a in acc)
    active_pitch_spans=[]
    for start in set(a.start for a in acc):
        active=[n.pitch for n in acc if n.start<=start<n.end]
        active_pitch_spans.append(max(active)-min(active))
    print(json.dumps(dict(name=name,melody_notes=len(melody),accomp_notes=len(acc),
        at_or_above_melody=crosses,max_span=max(active_pitch_spans),
        spans_over_octave=sum(x>12 for x in active_pitch_spans))))

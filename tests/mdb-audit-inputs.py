"""Prepare MDB Drums JSON for mix-score-audit.mjs (requires pretty_midi).

The work directory contains drums/<track>_labels.txt and _beats.txt,
clip/<track>_{mix,sep,stem}_dsp.json, adt/<track>_{mix,sep,stem}.mid,
and drum-windows.tsv with: track start_seconds end_seconds group.
Waveforms and labels stay outside git.
"""
import argparse
import json
from pathlib import Path
import sys
from statistics import median

from pretty_midi import PrettyMIDI

sys.path.insert(0,str(Path(__file__).resolve().parents[1] / 'local-analysis'))
from drum_pitches import GM_DRUM_DETAIL, decode_adt_pitch


def index(groups):
    return {item: group for group, keys in groups.items() for item in keys}


MDB = index(dict(kick=["KD"], snare="SD SDG SDB SDD SDF SDNS SST".split(),
                 tom="HFT HIT LFT MHT".split(), hihat="CHH OHH PHH".split(),
                 cymbal="CRC CHC RDB RDC SPC".split()))



def hit(t, detail):
    return dict(t=t, type="cymbal" if detail == "hihat" else detail, detail=detail)


def reference(file, start, end):
    out = []
    for line in file.read_text().splitlines():
        if not line.strip():
            continue
        t, label = line.split()
        t = float(t)
        if not start <= t < end or label == "TMB":
            continue
        out.append(hit(t - start, MDB[label]))
    return out


def midi_hits(file, legacy=False):
    midi = PrettyMIDI(str(file))
    rows = []
    for channel in midi.instruments:
        if channel.notes and not channel.is_drum:
            raise ValueError(f"{file.name}: expected only MIDI drums")
        for n in channel.notes:
            mapped = decode_adt_pitch(n.pitch)
            detail = GM_DRUM_DETAIL.get(n.pitch, "unsupported") if legacy else mapped[2] if mapped else "unsupported"
            rows.append(hit(n.start,detail))
    return sorted(rows, key=lambda n: n["t"])


def window_grid(file, start, end):
    beats = []
    for line in file.read_text().splitlines():
        if not line.strip():
            continue
        t, slot = line.split()[:2]
        t = float(t)
        if start <= t <= end:
            beats.append((t - start, int(slot)))
    down = [i for i, (_, k) in enumerate(beats) if k == 1]
    if len(down) < 2:
        return None
    a = down[0]
    meter = down[1] - a
    if not 2 <= meter <= 12:
        return None
    measures = 0
    for i, j in zip(down, down[1:]):
        sequence = [slot for _, slot in beats[i:j]]
        if sequence != list(range(1, meter + 1)) or measures >= 8:
            break
        measures += 1
    if not measures:
        return None
    times = [t for t, _ in beats[a:down[measures] + 1]]
    if any(y <= x for x, y in zip(times, times[1:])):
        raise ValueError(f"{file.name}: non-increasing beat times")
    return measures, dict(beats=times, beatsPerBar=meter, bars=[0],
                          bpm=60 / median(y-x for x,y in zip(times,times[1:])))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("work", type=Path)
    parser.add_argument("--dsp-only", action="store_true", help="Compare the three DSP inputs without reading ADT MIDI")
    parser.add_argument("--adt", choices=["mix", "sep", "stem"], action="append",
                        help="Choose ADT MIDI conditions to include (default: all three)")
    parser.add_argument("--track", action="append", help="Restrict the manifest to predeclared track IDs")
    args = parser.parse_args()
    if args.dsp_only and args.adt:
        parser.error("--dsp-only and --adt cannot be combined")
    work = args.work.resolve()
    target = work / "audit-drum"
    target.mkdir(exist_ok=True)
    plan = []
    def save(name, data):
        path = target / (name + ".json")
        path.write_text(json.dumps(data) + "\n")
        return path.name
    for line in (work / "drum-windows.tsv").read_text().splitlines():
        if not line.strip():
            continue
        track, a, b, group = line.split()
        if args.track and track not in args.track:
            continue
        start, end = float(a), float(b)
        doc = window_grid(work / "drums" / (track + "_beats.txt"), start, end)
        item = dict(id=track, mode="drums", group=group, sourceStart=start,
                    rawStart=0, rawEnd=end-start,
                    reference=save(track+"-ref",reference(work/"drums"/(track+"_labels.txt"),start,end)),
                    variants={})
        if doc:
            measures, grid = doc
            item.update(doc=save(track+"-grid",grid), measures=measures, start=grid["beats"][0], end=grid["beats"][-1])
        for condition in ("mix", "sep", "stem"):
            key = f"{track}_{condition}"
            dsp = work/"clip"/(key+"_dsp.json")
            if not dsp.is_file():
                raise FileNotFoundError(dsp)
            item["variants"]["dsp_"+condition] = save(key+"-dsp",json.loads(dsp.read_text()))
            if not args.dsp_only and (not args.adt or condition in args.adt):
                midi = work/"adt"/(key+".mid")
                item["variants"]["adt_"+condition] = save(key+"-adt",midi_hits(midi))
                item["variants"]["adt_v47_"+condition] = save(key+"-adt-v47",midi_hits(midi,legacy=True))
        plan.append(item)
    save("manifest",plan)
    print(target / "manifest.json")


if __name__ == "__main__":
    main()

"""Build aligned piano interference clips from real recordings (not ensemble ground truth).

Requires ffmpeg, numpy, soundfile, pretty_midi. All outputs are local research
data and should stay outside the repository.
"""
import argparse
import json
from pathlib import Path
import subprocess

import numpy as np
import pretty_midi
import soundfile as sf


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("piano", type=Path, help="Audio with the same time origin as the performance MIDI and ASAP annotations")
    parser.add_argument("midi", type=Path)
    parser.add_argument("beats", type=Path, help="ASAP performance annotations TSV")
    parser.add_argument("band", type=Path, help="Recording whose metadata confirms there is no piano")
    parser.add_argument("prefix", type=Path, help="Output filename prefix; keep it outside git")
    parser.add_argument("--meter", type=int, required=True, choices=range(2, 13))
    parser.add_argument("--bars", type=int, default=8, choices=range(1, 33))
    parser.add_argument("--band-db", type=float, default=-3)
    args = parser.parse_args()
    pts = []
    for line in args.beats.read_text().splitlines():
        cols = line.split("\t")
        if len(cols) < 3:
            continue
        marks = cols[2].split(",")
        if "db" in marks or "b" in marks:
            pts.append((float(cols[0]), "db" in marks))
    begin = next(i for i, (_, d) in enumerate(pts) if d)
    pts = pts[begin:begin + args.bars * args.meter + 1]
    if len(pts) != args.bars * args.meter + 1 or any(d != (i % args.meter == 0) for i, (_, d) in enumerate(pts)):
        parser.error("Selected prefix does not have the requested number of complete and consistent bars.")
    beats = [t for t, _ in pts]
    start, end = beats[0], beats[-1]
    duration = end + 1.5  # model context beyond the last evaluated downbeat

    def file(s):
        return Path(f"{args.prefix}-{s}")

    def decode(src, dest):
        subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-y", "-i", str(src), "-vn",
                        "-t", str(duration), "-ar", "44100", "-ac", "2", "-c:a", "pcm_f32le", str(dest)], check=True)
        return sf.read(dest, dtype="float64", always_2d=True)[0]

    p = decode(args.piano, file("clean.wav"))
    q = decode(args.band, file("noise.wav"))
    q = np.pad(q, ((0, max(0, len(p) - len(q))), (0, 0)))[:len(p)]
    w = slice(round(start * 44100), round(end * 44100))
    if not np.any(p[w]) or not np.any(q[w]):
        parser.error("Both recordings need signal in the evaluation window.")
    noise_scale = np.sqrt(np.mean(p[w] ** 2) / np.mean(q[w] ** 2)) * 10 ** (args.band_db / 20)
    raw_mix = p + noise_scale * q
    gain = min(1., .9 / np.max(np.abs(raw_mix)))
    sf.write(file("mix.wav"), raw_mix * gain, 44100, subtype="FLOAT")
    doc = dict(beats=beats, beatsPerBar=args.meter, bars=[0], bpm=60 / float(np.median(np.diff(beats))))
    midi = pretty_midi.PrettyMIDI(str(args.midi))
    ref = [dict(p=n.pitch, t=n.start, d=n.end - n.start) for i in midi.instruments for n in i.notes
           if not i.is_drum and n.start < duration]
    meta = dict(start=start, end=end, measures=args.bars, gain=float(gain), noiseScale=float(noise_scale))
    for label, data in [("doc", doc), ("ref", ref), ("meta", meta)]:
        file(label + ".json").write_text(json.dumps(data) + "\n")


if __name__ == "__main__":
    main()

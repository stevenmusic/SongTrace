"""Run the research-only HTDemucs -> ADT_STR path in an isolated child process."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys

DEM_FILE = "955717e8-8726e21a.th"
DEM_HASH = "8726e21a993978c7ba086d3872e7608d7d5bfca646ca4aca459ffda844faa8b4"
ADT_HASH = "f94d1773d929166e0a3f63d305975aa6667512f8a71d7706872e1f8b23ca930b"
CFG_HASH = "0bd42e44e87aafd7f94d19e8a0bf1d3bdce729265f4db810dfa3b87bdb238856"
GROUPS = {
    p: kind
    for kind, notes in {
        "kick": (35, 36), "snare": (37, 38, 39, 40), "tom": (41, 43, 45, 47, 48, 50),
        "cymbal": (42, 44, 46, 49, 51, 52, 53, 55, 57, 59),
    }.items()
    for p in notes
}


def verify(path, expected):
    with path.open("rb") as file:
        if hashlib.file_digest(file, "sha256").hexdigest() != expected:
            raise ValueError(f"Unexpected checkpoint digest: {path.name}")


def analyze(args):
    import pretty_midi
    import yaml

    assets = args.assets.resolve()
    verify(assets / "adt" / "model.safetensors", ADT_HASH)
    verify(assets / "adt" / "adt_config.yaml", CFG_HASH)
    prepared = args.output.parent / "input.wav"
    subprocess.run([
        "ffmpeg", "-nostdin", "-v", "error", "-protocol_whitelist", "file,pipe",
        "-format_whitelist", "wav,mp3,flac,mov,aac,ogg,matroska,webm,aiff",
        "-i", str(args.audio),
        "-vn", "-t", str(args.max_seconds), "-ac", "2", "-ar", "44100",
        "-c:a", "pcm_f32le", str(prepared),
    ], check=True, timeout=180)
    from soundfile import info
    duration = info(prepared).duration
    if args.split:
        torch_home = assets / "torch"
        verify(torch_home / "hub" / "checkpoints" / DEM_FILE, DEM_HASH)
        env = {**os.environ, "TORCH_HOME": str(torch_home)}
        subprocess.run([
            sys.executable, "-m", "demucs", "-n", "htdemucs", "--two-stems", "drums",
            "--shifts", "0", "--float32", "-d", "cpu", "-j", "0",
            "-o", str(args.output.parent), str(prepared),
        ], env=env, check=True, timeout=600)
        prepared = args.output.parent / "htdemucs" / "input" / "drums.wav"

    # ADT_STR uses a different config loader than the model-card AutoModel API.
    sys.path.insert(0, str(assets / "adt-source"))
    from adt_transcriber import ADTTranscriber

    cfg = yaml.safe_load((assets / "adt" / "adt_config.yaml").read_text(encoding="utf-8"))
    cfg["inference"]["checkpoint_path"] = str(assets / "adt")
    cfg_path = args.output.with_name("config.yaml")
    cfg_path.write_text(yaml.safe_dump(cfg), encoding="utf-8")
    model = ADTTranscriber.from_config(str(cfg_path), device="cpu")
    midi = args.output.with_suffix(".mid")
    model.transcribe(prepared, output_dir=midi.parent, batch_size=8)
    generated = midi.parent / (prepared.stem + ".mid")
    events = []
    unsupported = 0
    for instrument in pretty_midi.PrettyMIDI(str(generated)).instruments:
        if not instrument.is_drum:
            continue
        for n in instrument.notes:
            if not 0 <= n.start < duration:
                continue
            if n.pitch not in GROUPS:
                unsupported += 1
                continue
            length = min(n.end, duration) - n.start
            if length > 0:
                events.append(dict(t=n.start, d=length, p=n.pitch, type=GROUPS[n.pitch], velocity=n.velocity))
    events.sort(key=lambda e: (e["t"], e["p"]))
    args.output.write_text(json.dumps({
        "method": "htdemucs-adt-str" if args.split else "adt-str",
        "events": events, "duration": duration, "unsupported": unsupported,
    }, allow_nan=False), encoding="utf-8")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--assets", type=Path, required=True)
    parser.add_argument("--audio", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--max-seconds", type=int, required=True, choices=range(1, 181), metavar="1..180")
    parser.add_argument("--split", action="store_true")
    analyze(parser.parse_args())


if __name__ == "__main__":
    main()

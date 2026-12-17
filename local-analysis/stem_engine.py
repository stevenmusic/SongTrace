"""Research-only local separation. In: 44.1kHz planar stereo, out: 22.05kHz mono."""
from pathlib import Path
import sys
from drum_engine import verify, DEM_FILE, DEM_HASH

SIX = "5c90dfd2-34c22ccb.th"
SIX_HASH = "34c22ccb381c6f9fdbf324f04e1e2fe21aaaf293f5ded163a162697ff9a02ddd"
MODELS = {"bass": (DEM_FILE, DEM_HASH), "guitar": (SIX, SIX_HASH)}


def separate(folder, mode, source, target):
    import numpy as np
    import torch
    from demucs.apply import apply_model
    from demucs.states import load_model
    from scipy.signal import resample_poly

    filename, digest = MODELS[mode]
    path = folder / filename
    verify(path, digest)
    x = np.fromfile(source, '<f4').reshape(2, -1)
    if not np.isfinite(x).all() or not 4410 <= x.shape[1] <= 44100 * 480:
        raise ValueError("Invalid audio")
    torch.set_num_threads(4)
    with torch.inference_mode():
        model = load_model(torch.load(path, map_location="cpu", weights_only=False)).eval()
        signal = torch.from_numpy(x)
        scale = signal.std().clamp_min(1e-6)
        # Bounded windows keep long recordings from accumulating every output stem.
        with target.open("wb") as out:
            step, pad = 44100 * 45, 44100 * 2
            for start in range(0, signal.shape[1], step):
                left = max(0, start - pad)
                block = signal[:, left:start + step + pad]
                y = apply_model(model, ((block-block.mean())/scale)[None], shifts=0, overlap=.25)
                stem = y[0, model.sources.index(mode)].mean(0)*scale
                z = resample_poly(stem.numpy(), 1, 2)
                j = (start-left)//2
                z[j:j+step//2].astype('<f4').tofile(out)


if __name__ == "__main__":
    separate(Path(sys.argv[1]), sys.argv[2], Path(sys.argv[3]), Path(sys.argv[4]))

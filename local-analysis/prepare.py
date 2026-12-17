"""Fetch pinned upstream assets. No audio is read or sent."""
import argparse
from pathlib import Path
import shutil
import subprocess
from urllib.request import urlopen

from drum_engine import ADT_HASH, CFG_HASH, DEM_FILE, DEM_HASH, verify

ADT_REPO = "https://github.com/pier-maker92/ADT_STR.git"
ADT_COMMIT = "ce00233422cae0155545d4c897d9a9d6194910e1"
ADT_URL = ("https://huggingface.co/Pierfrancesco/adt-str/resolve/"
           "07afc8ccf7a9ae3efd2532df7868e5abcf317cff/setting-tau-0.8/")
DEM_URL = "https://dl.fbaipublicfiles.com/demucs/hybrid_transformer/"


def obtain(url, path, sha, limit):
    if path.is_file():
        verify(path, sha)
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_suffix(path.suffix + ".partial")
    print("下載 " + path.name, flush=True)
    try:
        with urlopen(url, timeout=60) as response, temp.open("wb") as out:
            while chunk := response.read(1 << 20):
                if out.tell() + len(chunk) > limit:
                    raise ValueError("模型檔大小超過允許上限")
                out.write(chunk)
        verify(temp, sha)
        temp.replace(path)
    finally:
        temp.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--assets", type=Path, required=True)
    parser.add_argument("--research-drums", action="store_true",
                        help="Download the research-only HTDemucs checkpoint")
    parser.add_argument("--research-stems", action="store_true", help="Download research-only guitar and bass models")
    args = parser.parse_args()
    assets = args.assets.resolve()
    if args.research_stems:
        from stem_engine import MODELS
        for filename, digest in MODELS.values():
            obtain(DEM_URL + filename, assets / "torch" / "hub" / "checkpoints" / filename, digest, 100 * 1024**2)
        if not args.research_drums:
            return
    if shutil.which("git") is None:
        parser.error("需要 Git 下載固定版本的 ADT_STR")

    src = assets / "adt-source"
    src.mkdir(parents=True, exist_ok=True)
    def git(*parts):
        return subprocess.check_output(["git", "-C", str(src), *parts], text=True).strip()

    if not (src / ".git").is_dir():
        if any(src.iterdir()):
            parser.error("adt-source 不是空白資料夾")
        git("init", "-q")
    if not (src / "adt_transcriber.py").is_file():
        git("fetch", "--depth=1", ADT_REPO, ADT_COMMIT)
        git("checkout", "-q", "--detach", "FETCH_HEAD")
    if git("rev-parse", "HEAD") != ADT_COMMIT or git("status", "--porcelain", "--untracked-files=no"):
        parser.error("ADT_STR 來源與固定版本不符，請改用新的模型資料夾")

    obtain(ADT_URL + "adt_config.yaml", assets / "adt" / "adt_config.yaml", CFG_HASH, 64 * 1024)
    obtain(ADT_URL + "model.safetensors", assets / "adt" / "model.safetensors", ADT_HASH, 320 * 1024**2)
    if args.research_drums:
        obtain(DEM_URL + DEM_FILE, assets / "torch" / "hub" / "checkpoints" / DEM_FILE, DEM_HASH, 100 * 1024**2)
    print("本機鼓模型準備完成")


if __name__ == "__main__":
    main()

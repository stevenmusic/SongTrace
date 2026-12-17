"""Serve SongTrace and the optional drum research model on this computer only."""
import argparse
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import signal
from stem_engine import MODELS
import socket
import subprocess
import sys
import tempfile
from threading import Lock
from time import monotonic
from urllib.parse import unquote, urlsplit

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
HOST = "127.0.0.1"
PORT = 8765
ORIGIN = f"http://{HOST}:{PORT}"
API = "/__songtrace/"
MAX_BYTES = 192 * 1024 * 1024
WATCHDOG_SECONDS = 720
STATIC = {"index.html", "sw.js", "manifest.webmanifest", "README.md"}
STATIC_DIRS = {"css", "js", "models", "vendor", "icons", "docs"}
KEY = re.compile(r"[0-9a-f]{32}")


def stop_process(proc):
    if not proc or proc.poll() is not None:
        return
    try:
        if os.name == "posix":
            os.killpg(proc.pid, signal.SIGKILL)
        else:
            proc.kill()
    except ProcessLookupError:
        pass


class Handler(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".mjs": "text/javascript", ".wasm": "application/wasm"}

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def setup(self):
        super().setup()
        self.connection.settimeout(15)

    def end_headers(self):
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        super().end_headers()

    def json(self, code, data):
        self.close_connection = True
        raw = json.dumps(data, ensure_ascii=False, allow_nan=False).encode("utf-8")
        try:
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)
        except (BrokenPipeError, ConnectionResetError, socket.timeout):
            pass

    def host_ok(self):
        return self.headers.get("Host") == f"{HOST}:{PORT}"

    def same_origin(self):
        return (self.host_ok() and self.headers.get("Origin") == ORIGIN and
                self.headers.get("X-SongTrace-Local") == "v1")

    def static_ok(self):
        parts = [p for p in unquote(urlsplit(self.path).path).split("/") if p]
        if not parts:
            return True
        if any(part.startswith(".") or "\\" in part for part in parts):
            return False
        file = ROOT.joinpath(*parts).resolve()
        return file.is_relative_to(ROOT) and file.is_file() and (parts[0] in STATIC or parts[0] in STATIC_DIRS)

    def serve_static(self, handler):
        if not self.host_ok() or not self.static_ok():
            self.json(404, {"error": "找不到頁面"})
        else:
            handler()

    def do_GET(self):
        if urlsplit(self.path).path == API + "status":
            if not self.host_ok() or self.headers.get("X-SongTrace-Local") != "v1":
                return self.json(403, {"error": "僅限同一部電腦上的 SongTrace"})
            assets = self.server.assets
            ready = ((assets / "adt-source" / "adt_transcriber.py").is_file() and
                     (assets / "adt" / "model.safetensors").is_file() and
                     (assets / "adt" / "adt_config.yaml").is_file())
            sep = self.server.research and (assets / "torch" / "hub" / "checkpoints" / "955717e8-8726e21a.th").is_file()
            stems = [mode for mode, (file, _) in MODELS.items()
                     if self.server.stems and (assets / "torch" / "hub" / "checkpoints" / file).is_file()]
            return self.json(200, {"stems": stems, "drums": ready, "separate": bool(sep), "limit": 180})
        self.serve_static(super().do_GET)

    def do_HEAD(self):
        self.serve_static(super().do_HEAD)

    def do_DELETE(self):
        if not self.same_origin():
            return self.json(403, {"error": "僅限同源操作"})
        key = self.path.removeprefix(API + "jobs/")
        if not KEY.fullmatch(key):
            return self.json(404, {"error": "找不到分析"})
        with self.server.lock:
            job = self.server.job
            if job is not None and job["key"] == key:
                job["cancelled"] = True
                stop_process(job["process"])
            if len(self.server.cancelled) >= 64:
                self.server.cancelled.pop(next(iter(self.server.cancelled)))
            self.server.cancelled[key] = monotonic()
        self.json(200, {"ok": True})

    def do_POST(self):
        if not self.same_origin():
            return self.json(403, {"error": "僅限同一部電腦上的 SongTrace"})
        parsed = urlsplit(self.path)
        stem = parsed.path.removeprefix(API+"stem/") if parsed.path.startswith(API+"stem/") else None
        if stem is not None:
            if not self.server.stems or stem not in MODELS or parsed.query:
                return self.json(403, {"error": "未啟用樂器研究分軌"})
        elif parsed.path != API + "drums" or parsed.query not in ("", "split=1"):
            return self.json(404, {"error": "找不到模型"})
        split = parsed.query == "split=1"
        if split and not self.server.research:
            return self.json(403, {"error": "HTDemucs 權重僅限研究使用；本機尚未啟用研究分軌"})
        key = self.headers.get("X-SongTrace-Job", "")
        types = self.headers.get("Content-Type")
        try:
            length = int(self.headers.get("Content-Length", "-1"))
            seconds = int(self.headers.get("X-SongTrace-Seconds", "180"))
        except ValueError:
            return self.json(400, {"error": "聲音參數錯誤"})
        if not KEY.fullmatch(key) or types != "application/octet-stream" or self.headers.get("Transfer-Encoding"):
            return self.json(400, {"error": "聲音請求格式錯誤"})
        if not 1 <= seconds <= 180 or not 0 < length <= MAX_BYTES:
            return self.json(413, {"error": "本機高精度辨識限前 180 秒、檔案不超過 192 MB"})
        job = {"key": key, "process": None, "cancelled": False}
        with self.server.lock:
            self.server.cancelled = {k: t for k, t in self.server.cancelled.items() if monotonic() - t < 60}
            if key in self.server.cancelled:
                return self.json(409, {"error": "分析已取消"})
            if self.server.job is not None:
                return self.json(409, {"error": "本機模型正在處理另一段音訊"})
            self.server.job = job
        try:
            with tempfile.TemporaryDirectory(prefix="songtrace-drum-") as path:
                src, out = Path(path) / "recording.bin", Path(path) / "result.json"
                with src.open("wb") as file:
                    deadline = monotonic() + 60
                    while length:
                        data = self.rfile.read(min(length, 1 << 20))
                        if not data or job["cancelled"] or monotonic() > deadline:
                            return self.json(400, {"error": "音訊傳送已中止"})
                        file.write(data)
                        length -= len(data)
                argv = [
                    sys.executable, str(HERE / "drum_engine.py"), "--assets", str(self.server.assets),
                    "--audio", str(src), "--output", str(out), "--max-seconds", str(seconds),
                ] + (["--split"] if split else [])
                if stem:
                    argv = [sys.executable, str(HERE / "stem_engine.py"),
                            str(self.server.assets / "torch" / "hub" / "checkpoints"), stem, str(src), str(out)]
                with self.server.lock:
                    if job["cancelled"]:
                        return self.json(409, {"error": "分析已取消"})
                    env = {**os.environ, "OMP_NUM_THREADS": "3", "MKL_NUM_THREADS": "3",
                           "HF_HUB_OFFLINE": "1", "TRANSFORMERS_OFFLINE": "1", "PYTHONDONTWRITEBYTECODE": "1"}
                    proc = subprocess.Popen(argv, start_new_session=(os.name == "posix"), env=env)
                    job["process"] = proc
                try:
                    code = proc.wait(timeout=WATCHDOG_SECONDS)
                except subprocess.TimeoutExpired:
                    stop_process(proc); proc.wait()
                    return self.json(504, {"error": "本機模型逾時，請縮短錄音"})
                if job["cancelled"]:
                    return self.json(409, {"error": "分析已取消"})
                if code or not out.is_file():
                    return self.json(422, {"error": "本機模型未完成，請核對安裝或音檔格式"})
                if stem:
                    self.send_response(200)
                    self.send_header("Content-Type", "application/octet-stream")
                    self.send_header("Content-Length", str(out.stat().st_size))
                    self.send_header("Cache-Control", "no-store")
                    self.end_headers()
                    with out.open("rb") as stream:
                        while chunk := stream.read(1 << 20):
                            self.wfile.write(chunk)
                    return
                return self.json(200, json.loads(out.read_text(encoding="utf-8")))
        except (OSError, ValueError):
            return self.json(422, {"error": "無法讀取音檔或本機模型"})
        finally:
            with self.server.lock:
                self.server.job = None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--assets", type=Path, required=True)
    parser.add_argument("--research-drums", action="store_true", help="Opt in to research-only HTDemucs weights")
    parser.add_argument("--research-stems", action="store_true", help="Opt in to bass/guitar research separation")
    args = parser.parse_args()
    with ThreadingHTTPServer((HOST, PORT), Handler) as server:
        server.assets = args.assets.resolve()
        server.research = args.research_drums
        server.stems = args.research_stems
        server.lock, server.job, server.cancelled = Lock(), None, {}
        print("SongTrace: " + ORIGIN + " （本機，非 GitHub Pages）", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            with server.lock:
                stop_process(server.job and server.job["process"])


if __name__ == "__main__":
    main()

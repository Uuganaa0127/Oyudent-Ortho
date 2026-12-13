"""Same-origin, loopback-only CBCT viewer. No patient data is persisted."""
import mimetypes
import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import secrets
import sys
import threading
from pathlib import Path
import webbrowser

ROOT = Path(__file__).resolve().parent
APP = ROOT.parent / "cbct-jaw-studio"
sys.path.insert(0, str(ROOT))
import numpy as np
from engine import predict, torch, WEIGHTS
from correction import correct, INSTANCE, PAIRS

TOKEN = secrets.token_urlsafe(32)
ASSETS = {s.strip()[2:] for s in (APP / "pubspec.yaml").read_text().splitlines()
          if s.startswith("    - ")}
BUSY = threading.Lock()
state = {"status": "Ready", "job": None, "cancel": False}


class Cancelled(Exception):
    pass


def progress(index, total, device):
    if state["cancel"]:
        raise Cancelled()
    state["status"] = f"{device} · {index} of {total}" if total > 1 else device


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def reply(self, data, mime="text/plain; charset=utf-8", status=200, shape=None):
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy",
                         "default-src 'self'; style-src 'self' 'unsafe-inline'; "
                         "frame-ancestors 'none'; object-src 'none'; form-action 'none'; "
                         "img-src 'self' blob: data:; media-src 'self' blob:")
        if shape:
            self.send_header("X-Shape", ",".join(map(str, shape)))
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def allowed(self):
        return self.headers.get("Host") == self.server.address

    def do_GET(self):
        if not self.allowed():
            return self.reply(b"Forbidden", status=403)
        if self.path == "/progress" and self.headers.get("X-Viewer") == TOKEN:
            return self.reply(state["status"].encode())
        name = "index.html" if self.path == "/" else self.path[1:]
        if name not in ASSETS:
            return self.reply(b"Missing", status=404)
        data = (APP / name).read_bytes()
        if name == "index.html":
            data = data.replace(b"connect-src 'none'", b"connect-src 'self'")
            data = data.replace(b"</head>", f'<meta name="local-ai" content="{TOKEN}"></head>'.encode())
        mime = {".js": "text/javascript", ".html": "text/html", ".css": "text/css"}.get(Path(name).suffix)
        if not mime:
            mime = mimetypes.guess_type(name)[0]
        self.reply(data, mime or "application/octet-stream")

    def do_POST(self):
        if (not self.allowed() or self.path not in ("/segment", "/cancel") or
                self.headers.get("Origin") != "http://" + self.server.address or
                self.headers.get("X-Viewer") != TOKEN):
            return self.reply(b"Forbidden", status=403)
        job = self.headers.get("X-Job")
        if self.path == "/cancel":
            if job and job == state["job"]:
                state["cancel"] = True
            return self.reply(b"OK")
        if not BUSY.acquire(blocking=False):
            return self.reply(b"A local scan is already running.", status=409)
        try:
            self.connection.settimeout(120)
            state.update(status="Preparing local scan", job=job, cancel=False)
            shape = tuple(map(int, self.headers.get("X-Shape","").split(",")))
            pitch = tuple(map(float, self.headers.get("X-Step","").split(",")))
            n = int(self.headers.get("Content-Length", "0"))
            if (len(shape) != 3 or min(shape) < 2 or max(shape) > 1024 or
                    n != 4 * shape[0] * shape[1] * shape[2] or n > 320000000):
                raise ValueError()
            raw = self.rfile.read(n)
            array = np.frombuffer(raw, dtype="<f4").reshape(shape)
            method = self.headers.get("X-Method","semantic")
            if method not in ("semantic","correct","mirror"):
                raise ValueError()
            def run(cpu=False):
                if method == "semantic":
                    return predict(array,pitch,progress,cpu=cpu), None
                return correct(array, pitch, float(self.headers.get("X-Bite","nan")),
                               progress, cpu=cpu, mirrored=method=="mirror")
            try:
                response = run()
            except torch.cuda.OutOfMemoryError:
                response = None
            if response is None:
                torch.cuda.empty_cache()
                response = run(cpu=True)
            if state["cancel"]:
                raise Cancelled()
            result, report = response
            payload = result.tobytes()
            if report is not None:
                metadata = json.dumps(report,separators=(",",":")).encode()
                payload = len(metadata).to_bytes(4,"little") + metadata + payload
            self.reply(payload, "application/octet-stream", shape=result.shape)
        except Cancelled:
            self.reply(b"Stopped. Previous estimates preserved.",status=409)
        except LookupError:
            self.reply(b"No usable tooth instances. Review crop, bite and scan values or try geometric mode.", status=422)
        except (ValueError, OverflowError):
            self.reply(b"Check the crop, voxel spacing and scan values.", status=400)
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as exc:
            print("Inference error:", type(exc).__name__, flush=True)
            self.reply(b"Local inference failed. Check available memory and model installation.", status=500)
        finally:
            state.update(status="Ready",job=None,cancel=False)
            BUSY.release()
            if torch.cuda.is_available():
                torch.cuda.empty_cache()


if __name__ == "__main__":
    if not all(p.exists() for p in (WEIGHTS, INSTANCE, PAIRS)):
        raise SystemExit("Missing ToothSeg weights. See the offline AI instructions.")
    with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as srv:
        srv.address = "127.0.0.1:" + str(srv.server_port)
        url = "http://" + srv.address + "/"
        print(url, "CUDA" if torch.cuda.is_available() else "CPU", flush=True)
        print("Keep this window open. Press Ctrl+C to stop the local viewer.", flush=True)
        if "--no-browser" not in sys.argv:
            webbrowser.open(url)
        try:
            srv.serve_forever()
        except KeyboardInterrupt:
            pass

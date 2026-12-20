#!/usr/bin/env python3
"""Exercise the independent Python host and actual player using original emulator fixtures."""
import argparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import re
import subprocess
import threading
from urllib.parse import urlparse


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--adb", default="adb")
    parser.add_argument("--server", type=int, required=True)
    parser.add_argument("--serial", required=True)
    args = parser.parse_args()
    if not args.serial.startswith("emulator-"):
        parser.error("Only a disposable emulator may receive fixture data")
    adb = [args.adb, "-P", str(args.server), "-s", args.serial]

    def command(*parts):
        result = subprocess.run(adb + list(parts), capture_output=True, timeout=120)
        if result.returncode:
            raise RuntimeError((result.stdout + result.stderr).decode(errors="replace"))
        return result.stdout

    if command("shell", "getprop", "ro.kernel.qemu").decode().strip() != "1":
        parser.error("Selected device is not an emulator")
    command("shell", "pm", "path", "com.sogud.bananatv.mediatest")
    root = Path(__file__).resolve().parents[1]
    fixtures = root / "tools/fixtures/python-source"
    source = (fixtures / "helper.py").read_text() + "\n" + (fixtures / "source.py").read_text().replace("from helper import movie\n", "")
    clip = (root / "apps/tv/src/main/res/raw/mountain_loop.mp4").read_bytes()

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *parts):
            pass

        def do_GET(self):
            path = urlparse(self.path).path
            base = "http://127.0.0.1:" + str(self.server.server_port)
            if path == "/config.json":
                body = json.dumps({"sites": [{"key": "python-original", "name": "Python 测试", "type": 3,
                                             "api": base + "/source.py", "ext": {"base": base}}]}).encode()
            elif path == "/catalog.json":
                body = json.dumps({"list": [{"vod_id": "sample", "vod_name": "Python · 播放测试"}]}).encode()
            elif path == "/source.py":
                body = source.encode()
            elif path == "/clip.mp4":
                body = clip
            else:
                self.send_error(404)
                return
            start, end = 0, len(body) - 1
            requested = self.headers.get("Range", "") if path == "/clip.mp4" else ""
            if requested:
                match = re.fullmatch(r"bytes=(\d+)-(\d*)", requested)
                if not match or int(match[1]) >= len(body):
                    self.send_error(416)
                    return
                start = int(match[1])
                if match[2]:
                    end = min(end, int(match[2]))
            self.send_response(206 if requested else 200)
            self.send_header("Content-Type", "video/mp4" if path == "/clip.mp4" else "application/octet-stream")
            self.send_header("Content-Length", str(end - start + 1))
            if requested:
                self.send_header("Content-Range", f"bytes {start}-{end}/{len(body)}")
            self.end_headers()
            try:
                self.wfile.write(body[start:end + 1])
            except (BrokenPipeError, ConnectionResetError):
                pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    server.daemon_threads = True
    threading.Thread(target=server.serve_forever, daemon=True).start()
    port = str(server.server_port)
    try:
        command("reverse", "tcp:" + port, "tcp:" + port)
        output = command("shell", "am", "instrument", "-w", "-e", "fixture", "http://127.0.0.1:" + port,
                         "-e", "python_only", "true",
                         "com.sogud.bananatv.mediatest.test/com.sogud.bananatv.media.MediaIntegrationProbe").decode()
        print(output)
        if "INSTRUMENTATION_RESULT: result=PASS" not in output:
            raise SystemExit("Independent Python fixture failed")
    finally:
        command("reverse", "--remove", "tcp:" + port)
        server.shutdown()
        server.server_close()


if __name__ == "__main__":
    main()

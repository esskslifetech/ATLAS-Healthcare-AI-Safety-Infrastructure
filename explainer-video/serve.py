#!/usr/bin/env python3
"""Tiny static server for the ATLAS explainer video.

Serves a chalk-styled player page at / and the MP4 with full HTTP Range
support (so browsers can stream/seek), plus ?download=1 for a forced
download. Binds 0.0.0.0 so the Arena preview proxy can reach it.
"""
import os
import re
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.dirname(os.path.abspath(__file__))
VIDEO = "ATLAS-explainer.mp4"
PORT = 8000

INDEX = """<!doctype html>
<html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Project ATLAS — Explainer Video</title>
<style>
  body{margin:0;min-height:100vh;display:flex;flex-direction:column;align-items:center;
       justify-content:center;gap:22px;background:#101410;color:#f4f1e8;
       font-family:'Segoe Script','Bradley Hand',cursive,sans-serif;
       background-image:radial-gradient(ellipse at 50% 30%,#1c241c 0%,#0c0f0c 70%);}
  h1{font-size:clamp(28px,5vw,54px);margin:0;letter-spacing:2px}
  p{opacity:.75;margin:0}
  video{width:min(92vw,1100px);border:6px solid #2a2f2a;border-radius:10px;
        box-shadow:0 20px 60px rgba(0,0,0,.7);background:#000}
  a.btn{display:inline-block;padding:14px 34px;border:2px dashed #f4f1e8;border-radius:999px;
        color:#ffe7a3;text-decoration:none;font-size:20px}
  a.btn:hover{background:rgba(255,231,163,.12)}
  small{opacity:.5}
</style></head><body>
  <h1>PROJECT ATLAS</h1>
  <p>AI Clinical Decision Engine &middot; an ESS KS Life Tech open-source project</p>
  <video controls preload="metadata" src="/__VIDEO__"></video>
  <a class="btn" href="/__VIDEO__?download=1">&#8681;&nbsp; Download MP4 (1080p)</a>
  <small>1920&times;1080 &middot; 30 fps &middot; H.264/AAC &middot; narrated blackboard explainer</small>
</body></html>"""


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "ATLASVideo/1.0"

    def log_message(self, fmt, *args):
        pass

    def _serve_file(self, head_only=False):
        q = urllib.parse.urlsplit(self.path)
        rel = q.path.lstrip("/")
        fp = os.path.realpath(os.path.join(ROOT, rel))
        if not fp.startswith(ROOT + os.sep) or not os.path.isfile(fp):
            self.send_error(404, "not found")
            return
        size = os.path.getsize(fp)
        start, end, code = 0, size - 1, 200
        m = re.match(r"bytes=(\d*)-(\d*)", self.headers.get("Range") or "")
        if m and (m.group(1) or m.group(2)):
            a, b = m.group(1), m.group(2)
            if a:
                start = int(a)
                end = int(b) if b else size - 1
            else:
                start = max(size - int(b), 0)
            end = min(end, size - 1)
            if start > end:
                self.send_error(416, "range not satisfiable")
                return
            code = 206
        length = end - start + 1
        self.send_response(code)
        self.send_header("Content-Type", "video/mp4")
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(length))
        disp = "attachment" if urllib.parse.parse_qs(q.query).get("download") else "inline"
        self.send_header("Content-Disposition", f'{disp}; filename="{VIDEO}"')
        if code == 206:
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.end_headers()
        if head_only:
            return
        with open(fp, "rb") as fh:
            fh.seek(start)
            left = length
            while left > 0:
                chunk = fh.read(min(1 << 20, left))
                if not chunk:
                    break
                self.wfile.write(chunk)
                left -= len(chunk)

    def do_GET(self):
        path = urllib.parse.urlsplit(self.path).path
        if path in ("/", "/index.html"):
            body = INDEX.replace("__VIDEO__", VIDEO).encode()
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        elif path == "/" + VIDEO:
            self._serve_file()
        else:
            self.send_error(404, "not found")

    def do_HEAD(self):
        if urllib.parse.urlsplit(self.path).path == "/" + VIDEO:
            self._serve_file(head_only=True)
        else:
            self.send_error(404, "not found")


if __name__ == "__main__":
    print(f"serving {ROOT}/{VIDEO} on 0.0.0.0:{PORT}", flush=True)
    ThreadingHTTPServer(("0.0.0.0", PORT), Handler).serve_forever()

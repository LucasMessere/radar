"""Local copy of the website for the checks: python tools/serve.py [port]
Same as `python -m http.server`, but it does not refuse connections when several browsers arrive at once."""
import sys
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


class Server(ThreadingHTTPServer):
    request_queue_size = 128


site = Path(__file__).resolve().parent.parent / "site"
Server(("127.0.0.1", int(sys.argv[1]) if len(sys.argv) > 1 else 8894), partial(SimpleHTTPRequestHandler, directory=site)).serve_forever()

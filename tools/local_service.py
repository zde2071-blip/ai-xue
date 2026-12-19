"""Run the local service with a health check and launchd recovery."""
import argparse
import importlib
import os
from pathlib import Path
import sys
import threading
from urllib.error import HTTPError, URLError
from urllib.request import ProxyHandler, build_opener

ROOT = Path(__file__).resolve().parents[1]


def ready(port, *, check_state=True):
    paths = ('/', '/app.js')
    if check_state:
        # A pre-calendar server can read the newest static files while both
        # routes needed to open the workspace still return 404.
        paths += ('/api/study', '/api/exams', '/api/state', '/api/templates', '/api/calendar')
    opener = build_opener(ProxyHandler({}))
    try:
        for path in paths:
            with opener.open(f'http://127.0.0.1:{port}{path}', timeout=4) as response:
                if response.status != 200 or not response.read(1):
                    return False
    except HTTPError as error:
        error.close()
        return False
    except (OSError, URLError):
        return False
    return True


def watch_health(service, stopped, *, interval=30):
    failures = 0
    while not stopped.wait(interval):
        failures = 0 if ready(service.server_port) else failures + 1
        if failures >= 2:
            print('Local page failed two health checks. Restarting the service.', file=sys.stderr, flush=True)
            service.shutdown()
            return


def serve(port):
    sys.path.insert(0, str(ROOT))
    app = importlib.import_module('server')
    app.initialize()
    stopped = threading.Event()
    with app.ThreadingHTTPServer(('127.0.0.1', port), app.Handler) as service:
        service.daemon_threads = True
        threading.Thread(target=watch_health, args=(service, stopped), daemon=True).start()
        print(f'AI Xue is listening on http://127.0.0.1:{port}', flush=True)
        try:
            service.serve_forever()
        finally:
            stopped.set()
    return 1


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--check', action='store_true')
    parser.add_argument('--port', type=int, default=int(os.environ.get('PORT', '8767')))
    args = parser.parse_args()
    sys.exit((0 if ready(args.port) else 1) if args.check else serve(args.port))

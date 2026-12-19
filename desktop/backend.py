"""Desktop entry point. The parent owns stdin and reads one ephemeral loopback port."""
from pathlib import Path
import os
import signal
import sys
import threading


def home():
    if os.environ.get('AI_XUE_DATA_HOME'):
        return Path(os.environ['AI_XUE_DATA_HOME']).expanduser().resolve()
    if sys.platform == 'darwin':
        return Path.home() / 'Library/Application Support/AI Xue'
    if sys.platform == 'win32':
        return Path(os.environ['LOCALAPPDATA']) / 'AI Xue'
    return Path.home() / '.local/share/ai-xue'


def acquire(root):
    """Only one desktop service can update a given desktop configuration."""
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    stream = (root / 'desktop.lock').open('a+b')
    try:
        if os.name == 'nt':
            import msvcrt
            if not stream.tell():
                stream.write(b'1')
                stream.flush()
            stream.seek(0)
            msvcrt.locking(stream.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(stream, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        stream.close()
        raise RuntimeError('busy') from None
    return stream


def serve():
    os.umask(0o077)
    root = home()
    os.environ.setdefault('STUDY_VAULT', str(root / '知识库'))
    os.environ.setdefault('STUDY_CONFIG_DIR', str(root / 'config'))
    config = Path(os.environ['STUDY_CONFIG_DIR'])
    if not getattr(sys, 'frozen', False):
        # Source checkout and the embedded Windows distribution use the same layout.
        app_root = Path(__file__).resolve().parent.parent
        sys.path.insert(0, str(app_root))
        backend_dir = app_root / 'backend'
        if backend_dir.is_dir():
            sys.path.insert(0, str(backend_dir))
    assets = Path(getattr(sys, '_MEIPASS', Path(__file__).resolve().parents[1]))
    translations = assets / 'data/translation-models'
    if translations.is_dir():
        os.environ['AI_XUE_TRANSLATION_MODELS'] = str(translations)
    import server
    import ai_services
    with acquire(config):
        server.initialize()
        port_file = config / 'desktop.port'
        try:
            port = int(port_file.read_text('ascii'))
            if not 1024 <= port <= 65535:
                raise ValueError
            http = server.ThreadingHTTPServer(('127.0.0.1', port), server.Handler)
        except (OSError, ValueError):
            http = server.ThreadingHTTPServer(('127.0.0.1', 0), server.Handler)
        server.write_text(port_file, str(http.server_port))
        def stop():
            ai_services.stop_children()
            http.shutdown()
        def watch():
            # An ordinary quit, forced parent termination and failed start all close the pipe.
            try:
                # A Windows StreamWriter may put a BOM on an otherwise empty pipe.
                while sys.stdin.buffer.read(4096):
                    pass
            finally:
                stop()
        signal.signal(signal.SIGTERM, lambda *_: threading.Thread(target=stop, daemon=True).start())
        threading.Thread(target=watch, daemon=True).start()
        print(http.server_port, flush=True)
        try:
            http.serve_forever(poll_interval=.1)
        finally:
            http.server_close()


if __name__ == '__main__':
    try:
        serve()
    except Exception as error:
        print('busy' if isinstance(error, RuntimeError) and str(error) == 'busy' else 'failed', flush=True)
        sys.exit(1)

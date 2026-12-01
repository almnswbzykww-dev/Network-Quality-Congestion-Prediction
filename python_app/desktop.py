import os
import socket
import sys
import threading
import time
import urllib.request
import webbrowser
from pathlib import Path

from .server import create_http_server, get_dist_dir


def _pick_free_port(preferred: int = 8000) -> int:
    for port in (preferred, 0):
        try:
            with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
                s.bind(("127.0.0.1", port))
                return int(s.getsockname()[1])
        except OSError:
            continue
    return 0


def _wait_for_health(url: str, timeout_s: float = 8.0) -> bool:
    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=1.0) as resp:
                if resp.status == 200:
                    return True
        except Exception:
            time.sleep(0.15)
    return False


def _resolve_icon_path() -> str:
    meipass = getattr(sys, "_MEIPASS", None)
    candidates = []
    if meipass:
        candidates.append(Path(meipass) / "build" / "icon.ico")
    candidates.extend(
        [
            Path.cwd() / "build" / "icon.ico",
            Path(__file__).resolve().parent.parent / "build" / "icon.ico",
        ]
    )
    for c in candidates:
        if c.is_file():
            return str(c)
    return ""


def main() -> None:
    os.environ.setdefault("NODE_ENV", "production")
    port = _pick_free_port(int(os.environ.get("PORT", "8000")))
    dist_dir = get_dist_dir()
    srv = create_http_server("127.0.0.1", port, dist_dir=dist_dir)
    actual_port = srv.server_address[1]

    srv_thread = threading.Thread(target=srv.serve_forever, daemon=True)
    srv_thread.start()

    base_url = f"http://127.0.0.1:{actual_port}"
    _wait_for_health(f"{base_url}/api/health", timeout_s=8.0)

    try:
        import webview  # type: ignore

        icon_path = _resolve_icon_path()
        kwargs = {
            "title": "نظام مراقبة جودة الشبكة والإنترنت والتنبؤ بالاختناق",
            "url": base_url,
            "width": 1380,
            "height": 860,
            "min_size": (1080, 700),
            "background_color": "#041028",
        }
        window = webview.create_window(**kwargs)
        webview.start(icon=icon_path if icon_path else None)
    except ImportError:
        print(f"[Python Desktop] pywebview not installed; opening default browser at {base_url}", flush=True)
        webbrowser.open(base_url)
        try:
            while True:
                time.sleep(1.0)
        except KeyboardInterrupt:
            pass
    finally:
        srv.shutdown()
        srv.server_close()


if __name__ == "__main__":
    main()

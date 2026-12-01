import os
import sqlite3
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

_DB_LOCK = threading.RLock()


def resolve_data_dir() -> Path:
    env_dir = os.environ.get("SNQ_DATA_DIR", "").strip()
    if env_dir:
        return Path(env_dir).resolve()
    has_local_pkg = (Path.cwd() / "package.json").exists()
    if os.name == "nt" and (os.environ.get("NODE_ENV") == "production" or not has_local_pkg):
        local_app_data = os.environ.get("LOCALAPPDATA") or str(Path.home() / "AppData" / "Local")
        return Path(local_app_data) / "SmartNetworkQualityMonitor" / "data"
    return (Path.cwd() / "data").resolve()


DATA_DIR = resolve_data_dir()
DATA_DIR.mkdir(parents=True, exist_ok=True)
DB_PATH = DATA_DIR / "network_monitor.db"


def get_database_path() -> str:
    return str(DB_PATH)


def get_connection() -> sqlite3.Connection:
    conn = sqlite3.connect(str(DB_PATH), check_same_thread=False, timeout=15.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode = WAL")
    conn.execute("PRAGMA synchronous = NORMAL")
    return conn


db = get_connection()

DEFAULT_SETTINGS: Dict[str, Any] = {
    "collection_interval_min": 5,
    "ping_warning": 60,
    "ping_critical": 120,
    "download_min": 15,
    "upload_min": 4,
    "packet_loss_max": 2.5,
    "if_contamination": 0.08,
    "if_trees": 100,
    "forecast_horizon_hours": 12,
    "congestion_threshold": 65,
    "theme": "dark",
    "language": "ar",
    "user_name": "المهندس زكريا",
    "user_role": "مدير النظام",
    "monitoring_active": 0,
}


def init_db() -> None:
    with _DB_LOCK:
        db.executescript(
            """
            CREATE TABLE IF NOT EXISTS measurements (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                timestamp TEXT NOT NULL,
                download_speed REAL,
                upload_speed REAL,
                ping REAL,
                latency REAL,
                jitter REAL,
                packet_loss REAL,
                network_status TEXT NOT NULL DEFAULT 'جيدة',
                source_type TEXT NOT NULL DEFAULT 'live_probe',
                is_synthetic INTEGER NOT NULL DEFAULT 0,
                is_anomaly INTEGER NOT NULL DEFAULT 0,
                anomaly_score REAL NOT NULL DEFAULT 0,
                congestion_probability REAL NOT NULL DEFAULT 0,
                prediction TEXT NOT NULL DEFAULT 'منخفض',
                is_cleaned INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_measurements_timestamp ON measurements(timestamp);
            CREATE INDEX IF NOT EXISTS idx_measurements_source ON measurements(source_type);

            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS cleaning_logs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                timestamp TEXT NOT NULL,
                action TEXT NOT NULL,
                rows_affected INTEGER NOT NULL DEFAULT 0,
                details TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS networks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                location TEXT NOT NULL,
                url TEXT NOT NULL DEFAULT '',
                isp TEXT NOT NULL,
                sla_min_download REAL NOT NULL DEFAULT 15,
                sla_min_upload REAL NOT NULL DEFAULT 4,
                sla_max_ping REAL NOT NULL DEFAULT 60,
                sla_max_packet_loss REAL NOT NULL DEFAULT 2.5,
                is_active INTEGER NOT NULL DEFAULT 1,
                last_download REAL,
                last_upload REAL,
                last_ping REAL,
                last_congestion REAL,
                last_scan_at TEXT,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS devices (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                device_type TEXT NOT NULL,
                ip_address TEXT NOT NULL,
                mac_address TEXT NOT NULL,
                host_target TEXT NOT NULL,
                network_name TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'unknown',
                latency_ms REAL,
                open_ports TEXT NOT NULL DEFAULT '[]',
                weaknesses TEXT NOT NULL DEFAULT '[]',
                faults TEXT NOT NULL DEFAULT '[]',
                solutions TEXT NOT NULL DEFAULT '[]',
                source_mode TEXT NOT NULL DEFAULT 'manual',
                last_checked TEXT
            );

            CREATE TABLE IF NOT EXISTS alerts (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                timestamp TEXT NOT NULL,
                alert_type TEXT NOT NULL,
                severity TEXT NOT NULL,
                message TEXT NOT NULL,
                metric_value TEXT NOT NULL,
                acknowledged INTEGER NOT NULL DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS incidents (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT NOT NULL,
                network_name TEXT NOT NULL,
                device_name TEXT NOT NULL,
                severity TEXT NOT NULL,
                cause TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'مفتوحة',
                resolution TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL
            );
            """
        )

        for k, v in DEFAULT_SETTINGS.items():
            db.execute("INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)", (k, str(v)))

        net_cnt = db.execute("SELECT COUNT(*) FROM networks").fetchone()[0]
        if net_cnt == 0:
            now = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
            db.execute(
                "INSERT INTO networks (name, location, url, isp, sla_min_download, sla_min_upload, sla_max_ping, sla_max_packet_loss, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                ("الشبكة العامة الرئيسية", "https://www.cloudflare.com", "https://www.cloudflare.com", "Public Fiber ISP", 20, 6, 55, 1.5, 1, now),
            )
            db.execute(
                "INSERT INTO networks (name, location, url, isp, sla_min_download, sla_min_upload, sla_max_ping, sla_max_packet_loss, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                ("شبكة الاختبار السحابية", "https://www.google.com", "https://www.google.com", "Global CDN", 25, 8, 45, 1.0, 0, now),
            )

        dev_cnt = db.execute("SELECT COUNT(*) FROM devices").fetchone()[0]
        if dev_cnt == 0:
            now = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
            db.execute(
                "INSERT INTO devices (name, device_type, ip_address, mac_address, host_target, network_name, status, latency_ms, last_checked) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                ("Localhost App Server", "Server", "127.0.0.1", "00:1A:2B:3C:4D:01", "127.0.0.1:8000", "شبكة الفرع الرئيسي", "online", 1.2, now),
            )
            db.execute(
                "INSERT INTO devices (name, device_type, ip_address, mac_address, host_target, network_name, status, latency_ms, last_checked) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                ("Cloudflare DNS Resolver", "Gateway", "1.1.1.1", "00:1A:2B:3C:4D:02", "1.1.1.1:443", "شبكة الفرع الرئيسي", "unknown", None, None),
            )
            db.execute(
                "INSERT INTO devices (name, device_type, ip_address, mac_address, host_target, network_name, status, latency_ms, last_checked) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                ("Google Public DNS", "Gateway", "8.8.8.8", "00:1A:2B:3C:4D:03", "8.8.8.8:443", "شبكة الفرع الرئيسي", "unknown", None, None),
            )
        db.commit()


init_db()


def get_settings() -> Dict[str, Any]:
    with _DB_LOCK:
        rows = db.execute("SELECT key, value FROM settings").fetchall()
        mp = {r["key"]: r["value"] for r in rows}

        def num(key: str, default: float, as_int: bool = False):
            try:
                val = float(mp.get(key, default))
                return int(round(val)) if as_int else val
            except Exception:
                return default

        return {
            "collection_interval_min": num("collection_interval_min", 5, True),
            "ping_warning": num("ping_warning", 60),
            "ping_critical": num("ping_critical", 120),
            "download_min": num("download_min", 15),
            "upload_min": num("upload_min", 4),
            "packet_loss_max": num("packet_loss_max", 2.5),
            "if_contamination": num("if_contamination", 0.08),
            "if_trees": num("if_trees", 100, True),
            "forecast_horizon_hours": num("forecast_horizon_hours", 12, True),
            "congestion_threshold": num("congestion_threshold", 65),
            "theme": "light" if mp.get("theme") == "light" else "dark",
            "language": "ar-en" if mp.get("language") == "ar-en" else "ar",
            "user_name": mp.get("user_name", DEFAULT_SETTINGS["user_name"]),
            "user_role": mp.get("user_role", DEFAULT_SETTINGS["user_role"]),
            "monitoring_active": num("monitoring_active", 0, True),
        }


def update_settings(patch: Dict[str, Any]) -> Dict[str, Any]:
    with _DB_LOCK:
        for k, v in patch.items():
            if k in DEFAULT_SETTINGS and v is not None:
                db.execute("INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)", (k, str(v)))
        db.commit()
    return get_settings()


def compute_network_status(
    download: Optional[float], ping: Optional[float], packet_loss: Optional[float], settings: Dict[str, Any]
) -> str:
    dl = download if download is not None else 0.0
    p = ping if ping is not None else 999.0
    pl = packet_loss if packet_loss is not None else 0.0
    if p >= settings["ping_critical"] or dl < settings["download_min"] * 0.45 or pl > settings["packet_loss_max"] * 2:
        return "اختناق حرج"
    if p >= settings["ping_warning"] or dl < settings["download_min"] * 0.75 or pl > settings["packet_loss_max"]:
        return "مزدحمة"
    if p <= settings["ping_warning"] * 0.65 and dl >= settings["download_min"] * 1.4 and pl < 0.5:
        return "ممتازة"
    return "جيدة"


def compute_congestion_probability(
    download: Optional[float],
    upload: Optional[float],
    ping: Optional[float],
    latency: Optional[float],
    packet_loss: Optional[float],
    base_download: float = 25.0,
    base_ping: float = 40.0,
) -> float:
    dl = download if download is not None else base_download
    ul = upload if upload is not None else max(2.0, base_download * 0.28)
    p = ping if ping is not None else base_ping
    l = latency if latency is not None else p * 1.25
    pl = packet_loss if packet_loss is not None else 0.0

    dl_pressure = max(0.0, min(1.0, (base_download * 1.15 - dl) / max(10.0, base_download * 1.15)))
    ul_pressure = max(0.0, min(1.0, (base_download * 0.32 - ul) / max(4.0, base_download * 0.32)))
    ping_pressure = max(0.0, min(1.0, (p - 22.0) / 110.0))
    lat_pressure = max(0.0, min(1.0, (l - 30.0) / 140.0))
    loss_pressure = max(0.0, min(1.0, pl / 4.0))

    raw = (
        dl_pressure * 0.34
        + ping_pressure * 0.28
        + lat_pressure * 0.16
        + loss_pressure * 0.14
        + ul_pressure * 0.08
    ) * 100.0
    return round(max(4.0, min(97.0, raw)), 1)


def predict_label(prob: float) -> str:
    if prob >= 75:
        return "حرج"
    if prob >= 55:
        return "مرتفع"
    if prob >= 35:
        return "متوسط"
    return "منخفض"


def get_all_measurements(limit: Optional[int] = None) -> List[Dict[str, Any]]:
    with _DB_LOCK:
        if limit and limit > 0:
            rows = db.execute("SELECT * FROM measurements ORDER BY timestamp DESC, id DESC LIMIT ?", (limit,)).fetchall()
        else:
            rows = db.execute("SELECT * FROM measurements ORDER BY timestamp DESC, id DESC").fetchall()
        return [dict(r) for r in rows]


def get_cleaning_logs(limit: int = 30) -> List[Dict[str, Any]]:
    with _DB_LOCK:
        rows = db.execute("SELECT * FROM cleaning_logs ORDER BY id DESC LIMIT ?", (limit,)).fetchall()
        return [dict(r) for r in rows]


def insert_cleaning_log(action: str, rows_affected: int, details: str) -> None:
    with _DB_LOCK:
        now = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
        db.execute(
            "INSERT INTO cleaning_logs (timestamp, action, rows_affected, details) VALUES (?, ?, ?, ?)",
            (now, action, rows_affected, details),
        )
        db.commit()


def insert_measurement(m: Dict[str, Any]) -> Dict[str, Any]:
    with _DB_LOCK:
        now = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
        cur = db.execute(
            """
            INSERT INTO measurements (
                timestamp, download_speed, upload_speed, ping, latency, jitter, packet_loss,
                network_status, source_type, is_synthetic, is_anomaly, anomaly_score,
                congestion_probability, prediction, is_cleaned, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                m["timestamp"],
                m.get("download_speed"),
                m.get("upload_speed"),
                m.get("ping"),
                m.get("latency"),
                m.get("jitter"),
                m.get("packet_loss"),
                m.get("network_status", "جيدة"),
                m.get("source_type", "live_probe"),
                int(m.get("is_synthetic", 0)),
                int(m.get("is_anomaly", 0)),
                float(m.get("anomaly_score", 0.0)),
                float(m.get("congestion_probability", 0.0)),
                m.get("prediction", "منخفض"),
                int(m.get("is_cleaned", 1)),
                m.get("created_at") or now,
            ),
        )
        db.commit()
        row = db.execute("SELECT * FROM measurements WHERE id = ?", (cur.lastrowid,)).fetchone()
        return dict(row)

import argparse
import base64
import ipaddress
import json
import mimetypes
import os
import re
import socket
import subprocess
import sys
import threading
import time
from datetime import datetime, timedelta, timezone
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import parse_qs, unquote, urlparse

from .analytics import (
    compute_eda,
    compute_insights,
    execute_cleaning,
    generate_forecast_and_backtest,
    get_anomaly_report,
    inspect_data_quality,
    run_isolation_forest,
)
from .db import (
    _DB_LOCK,
    compute_congestion_probability,
    compute_network_status,
    db,
    get_all_measurements,
    get_cleaning_logs,
    get_database_path,
    get_settings,
    insert_measurement,
    predict_label,
    update_settings,
)
from .importer import parse_and_import_buffer
from .probe import (
    check_internet_quick,
    check_tcp_port,
    measure_real_network,
    validate_safe_public_url,
)

# Register reliable MIME types for offline static bundle serving
mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("application/javascript", ".mjs")
mimetypes.add_type("text/css", ".css")
mimetypes.add_type("image/svg+xml", ".svg")
mimetypes.add_type("font/woff2", ".woff2")
mimetypes.add_type("font/woff", ".woff")
mimetypes.add_type("image/x-icon", ".ico")
mimetypes.add_type("application/json", ".json")

OFFLINE_PROBE_BUFFER = b"A" * 262_144
_INTERNET_CACHE: Dict[str, Any] = {"online": True, "checked_at": 0.0}
_CACHE_LOCK = threading.Lock()


def get_dist_dir() -> Path:
    env_dist = os.environ.get("SNQ_DIST_DIR", "").strip()
    if env_dist:
        return Path(env_dist).resolve()
    meipass = getattr(sys, "_MEIPASS", None)
    if meipass:
        candidate = Path(meipass) / "dist"
        if candidate.exists():
            return candidate
    local = Path.cwd() / "dist"
    if local.exists():
        return local
    pkg_parent = Path(__file__).resolve().parent.parent / "dist"
    return pkg_parent


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def _iso_parse(ts: str) -> Optional[datetime]:
    try:
        s = ts.replace("Z", "+00:00") if ts.endswith("Z") else ts
        dt = datetime.fromisoformat(s)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc)
    except Exception:
        return None


def _get_internet_status(force: bool = False) -> bool:
    now = time.monotonic()
    with _CACHE_LOCK:
        if not force and now - float(_INTERNET_CACHE["checked_at"]) < 15.0:
            return bool(_INTERNET_CACHE["online"])
    online = check_internet_quick()
    with _CACHE_LOCK:
        _INTERNET_CACHE["online"] = online
        _INTERNET_CACHE["checked_at"] = time.monotonic()
    return online


def _safe_exec(cmd: List[str], timeout_s: float = 1.5) -> str:
    try:
        kwargs: Dict[str, Any] = {
            "capture_output": True,
            "text": True,
            "timeout": timeout_s,
            "errors": "replace",
        }
        if os.name == "nt":
            kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        res = subprocess.run(cmd, **kwargs)
        return (res.stdout or "").strip()
    except Exception:
        return ""


def _safe_reverse_dns(ip: str, timeout_s: float = 0.6) -> Optional[str]:
    result: List[Optional[str]] = [None]

    def _lookup() -> None:
        try:
            host, _, _ = socket.gethostbyaddr(ip)
            result[0] = host or None
        except Exception:
            result[0] = None

    t = threading.Thread(target=_lookup, daemon=True)
    t.start()
    t.join(timeout=timeout_s)
    return result[0]


def _is_blocked_metadata_host(host: str) -> bool:
    clean = (host or "").strip().lower()
    return clean == "169.254.169.254" or clean.startswith("169.254.") or clean == "metadata.google.internal"


def _is_valid_ip(val: str) -> bool:
    try:
        ipaddress.ip_address(val)
        return True
    except ValueError:
        return False


def _is_ipv6(val: str) -> bool:
    try:
        return isinstance(ipaddress.ip_address(val), ipaddress.IPv6Address)
    except ValueError:
        return False


def _parse_host_and_port(raw_target: str, fallback_host: str, default_port: int = 443) -> Tuple[str, int, str]:
    clean = (raw_target or "").strip()
    host = fallback_host
    port = default_port

    if clean:
        if clean.startswith("["):
            closing = clean.find("]")
            if closing > 1:
                host = clean[1:closing]
                rest = clean[closing + 1 :]
                if rest.startswith(":"):
                    try:
                        p = int(rest[1:])
                        if 1 <= p <= 65535:
                            port = p
                    except ValueError:
                        pass
        elif _is_ipv6(clean):
            host = clean
        else:
            last_colon = clean.rfind(":")
            if last_colon > 0 and clean.find(":") == last_colon:
                host = clean[:last_colon]
                try:
                    p = int(clean[last_colon + 1 :])
                    if 1 <= p <= 65535:
                        port = p
                except ValueError:
                    pass
            else:
                host = clean

    formatted = f"[{host}]:{port}" if _is_ipv6(host) else f"{host}:{port}"
    return host, port, formatted


def _parse_json_list(val: Any) -> List[Any]:
    if isinstance(val, list):
        return val
    if isinstance(val, str):
        try:
            parsed = json.loads(val)
            return parsed if isinstance(parsed, list) else []
        except Exception:
            return []
    return []


def _format_device_row(row: Dict[str, Any]) -> Dict[str, Any]:
    out = dict(row)
    ports = []
    for p in _parse_json_list(row.get("open_ports")):
        try:
            ports.append(int(p))
        except Exception:
            pass
    out["open_ports"] = ports
    out["weaknesses"] = [str(x) for x in _parse_json_list(row.get("weaknesses"))]
    out["faults"] = [str(x) for x in _parse_json_list(row.get("faults"))]
    out["solutions"] = [str(x) for x in _parse_json_list(row.get("solutions"))]
    out["source_mode"] = str(row.get("source_mode") or "manual")
    return out


def _diagnose_device_target(host: str, primary_port: int, device_type: str) -> Dict[str, Any]:
    audit_ports = list(dict.fromkeys([primary_port, 443, 80, 22, 53, 8080, 21, 23, 3389]))
    results: List[Dict[str, Any]] = []
    lock = threading.Lock()

    def _scan_port(p: int) -> None:
        ok, ms = check_tcp_port(host, p, timeout_s=1.2)
        with lock:
            results.append({"port": p, "ok": ok, "ms": ms})

    threads = [threading.Thread(target=_scan_port, args=(p,), daemon=True) for p in audit_ports]
    for t in threads:
        t.start()
    for t in threads:
        t.join(timeout=1.6)

    open_probes = [r for r in results if r["ok"]]
    open_ports = sorted(int(r["port"]) for r in open_probes)
    primary_res = next((r for r in results if r["port"] == primary_port), None)
    best_latency: Optional[float] = None
    if primary_res and primary_res["ms"] is not None:
        best_latency = float(primary_res["ms"])
    elif open_probes:
        lat_vals = [float(r["ms"]) for r in open_probes if r["ms"] is not None]
        best_latency = min(lat_vals) if lat_vals else None

    status = "offline"
    if open_probes:
        status = "degraded" if (best_latency is not None and best_latency > 120) else "online"

    weaknesses: List[str] = []
    faults: List[str] = []
    solutions: List[str] = []

    if status == "offline":
        faults.append(f"تعذر الوصول إلى الجهاز ({host}) على المنفذ الأساسي {primary_port} وجميع المنافذ الشائعة.")
        weaknesses.append("انقطاع الاتصال الشبكي أو حظر كامل لحزم الفحص على الشبكة.")
        solutions.append("تحقق من توصيل كابل الشبكة (RJ45) أو طاقة الجهاز، وتأكد من صلاحية عنوان IP وقواعد الجدار الناري.")
    else:
        if not (primary_res and primary_res["ok"]):
            joined = ", ".join(str(p) for p in open_ports)
            faults.append(f"المنفذ المستهدف {primary_port} لا يستجيب رغم اتصال الجهاز على منافذ أخرى ({joined}).")
            solutions.append(f"أعد تشغيل الخدمة المرتبطة بالمنفذ {primary_port} أو حدّث المنفذ الصحيح في إعدادات الجهاز.")
        if best_latency is not None and best_latency > 120:
            faults.append(f"ارتفاع زمن الاستجابة الفعلي إلى {best_latency} ms مما يسبب بطئاً وتأخراً للمستخدمين.")
            weaknesses.append("تكدس حركة المرور أو ضعف جودة المسار / الكابل الموصول بالجهاز.")
            solutions.append("فحص جودة الكابل أو التحقق من استهلاك النطاق الترددي وتفعيل أولوية QoS.")
        if 23 in open_ports:
            weaknesses.append("منفذ Telnet (23) مفتوح بدون تشفير، مما يعرض بيانات الدخول للاعتراض.")
            solutions.append("أوقف خدمة Telnet فوراً واستبدلها ببروتوكول SSH (المنفذ 22) المشفر.")
        if 21 in open_ports:
            weaknesses.append("منفذ FTP (21) غير المشفر مفتوح لنقل الملفات.")
            solutions.append("استبدل FTP ببروتوكول SFTP أو FTPS المشفر وقيد الوصول الجداري.")
        if 3389 in open_ports:
            weaknesses.append("منفذ سطح المكتب البعيد RDP (3389) مكشوف وقد يتعرض لمحاولات التخمين.")
            solutions.append("قيد منفذ 3389 عبر VPN فقط وفعّل التحقق الثنائي وقائمة السماح بالـ IP.")
        if 80 in open_ports and 443 not in open_ports:
            weaknesses.append("المنفذ غير المشفر HTTP (80) مفتوح دون تفعيل التشفير HTTPS (443).")
            solutions.append("فعّل شهادة TLS/SSL على المنفذ 443 وأعد توجيه جميع الطلبات إليه.")
        if 8080 in open_ports:
            weaknesses.append("منفذ الإدارة البديل (8080) متاح للوصول المباشر.")
            solutions.append("أغلق المنفذ 8080 أو قيده لعناوين الإدارة المصرح بها فقط.")

    if not weaknesses and status == "online":
        weaknesses.append("لم تُرصد ثغرات منافذ شائعة خطرة في الفحص الحالي.")
    if not faults and status == "online":
        faults.append(f"الاتصال سليم ومستقر على {device_type} بزمن استجابة {best_latency if best_latency is not None else 0} ms.")
    if not solutions and status == "online":
        solutions.append("استمر في المراقبة الدورية وتحديث البرنامج الثابت (Firmware) بانتظام.")

    return {
        "status": status,
        "latencyMs": best_latency,
        "openPorts": open_ports,
        "weaknesses": weaknesses,
        "faults": faults,
        "solutions": solutions,
    }


def _generate_synthetic_rows(hours: int, interval_minutes: int, include_dirty: bool) -> List[Dict[str, Any]]:
    import math
    import random

    settings = get_settings()
    rows: List[Dict[str, Any]] = []
    now = datetime.now(timezone.utc)
    total_steps = max(24, int(round((hours * 60) / interval_minutes)))
    rng = random.Random()

    for i in range(total_steps):
        ts_dt = now - timedelta(minutes=(total_steps - i) * interval_minutes)
        hr = ts_dt.hour + ts_dt.minute / 60.0
        peak_wave = math.exp(-((hr - 14.5) ** 2) / 11.0)
        night_calm = math.exp(-((hr - 4.0) ** 2) / 8.0)

        dl = 36.0 - peak_wave * 21.0 + night_calm * 14.0 + (rng.random() - 0.5) * 4.5
        ul = 11.5 - peak_wave * 5.8 + night_calm * 4.0 + (rng.random() - 0.5) * 1.8
        ping = 26.0 + peak_wave * 52.0 - night_calm * 7.0 + (rng.random() - 0.5) * 6.0
        jitter = 2.6 + peak_wave * 11.5 + rng.random() * 2.5
        latency = ping + jitter * 1.4 + 4.0
        packet_loss = max(0.0, peak_wave * 2.4 + (rng.random() - 0.35) * 0.9)

        if rng.random() < 0.05:
            dl = max(3.5, dl * 0.35)
            ping += 78.0
            latency += 95.0
            jitter += 18.0
            packet_loss = min(9.5, packet_loss + 3.4)

        dl_v: Optional[float] = round(max(2.0, dl), 2)
        ul_v: Optional[float] = round(max(1.0, ul), 2)
        pg_v: Optional[float] = round(max(8.0, ping), 1)
        lat_v: Optional[float] = round(max((pg_v or 8.0) + 2.0, latency), 1)
        jit_v: Optional[float] = round(max(0.5, jitter), 2)
        pl_v: Optional[float] = round(max(0.0, packet_loss), 2)
        is_cleaned = 1

        if include_dirty and i in (4, 15, 29, 36):
            is_cleaned = 0
            if i == 4:
                dl_v = None
            elif i == 15:
                pg_v = None
                lat_v = None
            elif i == 29:
                dl_v = -12.0
                pl_v = 118.0
            elif i == 36:
                jit_v = None

        cong = compute_congestion_probability(dl_v, ul_v, pg_v, lat_v, pl_v, 32.0, 42.0)
        rows.append(
            {
                "timestamp": ts_dt.isoformat().replace("+00:00", "Z"),
                "download_speed": dl_v,
                "upload_speed": ul_v,
                "ping": pg_v,
                "latency": lat_v,
                "jitter": jit_v,
                "packet_loss": pl_v,
                "network_status": compute_network_status(dl_v, pg_v, pl_v, settings),
                "source_type": "synthetic_generator",
                "is_synthetic": 1,
                "is_anomaly": 0,
                "anomaly_score": 0.0,
                "congestion_probability": cong,
                "prediction": predict_label(cong),
                "is_cleaned": is_cleaned,
                "created_at": _now_iso(),
            }
        )
        if include_dirty and i == 10:
            rows.append(dict(rows[-1]))

    return rows


def build_dashboard_payload(internet_available: bool, range_param: str, port: int) -> Dict[str, Any]:
    settings = get_settings()
    rows = sorted(get_all_measurements(), key=lambda x: (str(x["timestamp"]), int(x["id"])))
    latest = rows[-1] if rows else None

    parsed_ts = [(_iso_parse(str(r["timestamp"])), r) for r in rows]
    valid_dts = [dt for dt, _ in parsed_ts if dt is not None]
    now_dt = max(valid_dts) if valid_dts else datetime.now(timezone.utc)

    if range_param == "48h":
        cutoff = now_dt - timedelta(hours=48)
    elif range_param == "7d":
        cutoff = now_dt - timedelta(days=7)
    elif range_param == "all":
        cutoff = datetime.fromtimestamp(0, tz=timezone.utc)
    else:
        cutoff = now_dt - timedelta(hours=24)

    filtered = [r for dt, r in parsed_ts if dt is not None and dt >= cutoff]
    chart_src = filtered if len(filtered) >= 4 else rows[-24:]

    max_points = 20
    step = max(1, (len(chart_src) + max_points - 1) // max_points) if chart_src else 1
    series_24h = []
    for idx, r in enumerate(chart_src):
        if idx % step == 0 or idx == len(chart_src) - 1:
            dt = _iso_parse(str(r["timestamp"])) or datetime.now(timezone.utc)
            h = dt.hour
            lbl = "12AM" if h == 0 else f"{h}AM" if h < 12 else "12PM" if h == 12 else f"{h - 12}PM"
            series_24h.append(
                {
                    "timestamp": r["timestamp"],
                    "label": lbl,
                    "download": round(float(r.get("download_speed") or 0), 1),
                    "upload": round(float(r.get("upload_speed") or 0), 1),
                    "ping": round(float(r.get("ping") or 0), 1),
                    "congestion": round(float(r.get("congestion_probability") or 0), 1),
                }
            )

    dl_pct = 0.0
    ul_pct = 0.0
    pg_pct = 0.0
    if latest and len(rows) >= 2:
        prev_rows = rows[-min(12, len(rows)) : -1]

        def avg_prev(key: str) -> float:
            vals = [float(r[key]) for r in prev_rows if r.get(key) is not None and float(r[key]) > 0]
            return sum(vals) / len(vals) if vals else 0.0

        p_dl, p_ul, p_pg = avg_prev("download_speed"), avg_prev("upload_speed"), avg_prev("ping")
        if p_dl > 0 and latest.get("download_speed") is not None:
            dl_pct = round(((float(latest["download_speed"]) - p_dl) / p_dl) * 100.0)
        if p_ul > 0 and latest.get("upload_speed") is not None:
            ul_pct = round(((float(latest["upload_speed"]) - p_ul) / p_ul) * 100.0)
        if p_pg > 0 and latest.get("ping") is not None:
            pg_pct = round(((float(latest["ping"]) - p_pg) / p_pg) * 100.0)

    clean_rows = [
        r
        for r in rows
        if r.get("is_cleaned") == 1
        and r.get("download_speed") is not None
        and r.get("upload_speed") is not None
        and r.get("ping") is not None
        and r.get("latency") is not None
    ]
    anomaly_cnt = sum(1 for r in clean_rows if r.get("is_anomaly") == 1)
    forecast_report = generate_forecast_and_backtest(settings["forecast_horizon_hours"])
    insights = compute_insights()

    sorted_dts = sorted(valid_dts)
    duration_h = round((sorted_dts[-1] - sorted_dts[0]).total_seconds() / 3600.0) if len(sorted_dts) >= 2 else 0

    return {
        "server": {
            "status": "running",
            "host": "localhost",
            "port": port,
            "internetAvailable": internet_available,
            "lastChecked": _now_iso(),
        },
        "latest": latest,
        "deltas": {"downloadPct": dl_pct, "uploadPct": ul_pct, "pingPct": pg_pct},
        "series24h": series_24h,
        "congestionProbability": forecast_report["currentProbability"],
        "riskLevel": forecast_report["riskLevel"],
        "sufficientModelData": forecast_report["sufficientData"],
        "anomalyCount": anomaly_cnt,
        "modelPerformance": {
            "sufficientData": forecast_report["sufficientData"],
            "modelName": forecast_report["selectedModelName"],
            "mae": forecast_report["modelMetrics"]["mae"],
            "rmse": forecast_report["modelMetrics"]["rmse"],
            "r2": forecast_report["modelMetrics"]["r2"],
            "accuracy": forecast_report["modelMetrics"]["accuracy"],
            "f1": forecast_report["modelMetrics"]["f1"],
        },
        "timeForecast": forecast_report["forecast"][:8],
        "expectedPeak": {
            "label": forecast_report["expectedPeak"]["label"],
            "probability": forecast_report["expectedPeak"]["probability"],
        },
        "observations": insights["observations"],
        "bestTaskWindow": {
            "rangeText": insights["bestTaskWindow"]["rangeText"],
            "label": "أقل فترات الإختناق",
        },
        "recommendations": insights["recommendations"],
        "dataSummary": {
            "total": len(rows),
            "cleanedCount": len(clean_rows),
            "realCount": insights["realCount"],
            "importedCount": insights["importedCount"],
            "syntheticCount": insights["syntheticCount"],
            "durationHours": duration_h,
            "lastTimestamp": latest["timestamp"] if latest else None,
        },
        "settings": settings,
    }


def _run_full_scan_for_network(network_id: int, target_url: str) -> Dict[str, Any]:
    settings = get_settings()
    probe = measure_real_network(target_url or None)
    with _CACHE_LOCK:
        _INTERNET_CACHE["online"] = probe["online"]
        _INTERNET_CACHE["checked_at"] = time.monotonic()

    cong_prob = 0.0
    risk_level = "منخفض"
    measurement = None

    if probe["online"]:
        all_rows = get_all_measurements()
        dl_vals = [float(r["download_speed"]) for r in all_rows if r.get("download_speed") is not None]
        pg_vals = [float(r["ping"]) for r in all_rows if r.get("ping") is not None]
        base_dl = sum(dl_vals) / len(dl_vals) if dl_vals else 25.0
        base_pg = sum(pg_vals) / len(pg_vals) if pg_vals else 40.0

        cong_prob = compute_congestion_probability(
            probe["download_speed"],
            probe["upload_speed"],
            probe["ping"],
            probe["latency"],
            probe["packet_loss"],
            base_dl,
            base_pg,
        )
        risk_level = predict_label(cong_prob)

        measurement = insert_measurement(
            {
                "timestamp": probe["measuredAt"],
                "download_speed": probe["download_speed"],
                "upload_speed": probe["upload_speed"],
                "ping": probe["ping"],
                "latency": probe["latency"],
                "jitter": probe["jitter"],
                "packet_loss": probe["packet_loss"],
                "network_status": compute_network_status(
                    probe["download_speed"], probe["ping"], probe["packet_loss"], settings
                ),
                "source_type": "live_probe",
                "is_synthetic": 0,
                "congestion_probability": cong_prob,
                "prediction": risk_level,
                "is_cleaned": 1,
            }
        )

        run_isolation_forest()
        forecast = generate_forecast_and_backtest(settings["forecast_horizon_hours"])
        if forecast.get("sufficientData"):
            cong_prob = float(forecast["currentProbability"])
            risk_level = str(forecast["riskLevel"])

        with _DB_LOCK:
            db.execute(
                """
                UPDATE networks
                SET last_download = ?, last_upload = ?, last_ping = ?, last_congestion = ?, last_scan_at = ?
                WHERE id = ?
                """,
                (
                    probe["download_speed"],
                    probe["upload_speed"],
                    probe["ping"],
                    cong_prob,
                    probe["measuredAt"],
                    network_id,
                ),
            )
            db.commit()

    return {
        "online": probe["online"],
        "error": probe.get("error"),
        "probeTarget": probe["probeTarget"],
        "download_speed": probe["download_speed"],
        "upload_speed": probe["upload_speed"],
        "ping": probe["ping"],
        "latency": probe["latency"],
        "packet_loss": probe["packet_loss"],
        "congestionProbability": cong_prob,
        "riskLevel": risk_level,
        "measurement": measurement,
    }


def _discover_local_interfaces() -> List[Dict[str, str]]:
    found: List[Dict[str, str]] = []
    if os.name == "nt":
        ipconfig = _safe_exec(["ipconfig", "/all"], 2.0)
        cur_adapter = ""
        for line in ipconfig.splitlines():
            stripped = line.strip()
            if line and not line[0].isspace() and "adapter" in line.lower():
                cur_adapter = line.split("adapter", 1)[-1].rstrip(":").strip()
            elif "IPv4 Address" in line or "عنوان IPv4" in line:
                m = re.search(r"(\d{1,3}(?:\.\d{1,3}){3})", stripped)
                if m and m.group(1) != "127.0.0.1" and not m.group(1).startswith("169.254."):
                    found.append({"iface": cur_adapter or "Network Adapter", "ip": m.group(1), "mac": "—"})
    else:
        ip_out = _safe_exec(["ip", "-o", "-4", "addr", "show", "up"], 1.5)
        for line in ip_out.splitlines():
            parts = line.split()
            if len(parts) >= 4 and "inet" in parts:
                iface = parts[1]
                cidr = parts[parts.index("inet") + 1]
                ip_val = cidr.split("/")[0]
                if ip_val == "127.0.0.1" or ip_val.startswith("169.254."):
                    continue
                found.append({"iface": iface, "ip": ip_val, "cidr": cidr, "mac": "—"})
    return found


def handle_api_request(
    method: str, path: str, query: Dict[str, List[str]], body_bytes: bytes, port: int
) -> Tuple[int, Dict[str, str], bytes]:
    def json_resp(payload: Any, status: int = 200) -> Tuple[int, Dict[str, str], bytes]:
        return status, {"Content-Type": "application/json; charset=utf-8"}, json.dumps(payload, ensure_ascii=False).encode("utf-8")

    def parse_json_body() -> Dict[str, Any]:
        if not body_bytes:
            return {}
        try:
            obj = json.loads(body_bytes.decode("utf-8"))
            return obj if isinstance(obj, dict) else {}
        except Exception:
            return {}

    def qstr(name: str, default: str = "") -> str:
        vals = query.get(name)
        return vals[0] if vals else default

    # Strip /api prefix
    sub = path[4:] if path.startswith("/api") else path
    if sub == "":
        sub = "/"

    # 1. Health & Offline probe endpoints
    if method == "GET" and sub == "/health":
        online = _get_internet_status(True)
        with _DB_LOCK:
            cnt = int(db.execute("SELECT COUNT(*) FROM measurements").fetchone()[0])
        return json_resp(
            {
                "status": "running",
                "host": "localhost",
                "port": port,
                "dbConnected": True,
                "dbRecords": cnt,
                "dbPath": get_database_path(),
                "internetAvailable": online,
                "engine": "python",
                "serverTime": _now_iso(),
            }
        )

    if method == "GET" and sub == "/offline-probe-payload":
        return 200, {"Content-Type": "application/octet-stream", "Cache-Control": "no-store"}, OFFLINE_PROBE_BUFFER

    if method == "POST" and sub == "/offline-probe-payload":
        return json_resp({"ok": True, "bytes": len(body_bytes)})

    # 2. Dashboard
    if method == "GET" and sub == "/dashboard":
        rng = qstr("range", "24h")
        online = _get_internet_status(False)
        return json_resp(build_dashboard_payload(online, rng, port))

    # 3. Measurements CRUD & Synthetic & Probe
    if method == "GET" and sub == "/measurements":
        limit_raw = qstr("limit")
        limit = min(50000, max(1, int(limit_raw))) if limit_raw.isdigit() else None
        source = qstr("source", "all")
        rows = get_all_measurements(limit)
        if source != "all":
            rows = [r for r in rows if r.get("source_type") == source]
        return json_resp({"count": len(rows), "measurements": rows})

    if method == "POST" and sub == "/probe":
        settings = get_settings()
        probe = measure_real_network()
        with _CACHE_LOCK:
            _INTERNET_CACHE["online"] = probe["online"]
            _INTERNET_CACHE["checked_at"] = time.monotonic()

        if not probe["online"]:
            return json_resp({"online": False, "error": probe.get("error"), "measuredAt": probe["measuredAt"]})

        all_rows = get_all_measurements()
        dl_nums = [float(r["download_speed"]) for r in all_rows if r.get("download_speed") is not None]
        pg_nums = [float(r["ping"]) for r in all_rows if r.get("ping") is not None]
        base_dl = sum(dl_nums) / len(dl_nums) if dl_nums else 25.0
        base_pg = sum(pg_nums) / len(pg_nums) if pg_nums else 40.0

        cong_prob = compute_congestion_probability(
            probe["download_speed"],
            probe["upload_speed"],
            probe["ping"],
            probe["latency"],
            probe["packet_loss"],
            base_dl,
            base_pg,
        )
        saved = insert_measurement(
            {
                "timestamp": probe["measuredAt"],
                "download_speed": probe["download_speed"],
                "upload_speed": probe["upload_speed"],
                "ping": probe["ping"],
                "latency": probe["latency"],
                "jitter": probe["jitter"],
                "packet_loss": probe["packet_loss"],
                "network_status": compute_network_status(
                    probe["download_speed"], probe["ping"], probe["packet_loss"], settings
                ),
                "source_type": "live_probe",
                "is_synthetic": 0,
                "congestion_probability": cong_prob,
                "prediction": predict_label(cong_prob),
                "is_cleaned": 1,
            }
        )
        run_isolation_forest()
        with _DB_LOCK:
            refreshed = db.execute("SELECT * FROM measurements WHERE id = ?", (saved["id"],)).fetchone()
        return json_resp(
            {
                "online": True,
                "probeTarget": probe["probeTarget"],
                "measurement": dict(refreshed) if refreshed else saved,
            }
        )

    if method == "POST" and sub == "/measurements/synthetic":
        body = parse_json_body()
        hours = min(168, max(6, int(body.get("hours") or 24)))
        interval_min = min(60, max(5, int(body.get("intervalMinutes") or 30)))
        include_dirty = bool(body.get("includeDirty"))
        generated = _generate_synthetic_rows(hours, interval_min, include_dirty)
        for row in generated:
            insert_measurement(row)
        run_isolation_forest()
        generate_forecast_and_backtest()
        return json_resp(
            {
                "inserted": len(generated),
                "includeDirty": include_dirty,
                "message": f"تم توليد وحفظ {len(generated)} سجل بيانات تجريبية بنجاح.",
            }
        )

    if method == "POST" and sub == "/import":
        body = parse_json_body()
        file_name = str(body.get("fileName") or "import.csv")
        b64 = str(body.get("contentBase64") or "")
        if not b64:
            return json_resp({"error": "محتوى الملف فارغ."}, 400)
        try:
            raw_bytes = base64.b64decode(b64)
            result = parse_and_import_buffer(file_name, raw_bytes)
            run_isolation_forest()
            generate_forecast_and_backtest()
            return json_resp(result)
        except Exception as exc:
            return json_resp({"error": f"تعذر قراءة الملف: {exc}"}, 400)

    if method == "POST" and sub == "/import-file":
        raw_name = qstr("fileName") or "import.csv"
        if not body_bytes:
            return json_resp({"error": "الملف المرفوع فارغ أو غير صالح."}, 400)
        try:
            result = parse_and_import_buffer(raw_name, body_bytes)
            run_isolation_forest()
            generate_forecast_and_backtest()
            return json_resp(result)
        except Exception as exc:
            return json_resp({"error": f"تعذر قراءة الملف: {exc}"}, 400)

    if method == "DELETE" and sub == "/measurements":
        scope = qstr("scope", "synthetic")
        with _DB_LOCK:
            if scope == "all":
                cur = db.execute("DELETE FROM measurements")
                db.execute("DELETE FROM cleaning_logs")
                db.commit()
                return json_resp({"deleted": cur.rowcount, "message": "تم مسح جميع السجلات من قاعدة البيانات."})
            cur = db.execute("DELETE FROM measurements WHERE is_synthetic = 1")
            db.commit()
            return json_resp(
                {
                    "deleted": cur.rowcount,
                    "message": f"تم حذف {cur.rowcount} سجل تجريبي مع الإبقاء على القياسات الحقيقية والمستوردة.",
                }
            )

    m_patch = re.fullmatch(r"/measurements/(\d+)", sub)
    if method == "PATCH" and m_patch:
        rec_id = int(m_patch.group(1))
        with _DB_LOCK:
            existing = db.execute("SELECT * FROM measurements WHERE id = ?", (rec_id,)).fetchone()
            if not existing:
                return json_resp({"error": "السجل غير موجود."}, 404)
            ex = dict(existing)
            body = parse_json_body()
            settings = get_settings()

            def opt_float(key: str, fallback: Any) -> Optional[float]:
                if key in body:
                    if body[key] is None:
                        return None
                    try:
                        return float(body[key])
                    except Exception:
                        return None
                return float(fallback) if fallback is not None else None

            dl = opt_float("download_speed", ex.get("download_speed"))
            ul = opt_float("upload_speed", ex.get("upload_speed"))
            pg = opt_float("ping", ex.get("ping"))
            lat = opt_float("latency", ex.get("latency"))
            jit = opt_float("jitter", ex.get("jitter"))
            if jit is None and lat is not None and pg is not None:
                jit = round(max(0.0, lat - pg), 2)
            pl = opt_float("packet_loss", ex.get("packet_loss"))

            status = compute_network_status(dl, pg, pl, settings)
            is_clean = (
                1
                if (
                    dl is not None and dl > 0
                    and ul is not None and ul > 0
                    and pg is not None and pg > 0
                    and lat is not None and lat >= pg
                    and jit is not None and jit >= 0
                    and pl is not None and 0 <= pl <= 100
                )
                else 0
            )
            db.execute(
                """
                UPDATE measurements
                SET download_speed = ?, upload_speed = ?, ping = ?, latency = ?, jitter = ?, packet_loss = ?, network_status = ?, is_cleaned = ?
                WHERE id = ?
                """,
                (dl, ul, pg, lat, jit, pl, status, is_clean, rec_id),
            )
            db.commit()
            updated = dict(db.execute("SELECT * FROM measurements WHERE id = ?", (rec_id,)).fetchone())
            return json_resp({"measurement": updated})

    if method == "POST" and sub == "/program/reset":
        with _DB_LOCK:
            for tbl in ("measurements", "cleaning_logs", "alerts", "incidents", "devices", "networks"):
                db.execute(f"DELETE FROM {tbl}")
            db.commit()
        update_settings({"monitoring_active": 0})
        return json_resp(
            {
                "ok": True,
                "message": "تم مسح جميع البيانات المدخلة في البرنامج بالكامل (القياسات، الشبكات، الأجهزة، التنبيهات، والسجلات) بنجاح.",
            }
        )

    # 4. Cleaning, EDA, ML & Insights
    if method == "GET" and sub == "/clean/inspect":
        return json_resp(inspect_data_quality())

    if method == "POST" and sub == "/clean/execute":
        body = parse_json_body()
        op = str(body.get("operation") or "")
        allowed = {
            "impute_missing",
            "remove_duplicates",
            "handle_outliers",
            "normalize_types",
            "correct_invalid",
            "validate_dataset",
            "mark_cleaned",
            "clean_all",
        }
        if op not in allowed:
            return json_resp({"error": "عملية تنظيف غير صالحة."}, 400)
        res = execute_cleaning(op)
        run_isolation_forest()
        generate_forecast_and_backtest()
        return json_resp(res)

    if method == "GET" and sub == "/eda":
        return json_resp(compute_eda())

    if method == "GET" and sub == "/ml/anomalies":
        return json_resp(get_anomaly_report())

    if method == "POST" and sub == "/ml/isolation-forest":
        body = parse_json_body()
        contam = float(body["contamination"]) if "contamination" in body and body["contamination"] is not None else None
        trees = int(body["nTrees"]) if "nTrees" in body and body["nTrees"] is not None else None
        patch: Dict[str, Any] = {}
        if contam is not None:
            patch["if_contamination"] = contam
        if trees is not None:
            patch["if_trees"] = trees
        if patch:
            update_settings(patch)
        return json_resp(run_isolation_forest(contam, trees))

    if method == "GET" and sub == "/ml/forecast":
        hz_raw = qstr("horizon")
        hz = int(hz_raw) if hz_raw.isdigit() else None
        return json_resp(generate_forecast_and_backtest(hz))

    if method == "POST" and sub == "/ml/forecast":
        body = parse_json_body()
        hz = int(body["horizonHours"]) if "horizonHours" in body and body["horizonHours"] is not None else None
        if hz is not None:
            update_settings({"forecast_horizon_hours": hz})
        return json_resp(generate_forecast_and_backtest(hz))

    if method == "GET" and sub == "/ml/evaluation":
        return json_resp(generate_forecast_and_backtest()["evaluation"])

    if method == "GET" and sub == "/insights":
        return json_resp(compute_insights())

    if method == "POST" and sub == "/reanalyze":
        run_isolation_forest()
        forecast = generate_forecast_and_backtest()
        insights = compute_insights()
        online = _get_internet_status(True)
        dashboard = build_dashboard_payload(online, "24h", port)
        return json_resp(
            {
                "dashboard": dashboard,
                "forecast": forecast,
                "insights": insights,
                "message": "تمت إعادة تشغيل نماذج التحليل واكتشاف الشذوذ والتنبؤ بنجاح.",
            }
        )

    # 5. Settings, Monitoring, Backup/Restore
    if method == "GET" and sub == "/settings":
        return json_resp(get_settings())

    if method == "PUT" and sub == "/settings":
        return json_resp(update_settings(parse_json_body()))

    if method == "POST" and sub == "/monitoring/toggle":
        body = parse_json_body()
        active = 1 if body.get("active") else 0
        updated = update_settings({"monitoring_active": active})
        return json_resp({"monitoring_active": updated["monitoring_active"]})

    if method == "GET" and sub == "/backup":
        return json_resp(
            {
                "exportedAt": _now_iso(),
                "version": "1.0",
                "settings": get_settings(),
                "measurements": get_all_measurements(),
                "cleaningLogs": get_cleaning_logs(100),
            }
        )

    if method == "POST" and sub == "/restore":
        payload = parse_json_body()
        if not isinstance(payload.get("measurements"), list):
            return json_resp({"error": "ملف النسخة الاحتياطية غير صالح."}, 400)
        with _DB_LOCK:
            db.execute("DELETE FROM measurements")
            for m in payload["measurements"]:
                insert_measurement(
                    {
                        "timestamp": str(m.get("timestamp") or _now_iso()),
                        "download_speed": m.get("download_speed"),
                        "upload_speed": m.get("upload_speed"),
                        "ping": m.get("ping"),
                        "latency": m.get("latency"),
                        "jitter": m.get("jitter"),
                        "packet_loss": m.get("packet_loss", 0),
                        "network_status": str(m.get("network_status") or "جيدة"),
                        "source_type": str(m.get("source_type") or "restored_backup"),
                        "is_synthetic": int(m.get("is_synthetic") or 0),
                        "is_anomaly": int(m.get("is_anomaly") or 0),
                        "anomaly_score": float(m.get("anomaly_score") or 0),
                        "congestion_probability": float(m.get("congestion_probability") or 0),
                        "prediction": str(m.get("prediction") or "منخفض"),
                        "is_cleaned": int(m.get("is_cleaned") if m.get("is_cleaned") is not None else 1),
                        "created_at": str(m.get("created_at") or _now_iso()),
                    }
                )
        if isinstance(payload.get("settings"), dict):
            update_settings(payload["settings"])
        run_isolation_forest()
        generate_forecast_and_backtest()
        cnt = len(payload["measurements"])
        return json_resp({"restored": cnt, "message": f"تمت استعادة {cnt} سجل بنجاح."})

    # 6. Networks & Discovery
    if method == "GET" and sub == "/networks":
        with _DB_LOCK:
            nets = [dict(r) for r in db.execute("SELECT * FROM networks ORDER BY is_active DESC, id DESC").fetchall()]
        rows = get_all_measurements()
        sla_summary = []
        for n in nets:
            min_dl = float(n.get("sla_min_download") or 15)
            min_ul = float(n.get("sla_min_upload") or 4)
            max_pg = float(n.get("sla_max_ping") or 60)
            max_pl = float(n.get("sla_max_packet_loss") or 2.5)
            compliant = 0
            for r in rows:
                if (
                    float(r.get("download_speed") or 0) >= min_dl
                    and float(r.get("upload_speed") or 0) >= min_ul
                    and float(r.get("ping") or 999) <= max_pg
                    and float(r.get("packet_loss") or 0) <= max_pl
                ):
                    compliant += 1
            pct = round((compliant / len(rows)) * 100.0, 1) if rows else 100.0
            item = dict(n)
            item["url"] = str(n.get("url") or n.get("location") or "")
            item["compliancePct"] = pct
            item["violations"] = max(0, len(rows) - compliant)
            item["totalEvaluated"] = len(rows)
            sla_summary.append(item)
        return json_resp({"networks": sla_summary})

    if method == "POST" and sub == "/networks":
        body = parse_json_body()
        name = str(body.get("name") or "").strip()
        isp = str(body.get("isp") or "").strip() or "شبكة عامة"
        if not name:
            return json_resp({"error": "اسم الشبكة مطلوب للاتصال والفحص."}, 400)
        target_url = ""
        if re.fullmatch(r"[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}", name):
            ok, norm_u, _ = validate_safe_public_url(name)
            if ok and norm_u:
                target_url = norm_u
        min_dl = max(1.0, float(body.get("sla_min_download") or 15))
        min_ul = max(0.5, float(body.get("sla_min_upload") or 4))
        max_pg = max(5.0, float(body.get("sla_max_ping") or 60))
        max_pl = max(0.0, float(body.get("sla_max_packet_loss") or 2.5))

        with _DB_LOCK:
            db.execute("UPDATE networks SET is_active = 0")
            cur = db.execute(
                "INSERT INTO networks (name, location, url, isp, sla_min_download, sla_min_upload, sla_max_ping, sla_max_packet_loss, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)",
                (name, "", target_url, isp, min_dl, min_ul, max_pg, max_pl, _now_iso()),
            )
            new_id = int(cur.lastrowid)
            db.commit()

        update_settings({"monitoring_active": 1})
        scan = _run_full_scan_for_network(new_id, target_url)
        with _DB_LOCK:
            saved_net = dict(db.execute("SELECT * FROM networks WHERE id = ?", (new_id,)).fetchone())
        return json_resp({"id": new_id, "network": saved_net, "scan": scan})

    if method == "POST" and sub == "/networks/discover":
        online = _get_internet_status(True)
        with _DB_LOCK:
            saved_nets = [dict(r) for r in db.execute("SELECT * FROM networks ORDER BY is_active DESC, id DESC").fetchall()]
        saved_by_name = {str(n["name"]).strip().lower(): n for n in saved_nets}
        available: List[Dict[str, Any]] = []
        os_host = socket.gethostname()

        dns_domain = ""
        dns_servers: List[str] = []
        if os.name != "nt":
            try:
                with open("/etc/resolv.conf", "r", encoding="utf-8", errors="ignore") as f:
                    for line in f:
                        t = line.strip()
                        if t.startswith(("search ", "domain ")):
                            parts = t.split()[1:]
                            if parts and not dns_domain:
                                dns_domain = parts[0]
                        elif t.startswith("nameserver "):
                            parts = t.split()
                            if len(parts) >= 2 and parts[1] not in ("127.0.0.1", "127.0.0.53"):
                                dns_servers.append(parts[1])
            except Exception:
                pass

        # Real Wi-Fi SSID discovery (Linux nmcli/iwgetid or Windows netsh)
        if os.name == "nt":
            netsh_out = _safe_exec(["netsh", "wlan", "show", "networks", "mode=bssid"], 1.5)
            for m in re.finditer(r"^\s*SSID\s+\d+\s*:\s*(.+)$", netsh_out, re.MULTILINE):
                ssid = m.group(1).strip()
                if ssid and not any(a["name"].lower() == ssid.lower() for a in available):
                    match = saved_by_name.get(ssid.lower())
                    available.append(
                        {
                            "key": f"wifi-{ssid}",
                            "savedId": match["id"] if match else None,
                            "name": ssid,
                            "interfaceName": "Wi-Fi",
                            "ipAddress": "Wi-Fi SSID",
                            "cidr": "WPA2/3",
                            "mac": "—",
                            "connectionType": "Wi-Fi (SSID حقيقي)",
                            "isp": "شبكة لاسلكية محلية",
                            "reachable": True,
                            "isActive": (match["is_active"] == 1) if match else False,
                        }
                    )
        else:
            active_ssid = _safe_exec(["iwgetid", "-r"], 1.0)
            nmcli_out = _safe_exec(["nmcli", "-t", "-f", "IN-USE,SSID,SIGNAL,SECURITY", "dev", "wifi", "list"], 1.5)
            if nmcli_out:
                for line in nmcli_out.splitlines():
                    parts = line.split(":")
                    if len(parts) >= 2:
                        in_use = parts[0].strip() == "*"
                        ssid = parts[1].strip()
                        signal = parts[2].strip() if len(parts) > 2 else ""
                        sec = parts[3].strip() if len(parts) > 3 else "Wi-Fi"
                        if ssid and not any(a["name"].lower() == ssid.lower() for a in available):
                            match = saved_by_name.get(ssid.lower())
                            available.append(
                                {
                                    "key": f"wifi-{ssid}",
                                    "savedId": match["id"] if match else None,
                                    "name": ssid,
                                    "interfaceName": "Wi-Fi",
                                    "ipAddress": "Connected SSID" if in_use else "Nearby SSID",
                                    "cidr": sec or "WPA2/3",
                                    "mac": "—",
                                    "connectionType": "Wi-Fi (SSID حقيقي)",
                                    "isp": f"أمان: {sec}" if sec else "شبكة لاسلكية قريبة",
                                    "reachable": True,
                                    "isActive": (match["is_active"] == 1) if match else in_use,
                                    "trafficInfo": f"إشارة {signal}%" if signal else None,
                                }
                            )
            elif active_ssid:
                match = saved_by_name.get(active_ssid.lower())
                available.append(
                    {
                        "key": f"wifi-{active_ssid}",
                        "savedId": match["id"] if match else None,
                        "name": active_ssid,
                        "interfaceName": "Wi-Fi",
                        "ipAddress": "Connected SSID",
                        "cidr": "Wi-Fi",
                        "mac": "—",
                        "connectionType": "Wi-Fi (SSID حقيقي)",
                        "isp": "شبكة Wi-Fi متصلة",
                        "reachable": True,
                        "isActive": (match["is_active"] == 1) if match else True,
                    }
                )

        # Local interfaces
        for item in _discover_local_interfaces():
            iface = item["iface"]
            ip = item["ip"]
            rev = _safe_reverse_dns(ip, 0.4)
            real_name = rev or (f"{iface}.{dns_domain}" if dns_domain else f"{iface} ({os_host})")
            match = saved_by_name.get(real_name.lower())
            is_wifi = bool(re.search(r"wl|wifi|wlan|wi-fi|air", iface, re.IGNORECASE))
            available.append(
                {
                    "key": f"iface-{iface}-{ip}",
                    "savedId": match["id"] if match else None,
                    "name": real_name,
                    "interfaceName": iface,
                    "ipAddress": ip,
                    "cidr": item.get("cidr", f"{ip}/24"),
                    "mac": item.get("mac", "—"),
                    "connectionType": "Wi-Fi Interface" if is_wifi else f"Ethernet ({iface})",
                    "isp": dns_domain or os_host,
                    "reachable": True,
                    "isActive": (match["is_active"] == 1) if match else False,
                }
            )

        # Upstream DNS networks
        for ip in list(dict.fromkeys(dns_servers[:2] + ["1.1.1.1", "8.8.8.8", "9.9.9.9"])):
            ok, ms = check_tcp_port(ip, 443, 0.8)
            if not ok:
                continue
            ptr = _safe_reverse_dns(ip, 0.5)
            real_name = ptr or ip
            if any(a["ipAddress"] == ip or a["name"].lower() == real_name.lower() for a in available):
                continue
            match = saved_by_name.get(real_name.lower())
            available.append(
                {
                    "key": f"gw-{ip}",
                    "savedId": match["id"] if match else None,
                    "name": real_name,
                    "interfaceName": ip,
                    "ipAddress": ip,
                    "cidr": "Anycast Uplink",
                    "mac": "—",
                    "connectionType": "Upstream DNS Network",
                    "isp": ptr or ip,
                    "reachable": True,
                    "isActive": (match["is_active"] == 1) if match else False,
                    "latencyMs": ms,
                    "trafficInfo": f"Ping {ms} ms" if ms is not None else None,
                }
            )

        # Saved SQLite profiles
        for saved in saved_nets:
            s_name = str(saved["name"]).strip().lower()
            if not any(a["savedId"] == saved["id"] or a["name"].strip().lower() == s_name for a in available):
                available.append(
                    {
                        "key": f"saved-{saved['id']}",
                        "savedId": saved["id"],
                        "name": saved["name"],
                        "interfaceName": "Saved Profile",
                        "ipAddress": "Online" if online else "Offline",
                        "cidr": "Auto",
                        "mac": "—",
                        "connectionType": "شبكة محفوظة",
                        "isp": saved.get("isp") or saved["name"],
                        "reachable": online,
                        "isActive": saved.get("is_active") == 1,
                    }
                )

        return json_resp({"internetAvailable": online, "available": available})

    if method == "POST" and sub == "/networks/connect-scan":
        body = parse_json_body()
        req_id = int(body["id"]) if body.get("id") else None
        name = str(body.get("name") or "").strip()
        isp = str(body.get("isp") or "").strip() or "شبكة عامة"
        if not req_id and not name:
            return json_resp({"error": "اسم الشبكة مطلوب للاتصال والفحص."}, 400)

        target_id = req_id
        resolved_name = name
        with _DB_LOCK:
            if target_id:
                ex = db.execute("SELECT id, name FROM networks WHERE id = ?", (target_id,)).fetchone()
                if ex:
                    resolved_name = str(ex["name"])
                else:
                    target_id = None
            if not target_id and resolved_name:
                by_name = db.execute("SELECT id, name FROM networks WHERE LOWER(name) = LOWER(?)", (resolved_name,)).fetchone()
                if by_name:
                    target_id = int(by_name["id"])
                    resolved_name = str(by_name["name"])

        target_url = ""
        if re.fullmatch(r"[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}", resolved_name):
            ok, norm_u, _ = validate_safe_public_url(resolved_name)
            if ok and norm_u:
                target_url = norm_u

        with _DB_LOCK:
            db.execute("UPDATE networks SET is_active = 0")
            if target_id:
                db.execute("UPDATE networks SET is_active = 1 WHERE id = ?", (target_id,))
            else:
                cur = db.execute(
                    "INSERT INTO networks (name, location, url, isp, sla_min_download, sla_min_upload, sla_max_ping, sla_max_packet_loss, is_active, created_at) VALUES (?, ?, ?, ?, 15, 4, 60, 2.5, 1, ?)",
                    (resolved_name, "", target_url, isp, _now_iso()),
                )
                target_id = int(cur.lastrowid)
            db.commit()

        update_settings({"monitoring_active": 1})
        scan = _run_full_scan_for_network(target_id, target_url)
        with _DB_LOCK:
            saved_net = dict(db.execute("SELECT * FROM networks WHERE id = ?", (target_id,)).fetchone())
        return json_resp({"id": target_id, "network": saved_net, "scan": scan})

    m_net_act = re.fullmatch(r"/networks/(\d+)/activate", sub)
    if method == "POST" and m_net_act:
        nid = int(m_net_act.group(1))
        with _DB_LOCK:
            net_row = db.execute("SELECT * FROM networks WHERE id = ?", (nid,)).fetchone()
            if not net_row:
                return json_resp({"error": "الشبكة غير موجودة."}, 404)
            db.execute("UPDATE networks SET is_active = 0")
            db.execute("UPDATE networks SET is_active = 1 WHERE id = ?", (nid,))
            db.commit()
            net_name = str(net_row["name"] or "").strip()

        update_settings({"monitoring_active": 1})
        target_url = ""
        if re.fullmatch(r"[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}", net_name):
            ok, norm_u, _ = validate_safe_public_url(net_name)
            if ok and norm_u:
                target_url = norm_u
        scan = _run_full_scan_for_network(nid, target_url)
        return json_resp({"ok": True, "scan": scan})

    m_net_tog = re.fullmatch(r"/networks/(\d+)/toggle", sub)
    if method == "POST" and m_net_tog:
        nid = int(m_net_tog.group(1))
        body = parse_json_body()
        with _DB_LOCK:
            net_row = db.execute("SELECT * FROM networks WHERE id = ?", (nid,)).fetchone()
            if not net_row:
                return json_resp({"error": "الشبكة غير موجودة."}, 404)
            cur_active = int(net_row["is_active"])
            next_active = (1 if body["active"] else 0) if isinstance(body.get("active"), bool) else (0 if cur_active == 1 else 1)
            if next_active == 1:
                db.execute("UPDATE networks SET is_active = 0")
                db.execute("UPDATE networks SET is_active = 1 WHERE id = ?", (nid,))
            else:
                db.execute("UPDATE networks SET is_active = 0 WHERE id = ?", (nid,))
            db.commit()
            net_name = str(net_row["name"] or "").strip()

        update_settings({"monitoring_active": next_active})
        if next_active == 0:
            return json_resp({"ok": True, "is_active": 0, "monitoring_active": 0, "scan": None})
        target_url = ""
        if re.fullmatch(r"[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}", net_name):
            ok, norm_u, _ = validate_safe_public_url(net_name)
            if ok and norm_u:
                target_url = norm_u
        scan = _run_full_scan_for_network(nid, target_url)
        return json_resp({"ok": True, "is_active": 1, "monitoring_active": 1, "scan": scan})

    m_net_del = re.fullmatch(r"/networks/(\d+)", sub)
    if method == "DELETE" and m_net_del:
        nid = int(m_net_del.group(1))
        with _DB_LOCK:
            existing = db.execute("SELECT id, name, is_active FROM networks WHERE id = ?", (nid,)).fetchone()
            if not existing:
                return json_resp({"error": "الشبكة غير موجودة."}, 404)
            ex = dict(existing)
            db.execute("DELETE FROM networks WHERE id = ?", (nid,))
            db.commit()
            if ex["is_active"] == 1:
                rem = db.execute("SELECT id FROM networks WHERE is_active = 1 LIMIT 1").fetchone()
                if not rem:
                    update_settings({"monitoring_active": 0})
        return json_resp({"ok": True, "id": nid, "message": f"تم حذف الشبكة ({ex['name']}) بنجاح."})

    # 7. Devices & Diagnostics
    if method == "GET" and sub == "/devices":
        with _DB_LOCK:
            rows = [dict(r) for r in db.execute("SELECT * FROM devices ORDER BY id DESC").fetchall()]
        return json_resp({"devices": [_format_device_row(r) for r in rows]})

    if method == "POST" and sub == "/devices/discover":
        discovered: List[Dict[str, Any]] = []
        for item in _discover_local_interfaces():
            iface = item["iface"]
            is_cable = bool(re.search(r"eth|en|lan|cable|eno|enp", iface, re.IGNORECASE))
            discovered.append(
                {
                    "name": f"كابل شبكة ({iface})" if is_cable else f"واجهة شبكة ({iface})",
                    "ip": item["ip"],
                    "mac": item.get("mac", "02:00:00:00:00:01"),
                    "type": "Switch" if is_cable else "Router",
                    "port": port,
                }
            )
        discovered.extend(
            [
                {"name": "Localhost App Gateway", "ip": "127.0.0.1", "mac": "00:1A:2B:3C:4D:01", "type": "Server", "port": port},
                {"name": "Cloudflare Edge DNS", "ip": "1.1.1.1", "mac": "00:1A:2B:3C:4D:02", "type": "Gateway", "port": 443},
                {"name": "Google Public DNS", "ip": "8.8.8.8", "mac": "00:1A:2B:3C:4D:03", "type": "Gateway", "port": 443},
            ]
        )

        newly_added: List[Dict[str, Any]] = []
        with _DB_LOCK:
            ex_rows = [dict(r) for r in db.execute("SELECT id, ip_address FROM devices").fetchall()]
        ex_ips = {r["ip_address"]: r["id"] for r in ex_rows}

        for item in discovered:
            diag = _diagnose_device_target(item["ip"], int(item["port"]), item["type"])
            now = _now_iso()
            with _DB_LOCK:
                if item["ip"] not in ex_ips:
                    cur = db.execute(
                        """
                        INSERT INTO devices (name, device_type, ip_address, mac_address, host_target, network_name, status, latency_ms, open_ports, weaknesses, faults, solutions, source_mode, last_checked)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        (
                            item["name"],
                            item["type"],
                            item["ip"],
                            item["mac"],
                            f"{item['ip']}:{item['port']}",
                            "الكشف التلقائي للشبكة",
                            diag["status"],
                            diag["latencyMs"],
                            json.dumps(diag["openPorts"]),
                            json.dumps(diag["weaknesses"], ensure_ascii=False),
                            json.dumps(diag["faults"], ensure_ascii=False),
                            json.dumps(diag["solutions"], ensure_ascii=False),
                            "auto_cable",
                            now,
                        ),
                    )
                    db.commit()
                    row = dict(db.execute("SELECT * FROM devices WHERE id = ?", (cur.lastrowid,)).fetchone())
                    newly_added.append(_format_device_row(row))
                    ex_ips[item["ip"]] = int(cur.lastrowid)
                else:
                    db.execute(
                        "UPDATE devices SET status = ?, latency_ms = ?, open_ports = ?, weaknesses = ?, faults = ?, solutions = ?, last_checked = ? WHERE id = ?",
                        (
                            diag["status"],
                            diag["latencyMs"],
                            json.dumps(diag["openPorts"]),
                            json.dumps(diag["weaknesses"], ensure_ascii=False),
                            json.dumps(diag["faults"], ensure_ascii=False),
                            json.dumps(diag["solutions"], ensure_ascii=False),
                            now,
                            ex_ips[item["ip"]],
                        ),
                    )
                    db.commit()

        with _DB_LOCK:
            all_devs = [_format_device_row(dict(r)) for r in db.execute("SELECT * FROM devices ORDER BY id DESC").fetchall()]
        return json_resp({"addedCount": len(newly_added), "devices": all_devs})

    if method == "POST" and sub == "/devices":
        body = parse_json_body()
        raw_name = str(body.get("name") or "").strip()
        raw_ip = str(body.get("ip_address") or "").strip()
        dev_type = str(body.get("device_type") or "Router")
        src_mode = str(body.get("source_mode") or "manual")
        mac = str(body.get("mac_address") or "00:1B:44:11:3A:B7").strip()
        net_name = str(body.get("network_name") or "الشبكة العامة الرئيسية")

        if not raw_name and not raw_ip:
            return json_resp({"error": "أدخل اسم الجهاز أو عنوان IP أو وصل كابل الشبكة للكشف التلقائي."}, 400)

        resolved_ip = raw_ip
        final_name = raw_name
        if not resolved_ip and raw_name:
            if _is_blocked_metadata_host(raw_name):
                return json_resp({"error": "عنوان غير مسموح."}, 400)
            if _is_valid_ip(raw_name):
                resolved_ip = raw_name
            elif re.fullmatch(r"[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}", raw_name):
                try:
                    resolved_ip = socket.gethostbyname(raw_name)
                except Exception:
                    return json_resp({"error": f"تعذر العثور على عنوان IP للاسم ({raw_name})."}, 400)
            else:
                ifaces = _discover_local_interfaces()
                resolved_ip = ifaces[0]["ip"] if ifaces else "127.0.0.1"

        if not final_name and resolved_ip:
            final_name = f"جهاز شبكة ({resolved_ip})"

        raw_target = str(body.get("host_target") or "").strip()
        chk_host, chk_port, formatted_target = _parse_host_and_port(raw_target, resolved_ip, 443)
        if not chk_host or _is_blocked_metadata_host(resolved_ip) or _is_blocked_metadata_host(chk_host):
            return json_resp({"error": "بيانات الجهاز أو عنوان IP غير صالح."}, 400)

        diag = _diagnose_device_target(chk_host, chk_port, dev_type)
        now = _now_iso()
        with _DB_LOCK:
            cur = db.execute(
                """
                INSERT INTO devices (name, device_type, ip_address, mac_address, host_target, network_name, status, latency_ms, open_ports, weaknesses, faults, solutions, source_mode, last_checked)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    final_name,
                    dev_type,
                    resolved_ip,
                    mac,
                    formatted_target,
                    net_name,
                    diag["status"],
                    diag["latencyMs"],
                    json.dumps(diag["openPorts"]),
                    json.dumps(diag["weaknesses"], ensure_ascii=False),
                    json.dumps(diag["faults"], ensure_ascii=False),
                    json.dumps(diag["solutions"], ensure_ascii=False),
                    src_mode,
                    now,
                ),
            )
            db.commit()
            did = int(cur.lastrowid)
            inserted = dict(db.execute("SELECT * FROM devices WHERE id = ?", (did,)).fetchone())
        return json_resp({"id": did, "device": _format_device_row(inserted)})

    m_dev_chk = re.fullmatch(r"/devices/(\d+)/check", sub)
    if method == "POST" and m_dev_chk:
        did = int(m_dev_chk.group(1))
        with _DB_LOCK:
            dev = db.execute("SELECT * FROM devices WHERE id = ?", (did,)).fetchone()
            if not dev:
                return json_resp({"error": "الجهاز غير موجود."}, 404)
            dev_d = dict(dev)

        chk_host, chk_port, _ = _parse_host_and_port(dev_d.get("host_target") or "", dev_d["ip_address"], 80)
        if not chk_host or _is_blocked_metadata_host(chk_host):
            return json_resp({"error": "الهدف محظور أو غير صالح."}, 400)

        diag = _diagnose_device_target(chk_host, chk_port, dev_d.get("device_type") or "Device")
        now = _now_iso()
        with _DB_LOCK:
            db.execute(
                "UPDATE devices SET status = ?, latency_ms = ?, open_ports = ?, weaknesses = ?, faults = ?, solutions = ?, last_checked = ? WHERE id = ?",
                (
                    diag["status"],
                    diag["latencyMs"],
                    json.dumps(diag["openPorts"]),
                    json.dumps(diag["weaknesses"], ensure_ascii=False),
                    json.dumps(diag["faults"], ensure_ascii=False),
                    json.dumps(diag["solutions"], ensure_ascii=False),
                    now,
                    did,
                ),
            )
            db.commit()
            updated = dict(db.execute("SELECT * FROM devices WHERE id = ?", (did,)).fetchone())
        return json_resp({"device": _format_device_row(updated)})

    # 8. Alerts & Incidents
    if method == "GET" and sub == "/alerts":
        settings = get_settings()
        rows = get_all_measurements(100)
        computed: List[Dict[str, Any]] = []
        for r in rows:
            rid = int(r["id"])
            pg = r.get("ping")
            dl = r.get("download_speed")
            pl = r.get("packet_loss")
            if pg is not None and float(pg) >= settings["ping_critical"]:
                computed.append(
                    {
                        "id": rid * 10 + 1,
                        "timestamp": r["timestamp"],
                        "alert_type": "High Ping Critical",
                        "severity": "critical",
                        "message": f"تجاوز زمن الاستجابة Ping الحد الحرج ({settings['ping_critical']} ms)",
                        "metric_value": f"{pg} ms",
                        "acknowledged": 0,
                    }
                )
            elif pg is not None and float(pg) >= settings["ping_warning"]:
                computed.append(
                    {
                        "id": rid * 10 + 2,
                        "timestamp": r["timestamp"],
                        "alert_type": "High Ping Warning",
                        "severity": "warning",
                        "message": f"ارتفاع زمن الاستجابة عن الحد التحذيري ({settings['ping_warning']} ms)",
                        "metric_value": f"{pg} ms",
                        "acknowledged": 0,
                    }
                )
            if dl is not None and float(dl) < settings["download_min"]:
                computed.append(
                    {
                        "id": rid * 10 + 3,
                        "timestamp": r["timestamp"],
                        "alert_type": "Low Download Speed",
                        "severity": "warning",
                        "message": f"انخفاض سرعة التحميل دون الحد الأدنى ({settings['download_min']} Mbps)",
                        "metric_value": f"{dl} Mbps",
                        "acknowledged": 0,
                    }
                )
            if pl is not None and float(pl) > settings["packet_loss_max"]:
                computed.append(
                    {
                        "id": rid * 10 + 4,
                        "timestamp": r["timestamp"],
                        "alert_type": "Packet Loss",
                        "severity": "critical",
                        "message": f"فقدان حزم أعلى من الحد المسموح ({settings['packet_loss_max']}%)",
                        "metric_value": f"{pl}%",
                        "acknowledged": 0,
                    }
                )
            if r.get("is_anomaly") == 1:
                sc = float(r.get("anomaly_score") or 0)
                computed.append(
                    {
                        "id": rid * 10 + 5,
                        "timestamp": r["timestamp"],
                        "alert_type": "ML Anomaly Detected",
                        "severity": "critical",
                        "message": "رصد نموذج Isolation Forest سلوكًا شاذًا في قياس الشبكة",
                        "metric_value": f"Score: {sc:.3f}",
                        "acknowledged": 0,
                    }
                )

        with _DB_LOCK:
            incidents = [dict(r) for r in db.execute("SELECT * FROM incidents ORDER BY id DESC").fetchall()]
        return json_resp({"alerts": computed[:40], "incidents": incidents})

    if method == "POST" and sub == "/incidents":
        body = parse_json_body()
        title = str(body.get("title") or "").strip()
        if not title:
            return json_resp({"error": "عنوان الحادثة مطلوب."}, 400)
        with _DB_LOCK:
            cur = db.execute(
                "INSERT INTO incidents (title, network_name, device_name, severity, cause, status, resolution, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    title,
                    str(body.get("network_name") or "شبكة الفرع الرئيسي"),
                    str(body.get("device_name") or "Gateway"),
                    str(body.get("severity") or "متوسط"),
                    str(body.get("cause") or "").strip(),
                    "مفتوحة",
                    "",
                    _now_iso(),
                ),
            )
            db.commit()
            return json_resp({"id": int(cur.lastrowid)})

    m_inc = re.fullmatch(r"/incidents/(\d+)", sub)
    if method == "PATCH" and m_inc:
        iid = int(m_inc.group(1))
        body = parse_json_body()
        with _DB_LOCK:
            db.execute(
                "UPDATE incidents SET status = ?, resolution = ? WHERE id = ?",
                (str(body.get("status") or "قيد المعالجة"), str(body.get("resolution") or ""), iid),
            )
            db.commit()
        return json_resp({"ok": True})

    return json_resp({"error": f"المسار غير موجود: {method} {path}"}, 404)


def _serve_static(req_path: str, dist_dir: Path) -> Tuple[int, Dict[str, str], bytes]:
    clean_rel = unquote(req_path).lstrip("/")
    target = (dist_dir / clean_rel).resolve() if clean_rel else (dist_dir / "index.html").resolve()
    try:
        target.relative_to(dist_dir.resolve())
    except ValueError:
        return 403, {"Content-Type": "text/plain; charset=utf-8"}, b"Forbidden"

    if not target.is_file():
        # SPA fallback to dist/index.html for non-file routes
        index_file = (dist_dir / "index.html").resolve()
        if not index_file.is_file():
            return (
                404,
                {"Content-Type": "text/plain; charset=utf-8"},
                b"Frontend bundle (dist/index.html) not found. Run 'npm run build' first.",
            )
        target = index_file

    ctype, _ = mimetypes.guess_type(str(target))
    if not ctype:
        ctype = "application/octet-stream"
    if ctype.startswith("text/") or ctype in ("application/javascript", "application/json", "image/svg+xml"):
        ctype = f"{ctype}; charset=utf-8"
    return 200, {"Content-Type": ctype, "Cache-Control": "no-cache" if target.name == "index.html" else "public, max-age=86400"}, target.read_bytes()


class AppHTTPRequestHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_port: int = 8000
    dist_dir: Path = get_dist_dir()

    def log_message(self, format: str, *args: Any) -> None:
        # Keep stdout clean for desktop / background server execution
        pass

    def _dispatch(self, method: str) -> None:
        parsed = urlparse(self.path)
        query = parse_qs(parsed.query)
        length = int(self.headers.get("Content-Length") or "0")
        body = self.rfile.read(length) if length > 0 else b""

        if parsed.path.startswith("/api/"):
            try:
                status, headers, payload = handle_api_request(method, parsed.path, query, body, self.server_port)
            except Exception as exc:
                status = 500
                headers = {"Content-Type": "application/json; charset=utf-8"}
                payload = json.dumps({"error": f"خطأ داخلي في الخادم: {exc}"}, ensure_ascii=False).encode("utf-8")
        else:
            status, headers, payload = _serve_static(parsed.path, self.dist_dir)

        self.send_response(status)
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("Connection", "close")
        for k, v in headers.items():
            self.send_header(k, v)
        self.end_headers()
        if method != "HEAD":
            self.wfile.write(payload)

    def do_GET(self) -> None:
        self._dispatch("GET")

    def do_HEAD(self) -> None:
        self._dispatch("HEAD")

    def do_POST(self) -> None:
        self._dispatch("POST")

    def do_PUT(self) -> None:
        self._dispatch("PUT")

    def do_PATCH(self) -> None:
        self._dispatch("PATCH")

    def do_DELETE(self) -> None:
        self._dispatch("DELETE")

    def do_OPTIONS(self) -> None:
        self.send_response(HTTPStatus.NO_CONTENT)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET,POST,PUT,PATCH,DELETE,OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, X-File-Name")
        self.send_header("Content-Length", "0")
        self.end_headers()


def create_http_server(host: str = "127.0.0.1", port: int = 8000, dist_dir: Optional[Path] = None) -> ThreadingHTTPServer:
    resolved_dist = dist_dir or get_dist_dir()

    class BoundHandler(AppHTTPRequestHandler):
        server_port = port
        dist_dir = resolved_dist

    server = ThreadingHTTPServer((host, port), BoundHandler)
    actual_port = server.server_address[1]
    BoundHandler.server_port = actual_port
    return server


def main() -> None:
    parser = argparse.ArgumentParser(description="Smart Network Quality Monitor - Python Server")
    parser.add_argument("--host", default=os.environ.get("HOST", "127.0.0.1"))
    parser.add_argument("--port", type=int, default=int(os.environ.get("PORT", "8000")))
    args = parser.parse_args()

    srv = create_http_server(args.host, args.port)
    actual_port = srv.server_address[1]
    print(f"[Python Backend] Smart Network Monitor listening on http://{args.host}:{actual_port}", flush=True)
    print(f"[Python Backend] SQLite Database: {get_database_path()}", flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        srv.server_close()


if __name__ == "__main__":
    main()

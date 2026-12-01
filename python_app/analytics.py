import math
import random
import statistics
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple

from .db import (
    _DB_LOCK,
    compute_congestion_probability,
    compute_network_status,
    db,
    get_all_measurements,
    get_cleaning_logs,
    get_settings,
    insert_cleaning_log,
    predict_label,
)

DAY_NAMES_AR = ["الأحد", "الإثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"]
MIN_MODEL_ROWS = 20


def _iso_parse(ts: str) -> datetime:
    try:
        s = ts.replace("Z", "+00:00") if ts.endswith("Z") else ts
        dt = datetime.fromisoformat(s)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc)
    except Exception:
        return datetime.now(timezone.utc)


def _mean(vals: List[float]) -> float:
    return sum(vals) / len(vals) if vals else 0.0


def _median(vals: List[float]) -> float:
    return float(statistics.median(vals)) if vals else 0.0


def _quantile(sorted_vals: List[float], q: float) -> float:
    if not sorted_vals:
        return 0.0
    pos = (len(sorted_vals) - 1) * q
    lo = int(math.floor(pos))
    hi = min(len(sorted_vals) - 1, lo + 1)
    frac = pos - lo
    return sorted_vals[lo] * (1.0 - frac) + sorted_vals[hi] * frac


def _std(vals: List[float]) -> float:
    if len(vals) < 2:
        return 0.0
    m = _mean(vals)
    return math.sqrt(sum((v - m) ** 2 for v in vals) / len(vals))


def _pearson(xs: List[float], ys: List[float]) -> float:
    n = min(len(xs), len(ys))
    if n < 2:
        return 0.0
    mx, my = _mean(xs[:n]), _mean(ys[:n])
    num = sum((xs[i] - mx) * (ys[i] - my) for i in range(n))
    den = math.sqrt(sum((xs[i] - mx) ** 2 for i in range(n)) * sum((ys[i] - my) ** 2 for i in range(n)))
    return round(num / den, 3) if den > 1e-9 else 0.0


def _iqr_bounds(vals: List[float]) -> Tuple[float, float]:
    if len(vals) < 4:
        return -1e18, 1e18
    s = sorted(vals)
    q1, q3 = _quantile(s, 0.25), _quantile(s, 0.75)
    iqr = max(1e-3, q3 - q1)
    return q1 - 1.5 * iqr, q3 + 1.5 * iqr


def _row_complete(r: Dict[str, Any]) -> bool:
    dl, ul, pg, lat, jit, pl = (
        r.get("download_speed"),
        r.get("upload_speed"),
        r.get("ping"),
        r.get("latency"),
        r.get("jitter"),
        r.get("packet_loss"),
    )
    return (
        dl is not None and dl > 0
        and ul is not None and ul >= 0
        and pg is not None and pg > 0
        and lat is not None and lat >= pg
        and jit is not None and jit >= 0
        and pl is not None and 0.0 <= pl <= 100.0
    )


def _detect_quality(rows: List[Dict[str, Any]]) -> Dict[str, Any]:
    missing_dl = sum(1 for r in rows if r.get("download_speed") is None)
    missing_ul = sum(1 for r in rows if r.get("upload_speed") is None)
    missing_pg = sum(1 for r in rows if r.get("ping") is None)
    missing_lat = sum(1 for r in rows if r.get("latency") is None)
    missing_jit = sum(1 for r in rows if r.get("jitter") is None)
    missing_pl = sum(1 for r in rows if r.get("packet_loss") is None)
    missing_total = missing_dl + missing_ul + missing_pg + missing_lat + missing_jit + missing_pl

    seen = set()
    duplicate_count = 0
    for r in rows:
        key = (
            r.get("timestamp"),
            r.get("download_speed"),
            r.get("upload_speed"),
            r.get("ping"),
            r.get("latency"),
        )
        if key in seen:
            duplicate_count += 1
        else:
            seen.add(key)

    dl_bounds = _iqr_bounds([r["download_speed"] for r in rows if r.get("download_speed") is not None and r["download_speed"] > 0])
    pg_bounds = _iqr_bounds([r["ping"] for r in rows if r.get("ping") is not None and r["ping"] > 0])
    lat_bounds = _iqr_bounds([r["latency"] for r in rows if r.get("latency") is not None and r["latency"] > 0])

    outlier_ids: List[int] = []
    impossible_count = 0
    invalid_type_count = 0

    for r in rows:
        dl, ul, pg, lat, jit, pl = (
            r.get("download_speed"),
            r.get("upload_speed"),
            r.get("ping"),
            r.get("latency"),
            r.get("jitter"),
            r.get("packet_loss"),
        )
        if (
            (dl is not None and dl <= 0)
            or (ul is not None and ul < 0)
            or (pg is not None and pg <= 0)
            or (lat is not None and lat <= 0)
            or (jit is not None and jit < 0)
            or (pl is not None and (pl < 0 or pl > 100))
            or (pg is not None and lat is not None and lat < pg)
        ):
            impossible_count += 1

        try:
            _iso_parse(str(r.get("timestamp", "")))
        except Exception:
            invalid_type_count += 1

        is_out = False
        if dl is not None and (dl < dl_bounds[0] or dl > dl_bounds[1]):
            is_out = True
        if pg is not None and (pg < pg_bounds[0] or pg > pg_bounds[1]):
            is_out = True
        if lat is not None and (lat < lat_bounds[0] or lat > lat_bounds[1]):
            is_out = True
        if is_out:
            outlier_ids.append(int(r["id"]))

    return {
        "missingValues": {
            "total": missing_total,
            "download_speed": missing_dl,
            "upload_speed": missing_ul,
            "ping": missing_pg,
            "latency": missing_lat,
            "jitter": missing_jit,
            "packet_loss": missing_pl,
        },
        "duplicateCount": duplicate_count,
        "outlierIds": outlier_ids,
        "outlierCount": len(outlier_ids),
        "invalidTypeCount": invalid_type_count,
        "impossibleValueCount": impossible_count,
    }


def inspect_data_quality() -> Dict[str, Any]:
    rows = get_all_measurements()
    q = _detect_quality(rows)
    cleaned_rows = sum(1 for r in rows if r.get("is_cleaned") == 1)
    source_breakdown: Dict[str, int] = {}
    for r in rows:
        st = str(r.get("source_type", "unknown"))
        source_breakdown[st] = source_breakdown.get(st, 0) + 1

    sorted_rows = sorted(rows, key=lambda x: str(x.get("timestamp", "")))
    start_ts = sorted_rows[0]["timestamp"] if sorted_rows else None
    end_ts = sorted_rows[-1]["timestamp"] if sorted_rows else None
    duration_h = 0.0
    if start_ts and end_ts:
        duration_h = round(max(0.0, (_iso_parse(end_ts) - _iso_parse(start_ts)).total_seconds() / 3600.0), 1)

    return {
        "totalRows": len(rows),
        "cleanedRows": cleaned_rows,
        "uncleanedRows": len(rows) - cleaned_rows,
        "missingValues": q["missingValues"],
        "duplicateCount": q["duplicateCount"],
        "outlierCount": q["outlierCount"],
        "outlierIds": q["outlierIds"],
        "invalidTypeCount": q["invalidTypeCount"],
        "impossibleValueCount": q["impossibleValueCount"],
        "datasetValidated": (
            len(rows) > 0
            and q["missingValues"]["total"] == 0
            and q["duplicateCount"] == 0
            and q["impossibleValueCount"] == 0
            and cleaned_rows == len(rows)
        ),
        "timeRange": {"start": start_ts, "end": end_ts, "durationHours": duration_h},
        "sourceBreakdown": source_breakdown,
        "logs": get_cleaning_logs(30),
    }


def _snapshot(report: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "totalRows": report["totalRows"],
        "cleanedRows": report["cleanedRows"],
        "missingTotal": report["missingValues"]["total"],
        "duplicateCount": report["duplicateCount"],
        "outlierCount": report["outlierCount"],
        "invalidCount": report["invalidTypeCount"],
        "impossibleCount": report["impossibleValueCount"],
    }


def execute_cleaning(operation: str) -> Dict[str, Any]:
    before_report = inspect_data_quality()
    before_snap = _snapshot(before_report)
    changes = {
        "imputed": 0,
        "duplicatesRemoved": 0,
        "outliersHandled": 0,
        "typesNormalized": 0,
        "invalidCorrected": 0,
        "markedCleaned": 0,
    }
    settings = get_settings()

    with _DB_LOCK:
        rows = get_all_measurements()

        if operation in ("remove_duplicates", "clean_all"):
            seen = set()
            dup_ids: List[int] = []
            for r in sorted(rows, key=lambda x: x["id"]):
                key = (r["timestamp"], r["download_speed"], r["upload_speed"], r["ping"], r["latency"])
                if key in seen:
                    dup_ids.append(r["id"])
                else:
                    seen.add(key)
            for did in dup_ids:
                db.execute("DELETE FROM measurements WHERE id = ?", (did,))
            changes["duplicatesRemoved"] = len(dup_ids)
            if dup_ids:
                insert_cleaning_log("remove_duplicates", len(dup_ids), f"إزالة {len(dup_ids)} سجل مكرر.")

        rows = get_all_measurements()
        if operation in ("correct_invalid", "clean_all"):
            med_dl = max(5.0, _median([r["download_speed"] for r in rows if r["download_speed"] is not None and r["download_speed"] > 0]) or 25.0)
            med_ul = max(1.0, _median([r["upload_speed"] for r in rows if r["upload_speed"] is not None and r["upload_speed"] >= 0]) or 8.0)
            med_pg = max(5.0, _median([r["ping"] for r in rows if r["ping"] is not None and r["ping"] > 0]) or 35.0)
            fixed = 0
            for r in rows:
                dl, ul, pg, lat, jit, pl = r["download_speed"], r["upload_speed"], r["ping"], r["latency"], r["jitter"], r["packet_loss"]
                dirty = False
                if dl is not None and dl <= 0:
                    dl = round(med_dl, 2); dirty = True
                if ul is not None and ul < 0:
                    ul = round(med_ul, 2); dirty = True
                if pg is not None and pg <= 0:
                    pg = round(med_pg, 2); dirty = True
                if lat is not None and (lat <= 0 or (pg is not None and lat < pg)):
                    lat = round((pg or med_pg) + 8.0, 2); dirty = True
                if jit is not None and jit < 0:
                    jit = round(max(0.5, (lat or (pg or med_pg) + 8.0) - (pg or med_pg)), 2); dirty = True
                if pl is not None and (pl < 0 or pl > 100):
                    pl = max(0.0, min(100.0, pl)); dirty = True
                if dirty:
                    cong = compute_congestion_probability(dl, ul, pg, lat, pl)
                    st = compute_network_status(dl, pg, pl, settings)
                    complete = _row_complete({"download_speed": dl, "upload_speed": ul, "ping": pg, "latency": lat, "jitter": jit, "packet_loss": pl})
                    db.execute(
                        "UPDATE measurements SET download_speed=?, upload_speed=?, ping=?, latency=?, jitter=?, packet_loss=?, network_status=?, congestion_probability=?, prediction=?, is_cleaned=? WHERE id=?",
                        (dl, ul, pg, lat, jit, pl, st, cong, predict_label(cong), 1 if complete else 0, r["id"]),
                    )
                    fixed += 1
            changes["invalidCorrected"] = fixed
            if fixed:
                insert_cleaning_log("correct_invalid", fixed, f"تصحيح {fixed} قيمة سالبة أو مستحيلة.")

        rows = get_all_measurements()
        if operation in ("impute_missing", "clean_all"):
            med_dl = round(_median([r["download_speed"] for r in rows if r["download_speed"] is not None and r["download_speed"] > 0]) or 25.0, 2)
            med_ul = round(_median([r["upload_speed"] for r in rows if r["upload_speed"] is not None and r["upload_speed"] >= 0]) or 8.0, 2)
            med_pg = round(_median([r["ping"] for r in rows if r["ping"] is not None and r["ping"] > 0]) or 38.0, 2)
            med_lat = round(_median([r["latency"] for r in rows if r["latency"] is not None and r["latency"] > 0]) or med_pg + 10.0, 2)
            med_jit = round(_median([r["jitter"] for r in rows if r["jitter"] is not None and r["jitter"] >= 0]) or 4.0, 2)
            med_pl = round(_median([r["packet_loss"] for r in rows if r["packet_loss"] is not None and 0 <= r["packet_loss"] <= 100]) or 0.3, 2)
            imp = 0
            for r in rows:
                dl, ul, pg, lat, jit, pl = r["download_speed"], r["upload_speed"], r["ping"], r["latency"], r["jitter"], r["packet_loss"]
                if None in (dl, ul, pg, lat, jit, pl):
                    dl = dl if dl is not None else med_dl
                    ul = ul if ul is not None else med_ul
                    pg = pg if pg is not None else med_pg
                    lat = lat if lat is not None else max(pg + 2.0, med_lat)
                    jit = jit if jit is not None else (round(lat - pg, 2) if lat - pg > 0 else med_jit)
                    pl = pl if pl is not None else med_pl
                    cong = compute_congestion_probability(dl, ul, pg, lat, pl)
                    st = compute_network_status(dl, pg, pl, settings)
                    db.execute(
                        "UPDATE measurements SET download_speed=?, upload_speed=?, ping=?, latency=?, jitter=?, packet_loss=?, network_status=?, congestion_probability=?, prediction=?, is_cleaned=1 WHERE id=?",
                        (dl, ul, pg, lat, jit, pl, st, cong, predict_label(cong), r["id"]),
                    )
                    imp += 1
            changes["imputed"] = imp
            if imp:
                insert_cleaning_log("impute_missing", imp, f"تعويض القيم المفقودة بالوسيط في {imp} سجل.")

        rows = get_all_measurements()
        if operation in ("handle_outliers", "clean_all"):
            dl_b = _iqr_bounds([r["download_speed"] for r in rows if r["download_speed"] is not None])
            pg_b = _iqr_bounds([r["ping"] for r in rows if r["ping"] is not None])
            lat_b = _iqr_bounds([r["latency"] for r in rows if r["latency"] is not None])
            handled = 0
            for r in rows:
                dl, pg, lat = r["download_speed"], r["ping"], r["latency"]
                ch = False
                if dl is not None:
                    clamped = round(max(max(0.5, dl_b[0]), min(dl_b[1], dl)), 2)
                    if clamped != dl:
                        dl = clamped; ch = True
                if pg is not None:
                    clamped = round(max(max(2.0, pg_b[0]), min(pg_b[1], pg)), 2)
                    if clamped != pg:
                        pg = clamped; ch = True
                if lat is not None:
                    clamped = round(max(max(pg or 2.0, lat_b[0]), min(lat_b[1], lat)), 2)
                    if clamped != lat:
                        lat = clamped; ch = True
                if ch:
                    cong = compute_congestion_probability(dl, r["upload_speed"], pg, lat, r["packet_loss"])
                    st = compute_network_status(dl, pg, r["packet_loss"], settings)
                    complete = _row_complete({"download_speed": dl, "upload_speed": r["upload_speed"], "ping": pg, "latency": lat, "jitter": r["jitter"], "packet_loss": r["packet_loss"]})
                    db.execute(
                        "UPDATE measurements SET download_speed=?, ping=?, latency=?, network_status=?, congestion_probability=?, prediction=?, is_cleaned=? WHERE id=?",
                        (dl, pg, lat, st, cong, predict_label(cong), 1 if complete else 0, r["id"]),
                    )
                    handled += 1
            changes["outliersHandled"] = handled
            if handled:
                insert_cleaning_log("handle_outliers", handled, f"ضبط {handled} قيمة متطرفة باستخدام IQR Winsorization.")

        rows = get_all_measurements()
        if operation in ("normalize_types", "clean_all"):
            norm_cnt = 0
            for r in rows:
                dl = round(float(r["download_speed"]), 2) if r["download_speed"] is not None else None
                ul = round(float(r["upload_speed"]), 2) if r["upload_speed"] is not None else None
                pg = round(float(r["ping"]), 2) if r["ping"] is not None else None
                lat = round(float(r["latency"]), 2) if r["latency"] is not None else None
                jit = round(float(r["jitter"]), 2) if r["jitter"] is not None else None
                pl = round(float(r["packet_loss"]), 2) if r["packet_loss"] is not None else None
                complete = _row_complete({"download_speed": dl, "upload_speed": ul, "ping": pg, "latency": lat, "jitter": jit, "packet_loss": pl})
                db.execute(
                    "UPDATE measurements SET download_speed=?, upload_speed=?, ping=?, latency=?, jitter=?, packet_loss=?, is_cleaned=? WHERE id=?",
                    (dl, ul, pg, lat, jit, pl, 1 if complete else 0, r["id"]),
                )
                norm_cnt += 1
            changes["typesNormalized"] = norm_cnt
            insert_cleaning_log("normalize_types", norm_cnt, "توحيد الصيغ والأنواع الرقمية والتواريخ ISO.")

        if operation in ("validate_dataset", "mark_cleaned", "clean_all"):
            rows = get_all_measurements()
            marked = 0
            for r in rows:
                if _row_complete(r) and r.get("is_cleaned") != 1:
                    db.execute("UPDATE measurements SET is_cleaned = 1 WHERE id = ?", (r["id"],))
                    marked += 1
            changes["markedCleaned"] = marked
            insert_cleaning_log("validate_dataset", marked, f"التحقق النهائي واعتماد {len(rows)} سجل جاهز للتحليل.")

        db.commit()

    after_report = inspect_data_quality()
    after_snap = _snapshot(after_report)
    summary_text = f"اكتملت عملية التنظيف ({operation}): السجلات النظيفة {after_snap['cleanedRows']}/{after_snap['totalRows']}، المفقود {after_snap['missingTotal']}، المكرر {after_snap['duplicateCount']}."
    return {
        "before": before_snap,
        "after": after_snap,
        "changes": changes,
        "summaryText": summary_text,
        "report": after_report,
    }


def compute_eda() -> Dict[str, Any]:
    all_rows = get_all_measurements()
    clean_rows = [r for r in all_rows if r.get("is_cleaned") == 1]
    rows = clean_rows if clean_rows else all_rows

    metric_defs = [
        ("download_speed", "سرعة التحميل (Download)", "Mbps"),
        ("upload_speed", "سرعة الرفع (Upload)", "Mbps"),
        ("ping", "زمن الاستجابة (Ping)", "ms"),
        ("latency", "التأخير (Latency)", "ms"),
        ("jitter", "التذبذب (Jitter)", "ms"),
        ("packet_loss", "فقدان الحزم (Packet Loss)", "%"),
    ]
    stats = []
    for key, label, unit in metric_defs:
        vals = sorted(float(r[key]) for r in rows if r.get(key) is not None)
        if not vals:
            stats.append({"metric": key, "label": label, "unit": unit, "count": 0, "mean": 0, "median": 0, "min": 0, "max": 0, "stdDev": 0, "variance": 0, "p25": 0, "p75": 0, "p90": 0, "p95": 0})
            continue
        sd = _std(vals)
        stats.append({
            "metric": key,
            "label": label,
            "unit": unit,
            "count": len(vals),
            "mean": round(_mean(vals), 2),
            "median": round(_median(vals), 2),
            "min": round(vals[0], 2),
            "max": round(vals[-1], 2),
            "stdDev": round(sd, 2),
            "variance": round(sd * sd, 2),
            "p25": round(_quantile(vals, 0.25), 2),
            "p75": round(_quantile(vals, 0.75), 2),
            "p90": round(_quantile(vals, 0.90), 2),
            "p95": round(_quantile(vals, 0.95), 2),
        })

    hourly_map: List[List[Dict[str, Any]]] = [[] for _ in range(24)]
    daily_map: List[List[Dict[str, Any]]] = [[] for _ in range(7)]
    for r in rows:
        dt = _iso_parse(r["timestamp"])
        hourly_map[dt.hour].append(r)
        py_day = dt.weekday()  # Mon=0..Sun=6 -> Sun=0..Sat=6
        js_day = (py_day + 1) % 7
        daily_map[js_day].append(r)

    hourly = []
    for h in range(24):
        grp = hourly_map[h]
        label = f"{12 if h % 12 == 0 else h % 12}:00 {'AM' if h < 12 else 'PM'}"
        if not grp:
            hourly.append({"hour": h, "label": label, "count": 0, "avgDownload": 0, "avgUpload": 0, "avgPing": 0, "avgLatency": 0, "avgJitter": 0, "avgPacketLoss": 0, "avgCongestion": 0, "classification": "وقت مقبول"})
            continue
        avg_cong = round(_mean([float(x.get("congestion_probability") or 0) for x in grp]), 1)
        cls = "أفضل وقت" if avg_cong < 30 else "وقت مقبول" if avg_cong < 50 else "وقت مزدحم" if avg_cong < 70 else "وقت اختناق"
        hourly.append({
            "hour": h,
            "label": label,
            "count": len(grp),
            "avgDownload": round(_mean([float(x.get("download_speed") or 0) for x in grp]), 2),
            "avgUpload": round(_mean([float(x.get("upload_speed") or 0) for x in grp]), 2),
            "avgPing": round(_mean([float(x.get("ping") or 0) for x in grp]), 1),
            "avgLatency": round(_mean([float(x.get("latency") or 0) for x in grp]), 1),
            "avgJitter": round(_mean([float(x.get("jitter") or 0) for x in grp]), 2),
            "avgPacketLoss": round(_mean([float(x.get("packet_loss") or 0) for x in grp]), 2),
            "avgCongestion": avg_cong,
            "classification": cls,
        })

    daily = []
    for d in range(7):
        grp = daily_map[d]
        daily.append({
            "dayIndex": d,
            "dayName": DAY_NAMES_AR[d],
            "count": len(grp),
            "avgDownload": round(_mean([float(x.get("download_speed") or 0) for x in grp]), 2),
            "avgUpload": round(_mean([float(x.get("upload_speed") or 0) for x in grp]), 2),
            "avgPing": round(_mean([float(x.get("ping") or 0) for x in grp]), 1),
            "avgCongestion": round(_mean([float(x.get("congestion_probability") or 0) for x in grp]), 1),
        })

    corr_keys = ["download_speed", "upload_speed", "ping", "latency", "jitter", "packet_loss"]
    corr_labels = ["Download", "Upload", "Ping", "Latency", "Jitter", "Loss"]
    vecs = {k: [float(r.get(k) or 0) for r in rows] for k in corr_keys}
    corr_matrix = [[_pearson(vecs[k1], vecs[k2]) if k1 != k2 else 1.0 for k2 in corr_keys] for k1 in corr_keys]

    dl_bins_def = [("0-10", 0, 10), ("10-20", 10, 20), ("20-35", 20, 35), ("35-60", 35, 60), ("60+", 60, 1e9)]
    pg_bins_def = [("0-25ms", 0, 25), ("25-50ms", 25, 50), ("50-80ms", 50, 80), ("80-120ms", 80, 120), ("120ms+", 120, 1e9)]
    pl_bins_def = [("0-0.5%", 0, 0.5), ("0.5-1.5%", 0.5, 1.5), ("1.5-3%", 1.5, 3), ("3%+", 3, 1e9)]

    def make_bins(key: str, defs):
        return [{"range": lbl, "count": sum(1 for r in rows if r.get(key) is not None and lo <= float(r[key]) < hi)} for lbl, lo, hi in defs]

    ordered = sorted(rows, key=lambda x: str(x["timestamp"]))
    n = len(ordered)
    def slope(key: str) -> float:
        if n < 3:
            return 0.0
        xs = list(range(n))
        ys = [float(r.get(key) or 0) for r in ordered]
        mx, my = _mean(xs), _mean(ys)
        den = sum((x - mx) ** 2 for x in xs)
        return round(sum((xs[i] - mx) * (ys[i] - my) for i in range(n)) / den, 4) if den > 1e-9 else 0.0

    dl_s = slope("download_speed")
    pg_s = slope("ping")
    cg_s = slope("congestion_probability")
    active_hours = sorted([h for h in hourly if h["count"] > 0], key=lambda x: x["avgCongestion"], reverse=True)

    return {
        "totalAnalyzed": len(all_rows),
        "cleanedUsed": len(clean_rows),
        "stats": stats,
        "hourly": hourly,
        "daily": daily,
        "correlation": {"labels": corr_labels, "keys": corr_keys, "matrix": corr_matrix},
        "distribution": {
            "downloadBins": make_bins("download_speed", dl_bins_def),
            "pingBins": make_bins("ping", pg_bins_def),
            "packetLossBins": make_bins("packet_loss", pl_bins_def),
        },
        "trendAnalysis": {
            "downloadSlope": dl_s,
            "pingSlope": pg_s,
            "congestionSlope": cg_s,
            "downloadTrendLabel": "تحسن تدريجي في السرعة" if dl_s > 0.05 else "تراجع تدريجي في السرعة" if dl_s < -0.05 else "اتجاه مستقر",
            "pingTrendLabel": "ارتفاع تدريجي في Ping" if pg_s > 0.05 else "انخفاض تحسني في Ping" if pg_s < -0.05 else "زمن استجابة مستقر",
            "congestionTrendLabel": "تزايد ضغط الشبكة" if cg_s > 0.05 else "تراجع احتمالية الاختناق" if cg_s < -0.05 else "حمل مستقر",
            "peakHours": [{"hour": h["hour"], "label": h["label"], "avgCongestion": h["avgCongestion"], "avgDownload": h["avgDownload"], "avgPing": h["avgPing"]} for h in active_hours[:3]],
        },
    }


def _c_factor(n: int) -> float:
    if n <= 1:
        return 0.0
    if n == 2:
        return 1.0
    return 2.0 * (math.log(n - 1) + 0.5772156649) - (2.0 * (n - 1)) / n


def _build_iso_tree(pts: List[List[float]], rng: random.Random, depth: int, max_depth: int) -> Dict[str, Any]:
    if depth >= max_depth or len(pts) <= 1:
        return {"leaf": True, "size": len(pts)}
    dims = len(pts[0])
    feat = rng.randrange(dims)
    col = [p[feat] for p in pts]
    mn, mx = min(col), max(col)
    if mx - mn < 1e-9:
        return {"leaf": True, "size": len(pts)}
    split = mn + rng.random() * (mx - mn)
    left = [p for p in pts if p[feat] < split]
    right = [p for p in pts if p[feat] >= split]
    if not left or not right:
        return {"leaf": True, "size": len(pts)}
    return {
        "leaf": False,
        "feat": feat,
        "split": split,
        "left": _build_iso_tree(left, rng, depth + 1, max_depth),
        "right": _build_iso_tree(right, rng, depth + 1, max_depth),
    }


def _path_len(pt: List[float], tree: Dict[str, Any], depth: int) -> float:
    if tree["leaf"]:
        return depth + _c_factor(tree["size"])
    if pt[tree["feat"]] < tree["split"]:
        return _path_len(pt, tree["left"], depth + 1)
    return _path_len(pt, tree["right"], depth + 1)


def run_isolation_forest(contamination: Optional[float] = None, n_trees: Optional[int] = None) -> Dict[str, Any]:
    settings = get_settings()
    contam = max(0.02, min(0.35, float(contamination if contamination is not None else settings["if_contamination"])))
    trees_cnt = max(20, min(200, int(n_trees if n_trees is not None else settings["if_trees"])))

    rows = sorted([r for r in get_all_measurements() if r.get("is_cleaned") == 1], key=lambda x: str(x["timestamp"]))
    if len(rows) < MIN_MODEL_ROWS:
        return {
            "sufficientData": False,
            "insufficientMessage": f"لا توجد بيانات نظيفة كافية لتشغيل Isolation Forest (يتطلب {MIN_MODEL_ROWS} قياسًا نظيفًا على الأقل).",
            "total": len(rows),
            "normalCount": len(rows),
            "anomalyCount": 0,
            "anomalyPercentage": 0.0,
            "avgScore": 0.0,
            "maxScore": 0.0,
            "contaminationUsed": contam,
            "nTreesUsed": trees_cnt,
            "points": rows,
            "anomalies": [],
        }

    raw_vecs = [[float(r["download_speed"] or 0), float(r["upload_speed"] or 0), float(r["ping"] or 0), float(r["latency"] or 0), float(r["jitter"] or 0), float(r["packet_loss"] or 0)] for r in rows]
    means = [_mean([v[d] for v in raw_vecs]) for d in range(6)]
    stds = [max(1e-6, _std([v[d] for v in raw_vecs])) for d in range(6)]
    norm_vecs = [[(v[d] - means[d]) / stds[d] for d in range(6)] for v in raw_vecs]

    sub_size = min(256, len(norm_vecs))
    max_depth = max(3, math.ceil(math.log2(sub_size)))
    rng = random.Random(42)
    trees = []
    for _ in range(trees_cnt):
        sample = rng.sample(norm_vecs, sub_size) if len(norm_vecs) > sub_size else list(norm_vecs)
        trees.append(_build_iso_tree(sample, rng, 0, max_depth))

    cn = max(1.0, _c_factor(sub_size))
    scores = []
    for v in norm_vecs:
        avg_h = sum(_path_len(v, t, 0) for t in trees) / trees_cnt
        s = 2.0 ** (-avg_h / cn)
        scores.append(round(s, 4))

    sorted_scores = sorted(scores, reverse=True)
    cutoff_idx = max(0, min(len(sorted_scores) - 1, int(round(len(scores) * contam)) - 1))
    threshold = max(0.56, sorted_scores[cutoff_idx])

    with _DB_LOCK:
        for idx, r in enumerate(rows):
            sc = scores[idx]
            is_anom = 1 if sc >= threshold else 0
            r["anomaly_score"] = sc
            r["is_anomaly"] = is_anom
            db.execute("UPDATE measurements SET anomaly_score=?, is_anomaly=? WHERE id=?", (sc, is_anom, r["id"]))
        db.commit()

    anomalies = sorted([r for r in rows if r["is_anomaly"] == 1], key=lambda x: x["anomaly_score"], reverse=True)
    return {
        "sufficientData": True,
        "total": len(rows),
        "normalCount": len(rows) - len(anomalies),
        "anomalyCount": len(anomalies),
        "anomalyPercentage": round((len(anomalies) / len(rows)) * 100.0, 2),
        "avgScore": round(_mean(scores), 4),
        "maxScore": round(max(scores), 4),
        "contaminationUsed": contam,
        "nTreesUsed": trees_cnt,
        "points": rows,
        "anomalies": anomalies,
    }


def get_anomaly_report() -> Dict[str, Any]:
    settings = get_settings()
    rows = sorted([r for r in get_all_measurements() if r.get("is_cleaned") == 1], key=lambda x: str(x["timestamp"]))
    if len(rows) < MIN_MODEL_ROWS:
        return run_isolation_forest()
    if all(float(r.get("anomaly_score") or 0) == 0.0 for r in rows):
        return run_isolation_forest()
    anomalies = sorted([r for r in rows if r.get("is_anomaly") == 1], key=lambda x: float(x.get("anomaly_score") or 0), reverse=True)
    scores = [float(r.get("anomaly_score") or 0) for r in rows]
    return {
        "sufficientData": True,
        "total": len(rows),
        "normalCount": len(rows) - len(anomalies),
        "anomalyCount": len(anomalies),
        "anomalyPercentage": round((len(anomalies) / len(rows)) * 100.0, 2),
        "avgScore": round(_mean(scores), 4),
        "maxScore": round(max(scores), 4) if scores else 0.0,
        "contaminationUsed": settings["if_contamination"],
        "nTreesUsed": settings["if_trees"],
        "points": rows,
        "anomalies": anomalies,
    }


def _solve_ridge(X: List[List[float]], y: List[float], lam: float = 2.0) -> List[float]:
    n = len(X)
    d = len(X[0]) if X else 0
    if n == 0 or d == 0:
        return [0.0] * d
    A = [[0.0] * d for _ in range(d)]
    b = [0.0] * d
    for i in range(n):
        xi = X[i]
        yi = y[i]
        for r in range(d):
            b[r] += xi[r] * yi
            for c in range(d):
                A[r][c] += xi[r] * xi[c]
    for r in range(d):
        A[r][r] += lam if r > 0 else 1e-6
    # Gaussian elimination
    aug = [A[r][:] + [b[r]] for r in range(d)]
    for col in range(d):
        piv = max(range(col, d), key=lambda r: abs(aug[r][col]))
        aug[col], aug[piv] = aug[piv], aug[col]
        if abs(aug[col][col]) < 1e-10:
            continue
        for r in range(d):
            if r == col:
                continue
            fac = aug[r][col] / aug[col][col]
            for c in range(col, d + 1):
                aug[r][c] -= fac * aug[col][c]
    return [aug[r][d] / aug[r][r] if abs(aug[r][r]) > 1e-10 else 0.0 for r in range(d)]


def _eval_metrics(actual: List[float], pred: List[float], threshold: float) -> Dict[str, Any]:
    n = len(actual)
    if n == 0:
        return {"mae": 0, "rmse": 0, "mape": 0, "r2": 0, "accuracy": 0, "precision": 0, "recall": 0, "f1": 0, "cm": {"tp": 0, "fp": 0, "tn": 0, "fn": 0, "threshold": threshold}}
    mae = sum(abs(actual[i] - pred[i]) for i in range(n)) / n
    rmse = math.sqrt(sum((actual[i] - pred[i]) ** 2 for i in range(n)) / n)
    mape = sum(abs(actual[i] - pred[i]) / max(5.0, abs(actual[i])) for i in range(n)) / n * 100.0
    mean_a = _mean(actual)
    ss_tot = sum((a - mean_a) ** 2 for a in actual)
    ss_res = sum((actual[i] - pred[i]) ** 2 for i in range(n))
    r2 = 1.0 - (ss_res / ss_tot) if ss_tot > 1e-6 else 0.0

    tp = fp = tn = fn = 0
    for i in range(n):
        a_pos = actual[i] >= threshold
        p_pos = pred[i] >= threshold
        if a_pos and p_pos:
            tp += 1
        elif not a_pos and p_pos:
            fp += 1
        elif not a_pos and not p_pos:
            tn += 1
        else:
            fn += 1
    acc = ((tp + tn) / n) * 100.0
    prec = (tp / (tp + fp)) * 100.0 if (tp + fp) else (100.0 if tp == 0 and fn == 0 else 0.0)
    rec = (tp / (tp + fn)) * 100.0 if (tp + fn) else (100.0 if tp == 0 and fp == 0 else 0.0)
    f1 = (2 * prec * rec / (prec + rec)) if (prec + rec) else 0.0
    return {
        "mae": round(mae, 2),
        "rmse": round(rmse, 2),
        "mape": round(mape, 2),
        "r2": round(max(-1.0, min(1.0, r2)), 3),
        "accuracy": round(acc, 1),
        "precision": round(prec, 1),
        "recall": round(rec, 1),
        "f1": round(f1, 1),
        "cm": {"tp": tp, "fp": fp, "tn": tn, "fn": fn, "threshold": threshold},
    }


def _build_features_and_targets(rows: List[Dict[str, Any]]) -> Tuple[List[List[float]], List[float], List[Dict[str, Any]]]:
    feat_defs = [
        ("lag1_cong", "اختناق الخطوة السابقة (Lag-1)", "مستوى الاختناق المسجل في القياس السابق مباشرة."),
        ("lag2_cong", "اختناق خطوتين سابقتين (Lag-2)", "الاتجاه المتأخر للاختناق عبر فترتين."),
        ("roll3_cong", "متوسط الاختناق المتحرك (Rolling-3)", "متوسط آخر 3 قراءات لالتقاط التغير المستمر."),
        ("hour_sin", "دورية الساعة (Sin)", "تمثيل دوري لساعة اليوم لالتقاط الذروة اليومية."),
        ("hour_cos", "دورية الساعة (Cos)", "مكمل التمثيل الدوري لساعة اليوم."),
        ("is_peak_hour", "فترة ذروة (Peak Indicator)", "مؤشر الساعات المزدحمة (12 ظهراً – 10 مساءً)."),
        ("lag1_dl", "سرعة التحميل السابقة", "سرعة التحميل في القراءة السابقة كمؤشر استباق."),
        ("lag1_ping", "Ping السابق", "زمن الاستجابة في الخطوة السابقة."),
        ("lag1_jitter", "Jitter السابق", "تذبذب التأخير في الخطوة السابقة."),
        ("lag1_loss", "Packet Loss السابق", "نسبة فقدان الحزم في الخطوة السابقة."),
    ]
    X: List[List[float]] = []
    y: List[float] = []
    for i in range(2, len(rows)):
        r1 = rows[i - 1]
        r2 = rows[i - 2]
        r3 = rows[max(0, i - 3)]
        dt = _iso_parse(rows[i]["timestamp"])
        ang = 2.0 * math.pi * dt.hour / 24.0
        c1 = float(r1.get("congestion_probability") or 0)
        c2 = float(r2.get("congestion_probability") or 0)
        c3 = float(r3.get("congestion_probability") or 0)
        vec = [
            1.0,
            c1,
            c2,
            (c1 + c2 + c3) / 3.0,
            math.sin(ang),
            math.cos(ang),
            1.0 if 12 <= dt.hour <= 22 else 0.0,
            float(r1.get("download_speed") or 20.0),
            float(r1.get("ping") or 35.0),
            float(r1.get("jitter") or 3.0),
            float(r1.get("packet_loss") or 0.0),
        ]
        X.append(vec)
        y.append(float(rows[i].get("congestion_probability") or 0))

    raw_corrs = [_pearson([row[idx + 1] for row in X], y) for idx in range(len(feat_defs))]
    abs_sum = sum(abs(c) for c in raw_corrs) or 1.0
    features = []
    for idx, (fname, lbl, desc) in enumerate(feat_defs):
        features.append({
            "name": fname,
            "label": lbl,
            "description": desc,
            "correlationWithCongestion": raw_corrs[idx],
            "importanceWeight": round((abs(raw_corrs[idx]) / abs_sum) * 100.0, 1),
        })
    features.sort(key=lambda f: f["importanceWeight"], reverse=True)
    return X, y, features


def evaluate_models() -> Dict[str, Any]:
    settings = get_settings()
    threshold = float(settings["congestion_threshold"])
    clean_rows = sorted([r for r in get_all_measurements() if r.get("is_cleaned") == 1], key=lambda x: str(x["timestamp"]))

    if len(clean_rows) < MIN_MODEL_ROWS:
        return {
            "sufficientData": False,
            "insufficientMessage": f"لا توجد بيانات كافية لبناء نموذج موثوق (يتطلب على الأقل {MIN_MODEL_ROWS} قياسًا نظيفًا ومرتبًا زمنيًا).",
            "totalCleanRows": len(clean_rows),
            "splitSizes": {"train": 0, "validation": 0, "test": 0},
            "features": [],
            "models": [],
            "winningModelId": "",
            "winningModelName": "غير متاح (بيانات غير كافية)",
            "regressionMetrics": {"mae": 0, "rmse": 0, "mape": 0, "r2": 0},
            "classificationMetrics": {"accuracy": 0, "precision": 0, "recall": 0, "f1": 0, "confusionMatrix": {"tp": 0, "fp": 0, "tn": 0, "fn": 0, "threshold": threshold}},
            "actualVsPredictedTest": [],
            "explanation": "لا توجد بيانات كافية لبناء نموذج موثوق.",
        }

    X, y, features = _build_features_and_targets(clean_rows)
    n_samples = len(X)
    n_train = max(8, int(n_samples * 0.6))
    n_val = max(3, int(n_samples * 0.2))
    if n_train + n_val >= n_samples:
        n_train = max(6, n_samples - 6)
        n_val = max(2, (n_samples - n_train) // 2)
    n_test = n_samples - n_train - n_val

    X_tr, y_tr = X[:n_train], y[:n_train]
    X_val, y_val = X[n_train:n_train + n_val], y[n_train:n_train + n_val]
    X_ts, y_ts = X[n_train + n_val:], y[n_train + n_val:]

    # 1. Moving Average
    ma_val = [round(max(2.0, min(98.0, row[3])), 1) for row in X_val]
    ma_ts = [round(max(2.0, min(98.0, row[3])), 1) for row in X_ts]

    # 2. Seasonal Exponential Smoothing (hourly profile from Train only)
    hourly_tr: Dict[int, List[float]] = {}
    for idx in range(n_train):
        hr = _iso_parse(clean_rows[idx + 2]["timestamp"]).hour
        hourly_tr.setdefault(hr, []).append(y_tr[idx])
    global_tr_mean = _mean(y_tr)
    hr_means = {hr: _mean(vals) for hr, vals in hourly_tr.items()}

    def es_predict(start_idx: int, count: int) -> List[float]:
        preds = []
        for offset in range(count):
            row = X[start_idx + offset]
            hr = _iso_parse(clean_rows[start_idx + offset + 2]["timestamp"]).hour
            seasonal = hr_means.get(hr, global_tr_mean)
            p = 0.55 * row[1] + 0.25 * row[3] + 0.20 * seasonal
            preds.append(round(max(2.0, min(98.0, p)), 1))
        return preds

    es_val = es_predict(n_train, n_val)
    es_ts = es_predict(n_train + n_val, n_test)

    # 3. Ridge Feature Regression
    w_ridge = _solve_ridge(X_tr, y_tr, lam=4.0)
    def ridge_pred(mat: List[List[float]]) -> List[float]:
        return [round(max(2.0, min(98.0, sum(w_ridge[j] * row[j] for j in range(len(w_ridge))))), 1) for row in mat]

    ridge_val = ridge_pred(X_val)
    ridge_ts = ridge_pred(X_ts)

    # 4. Gradient Boosted Decision Stumps (trained on Train residuals)
    base_pred = global_tr_mean
    residuals = [y_tr[i] - base_pred for i in range(n_train)]
    stumps = []
    lr = 0.22
    for _ in range(18):
        best = None
        for feat_idx in range(1, len(X_tr[0])):
            vals = sorted(set(row[feat_idx] for row in X_tr))
            step = max(1, len(vals) // 6)
            for thresh in vals[::step]:
                l_res = [residuals[i] for i in range(n_train) if X_tr[i][feat_idx] <= thresh]
                r_res = [residuals[i] for i in range(n_train) if X_tr[i][feat_idx] > thresh]
                if not l_res or not r_res:
                    continue
                lm, rm = _mean(l_res), _mean(r_res)
                sse = sum((v - lm) ** 2 for v in l_res) + sum((v - rm) ** 2 for v in r_res)
                if best is None or sse < best[0]:
                    best = (sse, feat_idx, thresh, lm, rm)
        if best is None:
            break
        _, fi, th, lm, rm = best
        stumps.append((fi, th, lm, rm))
        for i in range(n_train):
            residuals[i] -= lr * (lm if X_tr[i][fi] <= th else rm)

    def gbm_pred(mat: List[List[float]]) -> List[float]:
        out = []
        for row in mat:
            p = base_pred
            for fi, th, lm, rm in stumps:
                p += lr * (lm if row[fi] <= th else rm)
            out.append(round(max(2.0, min(98.0, p)), 1))
        return out

    gbm_val = gbm_pred(X_val)
    gbm_ts = gbm_pred(X_ts)

    candidates = [
        ("moving_average", "Moving Average (Rolling-3)", "المتوسط المتحرك الزمني", "Baseline", ma_val, ma_ts),
        ("exponential_smoothing", "Seasonal Exponential Smoothing", "التمهيد الأسي الموسمي (Time Series)", "Time Series", es_val, es_ts),
        ("ridge_features", "Ridge Feature Regression", "الانحدار متعدد الخصائص (Ridge)", "Linear ML", ridge_val, ridge_ts),
        ("gradient_boosting", "Gradient Boosted Trees", "أشجار التعزيز المتدرج (GBM)", "Ensemble ML", gbm_val, gbm_ts),
    ]

    eval_list = []
    for mid, mname, mar, fam, vp, tp in candidates:
        vm = _eval_metrics(y_val, vp, threshold)
        tm = _eval_metrics(y_ts, tp, threshold)
        eval_list.append((mid, mname, mar, fam, vm, tm, vp, tp))

    winner_idx = min(range(len(eval_list)), key=lambda idx: eval_list[idx][4]["rmse"])
    models_out = []
    for idx, (mid, mname, mar, fam, vm, tm, _vp, _tp) in enumerate(eval_list):
        models_out.append({
            "id": mid,
            "name": mname,
            "arabicName": mar,
            "family": fam,
            "valMae": vm["mae"],
            "valRmse": vm["rmse"],
            "mae": tm["mae"],
            "rmse": tm["rmse"],
            "mape": tm["mape"],
            "r2": tm["r2"],
            "accuracy": tm["accuracy"],
            "precision": tm["precision"],
            "recall": tm["recall"],
            "f1": tm["f1"],
            "confusionMatrix": tm["cm"],
            "selected": idx == winner_idx,
        })

    win = eval_list[winner_idx]
    win_vp, win_tp = win[6], win[7]
    actual_vs_pred = []
    for i, pred_v in enumerate(win_vp):
        row = clean_rows[n_train + i + 2]
        dt = _iso_parse(row["timestamp"])
        actual_vs_pred.append({
            "timestamp": row["timestamp"],
            "label": dt.strftime("%I:%M %p").lstrip("0"),
            "split": "validation",
            "actualCongestion": round(y_val[i], 1),
            "forecastCongestion": pred_v,
            "error": round(abs(y_val[i] - pred_v), 1),
        })
    for i, pred_v in enumerate(win_tp):
        row = clean_rows[n_train + n_val + i + 2]
        dt = _iso_parse(row["timestamp"])
        actual_vs_pred.append({
            "timestamp": row["timestamp"],
            "label": dt.strftime("%I:%M %p").lstrip("0"),
            "split": "test",
            "actualCongestion": round(y_ts[i], 1),
            "forecastCongestion": pred_v,
            "error": round(abs(y_ts[i] - pred_v), 1),
        })

    win_tm = win[5]
    return {
        "sufficientData": True,
        "totalCleanRows": len(clean_rows),
        "splitSizes": {"train": n_train, "validation": n_val, "test": n_test},
        "features": features,
        "models": models_out,
        "winningModelId": win[0],
        "winningModelName": win[2],
        "regressionMetrics": {"mae": win_tm["mae"], "rmse": win_tm["rmse"], "mape": win_tm["mape"], "r2": win_tm["r2"]},
        "classificationMetrics": {"accuracy": win_tm["accuracy"], "precision": win_tm["precision"], "recall": win_tm["recall"], "f1": win_tm["f1"], "confusionMatrix": win_tm["cm"]},
        "actualVsPredictedTest": actual_vs_pred,
        "explanation": f"تم تقسيم {len(clean_rows)} قياس نظيف زمنياً (60% Train / 20% Validation / 20% Test) واختيار نموذج «{win[2]}» لتحقيقه أقل خطأ Validation RMSE ({win[4]['rmse']}%).",
    }


def generate_forecast_and_backtest(horizon_override: Optional[int] = None) -> Dict[str, Any]:
    settings = get_settings()
    horizon = max(4, min(48, int(horizon_override if horizon_override is not None else settings["forecast_horizon_hours"])))
    evaluation = evaluate_models()
    clean_rows = sorted([r for r in get_all_measurements() if r.get("is_cleaned") == 1], key=lambda x: str(x["timestamp"]))

    if not evaluation["sufficientData"]:
        return {
            "sufficientData": False,
            "insufficientMessage": evaluation.get("insufficientMessage"),
            "selectedModelName": evaluation["winningModelName"],
            "currentProbability": 0,
            "riskLevel": "منخفض",
            "expectedPeak": {"label": "—", "timestamp": "", "probability": 0},
            "expectedLowPeriod": {"label": "—", "timestamp": "", "probability": 0},
            "modelMetrics": {"mae": 0, "rmse": 0, "mape": 0, "r2": 0, "accuracy": 0, "f1": 0, "horizonHours": horizon, "sampleSize": len(clean_rows)},
            "featuresUsed": [],
            "interpretation": {
                "headline": "لا توجد بيانات كافية لبناء نموذج موثوق",
                "willCongest": False,
                "expectedTime": "—",
                "probability": 0,
                "riskLevel": "منخفض",
                "drivers": ["يتطلب التدريب والتنبؤ توفر 20 قياسًا نظيفًا على الأقل في SQLite."],
                "recommendation": "اجمع قياسات حية أو استورد ملف بيانات ثم نظفه قبل تشغيل التنبؤ.",
            },
            "evaluation": evaluation,
            "forecast": [],
            "backtest": [],
        }

    hr_cong: Dict[int, List[float]] = {h: [] for h in range(24)}
    hr_dl: Dict[int, List[float]] = {h: [] for h in range(24)}
    hr_pg: Dict[int, List[float]] = {h: [] for h in range(24)}
    for r in clean_rows:
        dt = _iso_parse(r["timestamp"])
        hr_cong[dt.hour].append(float(r.get("congestion_probability") or 0))
        hr_dl[dt.hour].append(float(r.get("download_speed") or 20))
        hr_pg[dt.hour].append(float(r.get("ping") or 35))

    base_cong = _mean([float(r.get("congestion_probability") or 25) for r in clean_rows[-6:]])
    base_dl = _mean([float(r.get("download_speed") or 25) for r in clean_rows[-6:]])
    base_pg = _mean([float(r.get("ping") or 35) for r in clean_rows[-6:]])
    rmse = max(4.0, float(evaluation["regressionMetrics"]["rmse"]))
    last_dt = _iso_parse(clean_rows[-1]["timestamp"])

    forecast: List[Dict[str, Any]] = []
    for step in range(1, horizon + 1):
        fut_dt = last_dt + timedelta(hours=step)
        hr = fut_dt.hour
        seas_c = _mean(hr_cong[hr]) if hr_cong[hr] else base_cong
        seas_d = _mean(hr_dl[hr]) if hr_dl[hr] else base_dl
        seas_p = _mean(hr_pg[hr]) if hr_pg[hr] else base_pg
        decay = math.exp(-step / 5.0)
        pred_c = round(max(4.0, min(97.0, base_cong * decay + seas_c * (1.0 - decay))), 1)
        ci_half = round(1.96 * rmse * (0.45 + 0.04 * step), 1)
        forecast.append({
            "hourOffset": step,
            "timestamp": fut_dt.isoformat().replace("+00:00", "Z"),
            "label": fut_dt.strftime("%I%p").lstrip("0"),
            "predictedCongestion": pred_c,
            "confidenceLower": round(max(0.0, pred_c - ci_half), 1),
            "confidenceUpper": round(min(100.0, pred_c + ci_half), 1),
            "predictedDownload": round(max(1.0, base_dl * decay + seas_d * (1.0 - decay)), 1),
            "predictedPing": round(max(5.0, base_pg * decay + seas_p * (1.0 - decay)), 1),
            "riskLevel": predict_label(pred_c),
        })

    peak_pt = max(forecast, key=lambda p: p["predictedCongestion"])
    low_pt = min(forecast, key=lambda p: p["predictedCongestion"])
    curr_prob = forecast[0]["predictedCongestion"]
    curr_risk = predict_label(curr_prob)
    will_congest = peak_pt["predictedCongestion"] >= float(settings["congestion_threshold"])
    top_feats = [f["label"] for f in evaluation["features"][:3]]

    return {
        "sufficientData": True,
        "selectedModelName": evaluation["winningModelName"],
        "currentProbability": curr_prob,
        "riskLevel": curr_risk,
        "expectedPeak": {"label": peak_pt["label"], "timestamp": peak_pt["timestamp"], "probability": peak_pt["predictedCongestion"]},
        "expectedLowPeriod": {"label": low_pt["label"], "timestamp": low_pt["timestamp"], "probability": low_pt["predictedCongestion"]},
        "modelMetrics": {
            "mae": evaluation["regressionMetrics"]["mae"],
            "rmse": evaluation["regressionMetrics"]["rmse"],
            "mape": evaluation["regressionMetrics"]["mape"],
            "r2": evaluation["regressionMetrics"]["r2"],
            "accuracy": evaluation["classificationMetrics"]["accuracy"],
            "f1": evaluation["classificationMetrics"]["f1"],
            "horizonHours": horizon,
            "sampleSize": len(clean_rows),
        },
        "featuresUsed": evaluation["features"],
        "interpretation": {
            "headline": (
                f"ذروة اختناق متوقعة بنسبة {peak_pt['predictedCongestion']}% حول {peak_pt['label']}"
                if will_congest
                else f"استقرار متوقع طوال الأفق الزمني القادم (أقصى حمل {peak_pt['predictedCongestion']}%)"
            ),
            "willCongest": will_congest,
            "expectedTime": peak_pt["label"],
            "probability": peak_pt["predictedCongestion"],
            "riskLevel": peak_pt["riskLevel"],
            "drivers": [
                f"أكثر الخصائص تأثيرًا: {'، '.join(top_feats)}",
                f"الاحتمال الفوري للساعة القادمة {curr_prob}% مقابل متوسط الذروة المتوقعة {peak_pt['predictedCongestion']}%.",
                f"نموذج {evaluation['winningModelName']} حقق دقة تصنيف {evaluation['classificationMetrics']['accuracy']}% على مجموعة الاختبار.",
            ],
            "recommendation": (
                f"يُنصح بجدولة المهام الحساسة والرفع الكثيف حول {low_pt['label']} وتجنب الضغط حول {peak_pt['label']}."
            ),
        },
        "evaluation": evaluation,
        "forecast": forecast,
        "backtest": evaluation["actualVsPredictedTest"],
    }


def compute_insights() -> Dict[str, Any]:
    rows = get_all_measurements()
    eda = compute_eda()
    active_hours = [h for h in eda["hourly"] if h["count"] > 0]
    real_cnt = sum(1 for r in rows if r.get("source_type") == "live_probe")
    imp_cnt = sum(1 for r in rows if r.get("source_type") in ("csv_import", "excel_import", "pdf_import", "restored_backup"))
    syn_cnt = sum(1 for r in rows if r.get("is_synthetic") == 1)

    if not rows:
        return {
            "hasData": False,
            "totalRecords": 0,
            "realCount": 0,
            "importedCount": 0,
            "syntheticCount": 0,
            "primaryFinding": "لا توجد قياسات محفوظة حاليًا في SQLite.",
            "dropPeriod": {"label": "—", "avgDownload": 0, "avgCongestion": 0},
            "highestPing": {"value": 0, "timestamp": ""},
            "lowestDownload": {"value": 0, "timestamp": ""},
            "mostStablePeriod": {"label": "—", "pingStdDev": 0, "avgDownload": 0},
            "highestCongestion": {"probability": 0, "label": "—"},
            "bestTaskWindow": {"startLabel": "8:00 AM", "endLabel": "11:00 AM", "rangeText": "—", "avgDownload": 0, "avgPing": 0, "avgCongestion": 0},
            "hourlyClassification": eda["hourly"],
            "observations": [{"text": "قاعدة البيانات فارغة حاليًا — اجمع قياسًا حيًا أو استورد ملف بيانات.", "severity": "warn"}],
            "recommendations": [{"text": "ابدأ بجمع البيانات من صفحة جمع البيانات أو فحص الشبكة الحية.", "priority": "high"}],
            "finalDecision": "بانتظار توفر القياسات الأولية في قاعدة البيانات.",
        }

    worst_h = max(active_hours, key=lambda h: h["avgCongestion"]) if active_hours else eda["hourly"][0]
    best_h = min(active_hours, key=lambda h: h["avgCongestion"]) if active_hours else eda["hourly"][0]
    high_ping_row = max(rows, key=lambda r: float(r.get("ping") or 0))
    low_dl_rows = [r for r in rows if r.get("download_speed") is not None]
    low_dl_row = min(low_dl_rows, key=lambda r: float(r["download_speed"])) if low_dl_rows else rows[0]

    end_hr = (best_h["hour"] + 3) % 24
    end_label = f"{12 if end_hr % 12 == 0 else end_hr % 12}:00 {'AM' if end_hr < 12 else 'PM'}"
    range_text = f"{best_h['label']} – {end_label}"

    avg_ping = _mean([float(r.get("ping") or 0) for r in rows])
    avg_loss = _mean([float(r.get("packet_loss") or 0) for r in rows])
    anom_cnt = sum(1 for r in rows if r.get("is_anomaly") == 1)

    observations = [
        {"text": f"أعلى كفاءة للشبكة خلال {range_text} بمتوسط تحميل {best_h['avgDownload']} Mbps.", "severity": "good"},
        {"text": f"متوسط زمن الاستجابة Ping هو {round(avg_ping, 1)} ms مع فقدان حزم {round(avg_loss, 2)}%.", "severity": "warn" if avg_ping > 60 else "good"},
        {"text": f"تم رصد {anom_cnt} نقطة شاذة محتملة عبر نموذج Isolation Forest.", "severity": "critical" if anom_cnt > 5 else "good"},
    ]
    recommendations = [
        {"text": f"جدولة المهام الحساسة والاجتماعات والرفع الكبير في الفترة {range_text}.", "priority": "high"},
        {"text": f"تخفيف الأحمال غير الضرورية حول {worst_h['label']} لتجنب ذروة الاختناق ({worst_h['avgCongestion']}%).", "priority": "medium"},
        {"text": "الاستمرار في المراقبة الدورية وتفعيل تنظيف البيانات قبل إعادة تدريب نماذج التنبؤ.", "priority": "low"},
    ]

    return {
        "hasData": True,
        "totalRecords": len(rows),
        "realCount": real_cnt,
        "importedCount": imp_cnt,
        "syntheticCount": syn_cnt,
        "primaryFinding": f"سجلت الشبكة أعلى جودة وأقل اختناق حول {range_text} مقابل تراجع نسبي حول {worst_h['label']}.",
        "dropPeriod": {"label": worst_h["label"], "avgDownload": worst_h["avgDownload"], "avgCongestion": worst_h["avgCongestion"]},
        "highestPing": {"value": round(float(high_ping_row.get("ping") or 0), 1), "timestamp": high_ping_row["timestamp"]},
        "lowestDownload": {"value": round(float(low_dl_row.get("download_speed") or 0), 2), "timestamp": low_dl_row["timestamp"]},
        "mostStablePeriod": {"label": best_h["label"], "pingStdDev": round(_std([float(r.get("ping") or 0) for r in rows]), 2), "avgDownload": best_h["avgDownload"]},
        "highestCongestion": {"probability": worst_h["avgCongestion"], "label": worst_h["label"]},
        "bestTaskWindow": {"startLabel": best_h["label"], "endLabel": end_label, "rangeText": range_text, "avgDownload": best_h["avgDownload"], "avgPing": best_h["avgPing"], "avgCongestion": best_h["avgCongestion"]},
        "hourlyClassification": eda["hourly"],
        "observations": observations,
        "recommendations": recommendations,
        "finalDecision": f"اعتماد نافذة {range_text} كفترة تشغيل مثلى للمهام الحساسة مع متابعة الإنذارات التلقائية.",
    }

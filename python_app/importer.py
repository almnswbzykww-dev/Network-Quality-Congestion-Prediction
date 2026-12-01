import csv
import io
import re
import xml.etree.ElementTree as ET
import zipfile
import zlib
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple

from .db import (
    compute_congestion_probability,
    compute_network_status,
    get_all_measurements,
    get_settings,
    insert_cleaning_log,
    insert_measurement,
    predict_label,
)


def parse_timestamp_value(raw: Any) -> Optional[str]:
    if raw is None:
        return None
    if isinstance(raw, (int, float)) and 25000 < float(raw) < 80000:
        dt = datetime(1899, 12, 30, tzinfo=timezone.utc) + timedelta(days=float(raw))
        return dt.isoformat().replace("+00:00", "Z")
    text = str(raw).strip()
    if not text:
        return None
    if re.fullmatch(r"\d+(\.\d+)?", text):
        num = float(text)
        if 25000 < num < 80000:
            dt = datetime(1899, 12, 30, tzinfo=timezone.utc) + timedelta(days=num)
            return dt.isoformat().replace("+00:00", "Z")
    try:
        iso_candidate = text.replace(" ", "T")
        if iso_candidate.endswith("Z"):
            iso_candidate = iso_candidate[:-1] + "+00:00"
        dt = datetime.fromisoformat(iso_candidate)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")
    except Exception:
        for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M", "%Y-%m-%d", "%d/%m/%Y %H:%M:%S", "%d/%m/%Y"):
            try:
                dt = datetime.strptime(text, fmt).replace(tzinfo=timezone.utc)
                return dt.isoformat().replace("+00:00", "Z")
            except Exception:
                continue
    return None


def _to_float_or_none(v: Any) -> Optional[float]:
    if v is None:
        return None
    if isinstance(v, (int, float)):
        return float(v)
    s = re.sub(r"[^\d.\-+eE]", "", str(v).strip())
    if not s:
        return None
    try:
        return float(s)
    except Exception:
        return None


def _col_index(cell_ref: str) -> int:
    letters = "".join(ch for ch in cell_ref if ch.isalpha()).upper()
    idx = 0
    for ch in letters:
        idx = idx * 26 + (ord(ch) - ord("A") + 1)
    return max(0, idx - 1)


def _parse_xlsx_rows(buffer: bytes) -> List[Dict[str, Any]]:
    try:
        import openpyxl  # type: ignore

        wb = openpyxl.load_workbook(io.BytesIO(buffer), data_only=True, read_only=True)
        ws = wb.active
        raw_rows = list(ws.iter_rows(values_only=True))
        if not raw_rows:
            return []
        headers = [str(h or f"col_{i}").strip() for i, h in enumerate(raw_rows[0])]
        out = []
        for row in raw_rows[1:]:
            if not any(cell is not None and str(cell).strip() != "" for cell in row):
                continue
            out.append({headers[i]: (row[i] if i < len(row) else None) for i in range(len(headers))})
        return out
    except ImportError:
        pass

    # Built-in stdlib zipfile + XML parser for .xlsx
    with zipfile.ZipFile(io.BytesIO(buffer)) as zf:
        shared_strings: List[str] = []
        if "xl/sharedStrings.xml" in zf.namelist():
            root = ET.fromstring(zf.read("xl/sharedStrings.xml"))
            for si in root.iter():
                if si.tag.endswith("}si") or si.tag == "si":
                    txt = "".join(t.text or "" for t in si.iter() if t.tag.endswith("}t") or t.tag == "t")
                    shared_strings.append(txt)

        sheet_names = sorted(n for n in zf.namelist() if n.startswith("xl/worksheets/sheet") and n.endswith(".xml"))
        if not sheet_names:
            return []
        root = ET.fromstring(zf.read(sheet_names[0]))
        table: List[List[Any]] = []
        for row_el in root.iter():
            if not (row_el.tag.endswith("}row") or row_el.tag == "row"):
                continue
            row_vals: Dict[int, Any] = {}
            max_col = -1
            for c_el in row_el:
                if not (c_el.tag.endswith("}c") or c_el.tag == "c"):
                    continue
                ref = c_el.attrib.get("r", "")
                col_idx = _col_index(ref) if ref else (max_col + 1)
                max_col = max(max_col, col_idx)
                c_type = c_el.attrib.get("t", "")
                val: Any = None
                v_el = next((ch for ch in c_el if ch.tag.endswith("}v") or ch.tag == "v"), None)
                if c_type == "s" and v_el is not None and v_el.text is not None:
                    s_idx = int(v_el.text)
                    val = shared_strings[s_idx] if 0 <= s_idx < len(shared_strings) else ""
                elif c_type == "inlineStr":
                    val = "".join(ch.text or "" for ch in c_el.iter() if ch.tag.endswith("}t") or ch.tag == "t")
                elif v_el is not None and v_el.text is not None:
                    raw_t = v_el.text.strip()
                    try:
                        val = float(raw_t) if ("." in raw_t or "e" in raw_t.lower()) else int(raw_t)
                    except Exception:
                        val = raw_t
                row_vals[col_idx] = val
            if max_col >= 0:
                table.append([row_vals.get(i) for i in range(max_col + 1)])

        if len(table) < 2:
            return []
        headers = [str(h or f"col_{i}").strip() for i, h in enumerate(table[0])]
        return [{headers[i]: (r[i] if i < len(r) else None) for i in range(len(headers))} for r in table[1:]]


def _extract_pdf_text(buffer: bytes) -> str:
    try:
        from pypdf import PdfReader  # type: ignore

        reader = PdfReader(io.BytesIO(buffer))
        return "\n".join((p.extract_text() or "") for p in reader.pages)
    except ImportError:
        pass

    chunks: List[str] = []
    for m in re.finditer(rb"stream[\r\n]+(.*?)[\r\n]+endstream", buffer, re.DOTALL):
        raw_stream = m.group(1)
        data = raw_stream
        try:
            data = zlib.decompress(raw_stream)
        except Exception:
            pass
        text_part = data.decode("latin1", errors="ignore")
        for s in re.findall(r"\(([^()]*)\)", text_part):
            chunks.append(s)
    if chunks:
        return " ".join(chunks)
    return buffer.decode("utf-8", errors="ignore")


def _parse_pdf_rows(buffer: bytes) -> List[Dict[str, Any]]:
    text = _extract_pdf_text(buffer)
    lines = [ln.strip() for ln in re.split(r"[\r\n]+", text) if ln.strip()]
    out: List[Dict[str, Any]] = []
    num_re = re.compile(r"[-+]?\d+(?:\.\d+)?")
    date_re = re.compile(r"\d{4}[-/]\d{1,2}[-/]\d{1,2}(?:[T\s]\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?Z?)?")

    for idx, line in enumerate(lines):
        if any(k in line.lower() for k in ("download", "ping", "timestamp")) and not num_re.search(line):
            continue
        dm = date_re.search(line)
        rest = line.replace(dm.group(0), " ") if dm else line
        nums = [float(x) for x in num_re.findall(rest)]
        if len(nums) >= 3:
            ts = parse_timestamp_value(dm.group(0)) if dm else (
                datetime.now(timezone.utc) - timedelta(minutes=(len(lines) - idx) * 5)
            ).isoformat().replace("+00:00", "Z")
            dl = nums[0]
            ul = nums[1] if len(nums) > 1 else round(dl * 0.32, 2)
            pg = nums[2] if len(nums) > 2 else 30.0
            lat = nums[3] if len(nums) > 3 else round(pg * 1.25, 2)
            jit = nums[4] if len(nums) > 4 else round(max(0.5, lat - pg), 2)
            pl = nums[5] if len(nums) > 5 else 0.0
            out.append(
                {
                    "timestamp": ts,
                    "download_speed": dl,
                    "upload_speed": ul,
                    "ping": pg,
                    "latency": lat,
                    "jitter": jit,
                    "packet_loss": pl,
                }
            )
    return out


def _pick(row: Dict[str, Any], aliases: List[str]) -> Any:
    lowered = {str(k).strip().lower(): v for k, v in row.items()}
    for a in aliases:
        if a.lower() in lowered:
            return lowered[a.lower()]
    return None


def parse_and_import_buffer(file_name: str, buffer: bytes) -> Dict[str, Any]:
    lower = file_name.lower()
    if lower.endswith(".pdf"):
        source_type = "pdf_import"
        raw_rows = _parse_pdf_rows(buffer)
        if not raw_rows:
            raise ValueError("لم يتم العثور على جداول أو قياسات رقمية صالحة داخل ملف PDF.")
    elif lower.endswith((".xlsx", ".xlsm")):
        source_type = "excel_import"
        raw_rows = _parse_xlsx_rows(buffer)
    else:
        source_type = "csv_import" if lower.endswith(".csv") else "excel_import"
        text = buffer.decode("utf-8-sig", errors="replace")
        reader = csv.DictReader(io.StringIO(text))
        raw_rows = [dict(r) for r in reader]

    if not raw_rows:
        raise ValueError("الملف المرفوع فارغ أو لا يحتوي على صفوف بيانات.")

    settings = get_settings()
    existing = get_all_measurements()
    dl_vals = [r["download_speed"] for r in existing if r["download_speed"] is not None]
    ping_vals = [r["ping"] for r in existing if r["ping"] is not None]
    base_dl = sum(dl_vals) / len(dl_vals) if dl_vals else 25.0
    base_ping = sum(ping_vals) / len(ping_vals) if ping_vals else 40.0

    inserted = 0
    for idx, row in enumerate(raw_rows):
        ts_raw = _pick(row, ["timestamp", "date", "time", "datetime", "created_at", "التاريخ", "الوقت"])
        ts = parse_timestamp_value(ts_raw) or (
            datetime.now(timezone.utc) - timedelta(minutes=(len(raw_rows) - idx) * 5)
        ).isoformat().replace("+00:00", "Z")

        dl = _to_float_or_none(_pick(row, ["download_speed", "download", "dl", "speed_down", "سرعة التحميل"]))
        ul = _to_float_or_none(_pick(row, ["upload_speed", "upload", "ul", "speed_up", "سرعة الرفع"]))
        pg = _to_float_or_none(_pick(row, ["ping", "rtt", "ping_ms", "الاستجابة"]))
        lat = _to_float_or_none(_pick(row, ["latency", "latency_ms", "التأخير"]))
        jit = _to_float_or_none(_pick(row, ["jitter", "jitter_ms", "التذبذب"]))
        pl = _to_float_or_none(_pick(row, ["packet_loss", "loss", "packet_loss_pct", "فقدان الحزم"]))

        if dl is None and ul is None and pg is None and lat is None:
            continue

        if jit is None and lat is not None and pg is not None:
            jit = round(max(0.2, lat - pg), 2)

        complete = (
            dl is not None and dl > 0
            and ul is not None and ul >= 0
            and pg is not None and pg > 0
            and lat is not None and lat >= pg
            and jit is not None and jit >= 0
            and pl is not None and 0 <= pl <= 100
        )

        cong = compute_congestion_probability(dl, ul, pg, lat, pl, base_dl, base_ping)
        status = compute_network_status(dl, pg, pl, settings)

        insert_measurement(
            {
                "timestamp": ts,
                "download_speed": dl,
                "upload_speed": ul,
                "ping": pg,
                "latency": lat,
                "jitter": jit,
                "packet_loss": pl,
                "network_status": status,
                "source_type": source_type,
                "is_synthetic": 0,
                "is_anomaly": 0,
                "anomaly_score": 0.0,
                "congestion_probability": cong,
                "prediction": predict_label(cong),
                "is_cleaned": 1 if complete else 0,
            }
        )
        inserted += 1

    if inserted == 0:
        raise ValueError("لم يتم استيراد أي قياسات صالحة. تأكد من أسماء الأعمدة.")

    insert_cleaning_log("file_import", inserted, f"استيراد {inserted} سجل من الملف: {file_name}")
    return {
        "inserted": inserted,
        "sourceType": source_type,
        "message": f"تمت قراءة واستيراد {inserted} سجل من الملف ({file_name}) وحفظها في قاعدة البيانات.",
    }

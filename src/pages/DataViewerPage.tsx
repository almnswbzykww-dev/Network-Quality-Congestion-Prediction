import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowUpDown,
  Download,
  Edit3,
  Eraser,
  FileSpreadsheet,
  Search,
  Table,
} from 'lucide-react';
import { api } from '../api/client';
import type { NetworkMeasurement } from '../types/network';
import { safeIsoDateTime } from '../utils/date';

interface DataViewerPageProps {
  onOpenCorrection: () => void;
  onDataChanged: () => void;
}

export const DataViewerPage: React.FC<DataViewerPageProps> = ({
  onOpenCorrection,
  onDataChanged,
}) => {
  const [rows, setRows] = useState<NetworkMeasurement[]>([]);
  const [search, setSearch] = useState('');
  const [sourceFilter, setSourceFilter] = useState('all');
  const [anomalyFilter, setAnomalyFilter] = useState<'all' | 'anomaly' | 'normal'>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [sortBy, setSortBy] = useState<'timestamp' | 'download_speed' | 'ping' | 'congestion_probability'>('timestamp');
  const [sortDesc, setSortDesc] = useState(true);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [editingRow, setEditingRow] = useState<NetworkMeasurement | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadRows = async () => {
    try {
      setErrorMsg(null);
      const res = await api.getMeasurements(1000, 'all');
      setRows(res.measurements);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر تحميل البيانات من SQLite.');
    }
  };

  useEffect(() => {
    loadRows();
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const fromMs = dateFrom ? Date.parse(`${dateFrom}T00:00:00Z`) : null;
    const toMs = dateTo ? Date.parse(`${dateTo}T23:59:59Z`) : null;
    return rows
      .filter((r) => {
        if (sourceFilter !== 'all' && r.source_type !== sourceFilter) return false;
        if (anomalyFilter === 'anomaly' && r.is_anomaly !== 1) return false;
        if (anomalyFilter === 'normal' && r.is_anomaly === 1) return false;
        const tsMs = Date.parse(r.timestamp);
        if (fromMs !== null && Number.isFinite(tsMs) && tsMs < fromMs) return false;
        if (toMs !== null && Number.isFinite(tsMs) && tsMs > toMs) return false;
        if (!q) return true;
        return (
          r.timestamp.toLowerCase().includes(q) ||
          r.network_status.toLowerCase().includes(q) ||
          r.source_type.toLowerCase().includes(q) ||
          String(r.id).includes(q)
        );
      })
      .sort((a, b) => {
        const va =
          sortBy === 'timestamp'
            ? Date.parse(a.timestamp)
            : Number(a[sortBy] ?? 0);
        const vb =
          sortBy === 'timestamp'
            ? Date.parse(b.timestamp)
            : Number(b[sortBy] ?? 0);
        return sortDesc ? vb - va : va - vb;
      });
  }, [rows, search, sourceFilter, anomalyFilter, dateFrom, dateTo, sortBy, sortDesc]);

  const handleExportCSV = () => {
    const csvEscape = (v: unknown) => {
      const s = String(v ?? '');
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const header = 'id,timestamp,download_speed,upload_speed,ping,latency,jitter,packet_loss,network_status,source_type,is_anomaly,anomaly_score,congestion_probability,prediction\n';
    const body = filtered
      .map((r) =>
        [
          r.id,
          r.timestamp,
          r.download_speed ?? '',
          r.upload_speed ?? '',
          r.ping ?? '',
          r.latency ?? '',
          r.jitter ?? '',
          r.packet_loss ?? '',
          r.network_status,
          r.source_type,
          r.is_anomaly,
          r.anomaly_score,
          r.congestion_probability,
          r.prediction,
        ]
          .map(csvEscape)
          .join(',')
      )
      .join('\n');
    const blob = new Blob(['\uFEFF' + header + body], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `network_data_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    setFeedback(`تم تصدير ${filtered.length} سجل بصيغة CSV (UTF-8).`);
  };

  const handleExportExcel = async () => {
    try {
      const XLSX = await import('xlsx');
      const exportRows = filtered.map((r) => ({
        ID: r.id,
        Timestamp: r.timestamp,
        Download_Mbps: r.download_speed,
        Upload_Mbps: r.upload_speed,
        Ping_ms: r.ping,
        Latency_ms: r.latency,
        Jitter_ms: r.jitter,
        Packet_Loss_Pct: r.packet_loss,
        Status: r.network_status,
        Source: r.source_type,
        Is_Anomaly: r.is_anomaly,
        Anomaly_Score: r.anomaly_score,
        Congestion_Prob_Pct: r.congestion_probability,
        Prediction: r.prediction,
      }));
      const ws = XLSX.utils.json_to_sheet(exportRows);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Measurements');
      XLSX.writeFile(wb, `network_data_${new Date().toISOString().slice(0, 10)}.xlsx`);
      setFeedback(`تم تصدير ${filtered.length} سجل بصيغة Excel (.xlsx).`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر تصدير ملف Excel.');
    }
  };

  const handleSaveManualEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRow) return;
    setErrorMsg(null);
    try {
      await api.patchMeasurement(editingRow.id, {
        download_speed: editingRow.download_speed,
        upload_speed: editingRow.upload_speed,
        ping: editingRow.ping,
        latency: editingRow.latency,
        jitter: editingRow.jitter,
        packet_loss: editingRow.packet_loss,
      });
      const editedId = editingRow.id;
      setEditingRow(null);
      setFeedback(`تم تعديل السجل #${editedId} وحفظه في SQLite.`);
      await loadRows();
      onDataChanged();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر حفظ تعديل السجل.');
    }
  };

  const toggleSort = (col: typeof sortBy) => {
    if (sortBy === col) setSortDesc((d) => !d);
    else {
      setSortBy(col);
      setSortDesc(true);
    }
  };

  return (
    <div className="flex flex-col gap-4 w-full" dir="rtl">
      {/* Header */}
      <div className="glass-panel rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 rounded-xl bg-cyan-500/20 border border-cyan-400/40 flex items-center justify-center text-cyan-300">
            <Table className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl font-extrabold text-white">عارض البيانات (Data Viewer)</h1>
            <p className="text-sm text-slate-300">
              نافذة مستقلة لعرض وبحث وفرز وتعديل وتصدير جميع سجلات SQLite ({filtered.length} من {rows.length})
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleExportCSV}
            className="px-4 py-2 rounded-xl bg-emerald-600/85 hover:bg-emerald-500 text-white text-sm font-bold flex items-center gap-2 cursor-pointer"
          >
            <Download className="w-4 h-4" />
            <span>تصدير CSV</span>
          </button>
          <button
            type="button"
            onClick={handleExportExcel}
            className="px-4 py-2 rounded-xl bg-sky-600/85 hover:bg-sky-500 text-white text-sm font-bold flex items-center gap-2 cursor-pointer"
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>تصدير Excel</span>
          </button>
          <button
            type="button"
            onClick={onOpenCorrection}
            className="px-4 py-2 rounded-xl bg-gradient-to-r from-amber-500 to-orange-600 text-white text-sm font-bold flex items-center gap-2 shadow-lg cursor-pointer"
          >
            <Eraser className="w-4 h-4" />
            <span>تصحيح البيانات</span>
          </button>
        </div>
      </div>

      {feedback && (
        <div className="rounded-xl bg-cyan-500/15 border border-cyan-400/40 px-4 py-2.5 text-sm font-bold text-cyan-100">
          {feedback}
        </div>
      )}
      {errorMsg && (
        <div className="rounded-xl bg-rose-500/15 border border-rose-400/45 px-4 py-2.5 text-sm font-bold text-rose-200">
          {errorMsg}
        </div>
      )}

      {/* Search & Filters Toolbar (Preserved via Parent–Child Keep-Alive) */}
      <div className="glass-panel rounded-2xl p-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="بحث بالتاريخ، الحالة، أو رقم السجل..."
            className="w-full bg-slate-900/80 border border-sky-400/30 rounded-xl pr-9 pl-3 py-2 text-sm text-white focus:outline-none focus:border-cyan-400"
          />
        </div>

        <select
          value={sourceFilter}
          onChange={(e) => setSourceFilter(e.target.value)}
          className="bg-slate-900 border border-sky-400/30 rounded-xl px-3 py-2 text-sm text-slate-200"
        >
          <option value="all">كل المصادر</option>
          <option value="live_probe">قياس مباشر</option>
          <option value="csv_import">ملفات CSV</option>
          <option value="excel_import">ملفات Excel</option>
          <option value="pdf_import">ملفات PDF</option>
          <option value="synthetic_baseline">الأساس التجريبي</option>
          <option value="synthetic_generator">المولد التجريبي</option>
        </select>

        <select
          value={anomalyFilter}
          onChange={(e) => setAnomalyFilter(e.target.value as 'all' | 'anomaly' | 'normal')}
          className="bg-slate-900 border border-sky-400/30 rounded-xl px-3 py-2 text-sm text-slate-200"
        >
          <option value="all">كل الحالات</option>
          <option value="anomaly">الشذوذ فقط</option>
          <option value="normal">الطبيعية فقط</option>
        </select>

        <div className="flex items-center gap-2 text-xs text-slate-300">
          <span>من:</span>
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className="bg-slate-900 border border-sky-400/30 rounded-xl px-2.5 py-1.5 text-xs text-white num-en"
          />
          <span>إلى:</span>
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            className="bg-slate-900 border border-sky-400/30 rounded-xl px-2.5 py-1.5 text-xs text-white num-en"
          />
          {(dateFrom || dateTo) && (
            <button
              type="button"
              onClick={() => {
                setDateFrom('');
                setDateTo('');
              }}
              className="px-2.5 py-1.5 rounded-lg bg-slate-800 text-slate-200 hover:bg-slate-700 cursor-pointer"
            >
              مسح
            </button>
          )}
        </div>
      </div>

      {/* Inline Manual Edit Drawer */}
      {editingRow && (
        <form
          onSubmit={handleSaveManualEdit}
          className="glass-panel rounded-2xl p-4 border-amber-400/50 flex flex-wrap items-end gap-3"
        >
          <div className="text-sm font-bold text-amber-300 w-full">
            تصحيح يدوي للسجل #{editingRow.id}
          </div>
          <label className="flex flex-col gap-1 text-xs">
            <span>Download (Mbps)</span>
            <input
              type="number"
              step="0.01"
              value={editingRow.download_speed ?? 0}
              onChange={(e) =>
                setEditingRow({ ...editingRow, download_speed: Number(e.target.value) })
              }
              className="w-28 bg-slate-900 border border-sky-400/30 rounded-lg px-2.5 py-1.5 text-sm text-white num-en"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span>Upload (Mbps)</span>
            <input
              type="number"
              step="0.01"
              value={editingRow.upload_speed ?? 0}
              onChange={(e) =>
                setEditingRow({ ...editingRow, upload_speed: Number(e.target.value) })
              }
              className="w-28 bg-slate-900 border border-sky-400/30 rounded-lg px-2.5 py-1.5 text-sm text-white num-en"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span>Ping (ms)</span>
            <input
              type="number"
              step="0.1"
              value={editingRow.ping ?? 0}
              onChange={(e) =>
                setEditingRow({ ...editingRow, ping: Number(e.target.value) })
              }
              className="w-24 bg-slate-900 border border-sky-400/30 rounded-lg px-2.5 py-1.5 text-sm text-white num-en"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span>Latency (ms)</span>
            <input
              type="number"
              step="0.1"
              value={editingRow.latency ?? 0}
              onChange={(e) =>
                setEditingRow({ ...editingRow, latency: Number(e.target.value) })
              }
              className="w-24 bg-slate-900 border border-sky-400/30 rounded-lg px-2.5 py-1.5 text-sm text-white num-en"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span>Jitter (ms)</span>
            <input
              type="number"
              step="0.1"
              value={editingRow.jitter ?? 0}
              onChange={(e) =>
                setEditingRow({ ...editingRow, jitter: Number(e.target.value) })
              }
              className="w-24 bg-slate-900 border border-sky-400/30 rounded-lg px-2.5 py-1.5 text-sm text-white num-en"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span>Packet Loss (%)</span>
            <input
              type="number"
              step="0.01"
              value={editingRow.packet_loss ?? 0}
              onChange={(e) =>
                setEditingRow({ ...editingRow, packet_loss: Number(e.target.value) })
              }
              className="w-24 bg-slate-900 border border-sky-400/30 rounded-lg px-2.5 py-1.5 text-sm text-white num-en"
            />
          </label>
          <button
            type="submit"
            className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-sm font-bold cursor-pointer"
          >
            حفظ التعديل
          </button>
          <button
            type="button"
            onClick={() => setEditingRow(null)}
            className="px-4 py-2 rounded-xl bg-slate-800 text-slate-200 text-sm font-bold cursor-pointer"
          >
            إلغاء
          </button>
        </form>
      )}

      {/* Full Data Table */}
      <div className="glass-panel rounded-2xl p-4 overflow-x-auto max-h-[520px]">
        <table className="w-full text-sm text-right">
          <thead className="text-slate-300 border-b border-sky-500/25 sticky top-0 bg-[#071636]">
            <tr>
              <th className="py-2.5 px-2">ID</th>
              <th
                className="py-2.5 px-2 cursor-pointer hover:text-cyan-300"
                onClick={() => toggleSort('timestamp')}
              >
                <span className="inline-flex items-center gap-1">
                  Timestamp <ArrowUpDown className="w-3.5 h-3.5" />
                </span>
              </th>
              <th
                className="py-2.5 px-2 cursor-pointer hover:text-cyan-300"
                onClick={() => toggleSort('download_speed')}
              >
                <span className="inline-flex items-center gap-1">
                  Download <ArrowUpDown className="w-3.5 h-3.5" />
                </span>
              </th>
              <th className="py-2.5 px-2">Upload</th>
              <th
                className="py-2.5 px-2 cursor-pointer hover:text-cyan-300"
                onClick={() => toggleSort('ping')}
              >
                <span className="inline-flex items-center gap-1">
                  Ping <ArrowUpDown className="w-3.5 h-3.5" />
                </span>
              </th>
              <th className="py-2.5 px-2">Latency</th>
              <th className="py-2.5 px-2">Jitter</th>
              <th className="py-2.5 px-2">Packet Loss</th>
              <th className="py-2.5 px-2">الحالة</th>
              <th className="py-2.5 px-2">الشذوذ</th>
              <th
                className="py-2.5 px-2 cursor-pointer hover:text-cyan-300"
                onClick={() => toggleSort('congestion_probability')}
              >
                <span className="inline-flex items-center gap-1">
                  الاختناق <ArrowUpDown className="w-3.5 h-3.5" />
                </span>
              </th>
              <th className="py-2.5 px-2">المصدر</th>
              <th className="py-2.5 px-2">تعديل</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70">
            {filtered.slice(0, 250).map((m) => (
              <tr
                key={m.id}
                onClick={() => setSelectedId(m.id)}
                className={`cursor-pointer transition-colors ${
                  selectedId === m.id ? 'bg-cyan-500/15' : 'hover:bg-sky-500/5'
                }`}
              >
                <td className="py-2 px-2 num-en text-slate-400">{m.id}</td>
                <td className="py-2 px-2 num-en text-slate-200">
                  {safeIsoDateTime(m.timestamp)}
                </td>
                <td className="py-2 px-2 num-en text-cyan-300 font-bold">
                  {m.download_speed !== null ? `${m.download_speed} Mbps` : 'NULL'}
                </td>
                <td className="py-2 px-2 num-en text-purple-300 font-bold">
                  {m.upload_speed !== null ? `${m.upload_speed} Mbps` : 'NULL'}
                </td>
                <td className="py-2 px-2 num-en text-amber-300">
                  {m.ping !== null ? `${m.ping} ms` : 'NULL'}
                </td>
                <td className="py-2 px-2 num-en text-sky-300">
                  {m.latency !== null ? `${m.latency} ms` : 'NULL'}
                </td>
                <td className="py-2 px-2 num-en text-teal-300">
                  {m.jitter !== null ? `${m.jitter} ms` : 'NULL'}
                </td>
                <td className="py-2 px-2 num-en text-slate-300">
                  {m.packet_loss !== null ? `${m.packet_loss}%` : 'NULL'}
                </td>
                <td className="py-2 px-2">{m.network_status}</td>
                <td className="py-2 px-2 num-en">
                  {m.is_anomaly ? (
                    <span className="text-rose-400 font-bold">شذوذ ({m.anomaly_score.toFixed(2)})</span>
                  ) : (
                    <span className="text-emerald-300">طبيعي</span>
                  )}
                </td>
                <td className="py-2 px-2 num-en text-orange-300 font-bold">
                  {m.congestion_probability}% ({m.prediction})
                </td>
                <td className="py-2 px-2 text-slate-200 text-sm">
                  {m.source_type === 'live_probe'
                    ? 'قياس مباشر'
                    : m.source_type === 'csv_import'
                      ? 'CSV'
                      : m.source_type === 'excel_import'
                        ? 'Excel'
                        : m.source_type === 'pdf_import'
                          ? 'PDF'
                          : 'تجريبية'}
                </td>
                <td className="py-2 px-2">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setEditingRow({ ...m });
                    }}
                    className="p-1.5 rounded-lg bg-slate-800 hover:bg-sky-500/25 text-cyan-300 cursor-pointer"
                    title="تعديل السجل"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

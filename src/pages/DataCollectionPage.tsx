import React, { useEffect, useRef, useState } from 'react';
import {
  Database,
  FileSpreadsheet,
  FileText,
  Pause,
  Play,
  RefreshCw,
  Save,
  Sparkles,
  Table,
  Trash2,
  Upload,
} from 'lucide-react';
import { api } from '../api/client';
import type { NetworkMeasurement } from '../types/network';
import { safeIsoDateTime } from '../utils/date';

interface DataCollectionPageProps {
  intervalMin: number;
  isCollecting: boolean;
  onIntervalChange: (min: number) => Promise<void>;
  onStartCollecting: () => void;
  onStopCollecting: () => void;
  onMeasureNow: () => Promise<{ online: boolean; error?: string }>;
  onOpenViewer: () => void;
  onDataChanged: () => void;
}

const INTERVAL_OPTIONS = [1, 5, 10, 15, 30, 60];

export const DataCollectionPage: React.FC<DataCollectionPageProps> = ({
  intervalMin,
  isCollecting,
  onIntervalChange,
  onStartCollecting,
  onStopCollecting,
  onMeasureNow,
  onOpenViewer,
  onDataChanged,
}) => {
  const [measurements, setMeasurements] = useState<NetworkMeasurement[]>([]);
  const [sourceFilter, setSourceFilter] = useState<string>('all');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [synHours, setSynHours] = useState(24);
  const [synIncludeDirty, setSynIncludeDirty] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const csvInputRef = useRef<HTMLInputElement>(null);
  const excelInputRef = useRef<HTMLInputElement>(null);
  const pdfInputRef = useRef<HTMLInputElement>(null);
  const autoFileInputRef = useRef<HTMLInputElement>(null);

  const loadData = async () => {
    try {
      const res = await api.getMeasurements(1000, sourceFilter);
      setMeasurements(res.measurements);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'تعذر تحميل القياسات من قاعدة البيانات.');
    }
  };

  useEffect(() => {
    loadData();
  }, [sourceFilter]);

  const handleFileUpload = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setFeedback(`جاري قراءة الملف (${file.name}) واستيراد جميع البيانات تلقائياً...`);
    try {
      const res = await api.importFileStream(file);
      setFeedback(res.message);
      await loadData();
      onDataChanged();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'فشل استيراد الملف.');
    } finally {
      setBusy(false);
    }
  };

  const handleGenerateSynthetic = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await api.generateSynthetic(synHours, 30, synIncludeDirty);
      setFeedback(res.message);
      await loadData();
      onDataChanged();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'فشل توليد البيانات التجريبية.');
    } finally {
      setBusy(false);
    }
  };

  const handleMeasureNow = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await onMeasureNow();
      setFeedback(
        res.online
          ? 'تم إجراء قياس مباشر جديد وحفظه في قاعدة البيانات SQLite بنجاح.'
          : res.error || 'الاتصال بالإنترنت غير متاح حاليًا.'
      );
      await loadData();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'تعذر تنفيذ القياس المباشر.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveSnapshot = async () => {
    try {
      const backup = await api.downloadBackup();
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `network_dataset_${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setFeedback('تم تصدير وحفظ نسخة من قاعدة البيانات بنجاح.');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'تعذر تصدير النسخة الاحتياطية.');
    }
  };

  const handleDeleteSynthetic = async () => {
    setBusy(true);
    try {
      const res = await api.deleteMeasurements('synthetic');
      setFeedback(res.message);
      await loadData();
      onDataChanged();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'تعذر حذف البيانات التجريبية.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4 w-full" dir="rtl">
      {/* Header */}
      <div className="glass-panel rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-sky-500/20 border border-sky-400/40 flex items-center justify-center text-sky-300">
            <Database className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl font-extrabold text-white">جمع بيانات الشبكة</h1>
            <p className="text-xs text-slate-200">
              Data Collection • القياس المباشر • استيراد CSV / Excel / PDF بأي حجم • التخزين الدائم في SQLite
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onStartCollecting}
            disabled={isCollecting}
            className="px-3.5 py-2 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-45 cursor-pointer"
          >
            <Play className="w-4 h-4" />
            <span>بدء الجمع</span>
          </button>
          <button
            type="button"
            onClick={onStopCollecting}
            disabled={!isCollecting}
            className="px-3.5 py-2 rounded-xl bg-slate-800 border border-sky-400/30 text-slate-200 text-xs font-bold flex items-center gap-1.5 disabled:opacity-45 cursor-pointer"
          >
            <Pause className="w-4 h-4" />
            <span>إيقاف الجمع</span>
          </button>
          <button
            type="button"
            onClick={handleMeasureNow}
            disabled={busy}
            className="px-3.5 py-2 rounded-xl bg-emerald-600/85 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${busy ? 'animate-spin' : ''}`} />
            <span>قياس الآن</span>
          </button>
          <button
            type="button"
            onClick={handleSaveSnapshot}
            className="px-3.5 py-2 rounded-xl bg-slate-900 border border-sky-400/30 text-sky-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Save className="w-4 h-4" />
            <span>حفظ البيانات</span>
          </button>
          <button
            type="button"
            onClick={onOpenViewer}
            className="px-4 py-2 rounded-xl bg-gradient-to-r from-sky-500/35 to-cyan-500/35 border border-cyan-400/50 text-cyan-100 text-xs font-bold flex items-center gap-1.5 cursor-pointer hover:from-sky-500/50 hover:to-cyan-500/50"
          >
            <Table className="w-4 h-4" />
            <span>عرض البيانات (نافذة مستقلة)</span>
          </button>
        </div>
      </div>

      {feedback && (
        <div className="rounded-xl bg-cyan-500/15 border border-cyan-400/40 px-4 py-2.5 text-xs font-semibold text-cyan-100">
          {feedback}
        </div>
      )}

      {/* 3 Collection Sources Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* 1. Interval & Live Collection */}
        <div className="glass-panel rounded-2xl p-4 flex flex-col justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-white mb-1">1. القياس المباشر وفترة الجمع</h2>
            <p className="text-xs text-slate-300">
              اختر فترة القياس التلقائي لحفظ القراءات الحقيقية دوريًا في قاعدة البيانات SQLite.
            </p>
          </div>

          <div className="grid grid-cols-3 gap-2">
            {INTERVAL_OPTIONS.map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => onIntervalChange(m)}
                className={`py-2 px-2 rounded-xl text-xs font-bold border transition cursor-pointer num-en ${
                  intervalMin === m
                    ? 'bg-cyan-500/25 border-cyan-400 text-cyan-200'
                    : 'bg-slate-900/60 border-slate-700 text-slate-300 hover:border-sky-400/40'
                }`}
              >
                {m} دقيقة
              </button>
            ))}
          </div>

          <div className="text-xs text-slate-400">
            حالة المجدول: {isCollecting ? 'يعمل تلقائيًا كل ' + intervalMin + ' دقيقة' : 'متوقف حاليًا'}
          </div>
        </div>

        {/* 2. Auto-Read Import CSV / Excel / PDF (Any Size) */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragActive(false);
            const dropped = e.dataTransfer.files?.[0];
            if (dropped) handleFileUpload(dropped);
          }}
          className={`glass-panel rounded-2xl p-4 flex flex-col justify-between gap-3 transition-all ${
            dragActive ? 'border-2 border-cyan-400 bg-cyan-500/15' : ''
          }`}
        >
          <div>
            <h2 className="text-base font-bold text-white mb-1">2. استيراد تلقائي (CSV / Excel / PDF)</h2>
            <p className="text-xs text-slate-200 leading-relaxed">
              يقرأ الملف تلقائياً عند اختياره أو سحبه ويقبل البيانات الكبيرة من أي ملف دون حد أقصى للصفوف.
            </p>
          </div>

          <input
            ref={csvInputRef}
            type="file"
            accept=".csv,.tsv,.txt,text/csv"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              handleFileUpload(f);
            }}
          />
          <input
            ref={excelInputRef}
            type="file"
            accept=".xlsx,.xls"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              handleFileUpload(f);
            }}
          />
          <input
            ref={pdfInputRef}
            type="file"
            accept=".pdf,application/pdf"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              handleFileUpload(f);
            }}
          />
          <input
            ref={autoFileInputRef}
            type="file"
            accept=".csv,.tsv,.txt,.xlsx,.xls,.pdf,text/csv,application/pdf"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              handleFileUpload(f);
            }}
          />

          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => csvInputRef.current?.click()}
              disabled={busy}
              className="py-2.5 px-2 rounded-xl bg-sky-500/15 border border-sky-400/45 hover:bg-sky-500/25 text-sky-100 text-xs font-bold flex flex-col items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Upload className="w-5 h-5 text-cyan-300" />
              <span>CSV</span>
            </button>
            <button
              type="button"
              onClick={() => excelInputRef.current?.click()}
              disabled={busy}
              className="py-2.5 px-2 rounded-xl bg-emerald-500/15 border border-emerald-400/45 hover:bg-emerald-500/25 text-emerald-100 text-xs font-bold flex flex-col items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <FileSpreadsheet className="w-5 h-5 text-emerald-300" />
              <span>Excel</span>
            </button>
            <button
              type="button"
              onClick={() => pdfInputRef.current?.click()}
              disabled={busy}
              className="py-2.5 px-2 rounded-xl bg-rose-500/15 border border-rose-400/45 hover:bg-rose-500/25 text-rose-100 text-xs font-bold flex flex-col items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <FileText className="w-5 h-5 text-rose-300" />
              <span>استيراد PDF</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => autoFileInputRef.current?.click()}
            disabled={busy}
            className="w-full py-2 px-3 rounded-xl border border-dashed border-cyan-400/50 bg-slate-900/60 hover:bg-cyan-500/10 text-xs font-bold text-cyan-200 cursor-pointer disabled:opacity-50"
          >
            {busy ? 'جاري قراءة واستيراد الملف...' : 'اسحب أي ملف هنا أو اضغط لاختيار ملف كبير تلقائياً'}
          </button>
        </div>

        {/* 3. Synthetic Data */}
        <div className="glass-panel rounded-2xl p-4 flex flex-col justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-white mb-1">3. البيانات التجريبية (Synthetic Data)</h2>
            <p className="text-xs text-slate-300">
              توليد بيانات محاكاة تاريخية مع تمييز مصدرها بوضوح لاختبار التنظيف والتنبؤ.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs">
            <label className="flex items-center gap-2 text-slate-200">
              <span>المدة:</span>
              <select
                value={synHours}
                onChange={(e) => setSynHours(Number(e.target.value))}
                className="bg-slate-900 border border-sky-400/30 rounded-lg px-2 py-1 num-en"
              >
                <option value={24}>24 ساعة</option>
                <option value={48}>48 ساعة</option>
                <option value={72}>72 ساعة</option>
              </select>
            </label>
            <label className="flex items-center gap-1.5 text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={synIncludeDirty}
                onChange={(e) => setSynIncludeDirty(e.target.checked)}
                className="accent-cyan-400"
              />
              <span>تضمين قيم ناقصة وتكرارات</span>
            </label>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleGenerateSynthetic}
              disabled={busy}
              className="flex-1 py-2 px-3 rounded-xl bg-purple-600/80 hover:bg-purple-500 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Sparkles className="w-4 h-4" />
              <span>توليد وحفظ</span>
            </button>
            <button
              type="button"
              onClick={handleDeleteSynthetic}
              disabled={busy}
              className="py-2 px-3 rounded-xl bg-red-500/20 border border-red-400/40 text-red-200 text-xs font-bold flex items-center gap-1 cursor-pointer"
              title="حذف البيانات التجريبية فقط"
            >
              <Trash2 className="w-4 h-4" />
              <span>حذف التجريبية</span>
            </button>
          </div>
        </div>
      </div>

      {/* Stored SQLite Dataset Table */}
      <div className="glass-panel rounded-2xl p-4 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-bold text-white">البيانات المخزنة في قاعدة البيانات SQLite</h3>
              <span className="text-xs text-cyan-300 num-en">({measurements.length} سجل)</span>
            </div>
            <select
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value)}
              className="bg-slate-900 border border-sky-400/30 rounded-lg px-2.5 py-1.5 text-sm text-slate-100"
            >
              <option value="all">كل المصادر</option>
              <option value="live_probe">القياس المباشر فقط</option>
              <option value="csv_import">ملفات CSV</option>
              <option value="excel_import">ملفات Excel</option>
              <option value="pdf_import">ملفات PDF</option>
              <option value="synthetic_baseline">الأساس التجريبي</option>
              <option value="synthetic_generator">المولد التجريبي</option>
            </select>
          </div>

          <div className="overflow-x-auto max-h-96">
            <table className="w-full text-sm text-right">
              <thead className="sticky top-0">
                <tr>
                  <th>ID</th>
                  <th>Timestamp</th>
                  <th>Download</th>
                  <th>Upload</th>
                  <th>Ping</th>
                  <th>Latency</th>
                  <th>Jitter</th>
                  <th>Loss</th>
                  <th>الحالة</th>
                  <th>المصدر</th>
                </tr>
              </thead>
              <tbody>
                {measurements.slice(0, 250).map((m) => (
                  <tr key={m.id}>
                    <td className="num-en text-slate-300">{m.id}</td>
                    <td className="num-en text-slate-100">
                      {safeIsoDateTime(m.timestamp)}
                    </td>
                    <td className="num-en text-cyan-300 font-bold">
                      {m.download_speed !== null ? `${m.download_speed} Mbps` : 'NULL'}
                    </td>
                    <td className="num-en text-purple-300 font-bold">
                      {m.upload_speed !== null ? `${m.upload_speed} Mbps` : 'NULL'}
                    </td>
                    <td className="num-en text-amber-300 font-bold">
                      {m.ping !== null ? `${m.ping} ms` : 'NULL'}
                    </td>
                    <td className="num-en text-sky-300">
                      {m.latency !== null ? `${m.latency} ms` : 'NULL'}
                    </td>
                    <td className="num-en text-teal-300">
                      {m.jitter !== null ? `${m.jitter} ms` : 'NULL'}
                    </td>
                    <td className="num-en text-slate-100">
                      {m.packet_loss !== null ? `${m.packet_loss}%` : 'NULL'}
                    </td>
                    <td className="font-bold">{m.network_status}</td>
                    <td className="text-slate-100">
                      {m.source_type === 'live_probe'
                        ? 'قياس مباشر'
                        : m.source_type === 'csv_import'
                          ? 'CSV مستورد'
                          : m.source_type === 'excel_import'
                            ? 'Excel مستورد'
                            : m.source_type === 'pdf_import'
                              ? 'PDF مستورد'
                              : 'بيانات تجريبية'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
    </div>
  );
};
